import "server-only";
import { isModuleAction } from "./module-actions";
import { normalizeWallTime } from "./temporal";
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

const idPattern = "[a-z][a-z0-9-]{0,31}";
const operationId = new RegExp(`^${idPattern}$`);
const targetPattern = `^(?:S[1-9][0-9]*|@${idPattern})$`;
const maxOperations = 8;
const maxFields = 16;
const maxFieldText = 2400;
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

const requiredFields: Record<string, readonly string[]> = {
  "project-create": ["name"],
  "task-create": ["title"],
  "task-note": ["body"],
  "task-checklist-add": ["item"],
  "task-checklist-check": ["item"],
  "task-session": ["start"],
  "task-link": ["relation", "other"],
  "task-unlink": ["relation", "other"],
  "event-create": ["title", "start"],
};

function canPlan(authority: PlanAuthority, type: string) {
  if (isCustom(type)) {
    const { module, capability } = custom[type];
    return authority.sources.includes(module) && actorCan("assistant.actions", authority.actor) &&
      actorCan(capability, authority.actor);
  }
  return type !== "notepad-create" && !isModuleAction(type) && canUseAction(authority.actor, authority.sources, type);
}

export function actionPlanTool(authority: PlanAuthority): ProviderTool[] {
  const types = [...actionKinds(authority.actor, authority.sources), ...Object.keys(custom)]
    .filter((type) => canPlan(authority, type));
  if (!types.length) return [];
  const fields = {
    id: { type: "string", pattern: operationId.source },
    type: { type: "string", enum: types },
    target: { type: ["string", "null"], pattern: targetPattern },
    after: { type: "array", maxItems: maxOperations - 1, items: { type: "string", pattern: operationId.source } },
    fields: { type: "array", maxItems: maxFields, items: {
      type: "object", additionalProperties: false, required: ["name", "value"],
      properties: { name: { type: "string", enum: [...new Set(types.flatMap(operationFields))] }, value: { type: ["string", "integer", "boolean", "null"] } },
    } },
  };
  return [{
    name: planToolName,
    description: `Draft 1–8 actions for approval. Only task-create, project-create and event-create use null target. A task-session targets the linked task (S ref or @task-create), with no linkedTask field. @id references infer dependencies. stageId is an existing numeric ID or @stage-operation. For each new task due on a date, add task-deadline with target @task-id and date YYYY-MM-DD. Omit deadlineDate from task-create. Timed deadline/session uses start YYYY-MM-DDTHH:MM and IANA timeZone; sessions use end or durationMinutes. Clarify unspecified session times or durations. Matching offsets allowed; folds need earlier/later. Status: NEW/BACKLOG/WAITING/CANCELLED/TODO/IN_PROGRESS/DONE. Priority: URGENT/HIGH/NORMAL/LOW. Fields: ${types.map((type) => `${type}(${operationFields(type).join(",")})`).join(" ")}. Required: ${types.flatMap((type) => requiredFields[type] ? [`${type} ${requiredFields[type].join(",")}`] : []).join("; ")}.`,
    parameters: {
      type: "object", additionalProperties: false, required: ["operations"],
      properties: { operations: { type: "array", minItems: 1, maxItems: maxOperations, items: {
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
  if (!Array.isArray(raw) || !raw.length || raw.length > maxOperations) invalid("Choose one to eight operations.");
  const operations = raw.map((item): PlanOperation => {
    const { id, type, target, after, fields } = allowedFields(item, ["id", "type", "target", "after", "fields"]);
    if (typeof id !== "string" || !operationId.test(id) || typeof type !== "string")
      invalid("Use a registered action and an operation ID of 1–32 lowercase letters, digits or hyphens starting with a letter, such as create-task.");
    if (target != null && (typeof target !== "string" || !new RegExp(targetPattern).test(target)))
      invalid("Choose an exact target reference.");
    if (!Array.isArray(after) || after.length >= maxOperations || after.some((key) => typeof key !== "string" || !operationId.test(key)))
      invalid("Choose valid dependency IDs.");
    if (!Array.isArray(fields) || fields.length > maxFields) invalid("Use up to 16 action fields.");
    const names = new Set<string>();
    const values = fields.map((entry) => {
      const field = allowedFields(entry, ["name", "value"]);
      const literal = field.name;
      const unannotated = typeof literal === "string" && literal.endsWith("!") ? literal.slice(0, -1) : undefined;
      const name = unannotated && requiredFields[type]?.includes(unannotated) && operationFields(type).includes(unannotated) ? unannotated : literal;
      if (typeof name !== "string" || !/^[a-z][A-Za-z0-9]{0,30}$/.test(name))
        invalid(`Operation ${id} (${type}) has invalid field ${typeof literal === "string" ? JSON.stringify(literal.slice(0, 40)) : "(non-text)"}. Use an exact name from ${operationFields(type).join(", ")}.`);
      if (names.has(name)) invalid(`Operation ${id} has duplicate field ${name}. Provide it once.`);
      names.add(name);
      const v = field.value;
      if (!(v === null || typeof v === "boolean" ||
          (typeof v === "string" && v.length <= maxFieldText) || (typeof v === "number" && Number.isSafeInteger(v))))
        invalid("Use bounded scalar values for action fields.");
      return { name, value: v };
    });
    let resolvedTarget = (target ?? null) as string | null;
    if (type === "task-session") {
      const linkIndex = values.findIndex(({ name }) => name === "linkedTask");
      const link = values[linkIndex]?.value;
      if (link != null) {
        if (typeof link !== "string" || !new RegExp(targetPattern).test(link) || (resolvedTarget && resolvedTarget !== link))
          invalid(`Operation ${id} has an invalid or conflicting linkedTask. Use one exact task reference in target.`);
        resolvedTarget = link;
        values.splice(linkIndex, 1);
      }
      if (!resolvedTarget) invalid(`Operation ${id} requires the session’s task in target. Use an S task reference or @task-create operation ID.`);
    }
    const refs = [temporary(resolvedTarget), ...values.filter(({ name }) =>
      ["projectReference", "stageId", "linkedTask", "other"].includes(name),
    ).map(({ value }) => temporary(value))].filter((key): key is string => key !== undefined);
    return { id, type, target: resolvedTarget, after: [...new Set([...after, ...refs])], fields: values };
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

function normalizedFields(operation: PlanOperation) {
  const values = fieldsOf(operation);
  // Legacy drafts sometimes repeat a discriminator or the task-session
  // target. Strip only equivalent values and known unused legacy slots.
  if (values.action === operation.type) delete values.action;
  if (operation.type === "task-session") {
    if (values.linkedTask === operation.target) delete values.linkedTask;
    if (typeof values.timingKind === "string" && /^timed$/i.test(values.timingKind)) delete values.timingKind;
  }
  const allowed = operationFields(operation.type);
  const legacy = registeredActionFields(operation.type, true);
  for (const field of Object.keys(legacy)) if (!allowed.includes(field) && values[field] === null) delete values[field];
  return values;
}

export async function checkPlan(db: DB, authority: PlanAuthority, operations: PlanOperation[], sources: AssistantSourceLink[], postponeDays?: number): Promise<CheckedOperation[]> {
  const errors: string[] = [];
  if (postponeDays && operations.filter(({ type }) => type === "task-deadline").length > 1)
    invalid("Choose one deadline to postpone at a time.");
  for (const operation of operations) {
    if (!canPlan(authority, operation.type)) throw new AccessError("This action is not enabled for the Assistant.", 403);
    const values = normalizedFields(operation);
    const allowed = operationFields(operation.type);
    const unsupported = Object.keys(values).filter((field) => !allowed.includes(field));
    if (unsupported.length) {
      const deadline = operation.type === "task-create" && unsupported.includes("deadlineDate")
        ? ` Put deadlineDate in a separate task-deadline operation as date, with target @${operation.id}.` : "";
      errors.push(`Operation ${operation.id} (${operation.type}) does not support ${unsupported.join(", ")}.${deadline} Use ${allowed.join(", ")}.`);
    }
    for (const field of requiredFields[operation.type] ?? []) {
      if (values[field] == null) errors.push(`Operation ${operation.id} requires ${field}.`);
    }
    if ((operation.type === "task-deadline" || operation.type === "task-followup") && (values.date == null) === (values.start == null))
      errors.push(`Operation ${operation.id}: choose date (YYYY-MM-DD) or timed start (YYYY-MM-DDTHH:MM).`);
    const zone = typeof values.timeZone === "string" ? values.timeZone : authority.actor.timeZone || APP_TIME_ZONE;
    for (const field of ["start", "end"]) {
      const value = values[field];
      if (typeof value !== "string" || !value.includes("T")) continue;
      try {
        normalizeWallTime(value, zone, values[field === "start" ? "startOccurrence" : "endOccurrence"]);
      } catch (error) {
        errors.push(`Operation ${operation.id}, ${field}: ${error instanceof AccessError ? error.message : "Choose a valid IANA time zone."}`);
      }
    }
  }
  if (errors.length) invalid(errors.slice(0, 5).join(" "));
  const checked: CheckedOperation[] = [];
  const existing = new Set<string>();
  for (const operation of operations) {
    const target = temporary(operation.target);
    const values = normalizedFields(operation);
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
      if (typeof values.stageId === "string" && !stage)
        invalid(`Operation ${operation.id}: stageId takes an existing numeric stage ID or @ followed by this project's stage-creation operation ID, for example @create-stage. Keep the requested stage operation and reference it by ID.`);
      if (project && values.stageId != null)
        invalid(`Operation ${operation.id}: a new project needs a stage created in this plan. Reference its project-stage operation, for example @create-stage, or omit stageId only if no stage was requested.`);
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
        const inspected = await inspectDraft(db, authority.actor, draft, true, postponeDays);
        if (operation.type === "task-deadline" && postponeDays) {
          // Store the absolute reviewed wall time. Rechecking or approving
          // the proposal must never apply the relative offset a second time.
          normalized.fields = Object.entries(inspected.args.values)
            .filter(([, value]) => value != null).map(([name, value]) => ({ name, value }));
        }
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

export function omittedPlanRequirements(message: string, operations: PlanOperation[], rejected: PlanOperation[]) {
  const explicitStages = [...message.matchAll(/\bstage (?:called|named)\s+(?:"([^"]+)"|'([^']+)'|“([^”]+)”|([\p{L}\p{N}][\p{L}\p{N} _-]*?)(?=[.,;!?]|$))/giu)]
    .map((match) => (match[1] ?? match[2] ?? match[3] ?? match[4]).trim()).slice(0, maxOperations);
  const expected = new Set(explicitStages.map((name) => name.toLowerCase()));
  const stageName = (operation: PlanOperation) => {
    const { name, stageId } = fieldsOf(operation);
    return operation.type === "project-stage" && stageId == null && typeof name === "string" ? name.trim().toLowerCase() : undefined;
  };
  const missing: string[] = [];
  for (const name of explicitStages) {
    const stage = operations.find((operation) => stageName(operation) === name.toLowerCase());
    if (!stage) {
      missing.push(`create the requested stage “${name}”`);
      continue;
    }
    if (!/\bin (?:that|the(?: new| requested)?) stage\b/i.test(message)) continue;
    const priorStage = rejected.find((operation) => stageName(operation) === name.toLowerCase());
    const priorTasks = rejected.filter((operation) => {
      const fields = fieldsOf(operation);
      return operation.type === "task-create" && (fields.stageId === `@${priorStage?.id}` ||
        (typeof fields.stageId === "string" && expected.has(fields.stageId.trim().toLowerCase())));
    });
    const tasks = operations.filter(({ type }) => type === "task-create");
    const assigned = (operation: PlanOperation) => fieldsOf(operation).stageId === `@${stage.id}`;
    if (priorTasks.length ? priorTasks.some((task) => !tasks.some((replacement) =>
      fieldsOf(replacement).title === fieldsOf(task).title && assigned(replacement))) : !tasks.some(assigned))
      missing.push(`assign the requested task to “${name}”`);
  }
  if (/\b(?:due|deadlines?)\b/i.test(message)) {
    for (const operation of rejected) {
      const { title, deadlineDate } = fieldsOf(operation);
      if (operation.type !== "task-create" || typeof title !== "string" || typeof deadlineDate !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(deadlineDate)) continue;
      const task = operations.find((candidate) => candidate.type === "task-create" && fieldsOf(candidate).title === title);
      if (!task || !operations.some(({ type, target }) => type === "task-deadline" && target === `@${task.id}`))
        missing.push(`set the requested deadline for “${title.replace(/[\[\]\r\n]/g, " ")}”`);
    }
  }
  return missing;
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
