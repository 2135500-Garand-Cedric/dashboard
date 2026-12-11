import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma";
import type { Actor } from "@/lib/accounts/context.mjs";
import { runAsActor } from "@/lib/accounts/context.mjs";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import { AccessError, allowedFields, assertWriteAccess } from "@/lib/accounts/policy";
import { APP_TIME_ZONE } from "@/lib/app-time-zone";
import { runInTimeZone } from "@/lib/time-zone-context";
import { planToolName, type ProviderTool } from "@/lib/ai/provider";
import { noteInput } from "@/lib/work-management/note-input";
import { projectStageCommand } from "@/lib/work-management/project-server";
import { relationshipCommand } from "@/lib/work-management/relationships";
import { workId, workInteger, workText, type WorkCommand } from "@/lib/work-management/validation";
import { previewNewTaskDate, previewNewTaskSession } from "./calendar-proposals";
import { actionKinds, canUseAction, parseRegisteredAction, registeredActionFields } from "./action-tools";
import type { AssistantSourceLink, PlanOperation, PlanOperationView } from "./contracts";
import type { AssistantReadSource } from "./read-tools";
import { applyProposalAction, authorize, inspectDraft, referenceId, sameRevisions, type StoredProposalAction } from "./proposals";

type DB = Prisma.TransactionClient;
type Ref = { id: number; title: string; revision: number };
export type PlanAuthority = { actor: Actor; sources: readonly AssistantReadSource[]; accessStamp: string; gateVersion: number };
export type CheckedOperation = PlanOperation & {
  reviewed: PlanOperationView;
  snapshot: StoredProposalAction["revisions"] | null;
  stageProject?: Ref;
  graph?: { task?: Ref; other?: Ref };
};

const operationId = /^[a-z][a-z0-9-]{0,15}$/;
const relationshipTypes = ["parent", "child", "blocks", "blocked-by", "related"];
const custom = {
  "project-stage": { module: "projects", capability: "projects.update", fields: ["stageId", "name", "position", "active"] },
  "task-link": { module: "tasks", capability: "work.update", fields: ["relation", "other"] },
  "task-unlink": { module: "tasks", capability: "work.update", fields: ["relation", "other"] },
} as const;
type CustomAction = keyof typeof custom;

function isCustom(type: string): type is CustomAction {
  return Object.hasOwn(custom, type);
}

function operationFields(type: string): readonly string[] {
  return isCustom(type) ? custom[type].fields : Object.keys(registeredActionFields(type));
}

function canPlan(authority: PlanAuthority, type: string) {
  if (isCustom(type)) {
    const { module, capability } = custom[type];
    return authority.sources.includes(module) && actorCan("assistant.actions", authority.actor) &&
      actorCan(capability, authority.actor);
  }
  return type !== "notepad-create" && canUseAction(authority.actor, authority.sources, type);
}

export function actionPlanTool(authority: PlanAuthority): ProviderTool[] {
  const types = [...actionKinds(authority.actor, authority.sources), ...Object.keys(custom)]
    .filter((type) => canPlan(authority, type));
  if (!types.length) return [];
  const fields = {
    id: { type: "string" },
    type: { type: "string", enum: types },
    target: { type: ["string", "null"] },
    after: { type: "array", items: { type: "string" } },
    fields: { type: "array", items: {
      type: "object", additionalProperties: false, required: ["name", "value"],
      properties: { name: { type: "string" }, value: { type: ["string", "integer", "boolean", "null"] } },
    } },
  };
  return [{
    name: planToolName,
    description: `Draft 1–8 approved-together operations. New records have null target; existing targets use exact S references. Use @id for new projectReference, new stageId, and dependent task or stage targets. A task-session takes its task in target and starts at local start with durationMinutes or end. A task-deadline takes date or timed start. Omit unused fields. Do not send action inside fields. after adds ordering; @ references infer dependencies. Allowed fields by operation: ${types.map((type) => `${type}(${operationFields(type).join(",")})`).join(" ")}.`,
    parameters: {
      type: "object", additionalProperties: false, required: ["operations"],
      properties: { operations: { type: "array", minItems: 1, maxItems: 8, items: {
        type: "object", additionalProperties: false, required: Object.keys(fields), properties: fields,
      } } },
    },
  }];
}

