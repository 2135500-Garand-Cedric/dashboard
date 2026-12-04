import "server-only";
import type { Prisma } from "@/generated/prisma";
import type { ProviderTool, ProviderToolCall } from "@/lib/ai/provider";
import { runAsActor, type Actor } from "@/lib/accounts/context.mjs";
import type { Capability } from "@/lib/accounts/capabilities";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import {
  AccessError,
  allowedFields,
  assertWriteAccess,
} from "@/lib/accounts/policy";
import { APP_TIME_ZONE } from "@/lib/app-time-zone";
import { prisma } from "@/lib/prisma";
import { runInTimeZone } from "@/lib/time-zone-context";
import {
  calendarFeed,
  calendarLayers,
} from "@/lib/work-management/calendar-server";
import { WorkValidationError } from "@/lib/work-management/validation";
import {
  calendarDate,
  dayStart,
  nextCalendarDate,
} from "@/lib/work-management/dates";
import { localParts } from "@/lib/work-management/date-format";
import { assertPilot, readPolicy } from "./ledger";

export type AssistantReadSource = "tasks" | "projects" | "calendar" | "notepad" | "knowledge";

const resultLimit = 5;
const calendarPageSize = 8;
const titleLimit = 180;
const searchLimit = 120;
const maxId = 2_147_483_647;
const idField = { type: ["integer", "null"], minimum: 1, maximum: maxId };
const dateField = {
  type: ["string", "null"],
  description: "Calendar date in YYYY-MM-DD format.",
};
const lookupFields = {
  id: idField,
  query: { type: ["string", "null"], maxLength: searchLimit },
};
const descriptionPageSize = 1600;

function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
): ProviderTool {
  return {
    name,
    description,
    parameters: {
      type: "object",
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  };
}

const registry = {
  find_tasks: {
    source: "tasks",
    capability: "work.read",
    definition: tool(
      "find_tasks",
      "Look up a non-archived task by ID or title. Ask if ambiguous. For a unique task, select description, people, checklist, or summary (dates and status). Use no offset unless continuing a partial description.",
      {
        ...lookupFields,
        detail: {
          type: ["string", "null"],
          enum: [null, "summary", "description", "people", "checklist"],
        },
        descriptionOffset: { type: ["integer", "null"], minimum: 0, maximum: 50000 },
      },
    ),
  },
  find_projects: {
    source: "projects",
    capability: "projects.read",
    definition: tool(
      "find_projects",
      "Look up a non-archived project by ID or name. A unique match includes its objective, summary, dates, activity type, and active stages. Set the unused field to null and ask when results are ambiguous.",
      lookupFields,
    ),
  },
  find_calendar_events: {
    source: "calendar",
    capability: "calendar.read",
    definition: tool(
      "find_calendar_events",
      "Read Calendar items by inclusive local date range (up to 14 days), or look up a saved Event or Work Session by ID. A null layer searches all kinds, including sessions, task deadlines, follow-ups, project milestones and targets, holidays, and birthdays. Pass both dates for a range. Set unused fields to null. Start at page 1.",
      {
        id: idField,
        from: dateField,
        through: dateField,
        layer: { type: ["string", "null"], enum: [...calendarLayers, null] },
        page: { type: ["integer", "null"], minimum: 1, maximum: 313 },
      },
    ),
  },
} satisfies Record<
  string,
  {
    source: AssistantReadSource;
    capability: Capability;
    definition: ProviderTool;
  }
>;

type ToolName = keyof typeof registry;

export type AssistantReadAuthority = {
  actor: Actor;
  accessStamp: string;
  gateVersion: number;
  enabledSources: readonly AssistantReadSource[];
};

type SourceRecord = {
  id: number;
  title: string;
  href: string;
  status: string;
  kind?: string;
  dueDate?: string | null;
  dueLocal?: string | null;
  dueAt?: string | null;
  description?: string | null;
  nextDescriptionOffset?: number;
  activeFollowUp?: { date: string | null; local: string | null } | null;
  requester?: { id: number; name: string } | null;
  affectedPeople?: { id: number; name: string }[];
  checklist?: { id: number; title: string; done: boolean }[];
  checklistHasMore?: boolean;
  targetDate?: string | null;
  objective?: string | null;
  summary?: string | null;
  activityType?: string | null;
  projectTextTruncated?: boolean;
  stages?: { id: number; name: string }[];
  startDate?: string | null;
  allDayStart?: string | null;
  allDayEndExclusive?: string | null;
  startLocal?: string | null;
  endLocal?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  recurring?: boolean;
};

export type AssistantReadResult =
  | {
      status: "ok";
      timeZone: string;
      records: SourceRecord[];
      hasMore: boolean;
      nextPage?: number;
    }
  | { status: "invalid" | "unavailable" };

export function assistantReadTools(
  actor: Actor,
  sources: readonly AssistantReadSource[],
) {
  if (!actorCan("assistant.use", actor)) return [];
  return Object.values(registry)
    .filter(
      ({ source, capability }) =>
        sources.includes(source) && actorCan(capability, actor),
    )
    .map(({ definition }) => definition);
}

export function prepareAssistantReadTools(
  actor: Actor,
  enabledSources: readonly AssistantReadSource[],
) {
  return prisma.$transaction(async (db) => {
    const accessStamp = await assertWriteAccess(db, "assistant.use", actor);
    if (actor.accessStamp !== accessStamp)
      throw new AccessError(
        "Your access changed. Reload the page before continuing.",
      );
    const policy = await readPolicy(db);
    assertPilot(policy);
    if (policy.paused)
      throw new AccessError("The owner paused Assistant generation.", 503);
    const authority: AssistantReadAuthority = {
      actor,
      accessStamp,
      gateVersion: policy.gateVersion,
      enabledSources: [...enabledSources],
    };
    return { authority, tools: assistantReadTools(actor, enabledSources) };
  });
}

function recordId(value: unknown) {
  if (value === null) return null;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > maxId
  )
    throw new AccessError("Choose an integer record ID.", 400);
  return value;
}

