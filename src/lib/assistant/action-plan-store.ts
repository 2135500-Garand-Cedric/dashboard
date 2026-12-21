import "server-only";
import type { AssistantActionPlan, Prisma } from "@/generated/prisma";
import type { Actor } from "@/lib/accounts/context.mjs";
import { runAsActor } from "@/lib/accounts/context.mjs";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import { AccessError, allowedFields, assertWriteAccess } from "@/lib/accounts/policy";
import { prisma } from "@/lib/prisma";
import { APP_TIME_ZONE } from "@/lib/app-time-zone";
import { runInTimeZone } from "@/lib/time-zone-context";
import { deleteTodo, patchTodo } from "@/lib/work-management/server";
import { WorkValidationError } from "@/lib/work-management/validation";
import { checkPlan, comparePlan, executePlan, ownedPlanRecord, parsePlan, planCommandKey, type CheckedOperation, type PlanAuthority } from "./action-plan";
import { findConversation } from "./conversations";
import { assistantKey } from "./keys";
import { assertPilot, isAssistantOwner, lockPolicy, readPolicy } from "./ledger";
import type { ActionPlanView, AssistantSourceLink, ApprovalMode, PlanOperation } from "./contracts";
import type { AssistantReadSource } from "./read-tools";
import { referenceId } from "./proposals";

type DB = Prisma.TransactionClient;
type SavedSources = { modules: AssistantReadSource[]; refs: AssistantSourceLink[]; omissions?: string[] };
type Undo = { kind: "create" | "priority"; id: number; revision: number; priority?: string | null };
type Outcomes = { applied: ActionPlanView["outcomes"]; undo?: Undo };
type Row = AssistantActionPlan & { request: { requestKey: string; liveCancelAt?: Date | null } };
const access = ["assistant.use", "assistant.actions"] as const;
const pendingMs = 15 * 60_000;
const rowRelations = { request: { select: { requestKey: true, liveCancelAt: true } } } as const;

const json = (value: unknown): Prisma.InputJsonValue => JSON.parse(JSON.stringify(value));

function asAccessError(error: unknown): never {
  if (error instanceof WorkValidationError) throw new AccessError(error.message, error.status);
  throw error;
}

function rawOperations(row: AssistantActionPlan) {
  return row.operations as unknown as CheckedOperation[];
}

function view(row: Row, modules?: readonly AssistantReadSource[]): ActionPlanView {
  const results = row.outcomes as unknown as Outcomes | null;
  const saved = row.sources as unknown as SavedSources;
  const omissions = saved.omissions;
  const visible = !modules || saved.modules.every((source) => modules.includes(source));
  return {
    id: row.id, requestKey: row.request.requestKey, version: row.version,
    status: row.status === "PENDING" && row.expiresAt <= new Date() ? "EXPIRED" : row.status,
    operations: visible ? rawOperations(row).map(({ reviewed }) => reviewed) : [],
    ...(visible && omissions?.length && { omissions }),
    outcomes: visible ? results?.applied ?? [] : [], failure: visible ? row.failure : null, automatic: row.automatic,
    createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(),
    settledAt: row.settledAt?.toISOString() ?? null,
    canUndo: visible && row.status === "APPLIED" && !!results?.undo && !row.undoneAt,
    undoneAt: row.undoneAt?.toISOString() ?? null,
  };
}

export async function prepareActionPlan(authority: PlanAuthority, value: unknown, refs: AssistantSourceLink[], postponeDays?: number) {
  const operations = parsePlan(value);
  try {
    return await prisma.$transaction(async (db) => {
      const stamp = await assertWriteAccess(db, access, authority.actor);
      const policy = await readPolicy(db);
      assertPilot(policy);
      if (policy.paused || stamp !== authority.accessStamp || policy.gateVersion !== authority.gateVersion)
        throw new AccessError("Assistant access changed.", 409);
      const saved = refs.filter(({ readOnly }) => !readOnly);
      const checked = await checkPlan(db, authority, operations, saved, postponeDays);
      const sources: SavedSources = { modules: [...authority.sources], refs: saved };
      return { operations: checked, sources };
    });
  } catch (error) {
    return asAccessError(error);
  }
}
export type PreparedActionPlan = Awaited<ReturnType<typeof prepareActionPlan>>;

