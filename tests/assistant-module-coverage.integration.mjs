import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { PrismaClient } from "../src/generated/prisma/index.js";
import { accountModules } from "./helpers/accounts.mjs";
import { assertAssistantTestDatabase, assistantFixture } from "./helpers/assistant-fixture.mjs";
import { seedPhaseSix } from "./helpers/assistant-phase-six-fixtures.mjs";

test("Phase 6 authorized live reads reconcile with domain calculations and reviewed changes", {
  skip: process.env.RUN_ASSISTANT_DB_TEST !== "1", timeout: 55000,
}, async () => {
  assertAssistantTestDatabase();
  const db = new PrismaClient();
  const fixture = await assistantFixture(db);
  const owner = await fixture.createActor({ owner: true });
  const stranger = await fixture.createActor();
  const modules = accountModules(db, { "server-only": {} });
  const { accountAccessStamp } = modules.load("src/lib/accounts/policy.ts");
  const actor = { ...owner, timeZone: "America/Toronto", accessStamp: accountAccessStamp(
    await db.user.findUniqueOrThrow({ where: { id: owner.id }, include: { accessRole: true } }),
  ) };
  const { sendLiveMessage, liveHistory, liveRequest } = modules.load("src/lib/assistant/live.ts");
  const { manageConversation } = modules.load("src/lib/assistant/conversations.ts");
  const { updateAssistantSettings } = modules.load("src/lib/assistant/ledger.ts");
  const { listAssistantProposals, changeAssistantProposal, readKnowledgeProposal } = modules.load("src/lib/assistant/proposals.ts");
  const { executeModuleRead } = modules.load("src/lib/assistant/module-reads.ts");
  const { runInTimeZone } = modules.load("src/lib/time-zone-context.ts");
  const { financeReport } = modules.load("src/lib/finance/reporting-server.ts");
  const { reportFilters } = modules.load("src/lib/finance/reporting.ts");
  const { resolveDashboardContext } = modules.load("src/lib/assistant/conversation-context.ts");
  const { parseActionTool } = modules.load("src/lib/assistant/action-tools.ts");
  const sources = ["tasks", "projects", "calendar", "finance", "japanese", "notepad", "knowledge", "files"];
  const debug = [];
  const keys = [];
  const conversation = await manageConversation(actor, "create");
  const seeded = await seedPhaseSix(db, actor.id);
  const foreign = await db.notepadNote.create({ data: { userId: stranger.id, creationKey: randomUUID(), body: "Unrelated customer secret" } });
  await updateAssistantSettings(actor, {
    pilotEnabled: true, paused: false, approvalMode: "ADVANCED", monthlyGlobalUsd: "2", monthlyUserUsd: "2", maxRequestUsd: "0.10",
  });
  const policy = await db.assistantPolicy.findUniqueOrThrow({ where: { id: 1 } });
  const authority = { actor, accessStamp: actor.accessStamp, gateVersion: policy.gateVersion, enabledSources: sources };
  const read = (name, args, grants = authority) => executeModuleRead(grants, { name, arguments: args }, new AbortController().signal, new Date("2026-02-01T16:00:00Z"));
  function response(model, text, toolCalls) {
    return { status: "completed", model, text, toolCalls, inputTokens: 120, outputTokens: 30 };
  }
  function call(name, args) {
    return { id: randomUUID(), name, arguments: args };
  }
  async function send(message, sequence, extra = {}) {
    const key = randomUUID();
    keys.push(key);
    let round = 0;
    let mockError;
    const outcome = await sendLiveMessage(actor, { key, conversationId: conversation.id, message, ...extra }, new AbortController().signal, {
      sources, debug, provider: { async generate(request) {
        try {
          const step = sequence[round++];
          assert.ok(step, "Unexpected provider round");
          const next = typeof step === "function" ? step(request) : step;
          return typeof next === "string" ? response(request.model, next) : response(request.model, "", next);
        } catch (error) {
          mockError = error;
          throw error;
        }
      } },
    });
    if (mockError) throw mockError;
    return outcome;
  }
  async function pending(kind) {
    return (await listAssistantProposals(actor, conversation.id, sources)).proposals.find((row) => row.kind === kind && row.status === "PENDING");
  }
  const decide = (row, action = "approve", active = sources) => changeAssistantProposal(actor, row.id, { action, version: row.version }, undefined, active);
  const january = { period: "month", periodKey: "2026-01", currency: "CAD" };
  const januaryEvents = await Promise.all([
    db.event.create({ data: { userId: actor.id, title: "Spanning commitment", allDayStart: "2026-01-13", allDayEnd: "2026-01-17" } }),
    db.event.create({ data: { userId: actor.id, title: "Final January commitment", allDayStart: "2026-01-30", allDayEnd: "2026-01-31" } }),
  ]);
  try {
    const reportPage = await db.$transaction((tx) => resolveDashboardContext(tx, authority,
      `/finance?from=2026-01-01&to=2026-01-31&currency=CAD&account=${seeded.cad.id}`));
    assert.equal(reportPage.filters.mode, "custom");
    assert.equal(reportPage.filters.to, "2026-01-31");
    assert.equal(reportPage.filters.accountId, seeded.cad.id);
    const forgedPage = await db.$transaction((tx) => resolveDashboardContext(tx, authority,
      `/finance?currency=USD&account=${seeded.cad.id}`));
    assert.equal(forgedPage, null);
    const authoritative = await modules.context.runAsActor(actor, () => runInTimeZone(actor.timeZone, () =>
      financeReport(reportFilters(new URLSearchParams({ mode: "month", month: "2026-01", currency: "CAD", account: String(seeded.cad.id) })))));
    assert.equal(authoritative.totals.expenses, "125.1250");
    assert.equal(authoritative.totals.net, "874.8750");
    const mixed = await send("Compare Finance spending and Japanese practice for January 2026.", [
      ({ tools }) => {
        assert.ok(tools.some(({ name }) => name === "read_finance_report"));
        assert.ok(tools.some(({ name }) => name === "read_japanese_practice"));
        assert.ok(!tools.some(({ name }) => name.startsWith("propose")));
        return [call("read_finance_report", { ...january, accountId: seeded.cad.id }),
          call("read_japanese_practice", { from: "2026-01-01", to: "2026-01-31" })];
      },
      ({ exchanges }) => {
        const [finance, japanese] = exchanges.map(({ outputJson }) => JSON.parse(outputJson));
        assert.equal(finance.status, "ok");
        assert.deepEqual(finance.totals, authoritative.totals);
        assert.equal(finance.previous.totals.expenses, "7.0000");
        assert.equal(japanese.attempts, 2);
        assert.equal(japanese.uniqueVocabularyReviewed, 1, JSON.stringify(japanese));
        assert.equal(japanese.durationSeconds, 45);
        return `The January dashboard report and practice figures are available [${finance.references[0].reference}] [${japanese.references[0].reference}].`;
      },
    ]);
    assert.equal(mixed.status, "SUCCEEDED");
    assert.equal(mixed.partial, undefined);
    assert.match(mixed.message, /125\.1250/);
    assert.match(mixed.message, /2 recorded attempts/);
    assert.equal((await liveHistory(actor, false, conversation.id, sources)).turns.length, 1);
    const revokedSources = sources.filter((source) => source !== "finance");
    assert.equal((await liveRequest(actor, keys[0], false, revokedSources)).sources, undefined);
    assert.equal((await liveHistory(actor, false, conversation.id, revokedSources)).turns.length, 0);
    const partial = await send("Compare my Finance spending and Japanese practice for January.", [
      [call("read_finance_report", january)],
      ({ exchanges }) => `I verified Finance [${JSON.parse(exchanges[0].outputJson).references[0].reference}].`,
    ]);
    assert.equal(partial.partial, true);
    assert.match(partial.message, /Still unverified: Japanese/);
    const search = await read("find_japanese_vocabulary", { japanese: "トショカン" });
    assert.equal(search.output.data.records[0].id, seeded.vocab.id);
    assert.ok(!search.output.sources[1].target);
    const weak = await read("find_japanese_vocabulary", { reviewStatus: "WEAK", categoryId: seeded.words.id });
    assert.equal(weak.output.data.records[0].id, seeded.vocab.id);
    assert.equal(weak.output.data.records[0].reviewStatus, "WEAK");
    const progress = await read("read_japanese_practice", { view: "progress", period: "year" });
    assert.equal(progress.output.data.summary.vocabularyCount, 1);
    assert.equal(progress.output.data.review.WEAK, 1);
    const finance = await read("find_finance_transactions", { id: seeded.expense.id });
    assert.equal(finance.output.data.records[0].description, "Cedar weekend groceries");
    assert.doesNotMatch(JSON.stringify(finance), /Fixture note excluded/);
    const largest = await read("find_finance_transactions", { from: "2026-01-01", to: "2026-01-31", sort: "largest_expense", currency: "CAD" });
    assert.equal(largest.output.data.records[0].id, seeded.expense.id);
    assert.equal(largest.output.data.totalCount, 2);
    const usd = await read("read_finance_report", { ...january, currency: "USD" });
    assert.equal(usd.output.data.currencyScope, "USD");
    assert.equal(usd.output.data.currencyConversion, "none");
    assert.equal(usd.output.data.totals.expenses, "300.0000");
    const claims = await read("read_finance_reimbursements", { currency: "CAD", status: "outstanding" });
    assert.equal(claims.output.data.outstanding, "10.0000");
    const note = await read("read_notepad", { id: foreign.id });
    assert.deepEqual(note.output.data.records, []);
    const section = await read("read_knowledge", { id: seeded.article.id, heading: "Recovery" });
    assert.match(section.output.data.records[0].text, /Reconnect/);
    assert.doesNotMatch(section.output.data.records[0].text, /DNS resolver/);
    const files = await read("list_workspace_files", { parent: "task", parentId: seeded.task.id });
    assert.equal(files.output.data.contentAvailable, false);
    assert.match(files.output.sources[1].href, /attachments\/\d+\/file$/);
    assert.doesNotMatch(JSON.stringify(files), /storageKey|contentHash/);
    assert.equal((await read("list_workspace_files", { parent: "task", parentId: seeded.task.id },
      { ...authority, enabledSources: sources.filter((source) => source !== "tasks") })).status, "unavailable");

    await send("Append a VPN test reminder to this Notepad note.", [
      ({ prompt }) => {
        assert.match(prompt, /Cedar VPN notes/);
        return [call("read_notepad", { id: seeded.note.id })];
      },
      ({ exchanges }) => {
        const ref = JSON.parse(exchanges[0].outputJson).records[0].reference;
        return [call("propose_notepad_edit", { target: ref, mode: "append", body: "Verify the test connection." })];
      },
      ({ exchanges }) => `Please approve the Notepad append [${JSON.parse(exchanges[0].outputJson).records[0].reference}].`,
    ], { page: `/notepad?note=${seeded.note.id}` });
    const previousIndex = await db.assistantSearchDocument.findFirst({
      where: { userId: actor.id, sourceType: "notepad", sourceId: seeded.note.id },
    });
    const edit = await pending("notepad-edit");
    assert.ok(edit);
    assert.equal(edit.after.mode, "append");
    assert.equal((await decide(edit)).status, "APPLIED");
    assert.equal((await decide(edit)).status, "APPLIED");
    const savedNote = await db.notepadNote.findUniqueOrThrow({ where: { id: seeded.note.id } });
    assert.equal(savedNote.body, seeded.note.body + "\n\nVerify the test connection.");
    assert.equal(savedNote.version, seeded.note.version + 1);
    const refreshedIndex = await db.assistantSearchDocument.findFirst({
      where: { userId: actor.id, sourceType: "notepad", sourceId: seeded.note.id },
    });
    assert.ok(refreshedIndex.generation > previousIndex.generation);
    assert.throws(() => parseActionTool(call("propose_notepad_edit", { target: "S1", mode: "replace", body: "bad" }),
      [{ reference: "S1", readOnly: true, href: `/notepad?note=${seeded.note.id}` }]), { status: 400 });
    const expenseFields = { date: "2026-02-03", description: "Cedar manual fixture", currency: "CAD", amount: "12.34",
      accountId: seeded.cad.id, categoryId: seeded.grocery.id };
    const newExpense = () => send("Record a new Finance expense for Cedar supplies.", [
      [call("propose_finance_expense", expenseFields)], "Please approve the manual expense.",
    ]);
    await newExpense();
    const proposed = await pending("finance-expense");
    assert.ok(proposed);
    assert.equal(proposed.after.amount, "12.3400");
    assert.equal(await db.financialTransaction.count({ where: { userId: actor.id, description: expenseFields.description } }), 0);
    await assert.rejects(decide(proposed, "approve", revokedSources), { status: 409 });
    assert.equal((await decide(proposed, "reject")).status, "REJECTED");
    await newExpense();
    const approvals = await Promise.all([decide(await pending("finance-expense")), decide(await pending("finance-expense"))]);
    assert.deepEqual(approvals.map(({ status }) => status), ["APPLIED", "APPLIED"]);
    assert.equal(await db.financialTransaction.count({ where: { userId: actor.id, description: expenseFields.description } }), 1);

    await send("Change the description of this Finance transaction.", [
      [call("find_finance_transactions", { id: seeded.expense.id })],
      ({ exchanges }) => [call("propose_finance_update", {
        target: JSON.parse(exchanges[0].outputJson).records[0].reference, description: "Cedar grocery receipt",
      })],
      ({ exchanges }) => `Approve the edit [${JSON.parse(exchanges[0].outputJson).records[0].reference}].`,
    ], { page: `/finance/transactions/${seeded.expense.id}` });
    const update = await pending("finance-update");
    assert.equal(update.before.description, seeded.expense.description);
    await db.financialTransaction.update({ where: { id: seeded.expense.id }, data: { description: "Saved separately" } });
    assert.equal((await decide(update)).status, "FAILED");

    await send("Add Japanese vocabulary for pencil.", [
      [call("propose_japanese_vocabulary", { japanese: "鉛筆", hiragana: "えんぴつ", english: "pencil", categoryId: seeded.words.id })],
      "Please review the vocabulary entry.",
    ]);
    const vocab = await pending("japanese-add");
    assert.ok(vocab);
    assert.equal(await db.vocabulary.count({ where: { categoryId: seeded.words.id, english: "pencil" } }), 0);
    assert.equal((await decide(vocab)).status, "APPLIED");
    assert.equal(await db.vocabulary.count({ where: { categoryId: seeded.words.id, english: "pencil" } }), 1);
    await send("Change the saved meaning of this Japanese vocabulary entry to public library.", [
      [call("find_japanese_vocabulary", { id: seeded.vocab.id })],
      ({ exchanges }) => [call("propose_japanese_meaning", {
        target: JSON.parse(exchanges[0].outputJson).records[0].reference, english: "public library",
      })],
      ({ exchanges }) => `Approve the saved meaning correction [${JSON.parse(exchanges[0].outputJson).records[0].reference}].`,
    ], { page: `/japanese/vocabulary/${seeded.vocab.id}` });
    const meaning = await pending("japanese-meaning");
    assert.equal(meaning.before.english, "library");
    assert.equal((await decide(meaning)).status, "APPLIED");
    const revisedVocabulary = await db.vocabulary.findUniqueOrThrow({ where: { id: seeded.vocab.id } });
    assert.equal(revisedVocabulary.english, "public library");
    assert.deepEqual(revisedVocabulary.readings, seeded.vocab.readings);

    await send("Add a troubleshooting section to this Knowledge article.", [
      [call("read_knowledge", { id: seeded.article.id, scope: "own", heading: "Recovery" })],
      ({ exchanges }) => [call("append_knowledge_section", {
        target: JSON.parse(exchanges[0].outputJson).records[0].reference, body: "## Troubleshooting\n\nVerify the fixture reconnects.",
      })],
      ({ exchanges }) => `Open the editor to review the section [${JSON.parse(exchanges[0].outputJson).records[0].reference}].`,
    ], { page: `/knowledge/${seeded.article.id}` });
    const articleEdit = await pending("knowledge-update");
    assert.ok(articleEdit);
    const editor = await readKnowledgeProposal(actor, articleEdit.id, sources);
    assert.equal(editor.values.body, seeded.article.body + "\n\n## Troubleshooting\n\nVerify the fixture reconnects.");
    const articleBefore = await db.knowledgeArticle.findUniqueOrThrow({ where: { id: seeded.article.id } });
    assert.equal(articleBefore.body, seeded.article.body);
    assert.equal((await decide(articleEdit)).status, "APPLIED");
    const articleAfter = await db.knowledgeArticle.findUniqueOrThrow({ where: { id: seeded.article.id } });
    assert.equal(articleAfter.body, editor.values.body);
    assert.equal(await db.knowledgePublication.count({ where: { articleId: seeded.article.id } }), 0);
    await db.knowledgeFolder.update({ where: { id: seeded.folder.id }, data: { archivedAt: new Date() } });
    assert.deepEqual((await read("read_knowledge", { id: seeded.article.id })).output.data.records, []);
    const januaryScope = { kind: "agenda", from: "2026-01-01", through: "2026-01-31" };
    const month = await send("Compare Finance spending, Japanese practice and Calendar commitments for January 2026.", [
      [call("read_finance_report", january), call("read_japanese_practice", { from: januaryScope.from, to: januaryScope.through }),
        call("get_work_context", { ...januaryScope, through: "2026-01-14" })],
      [call("get_work_context", { ...januaryScope, from: "2026-01-15", through: "2026-01-28" })],
      [call("read_finance_report", { ...january, currency: "USD" })],
      ({ exchanges }) => {
        const read = exchanges.map(({ outputJson }) => JSON.parse(outputJson)).find(({ summary }) => summary?.windows === 3);
        assert.ok(read);
        assert.equal(read.records.filter(({ title }) => title === "Spanning commitment").length, 1);
        assert.ok(read.records.some(({ title }) => title === "Final January commitment"));
        return "Separate CAD and USD reports, January practice, and month-end Calendar commitments were verified [" + read.records.at(-1).reference + "].";
      },
    ]);
    assert.equal(month.partial, undefined, month.message);
    assert.equal(debug.at(-1).calendarCoverage.complete, true);
    assert.match(month.message, /USD: spending 300\.0000/);
    assert.match(month.message, /CAD: spending/);

  } finally {
    await db.assistantRequest.deleteMany({ where: { userId: actor.id, requestKey: { in: keys } } });
    await db.assistantConversation.delete({ where: { id: conversation.id } });
    await db.notepadNote.delete({ where: { id: foreign.id } });
    await db.event.deleteMany({ where: { id: { in: januaryEvents.map(({ id }) => id) } } });
    await seeded.cleanup();
    await fixture.cleanup();
    await db.$disconnect();
  }
});