function lookup(value: unknown) {
  const input = allowedFields(value, ["id", "query"]);
  const id = recordId(input.id);
  if (id !== null && input.query === null) return { id };
  if (
    id === null &&
    typeof input.query === "string" &&
    input.query.trim().length >= 2 &&
    input.query.length <= searchLimit
  )
    return {
      contains: input.query.trim().replace(/[\\%_]/g, "\\$&"),
      mode: "insensitive" as const,
    };
  throw new AccessError("Provide either a record ID or a search term.", 400);
}

function calendarLookup(value: unknown, timeZone: string) {
  const input = allowedFields(value, [
    "id",
    "from",
    "through",
    "layer",
    "page",
  ]);
  const id = recordId(input.id);
  if (
    id !== null &&
    input.from === null &&
    input.through === null &&
    input.layer == null &&
    input.page == null
  )
    return { id };
  if (id !== null)
    throw new AccessError("Provide either an event ID or a date range.", 400);
  let from: string, endDate: string;
  try {
    from = calendarDate(input.from);
    endDate = nextCalendarDate(calendarDate(input.through));
  } catch {
    throw new AccessError("Provide valid calendar dates.", 400);
  }
  const days = (Date.parse(endDate) - Date.parse(from)) / 86400000;
  if (!Number.isFinite(days) || days < 1 || days > 14)
    throw new AccessError(
      "Choose an inclusive date range of up to 14 days.",
      400,
    );
  const page = input.page ?? 1;
  if (
    typeof page !== "number" ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > 313
  )
    throw new AccessError("Choose a valid Calendar page.", 400);
  const layer = input.layer;
  if (
    layer != null &&
    (typeof layer !== "string" || !calendarLayers.includes(layer))
  )
    throw new AccessError("Choose a valid Calendar layer.", 400);
  const params = new URLSearchParams({
    start: dayStart(from, timeZone).toISOString(),
    end: dayStart(endDate, timeZone).toISOString(),
    history: "true",
  });
  if (layer) params.set("layers", layer);
  return { params, page };
}