export async function storeActionPlan(db: DB, authority: PlanAuthority, requestId: string, plan: PreparedActionPlan) {
  await db.assistantActionPlan.create({
    data: {
      userId: authority.actor.id, requestId, operations: json(plan.operations), sources: json(plan.sources),
      accessStamp: authority.accessStamp, gateVersion: authority.gateVersion,
      expiresAt: new Date(Date.now() + pendingMs),
    },
  });
}

export function selectedOperations(operations: CheckedOperation[], selection: unknown) {
  if (selection === undefined) return operations;
  if (!Array.isArray(selection) || !selection.length || selection.length > operations.length ||
      selection.some((key) => typeof key !== "string") || new Set(selection).size !== selection.length)
    throw new AccessError("Select at least one operation.", 400);
  const requested = new Set(selection);
  const chosen = operations.filter(({ id }) => requested.has(id));
  if (chosen.length !== requested.size || chosen.some(({ after }) => after.some((key) => !requested.has(key))))
    throw new AccessError("Select each dependency before approving its dependent operation.", 400);
  return chosen;
}

function valuesOf(operation: PlanOperation) {
  return Object.fromEntries(operation.fields.filter(({ value }) => value != null).map(({ name, value }) => [name, value]));
}

export function exactTaskAction(message: string) {
  const text = message.trim();
  const create = /^Create task: ([^\r\n]+)$/i.exec(text);
  if (create) return { type: "task-create", title: create[1].trim() } as const;
  const update = /^Set TASK-0*(\d+) priority to (URGENT|HIGH|NORMAL|LOW)$/i.exec(text);
  if (update) return { type: "task-update", id: Number(update[1]), priority: update[2].toUpperCase() } as const;
}

export function approvalForText(mode: ApprovalMode, message: string, operations: PlanOperation[], refs: AssistantSourceLink[]) {
  if (mode === "STRICT" || operations.length !== 1) return false;
  const [operation] = operations;
  const values = valuesOf(operation);
  const exact = exactTaskAction(message);
  if (!exact || exact.type !== operation.type || Object.keys(values).length !== 1) return false;
  if (exact.type === "task-create") return operation.target === null && exact.title === values.title;
  if (mode !== "ADVANCED" || exact.priority !== values.priorityLevel) return false;
  try {
    return referenceId(operation.target, refs, "todos") === exact.id;
  } catch {
    return false;
  }
}

async function lockPlan(db: DB, actor: Actor, id: string) {
  await db.$queryRaw`SELECT id FROM "AssistantActionPlan" WHERE id = ${id}::uuid AND "userId" = ${actor.id} FOR UPDATE`;
  const row = await db.assistantActionPlan.findUnique({ where: { id, userId: actor.id }, include: rowRelations });
  if (!row) throw new AccessError("Action plan not found.", 404);
  return row;
}

async function workLock(db: DB, actor: Actor) {
  await db.$executeRaw`SELECT pg_advisory_xact_lock(62019, ${actor.id}::integer)`;
}

async function undoFor(
  db: DB, actor: Actor, operations: CheckedOperation[], outcomes: ActionPlanView["outcomes"],
): Promise<Undo | undefined> {
  if (operations.length !== 1) return;
  const [operation] = operations;
  const id = Number(/^\/todos\/(\d+)$/.exec(outcomes[0]?.href ?? "")?.[1]);
  if (!id || Object.keys(valuesOf(operation)).length !== 1) return;
  if (operation.type === "task-create" && typeof valuesOf(operation).title === "string" && actorCan("work.delete", actor)) {
    const record = await ownedPlanRecord(db, actor, "todos", id);
    return { kind: "create", id, revision: record.revision };
  }
  if (operation.type === "task-update" && typeof valuesOf(operation).priorityLevel === "string") {
    const record = await ownedPlanRecord(db, actor, "todos", id);
    const priority = operation.reviewed.before.priorityLevel;
    if (typeof priority === "string") return { kind: "priority", id, revision: record.revision, priority };
  }
}