function invalid(message: string): never {
  throw new AccessError(message, 400);
}

function temporary(value: unknown) {
  return typeof value === "string" && value.startsWith("@") ? value.slice(1) : undefined;
}

export function parsePlan(value: unknown): PlanOperation[] {
  const raw = allowedFields(value, ["operations"]).operations;
  if (!Array.isArray(raw) || !raw.length || raw.length > 8) invalid("Choose one to eight operations.");
  const operations = raw.map((item): PlanOperation => {
    const { id, type, target, after, fields } = allowedFields(item, ["id", "type", "target", "after", "fields"]);
    if (typeof id !== "string" || !operationId.test(id) || typeof type !== "string")
      invalid("Use registered actions with short operation IDs.");
    if (target != null && (typeof target !== "string" || !/^(?:S\d+|@[a-z][a-z0-9-]{0,15})$/.test(target)))
      invalid("Choose an exact target reference.");
    if (!Array.isArray(after) || after.length > 7 || after.some((key) => typeof key !== "string" || !operationId.test(key)))
      invalid("Choose valid dependency IDs.");
    if (!Array.isArray(fields) || fields.length > 16) invalid("Use up to 16 action fields.");
    const names = new Set<string>();
    const values = fields.map((entry) => {
      const field = allowedFields(entry, ["name", "value"]);
      if (typeof field.name !== "string" || !/^[a-z][A-Za-z0-9]{0,30}$/.test(field.name) || names.has(field.name))
        invalid("Use unique registered action field names.");
      names.add(field.name);
      const v = field.value;
      if (!(v === null || typeof v === "boolean" ||
          (typeof v === "string" && v.length <= 2400) || (typeof v === "number" && Number.isSafeInteger(v))))
        invalid("Use bounded scalar values for action fields.");
      return { name: field.name, value: v };
    });
    const refs = [temporary(target), ...values.filter(({ name }) =>
      ["projectReference", "stageId", "linkedTask", "other"].includes(name),
    ).map(({ value }) => temporary(value))].filter((key): key is string => key !== undefined);
    return { id, type, target: (target ?? null) as string | null, after: [...new Set([...after, ...refs])], fields: values };
  });
  const byId = new Map(operations.map((operation) => [operation.id, operation]));
  if (byId.size !== operations.length) invalid("Operation IDs must be unique.");
  const ordered: PlanOperation[] = [];
  const visiting = new Set<string>();
  const done = new Set<string>();
  function visit(operation: PlanOperation) {
    if (done.has(operation.id)) return;
    if (visiting.has(operation.id)) invalid("Dependencies must not contain a cycle.");
    visiting.add(operation.id);
    for (const name of operation.after) {
      const dependency = byId.get(name);
      if (!dependency) invalid("A dependency refers to a missing operation.");
      visit(dependency);
    }
    visiting.delete(operation.id);
    done.add(operation.id);
    ordered.push(operation);
  }
  operations.forEach(visit);
  return ordered;
}

function fieldsOf(operation: PlanOperation) {
  return Object.fromEntries(operation.fields.map(({ name, value }) => [name, value]));
}

function planLabel(operation: PlanOperation) {
  const values = fieldsOf(operation);
  return String(values.title ?? values.name ?? operation.type);
}

function assertTemporary(
  operation: PlanOperation,
  key: string | undefined,
  expect: string,
  operations: PlanOperation[],
) {
  if (!key) return;
  if (!operation.after.includes(key) || operations.find(({ id }) => id === key)?.type !== expect)
    invalid(`Operation ${operation.id} needs a ${expect} reference.`);
}

export async function ownedPlanRecord(db: DB, actor: Actor, path: "todos" | "projects", id: number): Promise<Ref> {
  const row = path === "todos"
    ? await db.todo.findFirst({ where: { id, userId: actor.id, archivedAt: null }, select: { id: true, title: true, revision: true } })
    : await db.workProject.findFirst({ where: { id, userId: actor.id, archivedAt: null, status: "ACTIVE" }, select: { id: true, name: true, revision: true } });
  if (!row) throw new AccessError("The target record is unavailable.", 409);
  return { ...row, title: "title" in row ? row.title : row.name };
}