async function recordsFor(
  db: Prisma.TransactionClient,
  name: Exclude<ToolName, "find_calendar_events">,
  args: unknown,
  actor: Actor,
  timeZone: string,
): Promise<SourceRecord[]> {
  const userId = actor.id;
  const local = (instant: Date | null) =>
    instant ? localParts(instant, timeZone) : null;
  if (name === "find_tasks") {
    const { id, query, detail, descriptionOffset } = allowedFields(args, [
      "id", "query", "detail", "descriptionOffset",
    ]);
    const selector = lookup({ id, query });
    if (detail != null && (typeof detail !== "string" || !["summary", "description", "people", "checklist"].includes(detail)))
      throw new AccessError("Choose a supported task detail.", 400);
    const offset = descriptionOffset ?? 0;
    if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0 || offset > 50000)
      throw new AccessError("Choose a valid description offset.", 400);
    const includeDescription = detail === "description";
    const canReadPeople = detail === "people" && actorCan("people.read", actor);
    const includeChecklist = detail === "checklist";
    const rows = await db.todo.findMany({
      where: {
        userId,
        archivedAt: null,
        ...("id" in selector ? { id: selector.id } : { title: selector }),
      },
      select: {
        id: true,
        title: true,
        description: includeDescription,
        status: true,
        deadlineDate: true,
        deadlineAt: true,
        recurrenceId: true,
        followUps: {
          where: { status: "ACTIVE" },
          take: 1,
          select: { date: true, at: true },
        },
        requester: canReadPeople
          ? { select: { id: true, name: true, userId: true } }
          : false,
        affectedPeople: {
          where: { contact: { userId }, ...(canReadPeople ? {} : { contactId: 0 }) },
          orderBy: { contactId: "asc" },
          take: 30,
          select: { contact: { select: { id: true, name: true } } },
        },
        subtasks: includeChecklist ? {
          orderBy: { id: "asc" },
          take: 17,
          select: { id: true, title: true, done: true },
        } : false,
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: resultLimit + 1,
    });
    return rows.map((row) => ({
      id: row.id,
      title: row.title.slice(0, titleLimit),
      href: `/todos/${row.id}`,
      status: row.status,
      dueDate: row.deadlineDate,
      dueLocal: local(row.deadlineAt),
      dueAt: row.deadlineAt?.toISOString() ?? null,
      recurring: row.recurrenceId !== null,
      ...(rows.length === 1
        ? {
            ...(includeDescription
              ? {
                  description: row.description?.slice(offset, offset + descriptionPageSize) ?? null,
                  ...((row.description?.length ?? 0) > offset + descriptionPageSize
                    ? { nextDescriptionOffset: offset + descriptionPageSize }
                    : {}),
                }
              : {}),
            activeFollowUp: row.followUps[0]
              ? { date: row.followUps[0].date, local: local(row.followUps[0].at) }
              : null,
            ...(canReadPeople
              ? {
                  requester: row.requester?.userId === userId
                    ? { id: row.requester.id, name: row.requester.name }
                    : null,
                  affectedPeople: row.affectedPeople.map(({ contact }) => contact),
                }
              : {}),
            ...(includeChecklist
              ? {
                  checklist: row.subtasks.slice(0, 16).map((item) => ({
                    ...item,
                    title: item.title.slice(0, titleLimit),
                  })),
                  checklistHasMore: row.subtasks.length > 16,
                }
              : {}),
          }
        : {}),
    }));
  }
  const selector = lookup(args);
  const rows = await db.workProject.findMany({
    where: {
      userId,
      archivedAt: null,
      ...("id" in selector ? { id: selector.id } : { name: selector }),
    },
    select: {
      id: true,
      name: true,
      objective: true,
      summary: true,
      activityType: { select: { name: true } },
      status: true,
      startDate: true,
      targetDate: true,
      stages: {
        where: { active: true },
        orderBy: [{ position: "asc" }, { id: "asc" }],
        take: 10,
        select: { id: true, name: true },
      },
    },
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: resultLimit + 1,
  });
  return rows.map((row) => ({
    id: row.id,
    title: row.name.slice(0, titleLimit),
    href: `/projects/${row.id}`,
    status: row.status,
    startDate: row.startDate,
    targetDate: row.targetDate,
    ...(rows.length === 1
      ? {
          objective: row.objective?.slice(0, 1200) ?? null,
          summary: row.summary?.slice(0, 1200) ?? null,
          activityType: row.activityType?.name ?? null,
          projectTextTruncated: (row.objective?.length ?? 0) > 1200 ||
            (row.summary?.length ?? 0) > 1200,
        }
      : {}),
    stages: row.stages.map((stage) => ({
      id: stage.id,
      name: stage.name.slice(0, titleLimit),
    })),
  }));
}

