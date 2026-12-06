import "server-only";
import type { Prisma } from "@/generated/prisma";
import type { Actor } from "@/lib/accounts/context.mjs";
import type { Capability } from "@/lib/accounts/capabilities";
import { actorCan } from "@/lib/accounts/module-access.mjs";

type DB = Prisma.TransactionClient;
type Scalar = string | number | boolean | Date | null;
export type Where = Record<string, unknown>;
export type Field = {
  kind: "id" | "number" | "text" | "date" | "instant" | "boolean" | "enum";
  values?: readonly string[];
  nullable?: boolean;
  selectOnly?: boolean;
  group?: boolean;
};
type Archive = "active" | "archived" | "all";
export type RecordRow = Record<string, Scalar>;
type MetricColumns = Partial<Record<"_sum" | "_avg" | "_min" | "_max", Record<string, true>>>;
type Order = Record<string, "asc" | "desc" | Record<string, "asc" | "desc">>[];
type Reader = {
  count(args: { where: Where }): Promise<number>;
  findMany(args: { where: Where; select: Record<string, true>; orderBy: Order; skip: number; take: number }): Promise<RecordRow[]>;
  aggregate(args: { where: Where } & MetricColumns): Promise<Record<string, RecordRow>>;
  groupBy(args: { where: Where; by: string[]; orderBy: Order; skip: number; take: number; _count: true } & MetricColumns): Promise<GroupRow[]>;
};
export type GroupRow = Record<string, Scalar | RecordRow> & { _count: number };

type Relation = {
  target: EntityName;
  scope(id: number, actor: Actor): Where;
};
export type Entity = {
  name: EntityName;
  source: "tasks" | "projects" | "calendar";
  capability: Capability;
  description: string;
  titleField: string;
  href: string;
  fields: Readonly<Record<string, Field>>;
  defaults: readonly string[];
  maxRows: number;
  archive: boolean;
  relations: Readonly<Record<string, Relation>>;
  scope(actor: Actor, archive: Archive): Where;
  reader(db: DB): Reader;
};
export type EntityName = "tasks" | "projects" | "events";

const id = { kind: "id" } as const;
const text = { kind: "text" } as const;
const excerpt = { kind: "text", selectOnly: true, nullable: true } as const;
const date = { kind: "date", nullable: true } as const;
const instant = { kind: "instant" } as const;
function choice(values: readonly string[], nullable = false): Field {
  return { kind: "enum", group: true, values, nullable };
}

function archivedFilter(view: Archive) {
  return view === "all" ? {} : { archivedAt: view === "active" ? null : { not: null } };
}

// Prisma generates a distinct delegate signature for each model. This boundary
// is used only after the registry and query parser have validated all keys.
function readDelegate(delegate: DB["todo" | "workProject" | "event"]) {
  return delegate as unknown as Reader;
}

const taskFields = {
  id, title: text, description: excerpt,
  status: choice(["NEW", "BACKLOG", "WAITING", "CANCELLED", "TODO", "IN_PROGRESS", "DONE"]),
  priorityLevel: choice(["URGENT", "HIGH", "NORMAL", "LOW"], true),
  kind: choice(["TASK", "ISSUE", "REQUEST", "IMPROVEMENT", "MAINTENANCE"], true),
  projectId: { ...id, group: true, nullable: true },
  stageId: { ...id, group: true, nullable: true },
  deadlineDate: date, deadlineAt: { ...instant, nullable: true },
  completedAt: { ...instant, nullable: true }, createdAt: instant, updatedAt: instant,
  archivedAt: { ...instant, nullable: true },
} satisfies Partial<Record<Prisma.TodoScalarFieldEnum, Field>>;
const projectFields = {
  id, name: text, objective: excerpt, summary: excerpt,
  status: choice(["ACTIVE", "COMPLETED", "CANCELLED"]),
  startDate: date, targetDate: date, completedAt: { ...instant, nullable: true },
  archivedAt: { ...instant, nullable: true }, createdAt: instant, updatedAt: instant,
} satisfies Partial<Record<Prisma.WorkProjectScalarFieldEnum, Field>>;
const eventFields = {
  id, title: text, description: excerpt,
  kind: choice(["ORDINARY", "INFORMATIONAL", "WORK_SESSION"]),
  type: { ...text, nullable: true, group: true },
  allDayStart: date, allDayEnd: date, date: { ...instant, nullable: true }, endDate: { ...instant, nullable: true },
  completed: { kind: "boolean", group: true },
  reminderMinutes: { kind: "number", nullable: true },
  createdAt: instant, updatedAt: instant,
} satisfies Partial<Record<Prisma.EventScalarFieldEnum, Field>>;

export const entities: Record<EntityName, Entity> = {
  tasks: {
    name: "tasks", source: "tasks", capability: "work.read",
    description: "Saved tasks including stored recurring occurrences.",
    titleField: "title", href: "/todos", archive: true, maxRows: 20,
    fields: taskFields,
    defaults: ["status", "priorityLevel", "projectId", "deadlineDate", "deadlineAt"],
    scope: (actor, view) => ({ userId: actor.id, ...archivedFilter(view) }),
    reader: (db) => readDelegate(db.todo),
    relations: {
      project: { target: "projects", scope: (value) => ({ tasks: { some: { id: value } } }) },
      events: { target: "events", scope: (value) => ({
        OR: [{ linkedTodoId: value }, { taskLinks: { some: { todoId: value } } }],
      }) },
      prerequisites: { target: "tasks", scope: (value) => ({ blocking: { some: { dependentId: value } } }) },
      parent: { target: "tasks", scope: (value) => ({ children: { some: { id: value } } }) },
      children: { target: "tasks", scope: (value) => ({ parentId: value }) },
    },
  },
  projects: {
    name: "projects", source: "projects", capability: "projects.read",
    description: "Saved work projects.", titleField: "name", href: "/projects", archive: true, maxRows: 20,
    fields: projectFields,
    defaults: ["status", "startDate", "targetDate"],
    scope: (actor, view) => ({ userId: actor.id, ...archivedFilter(view) }),
    reader: (db) => readDelegate(db.workProject),
    relations: { tasks: { target: "tasks", scope: (value) => ({ projectId: value }) } },
  },
  events: {
    name: "events", source: "calendar", capability: "calendar.read",
    description: "Saved Calendar events including materialized occurrences. All-day end dates are exclusive.",
    titleField: "title", href: "/events", archive: false, maxRows: 20,
    fields: eventFields,
    defaults: ["kind", "date", "endDate", "allDayStart", "allDayEnd", "completed"],
    scope: (actor) => ({
      userId: actor.id,
      ...(actorCan("work.read", actor) ? {} : { kind: { not: "WORK_SESSION" } }),
      conversions: { none: { active: true, mode: "PLACEHOLDER" } },
    }),
    reader: (db) => readDelegate(db.event),
    relations: { tasks: { target: "tasks", scope: (value, actor) => ({
      OR: [
        { calendarLinks: { some: { eventId: value } } },
        { events: { some: { id: value, userId: actor.id } } },
      ],
    }) } },
  },
};

export function getEntity(value: unknown) {
  return typeof value === "string" && Object.hasOwn(entities, value)
    ? entities[value as EntityName]
    : undefined;
}