async function checkCustom(db: DB, authority: PlanAuthority, operation: PlanOperation, sources: AssistantSourceLink[], operations: PlanOperation[]) {
  const { actor } = authority;
  const type = operation.type as CustomAction;
  const { capability } = custom[type];
  await assertWriteAccess(db, ["assistant.use", "assistant.actions", capability], actor);
  const target = temporary(operation.target);
  const projectAction = type === "project-stage";
  const where = projectAction ? "projects" : "todos";
  assertTemporary(operation, target, projectAction ? "project-create" : "task-create", operations);
  const root = target ? undefined : await ownedPlanRecord(db, actor, where, referenceId(operation.target, sources, where));
  const title = root?.title ?? planLabel(operations.find(({ id }) => id === target)!);
  if (projectAction) {
    const values = allowedFields(fieldsOf(operation), ["stageId", "name", "position", "active"]);
    const id = values.stageId == null ? undefined : workId(values.stageId);
    const name = values.name == null ? undefined : workText(values.name, "stage name", 120);
    if ((!id && !name) || (id && !root)) invalid("Choose a stage name or an owned existing stage.");
    if (values.position != null) workInteger(values.position, "stage order");
    if (values.active != null && typeof values.active !== "boolean") invalid("Choose true or false for an active stage.");
    const stage = id ? await db.workProjectStage.findFirst({ where: { id, projectId: root!.id } }) : null;
    if (id && !stage) invalid("Choose a stage in the selected project.");
    return {
      stageProject: root,
      preview: { title, before: stage ? { name: stage.name, position: stage.position, active: stage.active } : {},
        changes: Object.fromEntries(Object.entries(values).filter(([key, value]) => key !== "stageId" && value != null)) },
    };
  }
  const values = allowedFields(fieldsOf(operation), ["other", "relation"]);
  if (!relationshipTypes.includes(String(values.relation))) invalid("Choose a supported task relationship.");
  const other = temporary(values.other);
  assertTemporary(operation, other, "task-create", operations);
  if (type === "task-unlink" && (target || other)) invalid("Only existing task relationships can be removed.");
  const linked = other ? undefined : await ownedPlanRecord(db, actor, "todos", referenceId(values.other, sources, "todos"));
  if (root?.id === linked?.id && root || target && target === other) invalid("A task cannot be linked to itself.");
  return {
    graph: { task: root, other: linked },
    preview: { title, before: {}, changes: {
      operation: type === "task-link" ? "Add relationship" : "Remove relationship",
      relation: values.relation,
      other: linked?.title ?? planLabel(operations.find(({ id }) => id === other)!),
    } },
  };
}

