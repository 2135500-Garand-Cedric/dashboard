import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { AssistantProposal, Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import type { Actor } from "@/lib/accounts/context.mjs";
import { runAsActor } from "@/lib/accounts/context.mjs";
import type { Capability } from "@/lib/accounts/capabilities";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import {
  AccessError,
  allowedFields,
  assertWriteAccess,
} from "@/lib/accounts/policy";
import { APP_TIME_ZONE } from "@/lib/app-time-zone";
import { runInTimeZone } from "@/lib/time-zone-context";
import {
  changeSubtask,
  createSubtask,
  createTodo,
  patchTodo,
} from "@/lib/work-management/server";
import { createProject, patchProject, taskMembership } from "@/lib/work-management/project-server";
import { createNote as createTaskNote } from "@/lib/work-management/supporting";
import { createNote as createNotepadNote } from "@/lib/notepad/server";
import { noteText } from "@/lib/notepad/input";
import { DRAFT_LIFETIME_MS } from "@/lib/knowledge/draft-core";
import { parseTaskFields, TASK_TRANSITION_FIELDS } from "@/lib/work-management/task-foundation";
import { TaskTransitionReviewError } from "@/lib/work-management/graph";
import { needsTaskTransitionReview } from "@/lib/work-management/types";
import { noteInput } from "@/lib/work-management/note-input";
import {
  WorkValidationError,
  workId,
  type WorkCommand,
} from "@/lib/work-management/validation";
import type {
  AssistantProposalKind,
  AssistantProposalValues,
  AssistantProposalView,
  AssistantSourceLink,
} from "./contracts";
import { assistantKey } from "./keys";
import { findConversation } from "./conversations";
import { historyScopeStamp } from "./conversation-context";
import type { AssistantReadSource } from "./read-tools";
import { assertPilot, lockPolicy, readPolicy } from "./ledger";
import {
  applyKnowledgeProposal,
  inspectKnowledgeDraft,
  isKnowledgeProposal,
  type KnowledgeEdit,
} from "./knowledge-proposals";
import {
  applyCalendarProposal,
  inspectCalendarDraft,
  isCalendarProposal,
  type CalendarCommand,
} from "./calendar-proposals";
import {
  inspectTaskDetailDraft,
  isTaskDetailProposal,
  type TaskDetailCommand,
} from "./task-proposals";
import { applyModuleAction, inspectModuleAction, isModuleAction, lockModuleAction } from "./module-actions";
import { inspectProjectDraft } from "./project-proposals";

type DB = Prisma.TransactionClient;
export type ProposalDraft = {
  kind: AssistantProposalKind;
  targetId: number | null;
  values: AssistantProposalValues;
  knowledgeEdit?: KnowledgeEdit;
};
type Revisions = {
  task: number | null;
  project: number | null;
  event?: number;
  series?: number;
  linkedTask?: number;
  followUp?: number;
  article?: number;
  checklist?: number;
  people?: string;
  activityType?: number;
  module?: string;
};
export type StoredProposalAction = {
  targetId: number | null;
  values: AssistantProposalValues;
  revisions: Revisions;
  calendar?: CalendarCommand;
  taskDetail?: TaskDetailCommand;
  projectFields?: AssistantProposalValues;
};
type Stored = StoredProposalAction;
type Preview = Pick<AssistantProposalView, "target" | "before" | "after">;

const lifetimeMs = 15 * 60000;
const domainGrants = {
  "project-create": "projects.create",
  "project-update": "projects.update",
  "task-create": "work.create",
  "task-update": "work.update",
  "task-note": "work.update",
  "task-people": "work.update",
  "task-checklist-add": "work.update",
  "task-checklist-check": "work.update",
  "task-deadline": "work.update",
  "task-followup": "work.update",
  "task-session": "work.schedule",
  "event-create": "calendar.create",
  "event-update": "calendar.update",
  "knowledge-create": "knowledge.create",
  "knowledge-update": "knowledge.update",
  "notepad-create": "notepad.create",
  "notepad-edit": "notepad.update",
  "finance-expense": "finance.create",
  "finance-update": "finance.update",
  "japanese-add": "japanese.vocabulary.manage",
  "japanese-meaning": "japanese.vocabulary.manage",
} satisfies Record<AssistantProposalKind, Capability>;
const taskFields = [
  "title",
  "description",
  "status",
  "priorityLevel",
  "projectId",
  "stageId",
];
const failureMessages: Record<string, string> = {
  stale:
    "A record or series changed. Request a new proposal and review it before saving.",
  invalid:
    "The dashboard rejected this change. Review it or use the record’s regular form.",
  unknown:
    "The save outcome needs verification. Check the status or retry approval with the same proposal.",
  linksPartial:
    "Article saved. Some task or project links could not be added. Use Related work on the saved article to add them.",
};

export function proposalCapability(kind: AssistantProposalKind) {
  return domainGrants[kind];
}

export function referenceId(
  reference: unknown,
  sources: AssistantSourceLink[],
  entity: "todos" | "projects" | "events",
) {
  const source = sources.find((row) => !row.readOnly && row.reference === reference);
  const match = new RegExp(`^/${entity}/([1-9]\\d*)$`).exec(source?.href ?? "");
  if (!match)
    throw new AccessError("Choose an exact record from a lookup first. For tasks use find_tasks with a unique title or a confirmed ID and summary detail. If ambiguous, ask which task. Use only the new action-ready reference.", 400);
  return workId(match[1]);
}

function withDomainActor<T>(actor: Actor, action: () => T) {
  return runAsActor(actor, () =>
    runInTimeZone(actor.timeZone || APP_TIME_ZONE, action),
  );
}

function valuesFor(draft: ProposalDraft): AssistantProposalValues {
  if (draft.kind === "notepad-create") {
    const input = allowedFields(draft.values, ["body"]);
    return { body: noteText(input.body) };
  }
  if (draft.kind === "task-note") {
    const input = allowedFields(draft.values, ["body", "status"]);
    const note = noteInput({
      body: input.body,
      taskStatus: input.status,
      taskRevision: 1,
    });
    return { body: note.body, status: note.taskStatus };
  }
  const input = allowedFields(draft.values, taskFields);
  const parsed = parseTaskFields(input);
  if (draft.kind === "task-create" && !parsed.title)
    throw new AccessError("Enter a task title.", 400);
  if (!Object.keys(parsed).length)
    throw new AccessError("Choose at least one field to change.", 400);
  if (Object.hasOwn(input, "stageId") && !Object.hasOwn(input, "projectId"))
    throw new AccessError("Choose the project for this stage.", 400);
  if (
    draft.kind === "task-create" &&
    ["DONE", "CANCELLED"].includes(parsed.status ?? "")
  )
    throw new AccessError("Create the task before closing it.", 400);
  return Object.fromEntries(Object.entries(parsed)) as AssistantProposalValues;
}

export async function inspectDraft(
  db: DB,
  actor: Actor,
  draft: ProposalDraft,
  checkLinks = true,
  postponeDays?: number,
): Promise<{ args: Stored; preview: Preview }> {
  const { kind } = draft;
  if (isModuleAction(kind)) return withDomainActor(actor, () => inspectModuleAction(db, actor.id, { ...draft, kind }));
  if (isKnowledgeProposal(kind))
    return withDomainActor(actor, () =>
      inspectKnowledgeDraft(db, actor, { ...draft, kind }, checkLinks),
    );
  if (isCalendarProposal(kind))
    return withDomainActor(actor, () =>
      inspectCalendarDraft(db, actor, { ...draft, kind }, postponeDays),
    );
  if (isTaskDetailProposal(kind))
    return inspectTaskDetailDraft(db, actor.id, draft.targetId, kind, draft.values);
  if (kind === "project-create" || kind === "project-update")
    return inspectProjectDraft(db, actor.id, kind, draft.targetId, draft.values);
  const values = valuesFor(draft);
  const task =
    draft.targetId === null
      ? null
      : await db.todo.findFirst({
          where: { id: draft.targetId, userId: actor.id, archivedAt: null },
          select: {
            id: true,
            title: true,
            description: true,
            status: true,
            priorityLevel: true,
            projectId: true,
            stageId: true,
            revision: true,
          },
        });
  if (["task-update", "task-note"].includes(draft.kind) && !task)
    throw new AccessError("The target task is unavailable.", 404);
  const projectId = Object.hasOwn(values, "projectId")
    ? values.projectId
    : undefined;
  const stageId = values.stageId ?? null;
  let projectRevision: number | null = null;
  const after = { ...values };
  const before: AssistantProposalValues = {};
  if (task && Object.hasOwn(values, "status")) before.status = task.status;
  if (task && draft.kind === "task-update") {
    for (const key of [
      "title",
      "description",
      "priorityLevel",
      "projectId",
      "stageId",
    ] as const)
      if (Object.hasOwn(values, key)) before[key] = task[key];
  }
  if (projectId !== undefined) {
    await assertWriteAccess(db, "projects.read", actor);
    values.stageId = stageId;
    if (task) before.stageId = task.stageId;
    const assignments = async (
      project: number | null,
      stage: number | null,
      requireActive: boolean,
    ) => {
      if (project === null) {
        if (stage !== null)
          throw new AccessError("A stage requires its project.", 400);
        return { projectId: null, stageId: null };
      }
      const row = await db.workProject.findFirst({
        where: {
          id: project,
          userId: actor.id,
          ...(requireActive ? { archivedAt: null, status: "ACTIVE" } : {}),
        },
        select: {
          name: true,
          revision: true,
          stages: {
            where: {
              id: stage ?? 0,
              ...(requireActive ? { active: true } : {}),
            },
            select: { name: true },
          },
        },
      });
      if (!row || (stage !== null && !row.stages.length))
        throw new AccessError(
          "Choose a valid project and a stage belonging to it.",
          400,
        );
      if (requireActive) projectRevision = row.revision;
      return { projectId: row.name, stageId: row.stages[0]?.name ?? null };
    };
    Object.assign(
      after,
      await assignments(
        projectId as number | null,
        stageId as number | null,
        true,
      ),
    );
    if (task)
      Object.assign(
        before,
        await assignments(task.projectId, task.stageId, false),
      );
  }
  if (draft.kind === "task-note" && values.status === null) {
    delete before.status;
    delete after.status;
  }
  const preview: Preview = {
    target: task ? { title: task.title, href: `/todos/${task.id}` } : null,
    before,
    after,
  };
  const args: Stored = {
    targetId: draft.targetId,
    values,
    revisions: { task: task?.revision ?? null, project: projectRevision },
  };
  return { preview, args };
}

export async function authorize(
  db: DB,
  actor: Actor,
  kind: AssistantProposalKind,
  row?: AssistantProposal,
) {
  const stamp = await assertWriteAccess(
    db,
    [
      "assistant.use",
      "assistant.actions",
      domainGrants[kind],
      ...(kind === "task-people" ? ["people.read" as const] : []),
    ],
    actor,
  );
  const policy = await readPolicy(db);
  assertPilot(policy);
  if (
    row &&
    (row.accessStamp !== stamp || row.gateVersion !== policy.gateVersion)
  )
    throw new AccessError(
      "Assistant access changed. Request a new proposal.",
      409,
    );
  return { accessStamp: stamp, gateVersion: policy.gateVersion };
}

export async function validateProposalDraft(
  actor: Actor,
  draft: ProposalDraft,
  stamp: string,
  gateVersion: number,
  postponeDays?: number,
) {
  return prisma.$transaction(async (db) => {
    const token = await authorize(db, actor, draft.kind);
    if (token.accessStamp !== stamp || token.gateVersion !== gateVersion)
      throw new AccessError("Assistant access changed.", 409);
    return inspectDraft(db, actor, draft, true, postponeDays);
  });
}

export type PreparedProposal = Awaited<
  ReturnType<typeof validateProposalDraft>
> & { kind: AssistantProposalKind };

export async function storeProposals(
  db: DB,
  actor: Actor,
  requestId: string,
  accessStamp: string,
  gateVersion: number,
  proposals: readonly PreparedProposal[],
) {
  const now = new Date();
  for (const proposal of proposals) {
    // The live request already holds the shared policy lock. Draft revisions
    // are retained even if a domain record changes before the owner opens them.
    await db.assistantProposal.create({
      data: {
        userId: actor.id,
        requestId,
        groupId: randomUUID(),
        version: 1,
        kind: proposal.kind,
        arguments: proposal.args,
        preview: proposal.preview,
        accessStamp,
        gateVersion,
        createdAt: now,
        expiresAt: new Date(
          now.getTime() +
            (isKnowledgeProposal(proposal.kind)
              ? DRAFT_LIFETIME_MS
              : lifetimeMs),
        ),
      },
    });
  }
}

function proposalView(
  row: AssistantProposal,
  now = new Date(),
  editor = false,
): AssistantProposalView {
  const status =
    row.status === "PENDING" && row.expiresAt <= now ? "EXPIRED" : row.status;
  const preview = row.preview as unknown as Preview;
  const saved = row.arguments as unknown as Stored;
  const knowledgeSummary =
    isKnowledgeProposal(row.kind as AssistantProposalKind) && !editor;
  return {
    id: row.id,
    version: row.version,
    kind: row.kind as AssistantProposalKind,
    status,
    expiresAt: row.expiresAt.toISOString(),
    resultHref: row.resultHref,
    error: row.failureCode ? (failureMessages[row.failureCode] ?? null) : null,
    target: preview.target,
    before: knowledgeSummary ? {} : preview.before,
    after: knowledgeSummary ? { title: preview.after.title } : preview.after,
    values: knowledgeSummary ? {} : saved.values,
  };
}

async function lockedProposal(db: DB, actor: Actor, id: string) {
  await db.$queryRaw`SELECT "id" FROM "AssistantProposal" WHERE "id" = ${id}::uuid AND "userId" = ${actor.id} FOR UPDATE`;
  const row = await db.assistantProposal.findFirst({
    where: { id, userId: actor.id },
  });
  if (!row) throw new AccessError("Proposal not found.", 404);
  return row;
}

function secondaryCommandKey(key: string, operation: string) {
  const hash = createHash("sha256")
    .update(`assistant-${operation}:${key}`)
    .digest("hex");
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

async function domainLock(db: DB, actor: Actor, kind: AssistantProposalKind, targetId: number | null) {
  if (isModuleAction(kind)) return lockModuleAction(db, actor.id, kind, targetId);
  if (kind === "notepad-create")
    await db.$executeRaw`SELECT pg_advisory_xact_lock(94742, ${actor.id}::integer)`;
  else
    await db.$executeRaw`SELECT pg_advisory_xact_lock(62019, ${actor.id}::integer)`;
}

export function sameRevisions(original: Revisions, current: Revisions) {
  const keys = [
    "task",
    "project",
    "event",
    "series",
    "linkedTask",
    "followUp",
    "article",
    "checklist",
    "people",
    "activityType",
    "module",
  ] as const;
  if (keys.some((key) => original[key] !== current[key]))
    throw new AccessError(failureMessages.stale, 409);
}

export async function applyProposalAction(
  db: DB,
  actor: Actor,
  row: { id: string; kind: string; planId?: string },
  args: Stored,
  transition?: Record<string, unknown>,
) {
  const kind = row.kind as AssistantProposalKind;
  const command: WorkCommand = {
    requestKey: row.id,
    assistantProposalId: row.planId ?? row.id,
    transaction: db,
    revision: args.revisions.task ?? undefined,
  };
  const values = args.values;
  return withDomainActor(actor, async () => {
    if (isModuleAction(kind)) return applyModuleAction(db, actor.id, kind, row.id, args);
    if (kind === "project-create" || kind === "project-update") {
      const fields = args.projectFields!;
      const project = kind === "project-create"
        ? await createProject(fields, command)
        : await patchProject(args.targetId!, fields, {
            ...command,
            revision: args.revisions.project ?? undefined,
          });
      return `/projects/${(project as { id: number }).id}`;
    }
    if (isCalendarProposal(kind) && args.calendar)
      return applyCalendarProposal(
        kind,
        args.targetId,
        args.calendar,
        args.revisions,
        command,
        secondaryCommandKey(row.id, "series"),
      );
    if (kind === "notepad-create") {
      await createNotepadNote(
        actor.id,
        { body: values.body, creationKey: row.id },
        { transaction: db, proposalId: row.planId ?? row.id },
      );
      return "/notepad";
    }
    if (kind === "task-create") {
      const result = (await createTodo(values, command)) as { id: number };
      return `/todos/${result.id}`;
    }
    const targetId = args.targetId!;
    if (args.taskDetail) {
      const detail = args.taskDetail;
      if (detail.kind === "people") {
        const { requesterId, affectedContactIds } = detail;
        await patchTodo(targetId, {
          ...(requesterId === undefined ? {} : { requesterId }),
          ...(affectedContactIds === undefined ? {} : { affectedContactIds }),
        }, command);
      } else if (detail.kind === "checklist-add") {
        await createSubtask(targetId, { title: detail.title }, command);
      } else {
        await changeSubtask(detail.id, { done: true }, { ...command, revision: detail.revision });
      }
      return `/todos/${targetId}`;
    }
    if (kind === "task-note") {
      await createTaskNote(
        targetId,
        {
          body: values.body,
          taskStatus: values.status,
          taskRevision: args.revisions.task,
        },
        command,
      );
    } else {
      const { projectId, stageId, ...fields } = values;
      let revision = command.revision;
      if (Object.keys(fields).length) {
        const result = (await patchTodo(
          targetId,
          { ...fields, ...transition },
          command,
        )) as {
          revision: number;
        };
        revision = result.revision;
      }
      if (projectId !== undefined)
        await taskMembership(
          targetId,
          { projectId, stageId },
          {
            ...command,
            revision,
            requestKey: Object.keys(fields).length
              ? secondaryCommandKey(row.id, "membership")
              : row.id,
          },
        );
    }
    return `/todos/${targetId}`;
  });
}

async function settleStatus(
  db: DB,
  row: AssistantProposal,
  status: AssistantProposal["status"],
  resultHref?: string,
  failureCode?: string,
) {
  return proposalView(
    await db.assistantProposal.update({
      where: { id: row.id, userId: row.userId },
      data: {
        status,
        ...(resultHref ? { resultHref } : {}),
        failureCode: failureCode ?? null,
      },
    }),
  );
}

export function listAssistantProposals(actor: Actor, key?: string | null, modules?: readonly AssistantReadSource[]) {
  return prisma.$transaction(async (db) => {
    const stamp = await assertWriteAccess(
      db,
      ["assistant.use", "assistant.actions"],
      actor,
    );
    if (actor.accessStamp && actor.accessStamp !== stamp)
      throw new AccessError("Assistant access changed. Reload the page.", 409);
    const conversation = key ? await findConversation(db, actor.id, key === "legacy" ? undefined : assistantKey(key)) : null;
    const policy = await readPolicy(db);
    const scopeStamp = modules ? historyScopeStamp(stamp, policy.gateVersion, modules) : undefined;
    const rows = await db.assistantProposal.findMany({
      where: { userId: actor.id, status: { not: "SUPERSEDED" },
        request: { ...(key && { conversationId: conversation?.id ?? null }), ...(scopeStamp && { scopeStamp }) },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 30,
    });
    return {
      proposals: rows
        .filter(
          (row) =>
            row.accessStamp === stamp &&
            actorCan(domainGrants[row.kind as AssistantProposalKind], actor),
        )
        .map((row) => proposalView(row)),
    };
  });
}

export async function readKnowledgeProposal(actor: Actor, key: unknown, modules?: readonly AssistantReadSource[]) {
  const id = assistantKey(key);
  return prisma.$transaction(async (db) => {
    await assertWriteAccess(db, ["assistant.use", "assistant.actions"], actor);
    const original = await db.assistantProposal.findFirst({
      where: { userId: actor.id, id },
    });
    if (
      !original ||
      !isKnowledgeProposal(original.kind as AssistantProposalKind)
    )
      throw new AccessError("Knowledge proposal not found.", 404);
    const latest = await db.assistantProposal.findFirstOrThrow({
      where: { userId: actor.id, groupId: original.groupId },
      orderBy: { version: "desc" },
    });
    const authority = await authorize(db, actor, latest.kind as AssistantProposalKind, latest);
    if (modules) {
      const request = await db.assistantRequest.findUniqueOrThrow({
        where: { id: latest.requestId }, select: { scopeStamp: true, conversation: { select: { deletedAt: true } } },
      });
      if (!modules.includes("knowledge") || request.conversation?.deletedAt ||
          (request.scopeStamp && request.scopeStamp !== historyScopeStamp(authority.accessStamp, authority.gateVersion, modules)))
        throw new AccessError("Knowledge proposal is unavailable under the current Assistant sources.", 404);
    }
    await assertWriteAccess(db, "knowledge.read", actor);
    return proposalView(latest, new Date(), true);
  });
}

export async function changeAssistantProposal(
  actor: Actor,
  key: unknown,
  input: unknown,
  requiredAction?: "edit",
  modules?: readonly AssistantReadSource[],
) {
  const id = assistantKey(key);
  const body = allowedFields(input, ["action", "version", "values", "transition"]);
  if (
    !["approve", "reject", "edit"].includes(String(body.action)) ||
    (requiredAction && body.action !== requiredAction) ||
    !Number.isInteger(body.version) ||
    (body.action !== "edit" && body.values !== undefined) ||
    (body.action !== "approve" && body.transition !== undefined)
  )
    throw new AccessError("Submit the reviewed proposal version.", 400);
  let applying = false;
  let reviewsTaskTransition = false;
  try {
    return await prisma.$transaction(
      async (db) => {
        await assertWriteAccess(
          db,
          ["assistant.use", "assistant.actions"],
          actor,
        );
        const policy = await lockPolicy(db);
        const row = await lockedProposal(db, actor, id);
        if (row.version !== body.version)
          throw new AccessError("Review the current proposal version.", 409);
        const kind = row.kind as AssistantProposalKind;
        if (requiredAction && !isKnowledgeProposal(kind))
          throw new AccessError("Choose a Knowledge proposal.", 400);
        await authorize(db, actor, kind, row);
        if (modules) {
          const request = await db.assistantRequest.findUniqueOrThrow({
            where: { id: row.requestId }, select: { scopeStamp: true, conversation: { select: { deletedAt: true } } },
          });
          if (request.conversation?.deletedAt ||
              (request.scopeStamp && request.scopeStamp !== historyScopeStamp(row.accessStamp, policy.gateVersion, modules)))
            throw new AccessError("Assistant access changed. Request a new proposal.", 409);
        }
        if (row.status !== "PENDING" && row.status !== "UNKNOWN")
          return proposalView(row);
        if (row.expiresAt <= new Date())
          return settleStatus(db, row, "EXPIRED");
        if (body.action === "reject") return settleStatus(db, row, "REJECTED");

        const saved = row.arguments as unknown as Stored;
        reviewsTaskTransition =
          kind === "task-update" && needsTaskTransitionReview(saved.values.status);
        let transition: Record<string, unknown> | undefined;
        if (body.transition !== undefined) {
          if (!reviewsTaskTransition)
            throw new AccessError("Choose a task status change to review.", 400);
          transition = allowedFields(body.transition, TASK_TRANSITION_FIELDS);
          if (transition.unlinkDependents === true)
            await assertWriteAccess(db, "work.delete", actor);
        }
        await domainLock(db, actor, kind, saved.targetId);
        if (row.expiresAt <= new Date())
          return settleStatus(db, row, "EXPIRED");
        if (body.action === "edit") {
          const original = await inspectDraft(
            db,
            actor,
            {
              kind,
              targetId: saved.targetId,
              values: saved.values,
            },
            false,
          );
          sameRevisions(saved.revisions, original.args.revisions);
          const { args, preview } = await inspectDraft(db, actor, {
            kind,
            targetId: saved.targetId,
            values: body.values as AssistantProposalValues,
          });
          await settleStatus(db, row, "SUPERSEDED");
          return proposalView(
            await db.assistantProposal.create({
              data: {
                userId: row.userId,
                groupId: row.groupId,
                requestId: row.requestId,
                version: row.version + 1,
                kind,
                arguments: args,
                preview,
                accessStamp: row.accessStamp,
                gateVersion: row.gateVersion,
                expiresAt: row.expiresAt,
              },
            }),
            new Date(),
            isKnowledgeProposal(kind),
          );
        }

        // The domain receipt and the proposal commit together. After a lost
        // HTTP response, a repeat approval returns the saved result.
        applying = true;
        const reviewed = await inspectDraft(
          db,
          actor,
          {
            kind,
            targetId: saved.targetId,
            values: saved.values,
          },
          false,
        );
        sameRevisions(saved.revisions, reviewed.args.revisions);
        await settleStatus(db, row, "APPLYING");
        if (isKnowledgeProposal(kind)) {
          const result = await withDomainActor(actor, () =>
            applyKnowledgeProposal(
              db,
              actor,
              saved.targetId,
              saved.values,
              {
                transaction: db,
                requestKey: row.id,
                assistantProposalId: row.id,
                revision: saved.revisions.article,
              },
              (name) => secondaryCommandKey(row.id, `knowledge-link-${name}`),
            ),
          );
          return settleStatus(
            db,
            row,
            "APPLIED",
            result.href,
            result.failureCode,
          );
        }
        const href = await applyProposalAction(db, actor, row, saved, transition);
        return settleStatus(db, row, "APPLIED", href);
      },
      { timeout: 15000, maxWait: 10000 },
    );
  } catch (error) {
    if (reviewsTaskTransition && error instanceof TaskTransitionReviewError)
      throw new AccessError(error.message, error.status);
    if (!applying) {
      if (error instanceof WorkValidationError)
        throw new AccessError(error.message, error.status);
      throw error;
    }
    const known =
      error instanceof AccessError || error instanceof WorkValidationError;
    return prisma.$transaction(async (db) => {
      await assertWriteAccess(
        db,
        ["assistant.use", "assistant.actions"],
        actor,
      );
      const row = await lockedProposal(db, actor, id);
      await authorize(db, actor, row.kind as AssistantProposalKind, row);
      if (row.status !== "PENDING" && row.status !== "UNKNOWN")
        return proposalView(row);
      return settleStatus(
        db,
        row,
        known ? "FAILED" : "UNKNOWN",
        undefined,
        known
          ? error.status === 409 || error.status === 404
            ? "stale"
            : "invalid"
          : "unknown",
      );
    });
  }
}