async function undoPlan(db: DB, actor: Actor, plan: Row, modules: readonly AssistantReadSource[]) {
  const result = plan.outcomes as unknown as Outcomes | null;
  const undo = result?.undo;
  if (!undo || plan.status !== "APPLIED") throw new AccessError("Undo is unavailable for this plan.", 409);
  await assertWriteAccess(db, undo.kind === "create" ? "work.delete" : "work.update", actor);
  await workLock(db, actor);
  const task = await ownedPlanRecord(db, actor, "todos", undo.id);
  if (task.revision !== undo.revision)
    throw new AccessError("The saved task changed. Undo is unavailable.", 409);
  await runAsActor(actor, () => runInTimeZone(actor.timeZone || APP_TIME_ZONE, async () => {
    const command = { transaction: db, revision: undo.revision, requestKey: planCommandKey(plan.id, "undo"), assistantProposalId: plan.id };
    if (undo.kind === "create") {
      const untouched = await db.todo.count({ where: {
        id: undo.id, userId: actor.id, projectId: null, recurrenceId: null,
        events: { none: {} }, calendarLinks: { none: {} }, occasionLinks: { none: {} },
        subtasks: { none: {} }, affectedPeople: { none: {} },
      } });
      if (!untouched) throw new AccessError("The task has linked records. Undo is unavailable.", 409);
      await deleteTodo(undo.id, command);
    } else {
      await patchTodo(undo.id, { priorityLevel: undo.priority }, command);
    }
  }));
  return view(await db.assistantActionPlan.update({
    where: { id: plan.id }, data: { undoneAt: new Date() }, include: rowRelations,
  }), modules);
}

