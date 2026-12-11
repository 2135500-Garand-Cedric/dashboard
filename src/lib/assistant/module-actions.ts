import "server-only";
import { createHash } from "node:crypto";
import { AccessError, allowedFields } from "@/lib/accounts/policy";
import { inspectTransactionInDb, saveTransactionInDb } from "@/lib/finance/transaction-server";
import { transactionInput } from "@/lib/finance/transactions";
import { FinanceValidationError } from "@/lib/finance/validation";
import { categoryKind } from "@/lib/japanese/category-kind";
import { validateReadings, VocabularyReadingError } from "@/lib/japanese/readings";
import { createVocabularyInDb, lockVocabularyChanges, updateVocabularyInDb } from "@/lib/japanese/vocabulary-write";
import { noteText } from "@/lib/notepad/input";
import { editNote } from "@/lib/notepad/server";
import { noteTitle } from "./content-query";
import type { AssistantProposalValues, AssistantSourceLink } from "./contracts";
import { choice, integer, term, type ModuleDB } from "./module-query";
import type { ProposalDraft, StoredProposalAction } from "./proposals";

const moduleKinds = ["finance-expense", "finance-update", "japanese-add", "japanese-meaning", "notepad-edit"] as const;
type ModuleKind = typeof moduleKinds[number];
type ModuleDraft = ProposalDraft & { kind: ModuleKind };
type ActionPreview = {
  values: AssistantProposalValues;
  moduleRevision: string;
  target: { href: string; title: string } | null;
  before: AssistantProposalValues;
  after: AssistantProposalValues;
};
const previewKey = "00000000-0000-4000-8000-000000000000";

export function isModuleAction(kind: unknown): kind is ModuleKind {
  return moduleKinds.some((value) => value === kind);
}

export function moduleTarget(kind: ModuleKind, reference: unknown, sources: AssistantSourceLink[]) {
  const pattern = kind === "finance-update" ? /^\/finance\/transactions\/(\d+)$/
    : kind === "japanese-meaning" ? /^\/japanese\/vocabulary\/(\d+)$/ : /^\/notepad\?note=(\d+)$/;
  const source = sources.find((row) => row.reference === reference && !row.readOnly);
  const match = pattern.exec(source?.href ?? "");
  if (!match) throw new AccessError("Look up the exact current record by ID to prepare this change.", 400);
  return integer(Number(match[1]), "record ID")!;
}