async function calendarRecords(
  db: Prisma.TransactionClient,
  actor: Actor,
  args: unknown,
  timeZone: string,
): Promise<AssistantReadResult> {
  const lookup = calendarLookup(args, timeZone);
  const params = lookup.params;
  if (params) {
    const offset = (lookup.page - 1) * calendarPageSize;
    const { items } = await runAsActor(actor, () =>
      runInTimeZone(timeZone, () => calendarFeed(params, db)),
    );
    const ordered = items
      .map((item) => ({
        item,
        start: item.allDay
          ? item.start
          : localParts(new Date(item.start), timeZone),
      }))
      .sort(
        (a, b) =>
          a.start.localeCompare(b.start) || a.item.id.localeCompare(b.item.id),
      );
    const records = ordered
      .slice(offset, offset + calendarPageSize)
      .map(({ item, start }) => ({
        id: Number(item.id.split(":")[1]),
        title: (item.extendedProps.plainTitle ?? item.title).slice(
          0,
          titleLimit,
        ),
        href: item.extendedProps.href,
        kind: item.extendedProps.kind ?? item.extendedProps.layer,
        status: item.extendedProps.completed ? "completed" : "scheduled",
        recurring: item.extendedProps.recurring,
        ...(item.allDay
          ? { allDayStart: start, allDayEndExclusive: item.end }
          : {
              startLocal: start,
              endLocal: item.end
                ? localParts(new Date(item.end), timeZone)
                : undefined,
            }),
      }));
    const hasMore = ordered.length > offset + records.length;
    return {
      status: "ok",
      timeZone,
      records,
      hasMore,
      ...(hasMore ? { nextPage: lookup.page + 1 } : {}),
    };
  }
  const row = await db.event.findFirst({
    where: {
      id: lookup.id,
      userId: actor.id,
      ...(!actorCan("work.read", actor)
        ? { kind: { not: "WORK_SESSION" } }
        : {}),
      conversions: { none: { active: true, mode: "PLACEHOLDER" } },
    },
    select: {
      id: true,
      title: true,
      kind: true,
      date: true,
      endDate: true,
      allDayStart: true,
      allDayEnd: true,
      completed: true,
      recurrenceId: true,
    },
  });
  return {
    status: "ok",
    timeZone,
    hasMore: false,
    records: row
      ? [
          {
            id: row.id,
            title: row.title.slice(0, titleLimit),
            href: `/events/${row.id}`,
            status: row.completed ? "completed" : "scheduled",
            kind: row.kind,
            allDayStart: row.allDayStart,
            allDayEndExclusive: row.allDayEnd,
            startLocal: row.date ? localParts(row.date, timeZone) : null,
            endLocal: row.endDate ? localParts(row.endDate, timeZone) : null,
            recurring: row.recurrenceId !== null,
          },
        ]
      : [],
  };
}

export async function executeAssistantReadTool(
  authority: AssistantReadAuthority,
  call: ProviderToolCall,
): Promise<AssistantReadResult> {
  if (!Object.hasOwn(registry, call.name)) return { status: "unavailable" };
  const name = call.name as ToolName;
  const { source, capability } = registry[name];
  const { actor, accessStamp, enabledSources, gateVersion } = authority;
  if (!enabledSources.includes(source) || !actorCan(capability, actor))
    return { status: "unavailable" };
  try {
    return await prisma.$transaction(async (db) => {
      const stamp = await assertWriteAccess(
        db,
        ["assistant.use", capability],
        actor,
      );
      if (stamp !== accessStamp) return { status: "unavailable" };
      const policy = await db.assistantPolicy.findUnique({
        where: { id: 1 },
        select: { pilotEnabled: true, paused: true, gateVersion: true },
      });
      if (
        !policy?.pilotEnabled ||
        policy.paused ||
        policy.gateVersion !== gateVersion
      )
        return { status: "unavailable" };
      const timeZone = actor.timeZone || APP_TIME_ZONE;
      if (name === "find_calendar_events")
        return calendarRecords(db, actor, call.arguments, timeZone);
      const records = await recordsFor(
        db,
        name,
        call.arguments,
        actor,
        timeZone,
      );
      return {
        status: "ok",
        timeZone,
        records: records.slice(0, resultLimit),
        hasMore: records.length > resultLimit,
      };
    });
  } catch (error) {
    if (error instanceof WorkValidationError) return { status: "invalid" };
    if (error instanceof AccessError)
      return { status: error.status === 400 ? "invalid" : "unavailable" };
    throw error;
  }
}