export function listActionPlans(actor: Actor, key?: string | null, modules?: readonly AssistantReadSource[]) {
  return prisma.$transaction(async (db) => {
    const stamp = await assertWriteAccess(db, access, actor);
    const conversation = key ? await findConversation(db, actor.id, key === "legacy" ? undefined : assistantKey(key)) : null;
    const rows = await db.assistantActionPlan.findMany({
      where: { userId: actor.id, accessStamp: stamp,
        ...(key && { request: { conversationId: conversation?.id ?? null } }),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 30, include: rowRelations,
    });
    return { plans: rows.filter((row) => !modules || (row.sources as unknown as SavedSources).modules.every((source) => modules.includes(source))).map((row) => view(row)) };
  });
}

export async function changeActionPlan(
  actor: Actor, key: unknown, input: unknown, modules: readonly AssistantReadSource[],
  automatic?: { message: string; signal: AbortSignal },
) {
  const id = assistantKey(key);
  const args = allowedFields(input, ["action", "version", "selected", "operations"]);
  if (!["approve", "edit", "reject", "undo"].includes(String(args.action)) ||
      typeof args.version !== "number" || !Number.isSafeInteger(args.version) ||
      (args.action !== "approve" && args.selected !== undefined) ||
      (args.action !== "edit" && args.operations !== undefined))
    throw new AccessError("Send the reviewed plan version and action.", 400);
  let applying = false;
  try {
    return await prisma.$transaction(async (db) => {
      const stamp = await assertWriteAccess(db, access, actor);
      const policy = await lockPolicy(db);
      const row = await lockPlan(db, actor, id);
      if (row.accessStamp !== stamp || row.version !== args.version)
        throw new AccessError("Review the current plan version and permissions.", 409);
      if (args.action === "undo") {
        if (row.undoneAt) return view(row, modules);
        assertPilot(policy);
        if (policy.paused || !modules.includes("tasks"))
          throw new AccessError("Task actions are unavailable. Undo was not applied.", 409);
        return undoPlan(db, actor, row, modules);
      }
      const sources = row.sources as unknown as SavedSources;
      if (row.status !== "PENDING") return view(row, modules);
      if (row.expiresAt <= new Date()) return view(row, modules);
      if (args.action === "reject") {
        return view(await db.assistantActionPlan.update({
          where: { id }, data: { status: "REJECTED", settledAt: new Date() }, include: rowRelations,
        }), modules);
      }
      assertPilot(policy);
      if (policy.paused || row.gateVersion !== policy.gateVersion)
        throw new AccessError("Assistant access changed. Request a new plan.", 409);

      const authority = { actor, sources: sources.modules.filter((name) => modules.includes(name)), accessStamp: stamp, gateVersion: policy.gateVersion };
      const original = rawOperations(row);
      if (automatic && (
        automatic.signal.aborted || row.request.liveCancelAt || sources.omissions?.length || !isAssistantOwner(actor) ||
        !actorCan("work.delete", actor) ||
        !approvalForText(policy.approvalMode as ApprovalMode, automatic.message, original, sources.refs) ||
        (original[0]?.type === "task-update" && typeof original[0].reviewed.before.priorityLevel !== "string")
      )) return view(row, modules);

      await workLock(db, actor);
      if (row.expiresAt <= new Date() || automatic?.signal.aborted) return view(row, modules);
      if (args.action === "edit") {
        const edits = parsePlan({ operations: args.operations });
        const byId = new Map(original.map((operation) => [operation.id, operation]));
        if (edits.length !== original.length || edits.some((edit) =>
          edit.type !== byId.get(edit.id)?.type || edit.target !== byId.get(edit.id)?.target))
          throw new AccessError("This edit must keep the reviewed operation types and targets.", 400);
        comparePlan(await checkPlan(db, authority, original, sources.refs), original);
        const checked = await checkPlan(db, authority, edits, sources.refs);
        return view(await db.assistantActionPlan.update({
          where: { id }, data: { version: { increment: 1 }, operations: json(checked) }, include: rowRelations,
        }), modules);
      }
      const selected = selectedOperations(original, args.selected);
      applying = true;
      const checked = await checkPlan(db, authority, selected, sources.refs);
      comparePlan(checked, original);
      if (row.expiresAt <= new Date() || automatic?.signal.aborted) return view(row, modules);
      const applied = await executePlan(db, authority, id, checked, sources.refs);
      const undo = await undoFor(db, actor, original.length === 1 ? original : [], applied);
      return view(await db.assistantActionPlan.update({
        where: { id }, include: rowRelations,
        data: { status: "APPLIED", settledAt: new Date(), automatic: !!automatic, outcomes: json({ applied, undo }) },
      }), modules);
    }, { timeout: 15000, maxWait: 10000 });
  } catch (error) {
    if (!applying || !(error instanceof AccessError || error instanceof WorkValidationError))
      return asAccessError(error);
    return prisma.$transaction(async (db) => {
      const stamp = await assertWriteAccess(db, access, actor);
      const row = await lockPlan(db, actor, id);
      if (row.accessStamp !== stamp) throw new AccessError("Assistant access changed.", 409);
      if (row.status !== "PENDING" || row.version !== args.version) return view(row, modules);
      return view(await db.assistantActionPlan.update({
        where: { id }, include: rowRelations,
        data: { status: "FAILED", settledAt: new Date(), failure: error.message.slice(0, 300) },
      }), modules);
    });
  }
}

export async function attemptAutomaticPlan(authority: PlanAuthority, requestId: string, message: string, signal: AbortSignal) {
  if (signal.aborted || !exactTaskAction(message)) return;
  try {
    const row = await prisma.assistantActionPlan.findUnique({
      where: { userId_requestId: { userId: authority.actor.id, requestId } },
      select: { id: true, version: true, status: true },
    });
    if (row?.status === "PENDING") {
      const plan = await changeActionPlan(authority.actor, row.id, {
        action: "approve", version: row.version,
      }, authority.sources, { message, signal });
      return plan.status === "APPLIED" && plan.automatic;
    }
  } catch {
    console.error("Assistant: could not confirm automatic plan execution.");
  }
}