function revision(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function required(value: unknown, label: string, limit = 180) {
  const text = term(value, label, limit);
  if (!text) throw new AccessError(`Enter ${label}.`, 400);
  return text.normalize("NFC");
}

function financeError(error: unknown): never {
  if (error instanceof FinanceValidationError) throw new AccessError(error.message, error.status);
  if (error instanceof VocabularyReadingError) throw new AccessError(error.message, 400);
  if (error && typeof error === "object" && "code" in error && error.code === "P2002")
    throw new AccessError("A matching saved record already exists. Review that record.", 409);
  throw error;
}

export async function lockModuleAction(db: ModuleDB, userId: number, kind: ModuleKind, id: number | null) {
  if (kind === "notepad-edit") await db.$executeRaw`SELECT pg_advisory_xact_lock(94742, ${userId}::integer)`;
  if (kind === "finance-update" && id !== null)
    await db.$queryRaw`SELECT id FROM "FinancialTransaction" WHERE id = ${id} AND "userId" = ${userId} FOR UPDATE`;
  if (kind === "japanese-add" || kind === "japanese-meaning") {
    await lockVocabularyChanges(db, userId);
    if (id !== null) await db.$queryRaw`SELECT id FROM "Vocabulary" WHERE id = ${id} AND "userId" = ${userId} FOR UPDATE`;
  }
}

async function financeInput(db: ModuleDB, userId: number, draft: ModuleDraft, requestKey = previewKey) {
  const update = draft.kind === "finance-update";
  const fields = allowedFields(draft.values, update ? ["description", "categoryId"] :
    ["date", "description", "amount", "currency", "accountId", "categoryId", "counterparty"]);
  if (!update && draft.targetId != null) throw new AccessError("Creating an expense does not accept an existing target.", 400);
  const row = update ? await db.financialTransaction.findFirst({
    where: { id: draft.targetId ?? 0, userId, account: { userId }, source: "MANUAL", transferId: null, type: { in: ["EXPENSE", "INCOME"] } },
  }) : null;
  if (update && !row) throw new AccessError("Choose an editable manual expense or income transaction.", 404);
  const input = row ? transactionInput({
    accountId: row.accountId, categoryId: row.categoryId, date: row.occurredOn.toISOString().slice(0, 10),
    amount: row.amount.abs().toFixed(4), currency: row.currency, description: row.description,
    type: row.type, counterparty: row.counterparty, notes: row.notes,
    ...fields, expectedUpdatedAt: row.updatedAt.toISOString(),
  }, true) : transactionInput({ ...fields, type: "EXPENSE", requestKey });
  if (row && input.description === row.description && input.categoryId === row.categoryId)
    throw new AccessError("Change the transaction description or category.", 400);
  return input;
}

async function inspectFinance(db: ModuleDB, userId: number, draft: ModuleDraft): Promise<ActionPreview> {
  const input = await financeInput(db, userId, draft);
  const { current } = await inspectTransactionInDb(db, input, draft.targetId ?? undefined);
  const [account, category] = await Promise.all([
    db.financialAccount.findFirstOrThrow({ where: { id: input.accountId, userId }, select: { name: true, active: true } }),
    input.categoryId === null ? null : db.financeCategory.findFirst({ where: { id: input.categoryId, userId }, select: { name: true, active: true } }),
  ]);
  const reimbursement = current ? [
    current.reimbursementPlans.length ? `${current.reimbursementPlans.length} tracking plans` : null,
    current.reimbursementsReceived.length ? `Received ${current.reimbursementsReceived.reduce((sum, row) => sum.plus(row.amount), current.amount.mul(0)).toFixed(4)}` : null,
    current.reimbursementsPaid.length ? `Allocated ${current.reimbursementsPaid.reduce((sum, row) => sum.plus(row.amount), current.amount.mul(0)).toFixed(4)}` : null,
  ].filter(Boolean).join(", ") || null : null;
  const previewFields = { amount: input.amount, currency: input.currency, account: account.name, date: input.date,
    transactionType: input.type, reimbursement };
  const before = current ? { ...previewFields, description: current.description, category: current.category?.name ?? null } : {};
  const after = { ...previewFields, description: input.description, category: category?.name ?? null };
  const values: AssistantProposalValues = current ? {
    ...(Object.hasOwn(draft.values, "description") ? { description: input.description } : {}),
    ...(Object.hasOwn(draft.values, "categoryId") ? { categoryId: input.categoryId } : {}),
  } : {
    date: input.date, description: input.description, amount: input.amount, currency: input.currency,
    accountId: input.accountId, categoryId: input.categoryId, ...(input.counterparty ? { counterparty: input.counterparty } : {}),
  };
  return {
    values, moduleRevision: revision([current?.updatedAt.toISOString(), before, after, account, category]),
    target: current ? { href: `/finance/transactions/${current.id}`, title: current.description } : null,
    before, after: { ...after, ...(input.counterparty && !current ? { counterparty: input.counterparty } : {}) },
  };
}

function noteChange(body: string, change: string, mode: string) {
  return noteText(mode === "append" ? `${body}\n\n${change}` : change);
}

async function inspectNote(db: ModuleDB, userId: number, draft: ModuleDraft): Promise<ActionPreview> {
  const input = allowedFields(draft.values, ["mode", "body"]);
  const mode = choice(input.mode, "edit mode", ["append", "replace"]);
  if (!mode) throw new AccessError("Choose whether to append or replace the note.", 400);
  const text = noteText(input.body);
  const note = await db.notepadNote.findFirst({ where: { userId, id: draft.targetId ?? 0, deletedAt: null } });
  if (!note) throw new AccessError("The current note is unavailable.", 404);
  const result = noteChange(note.body, text, mode);
  if (result === note.body) throw new AccessError("The proposed change matches the current note.", 400);
  return {
    values: { mode, body: text },
    moduleRevision: String(note.version),
    target: { href: `/notepad?note=${note.id}`, title: noteTitle(note.body) },
    before: { body: mode === "replace" ? note.body.slice(0, 420) : note.body.slice(-420), length: note.body.length },
    after: { mode, body: text, length: result.length },
  };
}

async function inspectVocabulary(db: ModuleDB, userId: number, draft: ModuleDraft): Promise<ActionPreview> {
  if (draft.kind === "japanese-add") {
    const fields = allowedFields(draft.values, ["english", "japanese", "hiragana", "categoryId"]);
    if (draft.targetId !== null) throw new AccessError("Adding vocabulary does not accept an existing target.", 400);
    const english = required(fields.english, "saved meaning");
    const japanese = required(fields.japanese, "Japanese spelling", 120);
    const hiragana = required(fields.hiragana, "reading", 120);
    if (!/^[\p{Script=Hiragana}\p{Script=Katakana}ー・\s]+$/u.test(hiragana))
      throw new AccessError("Enter a kana reading.", 400);
    const categoryId = integer(fields.categoryId, "vocabulary category ID");
    const category = await db.category.findFirst({ where: { id: categoryId ?? 0, userId }, select: { name: true, kind: true } });
    if (!category || !categoryId) throw new AccessError("Choose one of your saved vocabulary categories.", 400);
    if (categoryKind(category) === "VERB") throw new AccessError("Use the Japanese vocabulary editor to add a verb with its conjugation type.", 400);
    validateReadings(undefined, hiragana, categoryKind(category) === "KANJI");
    const duplicate = await db.vocabulary.findFirst({
      where: { userId, OR: [{ japanese }, { english: { equals: english, mode: "insensitive" }, OR: [{ hiragana }, { readings: { has: hiragana } }] }] },
      select: { id: true },
    });
    if (duplicate) throw new AccessError("This spelling or meaning and reading already match a saved entry. Look up possible matches before editing.", 409);
    return { values: { english, japanese, hiragana, categoryId }, moduleRevision: revision(category),
      target: null, before: {}, after: { english, japanese, hiragana, category: category.name } };
  }
  const fields = allowedFields(draft.values, ["english"]);
  const english = required(fields.english, "saved meaning");
  const row = await db.vocabulary.findFirst({
    where: { userId, id: draft.targetId ?? 0 }, select: { id: true, english: true, japanese: true, hiragana: true, readings: true,
      categoryId: true, starred: true, verbType: true, category: { select: { name: true, kind: true } } },
  });
  if (!row) throw new AccessError("The current vocabulary entry is unavailable.", 404);
  if (row.english === english) throw new AccessError("The proposed meaning matches the saved meaning.", 400);
  const duplicate = await db.vocabulary.findFirst({
    where: { userId, id: { not: row.id }, english: { equals: english, mode: "insensitive" }, hiragana: row.hiragana }, select: { id: true },
  });
  if (duplicate) throw new AccessError("Another vocabulary entry already has that meaning and reading.", 409);
  const context = { japanese: row.japanese, hiragana: row.hiragana, category: row.category?.name ?? null };
  return { values: { english }, moduleRevision: revision(row),
    target: { href: `/japanese/vocabulary/${row.id}`, title: row.japanese ?? row.hiragana },
    before: { ...context, english: row.english }, after: { ...context, english } };
}

export async function inspectModuleAction(db: ModuleDB, userId: number, draft: ModuleDraft) {
  try {
    const { values, moduleRevision, target, before, after } = draft.kind.startsWith("finance-")
      ? await inspectFinance(db, userId, draft)
      : draft.kind === "notepad-edit" ? await inspectNote(db, userId, draft) : await inspectVocabulary(db, userId, draft);
    return {
      args: { targetId: draft.targetId, values, revisions: { task: null, project: null, module: moduleRevision } },
      preview: { target, before, after },
    };
  } catch (error) {
    financeError(error);
  }
}

export async function applyModuleAction(db: ModuleDB, userId: number, kind: ModuleKind, id: string, args: StoredProposalAction) {
  const { values, targetId } = args;
  try {
    if (kind === "notepad-edit") {
      const note = await db.notepadNote.findFirstOrThrow({ where: { userId, id: targetId!, deletedAt: null } });
      await editNote(userId, note.id, { body: noteChange(note.body, String(values.body), String(values.mode)), version: Number(args.revisions.module) },
        { transaction: db, proposalId: id });
      return `/notepad?note=${note.id}`;
    }
    if (kind === "japanese-add" || kind === "japanese-meaning") {
      const row = kind === "japanese-add" ? await createVocabularyInDb(db, {
        english: String(values.english), japanese: String(values.japanese), hiragana: String(values.hiragana), categoryId: Number(values.categoryId),
      }) : await updateVocabularyInDb(db, targetId!, { english: String(values.english) }, { meaningOnly: true });
      return `/japanese/vocabulary/${row.id}`;
    }
    const input = await financeInput(db, userId, { kind, targetId, values }, id);
    const { transaction } = await saveTransactionInDb(db, input, targetId ?? undefined);
    return `/finance/transactions/${transaction.id}`;
  } catch (error) {
    financeError(error);
  }
}