export async function checkPlan(db: DB, authority: PlanAuthority, operations: PlanOperation[], sources: AssistantSourceLink[]): Promise<CheckedOperation[]> {
  const checked: CheckedOperation[] = [];
  const existing = new Set<string>();
  for (const operation of operations) {
    if (!canPlan(authority, operation.type)) throw new AccessError("This action is not enabled for the Assistant.", 403);
    const target = temporary(operation.target);
    const values = fieldsOf(operation);
    // Legacy drafts sometimes repeat a discriminator or the task-session
    // target. Strip only equivalent values and known unused legacy slots.
    if (values.action === operation.type) delete values.action;
    if (operation.type === "task-session") {
      if (values.linkedTask === operation.target) delete values.linkedTask;
      if (values.timingKind === "TIMED") delete values.timingKind;
    }
    const allowed = operationFields(operation.type);
    const legacy = registeredActionFields(operation.type, true);
    for (const field of Object.keys(legacy)) if (!allowed.includes(field) && values[field] === null) delete values[field];
    const unsupported = Object.keys(values).filter((key) => !allowed.includes(key));
    if (unsupported.length) invalid(`Operation ${operation.id} (${operation.type}) does not support ${unsupported.join(", ")}. Use ${allowed.join(", ")}.`);
    const project = temporary(values.projectReference);
    const linked = temporary(values.linkedTask);
    const stage = temporary(values.stageId);
    const normalized = { ...operation, fields: Object.entries(values).map(([name, value]) => ({ name, value })) };
    if (stage) {
      if (!["task-create", "task-update"].includes(operation.type)) invalid(`Operation ${operation.id} cannot reference a new stage.`);
      assertTemporary(operation, stage, "project-stage", operations);
      const stageOperation = operations.find(({ id }) => id === stage)!;
      const stageValues = fieldsOf(stageOperation);
      const sameProject = project ? values.projectReference === stageOperation.target :
        referenceId(values.projectReference, sources, "projects") === referenceId(stageOperation.target, sources, "projects");
      if (!sameProject || stageValues.stageId != null || stageValues.active === false)
        invalid(`Operation ${operation.id} needs a new active stage in its selected project.`);
      delete values.stageId;
    }
    let result: CheckedOperation;
    if (isCustom(operation.type)) {
      const { preview, ...snapshots } = await checkCustom(db, authority, operation, sources, operations);
      result = { ...normalized, ...snapshots, reviewed: { ...normalized, ...preview }, snapshot: null };
    } else {
      if (["task-update", "task-note"].includes(operation.type) && ["DONE", "CANCELLED"].includes(String(values.status)))
        invalid("Use an individual proposal to review task closure and its downstream effects.");
      assertTemporary(operation, project, "project-create", operations);
      assertTemporary(operation, linked, "task-create", operations);
      if (target && !["task-note", "task-checklist-add", "task-deadline", "task-followup", "task-session"].includes(operation.type))
        invalid("This action requires an existing target.");
      assertTemporary(operation, target, "task-create", operations);
      if (project && !["task-create", "task-update"].includes(operation.type)) invalid("Only tasks can be assigned to a new project.");
      if (project && values.stageId != null) invalid("Use the default stage for a newly created project.");
      if (linked && operation.type !== "event-create") invalid("Choose an ordinary event to link a newly created task.");
      if (values.projectReference != null && !authority.sources.includes("projects"))
        throw new AccessError("The Projects source is unavailable.", 403);
      if (values.linkedTask != null && !authority.sources.includes("tasks"))
        throw new AccessError("The Tasks source is unavailable.", 403);
      if (project) values.projectReference = "none";
      if (linked) delete values.linkedTask;
      const stub = target ? [{ reference: "S0", title: "New task", href: "/todos/1" }, ...sources] : sources;
      const draft = parseRegisteredAction(operation.type, target ? "S0" : operation.target, values, stub);
      const auth = await authorize(db, authority.actor, draft.kind);
      if (auth.accessStamp !== authority.accessStamp || auth.gateVersion !== authority.gateVersion)
        throw new AccessError("Assistant access changed.", 409);
      if (target) {
        const taskOperation = operations.find(({ id }) => id === target)!;
        const title = planLabel(taskOperation);
        let changes: Record<string, unknown> = draft.values;
        if (operation.type === "task-session") {
          changes = (await previewNewTaskSession(db, authority.actor, { ...draft, kind: "task-session" }, title)).after;
        } else if (operation.type === "task-note") {
          if (draft.values.status != null) invalid("Set a new task's status on its create action.");
          noteInput({ body: draft.values.body, taskRevision: 1 });
        } else if (operation.type === "task-deadline" || operation.type === "task-followup") {
          changes = (await previewNewTaskDate(db, authority.actor, { ...draft, kind: operation.type }, {
            title, status: String(fieldsOf(taskOperation).status ?? "NEW"),
          })).after;
        } else workText(draft.values.item, "checklist item", 200);
        result = { ...normalized, reviewed: { ...normalized, title, before: {}, changes }, snapshot: null };
      } else {
        const inspected = await inspectDraft(db, authority.actor, draft);
        const key = inspected.preview.target?.href;
        if (key && existing.has(key)) invalid("Combine edits to the same existing record into one operation.");
        if (key) existing.add(key);
        result = {
          ...normalized, snapshot: inspected.args.revisions,
          reviewed: {
            ...normalized, title: inspected.preview.target?.title ?? planLabel(operation), before: inspected.preview.before,
            changes: {
              ...inspected.preview.after,
              ...(project && { projectId: `New project: ${planLabel(operations.find(({ id }) => id === project)!)}` }),
              ...(stage && { stageId: planLabel(operations.find(({ id }) => id === stage)!) }),
              ...(linked && { linkedTask: `New task: ${planLabel(operations.find(({ id }) => id === linked)!)}` }),
            },
          },
        };
      }
    }
    checked.push(result);
  }
  return checked;
}

