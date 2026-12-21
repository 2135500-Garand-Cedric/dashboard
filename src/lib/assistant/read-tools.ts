import "server-only";
import { deadlineState } from "@/lib/work-management/planning-rules";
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
import { localParts, localToday } from "@/lib/work-management/date-format";
import { assertPilot, readPolicy } from "./ledger";

export type AssistantReadSource = "tasks" | "projects" | "calendar" | "notepad" | "knowledge" | "finance" | "japanese" | "files";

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
const searchLabel = { type: ["string", "null"], maxLength: searchLimit };
const lookupFields = {
  id: idField,
  query: searchLabel,
  activityType: searchLabel,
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

export const maxCalendarLookupPage = 313;
const calendarWindowDays = 14;
export const maxCalendarLookupDays = 31;

const registry = {
  find_tasks: {
    source: "tasks",
    capability: "work.read",
    definition: tool(
      "find_tasks",
      "Find by ID, title or activityType. For edits, use summary with a confirmed ID or unique title. Ask if ambiguous or proposalTarget:false. Details: dates/status (summary), description, people, checklist. Offset only to continue descriptions.",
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
      "Find projects by ID, name, or activity type. Use activityType to narrow a name search. Set unused fields to null. Ask if ambiguous.",
      lookupFields,
    ),
  },
  find_calendar_events: {
    source: "calendar",
    capability: "calendar.read",
    definition: tool(
      "find_calendar_events",
      `Find Calendar items using title keywords, activityType, or both dates for a range of up to ${maxCalendarLookupDays} days. Search terms can narrow a date range. A null layer includes every kind in date searches. Use id alone for a saved event. Set unused fields to null.`,
      {
        id: idField,
        query: searchLabel,
        activityType: searchLabel,
        from: dateField,
        through: dateField,
        layer: { type: ["string", "null"], enum: [...calendarLayers, null] },
        page: { type: ["integer", "null"], minimum: 1, maximum: maxCalendarLookupPage },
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

export function isAssistantReadTool(name: string): name is ToolName {
  return Object.hasOwn(registry, name);
}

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
  priorityLevel?: string | null;
  deadline?: ReturnType<typeof deadlineState>;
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
      totalCount?: number;
      nextPage?: number;
      dateRange?: { from: string; through: string; windows: number; unfiltered: boolean; page: number };
    }
  | { status: "invalid" | "unavailable" };

// Resolve an explicit named month or a pair of dates independently of the model.
export function requestedCalendarRange(message: string) {
  if (!/\b(?:calendar|agenda|commitments)\b/i.test(message)) return;
  const dates = [...message.matchAll(/\b\d{4}-\d\d-\d\d\b/g)].map(([date]) => date);
  if (dates.length === 2) {
    try {
      const [from, through] = dates.map(calendarDate);
      const days = (Date.parse(through) - Date.parse(from)) / 86400000 + 1;
      if (days > 0 && days <= maxCalendarLookupDays) return { from, through };
    } catch {
      return;
    }
  }
  const months = "January February March April May June July August September October November December".split(" ");
  const matches = [...message.matchAll(new RegExp("\\b(" + months.join("|") + ") (20\\d\\d)\\b", "gi"))];
  if (matches.length !== 1) return;
  const [, name, year] = matches[0];
  const month = months.findIndex((label) => label.toLowerCase() === name.toLowerCase()) + 1;
  return {
    from: year + "-" + String(month).padStart(2, "0") + "-01",
    through: new Date(Date.UTC(Number(year), month, 0)).toISOString().slice(0, 10),
  };
}

export type CalendarPageProof = {
  from: string; through: string; page: number; total: number; hasMore: boolean; keys: string[];
};

export function coversCalendarRange(range: { from: string; through: string }, observations: CalendarPageProof[]) {
  const groups = new Map<string, Map<number, CalendarPageProof>>();
  for (const observation of observations) {
    const key = observation.from + "/" + observation.through;
    const pages = groups.get(key) ?? new Map<number, CalendarPageProof>();
    pages.set(observation.page, observation);
    groups.set(key, pages);
  }
  const intervals: CalendarPageProof[] = [];
  for (const pages of groups.values()) {
    const first = pages.get(1);
    if (!first) continue;
    const keys = new Set<string>();
    for (let page = 1; pages.has(page); page++) {
      const next = pages.get(page)!;
      if (first.total !== next.total || next.keys.some((key) => keys.has(key))) break;
      for (const key of next.keys) keys.add(key);
      if (!next.hasMore) {
        if (keys.size === first.total) intervals.push(first);
        break;
      }
    }
  }
  let day = range.from;
  for (const interval of intervals.sort((a, b) => a.from.localeCompare(b.from))) {
    if (interval.from > day) break;
    if (interval.through >= day) day = nextCalendarDate(interval.through);
    if (day > range.through) return true;
  }
  return false;
}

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

function searchLabelValue(value: unknown): string | undefined {
  if (value == null) return;
  if (typeof value !== "string" || value.length > searchLimit || value.trim().length < 2)
    throw new AccessError("Enter a search term or activity type name.", 400);
  return value.trim();
}

function titleContains(value: string) {
  return { contains: value.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const };
}

function activityName(value: string) {
  return { equals: value, mode: "insensitive" as const };
}

function lookup(value: unknown) {
  const input = allowedFields(value, ["id", "query", "activityType"]);
  const id = recordId(input.id);
  const query = searchLabelValue(input.query);
  const activityType = searchLabelValue(input.activityType);
  if (id !== null && query === undefined && activityType === undefined) return { id };
  if (id === null && (query || activityType)) return { query, activityType };
  throw new AccessError("Provide a record ID, search term, or activity type.", 400);
}

function upcomingWindow(timeZone: string) {
  const from = localToday(new Date(), timeZone);
  const through = new Date(Date.parse(from) + 30 * 86400000).toISOString().slice(0, 10);
  return {
    dates: { gte: from, lt: through },
    times: { gte: dayStart(from, timeZone), lt: dayStart(through, timeZone) },
  };
}

async function preferUpcoming<T>(search: (upcoming: boolean) => Promise<T[]>, byId: boolean) {
  if (!byId) {
    const upcoming = await search(true);
    if (upcoming.length) return upcoming;
  }
  return search(false);
}

function calendarLookup(value: unknown, timeZone: string) {
  const input = allowedFields(value, [
    "id",
    "query",
    "activityType",
    "from",
    "through",
    "layer",
    "page",
  ]);
  const id = recordId(input.id);
  const query = searchLabelValue(input.query);
  const activityType = searchLabelValue(input.activityType);
  const terms = [...new Set(query?.match(/[\p{L}\p{N}]+/gu) ?? [])];
  const activityTerms = activityType?.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (
    (query && !terms.some((term) => term.length >= 2)) ||
    (activityType && !activityTerms.some((term) => term.length >= 2))
  )
    throw new AccessError("Enter searchable title keywords or an activity type.", 400);
  const search = { terms, activityType, activityTerms, id: id ?? undefined };
  if (
    id !== null &&
    !query && !activityType &&
    input.from === null &&
    input.through === null &&
    input.layer == null &&
    input.page == null
  )
    return { ...search, params: undefined, page: 1 };
  if (id !== null)
    throw new AccessError("Use an event ID without search filters.", 400);
  if ((query || activityType) && input.from == null && input.through == null) {
    if (input.layer != null || (input.page != null && input.page !== 1))
      throw new AccessError("A Calendar layer or page requires a date range.", 400);
    return { ...search, params: undefined, page: 1 };
  }
  let from: string, endDate: string;
  try {
    from = calendarDate(input.from);
    endDate = nextCalendarDate(calendarDate(input.through));
  } catch {
    throw new AccessError("Provide valid calendar dates.", 400);
  }
  const days = (Date.parse(endDate) - Date.parse(from)) / 86400000;
  if (!Number.isFinite(days) || days < 1 || days > maxCalendarLookupDays)
    throw new AccessError(
      `Choose an inclusive date range of up to ${maxCalendarLookupDays} days.`,
      400,
    );
  const page = input.page ?? 1;
  if (
    typeof page !== "number" ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > maxCalendarLookupPage
  )
    throw new AccessError(`Use an integer from 1 to ${maxCalendarLookupPage} for Calendar page, or null for 1.`, 400);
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
  return { params, page, ...search, from, endDate };
}

async function recordsFor(
  db: Prisma.TransactionClient,
  name: Exclude<ToolName, "find_calendar_events">,
  args: unknown,
  actor: Actor,
  timeZone: string,
  now: Date,
): Promise<SourceRecord[]> {
  const userId = actor.id;
  const local = (instant: Date | null) =>
    instant ? localParts(instant, timeZone) : null;
  const { dates, times } = upcomingWindow(timeZone);
  if (name === "find_tasks") {
    const { id, query, activityType, detail, descriptionOffset } = allowedFields(args, [
      "id", "query", "activityType", "detail", "descriptionOffset",
    ]);
    const selector = lookup({ id, query, activityType });
    if (detail != null && (typeof detail !== "string" || !["summary", "description", "people", "checklist"].includes(detail)))
      throw new AccessError("Choose a supported task detail.", 400);
    const offset = descriptionOffset ?? 0;
    if (typeof offset !== "number" || !Number.isInteger(offset) || offset < 0 || offset > 50000)
      throw new AccessError("Choose a valid description offset.", 400);
    const includeDescription = detail === "description";
    const canReadPeople = detail === "people" && actorCan("people.read", actor);
    const includeChecklist = detail === "checklist";
    const rows = await preferUpcoming((upcoming) => db.todo.findMany({
      where: {
        userId,
        archivedAt: null,
        id: selector.id,
        ...(selector.query && { title: titleContains(selector.query) }),
        ...(selector.activityType && { activityType: { name: activityName(selector.activityType) } }),
        ...(upcoming && {
          OR: [
            { deadlineDate: dates },
            { deadlineAt: times },
            { followUps: { some: { status: "ACTIVE", OR: [{ date: dates }, { at: times }] } } },
          ],
        }),
      },
      select: {
        id: true,
        title: true,
        description: includeDescription,
        status: true,
        priorityLevel: true,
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
    }), selector.id !== undefined);
    return rows.map((row) => ({
      id: row.id,
      title: row.title.slice(0, titleLimit),
      href: `/todos/${row.id}`,
      status: row.status,
      priorityLevel: row.priorityLevel,
      deadline: deadlineState({ status: row.status, archived: false, date: row.deadlineDate, at: row.deadlineAt }, now, timeZone),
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
  // Project name resolution must account for undated matches as well as
  // scheduled ones before callers can treat a result as unambiguous.
  const rows = await db.workProject.findMany({
    where: {
      userId,
      archivedAt: null,
      id: selector.id,
      ...(selector.query && { name: titleContains(selector.query) }),
      ...(selector.activityType && { activityType: { name: activityName(selector.activityType) } }),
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

export async function calendarRecords(
  db: Prisma.TransactionClient,
  actor: Actor,
  args: unknown,
  timeZone: string,
  enabledSources: readonly AssistantReadSource[],
): Promise<AssistantReadResult> {
  const lookup = calendarLookup(args, timeZone);
  const params = lookup.params;
  const canReadTasks = enabledSources.includes("tasks") && actorCan("work.read", actor);
  const canReadProjects = enabledSources.includes("projects") && actorCan("projects.read", actor);
  if (params) {
    const layers = calendarLayers.filter((layer) =>
      ["deadlines", "followups", "sessions"].includes(layer)
        ? canReadTasks
        : layer === "milestones" ? canReadProjects : true,
    );
    const requested = params.get("layers");
    if (requested && !layers.includes(requested))
      return { status: "ok", timeZone, records: [], totalCount: 0, hasMore: false };
    if (!requested) params.set("layers", layers.join(","));
    const offset = (lookup.page - 1) * calendarPageSize;
    const windows: URLSearchParams[] = [];
    for (let day = lookup.from!; day < lookup.endDate!;) {
      const next = new Date(Date.parse(day) + calendarWindowDays * 86400000).toISOString().slice(0, 10);
      const end = next < lookup.endDate! ? next : lookup.endDate!;
      const window = new URLSearchParams(params);
      window.set("start", dayStart(day, timeZone).toISOString());
      window.set("end", dayStart(end, timeZone).toISOString());
      windows.push(window);
      day = end;
    }
    const pages = await runAsActor(actor, () => runInTimeZone(timeZone, () =>
      Promise.all(windows.map((window) => calendarFeed(window, db)))));
    const items = [...new Map(pages.flatMap(({ items }) => items).map((item) =>
      [JSON.stringify([item.id, item.start]), item] as const)).values()];
    const ordered = items
      .filter(({ title, extendedProps }) => {
        const label = (extendedProps.plainTitle ?? title).toLowerCase();
        return (
          lookup.terms.every((term) => label.includes(term.toLowerCase())) &&
          (!lookup.activityType ||
            extendedProps.activityType?.toLowerCase() === lookup.activityType.toLowerCase() ||
            lookup.activityTerms.every((term) => label.includes(term.toLowerCase())))
        );
      })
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
              startAt: item.start,
              endAt: item.end,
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
      totalCount: ordered.length,
      dateRange: {
        from: lookup.from!, through: new Date(Date.parse(lookup.endDate!) - 86400000).toISOString().slice(0, 10),
        windows: windows.length, page: lookup.page,
        unfiltered: !requested && !lookup.terms.length && !lookup.activityType,
      },
      hasMore,
      ...(hasMore ? { nextPage: lookup.page + 1 } : {}),
    };
  }
  const { dates, times } = upcomingWindow(timeZone);
  const rows = await preferUpcoming((upcoming) => db.event.findMany({
    where: {
      id: lookup.id,
      userId: actor.id,
      ...(canReadTasks ? {} : { kind: { not: "WORK_SESSION" } }),
      conversions: { none: { active: true, mode: "PLACEHOLDER" } },
      AND: [
        ...(lookup.terms ?? []).map((term) => ({ title: titleContains(term) })),
        ...(lookup.activityType ? [{
          OR: [
            { type: activityName(lookup.activityType) },
            { AND: (lookup.activityTerms ?? []).map((term) => ({ title: titleContains(term) })) },
            ...(canReadTasks ? [{
              taskLinks: { some: { todo: { userId: actor.id, activityType: { name: activityName(lookup.activityType) } } } },
            }] : []),
          ],
        }] : []),
        ...(upcoming ? [{ OR: [{ allDayStart: dates }, { date: times }] }] : []),
      ],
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
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    take: resultLimit + 1,
  }), lookup.id !== undefined);
  return {
    status: "ok",
    timeZone,
    hasMore: rows.length > resultLimit,
    records: rows.slice(0, resultLimit).map((row) => ({
      id: row.id,
      title: row.title.slice(0, titleLimit),
      href: `/events/${row.id}`,
      status: row.completed ? "completed" : "scheduled",
      kind: row.kind,
      allDayStart: row.allDayStart,
      allDayEndExclusive: row.allDayEnd,
      startAt: row.date?.toISOString() ?? null,
      endAt: row.endDate?.toISOString() ?? null,
      startLocal: row.date ? localParts(row.date, timeZone) : null,
      endLocal: row.endDate ? localParts(row.endDate, timeZone) : null,
      recurring: row.recurrenceId !== null,
    })),
  };
}

export async function readAuthorityIsCurrent(
  db: Prisma.TransactionClient,
  authority: AssistantReadAuthority,
  capabilities: readonly Capability[],
) {
  const { actor, accessStamp, gateVersion } = authority;
  const stamp = await assertWriteAccess(db, ["assistant.use", ...capabilities], actor);
  if (stamp !== accessStamp) return false;
  const policy = await db.assistantPolicy.findUnique({
    where: { id: 1 },
    select: { pilotEnabled: true, paused: true, gateVersion: true },
  });
  return !!policy?.pilotEnabled && !policy.paused && policy.gateVersion === gateVersion;
}

export async function executeAssistantReadTool(
  authority: AssistantReadAuthority,
  call: ProviderToolCall,
  signal?: AbortSignal,
  now = new Date(),
): Promise<AssistantReadResult> {
  if (signal?.aborted || !isAssistantReadTool(call.name)) return { status: "unavailable" };
  const name = call.name;
  const { source, capability } = registry[name];
  const { actor, enabledSources } = authority;
  if (!enabledSources.includes(source) || !actorCan(capability, actor))
    return { status: "unavailable" };
  try {
    return await prisma.$transaction(async (db) => {
      if (signal?.aborted) return { status: "unavailable" };
      if (signal) await db.$queryRaw`SELECT set_config('statement_timeout', '2400ms', true)`;
      if (!(await readAuthorityIsCurrent(db, authority, [capability])))
        return { status: "unavailable" };
      const timeZone = actor.timeZone || APP_TIME_ZONE;
      if (name === "find_calendar_events")
        return calendarRecords(db, actor, call.arguments, timeZone, enabledSources);
      const records = await recordsFor(
        db,
        name,
        call.arguments,
        actor,
        timeZone,
        now,
      );
      return {
        status: "ok",
        timeZone,
        records: records.slice(0, resultLimit),
        hasMore: records.length > resultLimit,
      };
    }, signal ? { maxWait: 1200, timeout: 4800 } : undefined);
  } catch (error) {
    if (error instanceof WorkValidationError) return { status: "invalid" };
    if (error instanceof AccessError)
      return { status: error.status === 400 ? "invalid" : "unavailable" };
    throw error;
  }
}
