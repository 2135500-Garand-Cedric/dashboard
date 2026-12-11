import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";
import {
  assertAssistantTestDatabase,
  assistantFixture,
} from "./helpers/assistant-fixture.mjs";

test(
  "Knowledge drafts share selected source text, preserve revisions, and save independently of optional links",
  {
    skip: process.env.RUN_ASSISTANT_DB_TEST !== "1",
    timeout: 35000,
  },
  async (t) => {
    assertAssistantTestDatabase();
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient({ log: [] });
    t.after(() => db.$disconnect());
    const fixture = await assistantFixture(db, [
      "assistant.actions",
      "knowledge.access",
      "knowledge.read",
      "knowledge.create",
      "knowledge.update",
      "knowledge.published.read",
      "activity.read",
      "work.read",
      "projects.read",
    ]);
    const owner = await fixture.createActor({ owner: true });
    const member = await fixture.createActor();
    const other = await fixture.createActor();
    const publishedReader = await fixture.createActor({ granted: false });
    const publicRoleName = randomUUID();
    const publicRole = await db.accessRole.create({
      data: {
        name: publicRoleName,
        normalizedName: publicRoleName,
        capabilities: {
          create: [
            "assistant.use",
            "knowledge.access",
            "knowledge.published.read",
          ].map((capability) => ({ capability })),
        },
      },
    });
    await db.user.update({
      where: { id: publishedReader.id },
      data: { accessRoleId: publicRole.id },
    });
    publishedReader.permissions = [
      "assistant.use",
      "knowledge.access",
      "knowledge.published.read",
    ];
    const modules = accountModules(db, { "server-only": {} });
    const { accountAccessStamp } = modules.load("src/lib/accounts/policy.ts");
    for (const actor of [owner, member, other, publishedReader]) {
      const user = await db.user.findUniqueOrThrow({
        where: { id: actor.id },
        include: { accessRole: true },
      });
      actor.accessStamp = accountAccessStamp(user);
      actor.timeZone = "America/Toronto";
    }
    const { updateAssistantSettings, readOwnUsage } = modules.load(
      "src/lib/assistant/ledger.ts",
    );
    const { searchKnowledge, readKnowledgeSource, selectedKnowledge } =
      modules.load("src/lib/assistant/knowledge-sources.ts");
    const { parseKnowledgeAction, knowledgeActionTools } = modules.load(
      "src/lib/assistant/knowledge-proposals.ts",
    );
    const {
      validateProposalDraft,
      storeProposals,
      changeAssistantProposal: change,
      listAssistantProposals: list,
      readKnowledgeProposal: read,
    } = modules.load("src/lib/assistant/proposals.ts");
    const { liveRequest, sendLiveMessage } = modules.load(
      "src/lib/assistant/live.ts",
    );
    const prefix = `Knowledge fixture ${randomUUID()}`;
    const keys = [];
    const ownerReceipts = [];
    const approval = (actor, row) =>
      change(actor, row.id, { action: "approve", version: row.version });
    async function prepared(draft) {
      const policy = await db.assistantPolicy.findUniqueOrThrow({
        where: { id: 1 },
      });
      const checked = await validateProposalDraft(
        member,
        draft,
        member.accessStamp,
        policy.gateVersion,
      );
      return { checked, policy };
    }
    async function proposal(draft) {
      const { checked, policy } = await prepared(draft);
      const request = await db.assistantRequest.create({
        data: {
          userId: member.id,
          requestKey: randomUUID(),
          inputHash: "1".repeat(64),
          feature: "knowledge-draft",
          promptVersion: "knowledge-test",
        },
      });
      await db.$transaction((tx) =>
        storeProposals(
          tx,
          member,
          request.id,
          member.accessStamp,
          policy.gateVersion,
          [{ ...checked, kind: draft.kind }],
        ),
      );
      return db.assistantProposal.findFirstOrThrow({
        where: { requestId: request.id },
      });
    }
    try {
      await updateAssistantSettings(owner, {
        pilotEnabled: true,
        paused: false,
        monthlyGlobalUsd: "1",
        monthlyUserUsd: "1",
        maxRequestUsd: "0.1",
      });
      const original = await db.knowledgeArticle.create({
        data: {
          userId: member.id,
          title: prefix,
          summary: "private summary",
          body: "PRIVATE BEFORE\n\nSource sentence.\n\nPRIVATE AFTER",
          pinned: true,
        },
      });
      const ownerArticle = await db.knowledgeArticle.create({
        data: {
          userId: owner.id,
          title: prefix,
          body: "OWNER PRIVATE ORIGINAL",
          type: "REFERENCE",
        },
      });
      const publication = await db.knowledgePublication.create({
        data: {
          articleId: ownerArticle.id,
          publisherId: owner.id,
          title: prefix,
          body: "Published snapshot",
          sourceRevision: 1,
          summary: "Public summary",
          type: "REFERENCE",
        },
      });
      const foreignFolder = await db.knowledgeFolder.create({
        data: {
          userId: other.id,
          name: prefix,
          normalizedName: prefix.toLowerCase(),
        },
      });
      const folder = await db.knowledgeFolder.create({
        data: {
          userId: member.id,
          name: prefix,
          normalizedName: prefix.toLowerCase(),
        },
      });
      const task = await db.todo.create({
        data: { userId: member.id, title: prefix },
      });
      const project = await db.workProject.create({
        data: { userId: member.id, name: prefix },
      });
      const foreignTask = await db.todo.create({
        data: { userId: other.id, title: prefix },
      });
      const foreignProject = await db.workProject.create({
        data: { userId: other.id, name: prefix },
      });
      const localTitles = await db.$transaction((tx) =>
        searchKnowledge(tx, member, { scope: "own", query: prefix }),
      );
      assert.deepEqual(
        localTitles.records.map(({ id }) => id),
        [original.id],
      );
      assert.ok(!Object.hasOwn(localTitles.records[0], "body"));
      assert.ok(!Object.hasOwn(localTitles.records[0], "summary"));
      const published = await db.$transaction((tx) =>
        readKnowledgeSource(tx, publishedReader, "published", publication.id),
      );
      assert.equal(published.body, "Published snapshot");
      assert.ok(!JSON.stringify(published).includes("OWNER PRIVATE"));
      assert.deepEqual(knowledgeActionTools(publishedReader), []);
      await assert.rejects(
        db.$transaction((tx) =>
          readKnowledgeSource(tx, publishedReader, "own", ownerArticle.id),
        ),
        { status: 403 },
      );
      await assert.rejects(
        db.$transaction((tx) =>
          readKnowledgeSource(tx, member, "own", ownerArticle.id),
        ),
        { status: 404 },
      );
      assert.throws(
        () =>
          parseKnowledgeAction(
            { arguments: { action: "edit", body: "Unsafe" } },
            [],
            { selection: { scope: "published" } },
            "edit",
          ),
        /own article/,
      );
      assert.throws(
        () =>
          parseKnowledgeAction(
            {
              arguments: {
                action: "create",
                title: "Draft",
                body: "Run `made-up-command`.",
              },
            },
            [],
            null,
            "Draft a procedure.",
          ),
        /Only quote code/,
      );
      assert.throws(
        () =>
          parseKnowledgeAction(
            {
              arguments: {
                action: "create",
                title: "Draft",
                body: "![Hidden](/api/knowledge/images/7/file)",
              },
            },
            [],
            null,
            "Draft a procedure.",
          ),
        /Remove images/,
      );

      const start = original.body.indexOf("Source sentence.");
      const selection = {
        scope: "own",
        id: original.id,
        revision: original.revision,
        start,
        end: start + "Source sentence.".length,
      };
      const source = await db.$transaction((tx) =>
        selectedKnowledge(tx, member, selection),
      );
      assert.equal(source.text, "Source sentence.");
      const edit = parseKnowledgeAction(
        {
          arguments: {
            action: "edit",
            body: "Reviewed source sentence.",
            project: "S3",
          },
        },
        [{ reference: "S3", href: `/projects/${project.id}` }],
        source,
        "Edit the excerpt and link this project.",
      );
      const entry = await proposal(edit);
      const card = (await list(member)).proposals.find(
        ({ id }) => id === entry.id,
      );
      assert.ok(!Object.hasOwn(card.values, "body"));
      await assert.rejects(read(other, entry.id), { status: 404 });
      const review = await read(member, entry.id);
      assert.equal(review.before.body, original.body);
      assert.match(
        review.after.body,
        /^PRIVATE BEFORE\n\nReviewed source sentence\.\n\nPRIVATE AFTER$/,
      );
      await assert.rejects(
        change(member, entry.id, {
          action: "edit",
          version: 1,
          values: { ...review.values, folderId: foreignFolder.id },
        }),
        { status: 404 },
      );
      const changed = await change(
        member,
        entry.id,
        {
          action: "edit",
          version: 1,
          values: {
            ...review.values,
            folderId: folder.id,
            title: prefix + " edited",
          },
        },
        "edit",
      );
      assert.equal((await read(member, entry.id)).id, changed.id);
      assert.equal((await approval(member, entry)).status, "SUPERSEDED");
      assert.equal((await approval(member, changed)).status, "APPLIED");
      const after = await db.knowledgeArticle.findUniqueOrThrow({
        where: { id: original.id },
      });
      assert.equal(after.revision, 2);
      assert.equal(after.pinned, true);
      assert.equal(after.folderId, folder.id);
      assert.equal(
        await db.knowledgeProjectLink.count({
          where: { articleId: after.id, projectId: project.id },
        }),
        1,
      );
      await assert.rejects(
        db.$transaction((tx) => selectedKnowledge(tx, member, selection)),
        { status: 409 },
      );
      const audit = await db.auditEvent.findMany({
        where: { originId: changed.id, originType: "assistant-proposal" },
      });
      assert.ok(audit.length >= 1);
      assert.doesNotMatch(
        JSON.stringify(audit),
        /PRIVATE BEFORE|Reviewed source sentence|private summary|Knowledge fixture/,
      );

      for (const values of [
        { taskId: foreignTask.id },
        { projectId: foreignProject.id },
      ]) {
        await assert.rejects(
          prepared({
            kind: "knowledge-create",
            targetId: null,
            values: { title: prefix + " forged", body: "Draft", ...values },
          }),
          { status: 404 },
        );
      }
      const duplicate = await proposal({
        kind: "knowledge-create",
        targetId: null,
        values: {
          title: prefix + " linked",
          type: "PROCEDURE",
          body: "## Steps\n\n1. Check the indicator.",
          taskId: task.id,
          projectId: project.id,
        },
      });
      assert.equal(
        await db.knowledgeArticle.count({
          where: { userId: member.id, title: prefix + " linked" },
        }),
        0,
      );
      await db.todo.update({
        where: { id: task.id },
        data: { archivedAt: new Date(), revision: { increment: 1 } },
      });
      const results = await Promise.all([
        approval(member, duplicate),
        approval(member, duplicate),
      ]);
      assert.equal(results[0].status, "APPLIED");
      assert.equal(results[0].resultHref, results[1].resultHref);
      assert.match(results[0].error, /Article saved/);
      const linked = await db.knowledgeArticle.findFirstOrThrow({
        where: { userId: member.id, title: prefix + " linked" },
      });
      assert.equal(
        await db.knowledgeArticle.count({
          where: { userId: member.id, title: linked.title },
        }),
        1,
      );
      assert.equal(
        await db.knowledgeProjectLink.count({
          where: { articleId: linked.id, projectId: project.id },
        }),
        1,
      );
      assert.equal(
        await db.knowledgeTaskLink.count({ where: { articleId: linked.id } }),
        0,
      );
      const stale = await proposal({
        kind: "knowledge-update",
        targetId: original.id,
        values: { title: prefix + " stale", body: "Draft" },
      });
      await db.knowledgeArticle.update({
        where: { id: original.id },
        data: { revision: { increment: 1 } },
      });
      assert.equal((await approval(member, stale)).status, "FAILED");
      assert.equal(
        (
          await db.knowledgeArticle.findUniqueOrThrow({
            where: { id: original.id },
          })
        ).title,
        after.title,
      );

      const key = randomUUID();
      keys.push(key);
      let calls = 0;
      const live = await sendLiveMessage(
        owner,
        {
          key,
          mode: "knowledge",
          message: "Draft a procedure using the attached text.",
          selection: {
            scope: "published",
            id: publication.id,
            revision: 1,
            start: 0,
            end: "Published snapshot".length,
          },
        },
        new AbortController().signal,
        {
          sources: ["knowledge", "calendar", "notepad"],
          provider: {
            async generate(generation) {
              calls++;
              assert.match(generation.prompt, /Published snapshot/);
              assert.doesNotMatch(generation.prompt, /OWNER PRIVATE ORIGINAL/);
              assert.ok(
                generation.tools.some(
                  ({ name }) => name === "draft_knowledge_article",
                ),
              );
              assert.ok(
                !generation.tools.some(
                  ({ name }) => name === "propose_notepad_note",
                ),
              );
              const prior = generation.exchanges.length;
              if (prior)
                assert.equal(
                  JSON.parse(generation.exchanges[0].outputJson).status,
                  "drafted",
                );
              return {
                status: "completed",
                model: "gpt-6-luna",
                inputTokens: 100,
                outputTokens: 20,
                text: prior ? "Review the draft in Knowledge. [S1]" : "",
                ...(prior
                  ? {}
                  : {
                      toolCalls: [
                        {
                          id: "call_draft",
                          name: "draft_knowledge_article",
                          arguments: {
                            action: "create",
                            title: prefix + " live",
                            type: "PROCEDURE",
                            body: "## Source\n\nPublished snapshot.",
                          },
                        },
                      ],
                    }),
              };
            },
          },
        },
      );
      assert.equal(live.status, "SUCCEEDED");
      assert.equal(
        live.sources[0].href,
        `/knowledge/published/${publication.id}`,
      );
      assert.deepEqual(await liveRequest(owner, key, false, ["knowledge", "calendar", "notepad"]), live);
      const request = await db.assistantRequest.findUniqueOrThrow({
        where: { userId_requestKey: { userId: owner.id, requestKey: key } },
        include: { liveTurn: true },
      });
      assert.equal(request.feature, "knowledge-draft");
      assert.doesNotMatch(request.liveTurn.prompt, /Published snapshot/);
      assert.ok(
        (await readOwnUsage(owner)).byModel.some(
          ({ feature, attempts }) =>
            feature === "knowledge-draft" && attempts === 2,
        ),
      );
      assert.equal(
        await db.knowledgeArticle.count({
          where: { userId: owner.id, title: prefix + " live" },
        }),
        0,
      );
      const draft = await db.assistantProposal.findFirstOrThrow({
        where: { requestId: request.id },
      });
      ownerReceipts.push(draft.id);
      assert.equal((await approval(owner, draft)).status, "APPLIED");
      assert.equal(calls, 2);
    } finally {
      const articles = { title: { startsWith: prefix } };
      const ids = (
        await db.knowledgeArticle.findMany({
          where: articles,
          select: { id: true },
        })
      ).map(({ id }) => id);
      const article = { articleId: { in: ids } };
      await db.assistantRequest.deleteMany({
        where: { userId: owner.id, requestKey: { in: keys } },
      });
      await db.knowledgePublication.deleteMany({ where: article });
      await db.knowledgeArticleRevision.deleteMany({ where: article });
      await db.knowledgeTaskLink.deleteMany({ where: article });
      await db.knowledgeProjectLink.deleteMany({ where: article });
      await db.knowledgeArticle.deleteMany({ where: articles });
      await db.knowledgeFolder.deleteMany({ where: { name: prefix } });
      const scope = {
        userId: { in: [member.id, other.id, publishedReader.id] },
      };
      await db.workActivity.deleteMany({ where: scope });
      await db.todo.deleteMany({ where: scope });
      await db.workProject.deleteMany({ where: scope });
      await db.workMutationReceipt.deleteMany({
        where: {
          OR: [scope, { userId: owner.id, requestKey: { in: ownerReceipts } }],
        },
      });
      await db.auditEvent.deleteMany({
        where: {
          OR: [scope, { entityType: "article", entityId: { in: ids.map(String) } }],
        },
      });
      await fixture.cleanup();
      await db.accessRole.delete({ where: { id: publicRole.id } });
    }
  },
);