export function planCommandKey(id: string, key: string) {
  const digest = createHash("sha256").update(`assistant-plan:${id}:${key}`).digest("hex");
  return `${digest.slice(0, 8)}-${digest.slice(8, 12)}-4${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
}

export function comparePlan(current: CheckedOperation[], original: CheckedOperation[]) {
  const previous = new Map(original.map((item) => [item.id, item]));
  for (const item of current) {
    const saved = previous.get(item.id);
    if (!saved) invalid("The selected operation is unavailable.");
    if (item.snapshot && saved.snapshot) sameRevisions(saved.snapshot, item.snapshot);
    for (const [left, right] of [[saved.stageProject, item.stageProject],
      [saved.graph?.task, item.graph?.task], [saved.graph?.other, item.graph?.other]]) {
      if (left?.id !== right?.id || left?.revision !== right?.revision)
        throw new AccessError("A reviewed record changed. Draft a new plan.", 409);
    }
  }
}

export async function executePlan(db: DB, authority: PlanAuthority, id: string, operations: CheckedOperation[], sources: AssistantSourceLink[]) {
  const completed = new Map<string, string>();
  const stages = new Map<string, number>();
  const { actor } = authority;
  return runAsActor(actor, () => runInTimeZone(actor.timeZone || APP_TIME_ZONE, async () => {
    for (const operation of operations) {
      const refs = [...sources];
      function resolve<T extends string | number | boolean | null>(value: T): T {
        const key = temporary(value);
        if (!key) return value;
        const href = completed.get(key);
        if (!href) invalid("A dependency did not produce a saved record.");
        refs.push({ reference: String(value), href, title: key });
        return value;
      }
      const target = resolve(operation.target) as string | null;
      const fields = fieldsOf(operation);
      const command: WorkCommand = { requestKey: planCommandKey(id, operation.id), assistantProposalId: id, transaction: db };
      let href: string;
      if (operation.type === "project-stage") {
        const pid = referenceId(target, refs, "projects");
        const project = await ownedPlanRecord(db, actor, "projects", pid);
        const { stageId, ...values } = Object.fromEntries(Object.entries(fields).filter(([, value]) => value != null));
        await projectStageCommand(pid, { ...values, ...(stageId !== undefined && { id: stageId }) }, { ...command, revision: project.revision });
        if (stageId === undefined && typeof values.name === "string") {
          const stage = await db.workProjectStage.findFirstOrThrow({ where: { projectId: pid, name: { equals: values.name.trim(), mode: "insensitive" } } });
          stages.set(operation.id, stage.id);
        }
        href = `/projects/${pid}`;
      } else if (operation.type === "task-link" || operation.type === "task-unlink") {
        const taskId = referenceId(target, refs, "todos");
        const task = await ownedPlanRecord(db, actor, "todos", taskId);
        const otherId = referenceId(resolve(fields.other), refs, "todos");
        await relationshipCommand(taskId, { targetId: otherId, kind: fields.relation }, { ...command, revision: task.revision }, operation.type === "task-unlink");
        href = `/todos/${taskId}`;
      } else {
        if (fields.projectReference != null) fields.projectReference = resolve(fields.projectReference);
        if (fields.linkedTask != null) fields.linkedTask = resolve(fields.linkedTask);
        const stage = temporary(fields.stageId);
        if (stage) {
          const id = stages.get(stage);
          if (!id) invalid("The stage dependency did not create a saved stage.");
          fields.stageId = id;
        }
        const draft = parseRegisteredAction(operation.type, target, fields, refs);
        const reviewed = await inspectDraft(db, actor, draft);
        href = await applyProposalAction(db, actor, { id: command.requestKey, kind: draft.kind, planId: id }, reviewed.args);
      }
      completed.set(operation.id, href);
    }
    return [...completed].map(([operation, href]) => ({ operation, href }));
  }));
}
