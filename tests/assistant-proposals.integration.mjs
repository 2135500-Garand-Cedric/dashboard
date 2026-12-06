import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";
import {
  assertAssistantTestDatabase,
  assistantFixture,
} from "./helpers/assistant-fixture.mjs";

test(
  "Assistant drafts require approval and apply domain writes once with audit and live authority",
  {
    skip: process.env.RUN_ASSISTANT_DB_TEST !== "1",
    timeout: 30000,
  },
  async (t) => {
    assertAssistantTestDatabase();
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient();
    t.after(() => db.$disconnect());
    const fixture = await assistantFixture(db, [
      "assistant.actions",
      "activity.read",
      "work.read",
      "work.create",
      "work.update",
      "work.delete",
      "people.read",
      "projects.read",
      "projects.create",
      "projects.update",
      "notepad.read",
      "notepad.create",
    ]);
    const owner = await fixture.createActor({ owner: true });
    const member = await fixture.createActor();
    const foreign = await fixture.createActor();
    const modules = accountModules(db, { "server-only": {} });
    const { accountAccessStamp } = modules.load("src/lib/accounts/policy.ts");
    const { updateAssistantSettings } = modules.load(
      "src/lib/assistant/ledger.ts",
    );
    const { sendLiveMessage } = modules.load("src/lib/assistant/live.ts");
    const {
      validateProposalDraft,
      storeProposals,
      changeAssistantProposal: change,
      listAssistantProposals: list,
    } = modules.load("src/lib/assistant/proposals.ts");
    const { assistantActionTools, parseActionTool } = modules.load(
      "src/lib/assistant/action-tools.ts",
    );
    for (const actor of [owner, member, foreign]) {
      const user = await db.user.findUniqueOrThrow({
        where: { id: actor.id },
        include: { accessRole: true },
      });
      actor.accessStamp = accountAccessStamp(user);
    }
    const keys = [];
    const ownerTasks = [];
    const response = {
      status: "completed",
      model: "gpt-6-luna",
      inputTokens: 100,
      outputTokens: 20,
    };
    const signal = new AbortController().signal;
    async function draft(actor, kind, targetId, values) {
      const policy = await db.assistantPolicy.findUniqueOrThrow({
        where: { id: 1 },
      });
      const checked = await validateProposalDraft(
        actor,
        { kind, targetId, values },
        actor.accessStamp,
        policy.gateVersion,
      );
      const key = randomUUID();
      keys.push(key);
      const request = await db.assistantRequest.create({
        data: {
          userId: actor.id,
          requestKey: key,
          inputHash: "1".repeat(64),
          feature: "live-chat",
          promptVersion: "fixture",
        },
      });
      await db.$transaction((tx) =>
        storeProposals(
          tx,
          actor,
          request.id,
          actor.accessStamp,
          policy.gateVersion,
          [{ ...checked, kind }],
        ),
      );
      const row = await db.assistantProposal.findFirstOrThrow({
        where: { requestId: request.id },
      });
      return (await list(actor)).proposals.find((item) => item.id === row.id);
    }
    try {
      await updateAssistantSettings(owner, {
        pilotEnabled: true,
        paused: false,
        monthlyGlobalUsd: "1",
        monthlyUserUsd: "1",
        maxRequestUsd: "0.1",
      });
      let calls = 0;
      const suffix = randomUUID();
      const original = `Draft fixture ${suffix}`;
      const revised = `Approved fixture ${suffix}`;
      const provider = {
        async generate(generation) {
          calls++;
          if (calls === 1)
            return {
              ...response,
              text: "",
              toolCalls: [
                {
                  id: "call_create",
                  name: "propose_task_create",
                  arguments: { title: original },
                },
              ],
            };
          assert.equal(
            JSON.parse(generation.exchanges.at(-1).outputJson).status,
            "drafted",
          );
          return { ...response, text: "Review the proposed task." };
        },
      };
      const key = randomUUID();
      keys.push(key);
      const input = { key, message: "Draft a task" };
      assert.equal(
        (
          await sendLiveMessage(owner, input, signal, {
            provider,
            sources: ["tasks"],
          })
        ).status,
        "SUCCEEDED",
      );
      assert.equal(
        await db.todo.count({ where: { userId: owner.id, title: original } }),
        0,
      );
      const proposed = (await list(owner)).proposals[0];
      assert.equal(proposed.after.title, original);
      await assert.rejects(
        change(owner, proposed.id, {
          action: "approve",
          version: 1,
          values: { title: "Forged" },
        }),
        { status: 400 },
      );
      await assert.rejects(
        change(foreign, proposed.id, { action: "approve", version: 1 }),
        { status: 404 },
      );
      const edited = await change(owner, proposed.id, {
        action: "edit",
        version: 1,
        values: { title: revised },
      });
      assert.equal(edited.version, 2);
      assert.equal(
        (await change(owner, proposed.id, { action: "approve", version: 1 }))
          .status,
        "SUPERSEDED",
      );
      const applied = await Promise.all(
        [1, 2].map(() =>
          change(owner, edited.id, { action: "approve", version: 2 }),
        ),
      );
      assert.deepEqual(
        applied.map(({ status }) => status),
        ["APPLIED", "APPLIED"],
      );
      const saved = await db.todo.findMany({
        where: { userId: owner.id, title: revised },
      });
      ownerTasks.push(...saved.map(({ id }) => id));
      assert.equal(saved.length, 1);
      assert.equal(
        await db.workMutationReceipt.count({
          where: { userId: owner.id, requestKey: edited.id },
        }),
        1,
      );
      assert.equal(
        await db.auditEvent.count({
          where: {
            userId: owner.id,
            actorUserId: owner.id,
            originType: "assistant-proposal",
            originId: edited.id,
          },
        }),
        1,
      );
      await sendLiveMessage(owner, input, signal, {
        provider,
        sources: ["tasks"],
      });
      assert.equal(calls, 2);

      const noteTarget = saved[0];
      const noteKey = randomUUID();
      keys.push(noteKey);
      const noteReply = await sendLiveMessage(
        owner,
        { key: noteKey, message: `Add the note 'Sent a reminder' to ${revised} and change its status to TODO.` },
        signal,
        {
          sources: ["tasks"],
          provider: {
            async generate({ exchanges }) {
              if (exchanges.length === 0)
                return {
                  ...response,
                  text: "",
                  toolCalls: [{
                    id: "call_lookup_note_target",
                    name: "find_tasks",
                    arguments: { id: null, query: revised, detail: "summary", descriptionOffset: null },
                  }],
                };
              if (exchanges.length === 1) {
                const [record] = JSON.parse(exchanges[0].outputJson).records;
                return {
                  ...response,
                  text: "",
                  toolCalls: [{
                    id: "call_prepare_note",
                    name: "propose_task_note",
                    arguments: { target: record.reference, body: "Sent a reminder", status: "TODO" },
                  }],
                };
              }
              return { ...response, text: "The note and status change are ready for approval." };
            },
          },
        },
      );
      assert.equal(noteReply.status, "SUCCEEDED");
      assert.match(noteReply.message, /\[S1\]/);
      assert.equal(noteReply.sources[0].href, `/todos/${noteTarget.id}`);
      const noteProposal = (await list(owner)).proposals.find(
        ({ kind, status }) => kind === "task-note" && status === "PENDING",
      );
      assert.ok(noteProposal);
      assert.equal(await db.workNote.count({ where: { todoId: noteTarget.id } }), 0);
      assert.equal((await db.todo.findUniqueOrThrow({ where: { id: noteTarget.id } })).status, noteTarget.status);
      assert.equal((await change(owner, noteProposal.id, {
        action: "approve",
        version: noteProposal.version,
      })).status, "APPLIED");
      assert.equal((await db.todo.findUniqueOrThrow({ where: { id: noteTarget.id } })).status, "TODO");
      assert.equal(await db.workNote.count({
        where: { todoId: noteTarget.id, body: "Sent a reminder" },
      }), 1);

      const task = await db.todo.create({
        data: { userId: member.id, title: "Member task" },
      });
      const foreignTask = await db.todo.create({
        data: { userId: foreign.id, title: "Foreign task" },
      });
      assert.deepEqual(assistantActionTools(member, ["calendar"]), []);
      assert.throws(() =>
        parseActionTool(
          {
            name: "propose_task_update",
            arguments: { target: "S1", title: "x" },
          },
          [],
        ),
      );
      await assert.rejects(
        draft(member, "task-update", foreignTask.id, { title: "Forbidden" }),
        { status: 404 },
      );

      const rejected = await draft(member, "notepad-create", null, {
        body: "Never saved",
      });
      assert.equal(
        (await change(member, rejected.id, { action: "reject", version: 1 }))
          .status,
        "REJECTED",
      );
      assert.equal(
        await db.notepadNote.count({ where: { userId: member.id } }),
        0,
      );
      const notepad = await draft(member, "notepad-create", null, {
        body: "Approved capture",
      });
      assert.equal(
        (await change(member, notepad.id, { action: "approve", version: 1 }))
          .resultHref,
        "/notepad",
      );
      assert.equal(
        await db.notepadNote.count({
          where: { userId: member.id, creationKey: notepad.id },
        }),
        1,
      );
      assert.equal(
        await db.auditEvent.count({
          where: {
            userId: member.id,
            actorUserId: member.id,
            originId: notepad.id,
          },
        }),
        1,
      );

      const note = await draft(member, "task-note", task.id, {
        body: "Followed up",
        status: "WAITING",
      });
      assert.equal(
        (await change(member, note.id, { action: "approve", version: 1 }))
          .status,
        "APPLIED",
      );
      assert.equal(
        (await db.todo.findUnique({ where: { id: task.id } })).status,
        "WAITING",
      );
      assert.equal(
        await db.workNote.count({
          where: { todoId: task.id, userId: member.id },
        }),
        1,
      );
      assert.equal(
        await db.workNoteRevision.count({
          where: { note: { todoId: task.id } },
        }),
        1,
      );

      const contact = await db.workContact.create({
        data: { userId: member.id, name: "Task Contact", email: "not-needed@example.test" },
      });
      const people = await draft(member, "task-people", task.id, {
        requester: contact.name,
        affectedPeople: `#${contact.id}`,
      });
      assert.equal(people.after.requester, `Task Contact (#${contact.id})`);
      assert.equal((await change(member, people.id, { action: "approve", version: 1 })).status, "APPLIED");
      assert.equal((await db.todo.findUniqueOrThrow({ where: { id: task.id } })).requesterId, contact.id);
      assert.equal(await db.todoAffectedContact.count({ where: { todoId: task.id, contactId: contact.id } }), 1);

      const add = await draft(member, "task-checklist-add", task.id, { item: "Review photo" });
      assert.equal(await db.subtask.count({ where: { todoId: task.id } }), 0);
      assert.equal((await change(member, add.id, { action: "approve", version: 1 })).status, "APPLIED");
      const item = await db.subtask.findFirstOrThrow({ where: { todoId: task.id } });
      await assert.rejects(draft(member, "task-checklist-check", foreignTask.id, { item: `#${item.id}` }), { status: 404 });
      const check = await draft(member, "task-checklist-check", task.id, { item: "Review photo" });
      assert.equal((await change(member, check.id, { action: "approve", version: 1 })).status, "APPLIED");
      assert.equal((await db.subtask.findUniqueOrThrow({ where: { id: item.id } })).done, true);

      const photo = await db.workAttachment.create({
        data: {
          userId: owner.id,
          todoId: saved[0].id,
          originalName: "private-filename.png",
          mimeType: "image/png",
          byteSize: 64,
          contentHash: "9".repeat(64),
          storageKey: `${randomUUID()}.png`,
        },
      });
      for (const attach of [true, false]) {
        const key = randomUUID();
        keys.push(key);
        const fileTool = attach ? "prepare_task_file_attachment" : "show_task_files";
        const result = await sendLiveMessage(owner, {
          key,
          message: attach ? `Attach my photo to TASK-${saved[0].id}` : `Show the photos for TASK-${saved[0].id}`,
          ...(attach ? { attachFile: true } : {}),
        }, signal, {
          sources: ["tasks"],
          provider: {
            async generate(generation) {
              assert.ok(!JSON.stringify(generation.exchanges).includes(photo.originalName));
              assert.ok(!JSON.stringify(generation.exchanges).includes(photo.storageKey));
              const step = generation.exchanges.length;
              if (step === 0)
                return { ...response, text: "", toolCalls: [{ id: "find", name: "find_tasks", arguments: { id: saved[0].id, query: null, detail: "summary" } }] };
              if (step === 1)
                return { ...response, text: "", toolCalls: [{ id: "files", name: fileTool, arguments: attach
                  ? { target: "S1" }
                  : { target: "S1", filename: null, imagesOnly: true, latestOnly: false },
                }] };
              assert.equal(JSON.parse(generation.exchanges.at(-1).outputJson).status, attach ? "awaiting_user_upload" : "displayed_in_chat");
              return { ...response, text: "See the task file card [S2]." };
            },
          },
        });
        assert.equal(result.status, "SUCCEEDED");
        assert.deepEqual(result.sources[0].taskFiles, attach
          ? { mode: "attach" }
          : { mode: "show", items: [{ id: photo.id, name: photo.originalName, image: true }], hasMore: false },
        );
        assert.equal(await db.workAttachment.count({ where: { todoId: saved[0].id } }), 1);
      }

      const activity = await db.activityType.create({
        data: { userId: member.id, name: "Project planning", color: "#123456" },
      });
      const createDraft = parseActionTool({
        name: "propose_project",
        arguments: {
          action: "project-create",
          target: null,
          name: "Target project",
          objective: "Plan the release",
          summary: "First version",
          startDate: "2026-12-10",
          targetDate: "2026-12-22",
          activityType: activity.name,
        },
      }, []);
      const createPlan = await draft(member, createDraft.kind, createDraft.targetId, createDraft.values);
      assert.equal(createPlan.after.activityType, activity.name);
      assert.equal(await db.workProject.count({ where: { userId: member.id } }), 0);
      const savedProject = await change(member, createPlan.id, { action: "approve", version: 1 });
      const project = await db.workProject.findFirstOrThrow({
        where: { userId: member.id, name: "Target project" },
      });
      assert.equal(savedProject.status, "APPLIED");
      assert.equal(savedProject.resultHref, `/projects/${project.id}`);
      assert.equal(project.activityTypeId, activity.id);
      assert.equal(await db.workProjectStage.count({ where: { projectId: project.id } }), 4);

      const projectSource = { reference: "S1", href: savedProject.resultHref, title: project.name };
      const editDraft = parseActionTool({
        name: "propose_project",
        arguments: {
          action: "project-update", target: "S1", summary: "", targetDate: "2026-12-29",
        },
      }, [projectSource]);
      assert.equal(editDraft.targetId, project.id);
      await assert.rejects(
        draft(foreign, editDraft.kind, editDraft.targetId, editDraft.values),
        { status: 404 },
      );
      await assert.rejects(
        draft(member, "project-update", project.id, { targetDate: "2026-12-09" }),
        /target date must be on or after the start date/,
      );
      const editPlan = await draft(member, editDraft.kind, editDraft.targetId, editDraft.values);
      assert.equal(editPlan.before.summary, "First version");
      assert.equal(editPlan.after.summary, null);
      assert.equal((await change(member, editPlan.id, { action: "approve", version: 1 })).status, "APPLIED");
      const editedProject = await db.workProject.findUniqueOrThrow({ where: { id: project.id } });
      assert.equal(editedProject.summary, null);
      assert.equal(editedProject.targetDate, "2026-12-29");
      assert.equal(editedProject.objective, "Plan the release");

      const stage = await db.workProjectStage.create({
        data: { projectId: project.id, name: "Review", position: 0 },
      });
      const move = await draft(member, "task-update", task.id, {
        title: "Moved title",
        projectId: project.id,
        stageId: stage.id,
      });
      assert.equal(move.after.stageId, "Review");
      assert.equal(
        (await change(member, move.id, { action: "approve", version: 1 }))
          .status,
        "APPLIED",
      );
      const moved = await db.todo.findUnique({ where: { id: task.id } });
      assert.deepEqual(
        [moved.title, moved.projectId, moved.stageId],
        ["Moved title", project.id, stage.id],
      );
      const stale = await draft(member, "task-update", task.id, {
        title: "Stale change",
      });
      await db.todo.update({
        where: { id: task.id },
        data: { revision: { increment: 1 } },
      });
      assert.equal(
        (await change(member, stale.id, { action: "approve", version: 1 }))
          .status,
        "FAILED",
      );

      const blockedTask = await db.todo.create({
        data: { userId: member.id, title: "Newsletter cancellation fixture" },
      });
      await db.todoDependency.create({
        data: { dependentId: blockedTask.id, prerequisiteId: task.id },
      });
      const downstream = await db.todo.create({
        data: { userId: member.id, title: "Downstream task", dependsOnId: blockedTask.id },
      });
      await db.todoDependency.create({
        data: { dependentId: downstream.id, prerequisiteId: blockedTask.id },
      });
      const cancellation = await draft(member, "task-update", blockedTask.id, {
        status: "CANCELLED",
      });
      const approveCancellation = (transition) => change(member, cancellation.id, {
        action: "approve",
        version: cancellation.version,
        transition,
      });
      await assert.rejects(approveCancellation(), /This task is blocked/);
      assert.equal(
        (await list(member)).proposals.find(({ id }) => id === cancellation.id).status,
        "PENDING",
      );

      const { transitionSnapshot } = modules.load("src/lib/work-management/graph.ts");
      const reviewCancellation = () => modules.context.runAsActor(member, () =>
        transitionSnapshot(db, blockedTask.id, "CANCELLED"),
      );
      const initialReview = await reviewCancellation();
      assert.deepEqual(initialReview.dependents.map(({ id }) => id), [downstream.id]);
      const decision = {
        transitionToken: initialReview.token,
        allowBlocked: true,
        overrideReason: "The newsletter is no longer needed.",
        unlinkDependents: true,
      };
      await db.todo.update({
        where: { id: task.id },
        data: { revision: { increment: 1 } },
      });
      await assert.rejects(approveCancellation(decision), /Review the current task and its relationships/);
      const confirmed = { ...decision, transitionToken: (await reviewCancellation()).token };
      await assert.rejects(approveCancellation({ ...confirmed, status: "DONE" }), { status: 400 });
      assert.equal((await approveCancellation(confirmed)).status, "APPLIED");
      assert.equal((await approveCancellation(confirmed)).status, "APPLIED");
      const cancelled = await db.todo.findUniqueOrThrow({ where: { id: blockedTask.id } });
      assert.equal(cancelled.status, "CANCELLED");
      assert.equal(cancelled.revision, blockedTask.revision + 1);
      assert.equal(await db.todoDependency.count({ where: { dependentId: blockedTask.id } }), 1);
      assert.equal(await db.todoDependency.count({ where: { prerequisiteId: blockedTask.id } }), 0);
      const unlinked = await db.todo.findUniqueOrThrow({ where: { id: downstream.id } });
      assert.equal(unlinked.status, downstream.status);
      assert.equal(unlinked.dependsOnId, null);

      const revoked = await draft(member, "task-update", task.id, {
        title: "Revoked change",
      });
      const concurrent = await draft(member, "task-update", task.id, {
        title: "Approved before revocation",
      });
      let release;
      let acquired;
      const locked = new Promise((resolve) => {
        acquired = resolve;
      });
      const waitForRelease = new Promise((resolve) => {
        release = resolve;
      });
      const priorCommand = db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(62019, ${member.id}::integer)`;
        acquired();
        await waitForRelease;
      });
      await locked;
      const approval = change(member, concurrent.id, {
        action: "approve",
        version: 1,
      });
      let adminChange;
      try {
        let queued = false;
        for (let attempt = 0; attempt < 80 && !queued; attempt++) {
          const [result] = await db.$queryRaw`SELECT EXISTS(
            SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND NOT granted
              AND classid = 62019 AND objid::bigint = ${member.id}
          ) AS waiting`;
          queued = result.waiting;
          if (!queued) await delay(20);
        }
        assert.equal(queued, true);
        adminChange = db.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(94740, 1)`;
          await tx.accessRoleCapability.delete({
            where: {
              roleId_capability: {
                roleId: fixture.role.id,
                capability: "work.update",
              },
            },
          });
          await tx.accessRole.update({
            where: { id: fixture.role.id },
            data: { revision: { increment: 1 } },
          });
        });
      } finally {
        release();
        await priorCommand;
      }
      assert.equal((await approval).status, "APPLIED");
      await adminChange;
      await assert.rejects(
        change(member, revoked.id, { action: "approve", version: 1 }),
        { status: 403 },
      );
      assert.equal(
        (await db.todo.findUnique({ where: { id: task.id } })).title,
        "Approved before revocation",
      );
    } finally {
      const userIds = [member.id, foreign.id];
      await db.assistantRequest.deleteMany({
        where: { userId: owner.id, requestKey: { in: keys } },
      });
      await db.workActivity.deleteMany({
        where: {
          OR: [{ userId: { in: userIds } }, { todoId: { in: ownerTasks } }],
        },
      });
      const testNotes = {
        OR: [{ userId: { in: userIds } }, { todoId: { in: ownerTasks } }],
      };
      await db.workNoteRevision.deleteMany({ where: { note: testNotes } });
      await db.workNote.deleteMany({ where: testNotes });
      await db.workAttachment.deleteMany({ where: { todoId: { in: ownerTasks } } });
      await db.subtask.deleteMany({ where: { todo: { userId: { in: userIds } } } });
      await db.todoAffectedContact.deleteMany({ where: { todo: { userId: { in: userIds } } } });
      await db.todoDependency.deleteMany({ where: { dependent: { userId: { in: userIds } } } });
      await db.todo.deleteMany({
        where: {
          OR: [{ userId: { in: userIds } }, { id: { in: ownerTasks } }],
        },
      });
      await db.workProjectStage.deleteMany({
        where: { project: { userId: { in: userIds } } },
      });
      await db.workProject.deleteMany({ where: { userId: { in: userIds } } });
      await db.activityType.deleteMany({ where: { userId: { in: userIds } } });
      await db.workContact.deleteMany({ where: { userId: { in: userIds } } });
      await db.workMutationReceipt.deleteMany({
        where: { userId: { in: userIds } },
      });
      await db.auditEvent.deleteMany({ where: { userId: { in: userIds } } });
      await db.notepadNote.deleteMany({ where: { userId: { in: userIds } } });
      await fixture.cleanup();
    }
  },
);
