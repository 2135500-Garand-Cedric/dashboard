import "server-only";
import { modelTime } from "../temporal";
import { deadlineState } from "@/lib/work-management/planning-rules";
import type { Prisma } from "@/generated/prisma";
import { runAsActor } from "@/lib/accounts/context.mjs";
import { AccessError, allowedFields } from "@/lib/accounts/policy";
import { runInTimeZone } from "@/lib/time-zone-context";
import { calendarDate, dateSortInstant, localToday } from "@/lib/work-management/dates";
import { parseWorkQuery, workQueryWhere } from "@/lib/work-management/query";
import { projectCounts } from "@/lib/work-management/project-server";
import { weeklyPeriod, shiftDay } from "@/lib/weekly-report/period";
import { workHistory } from "@/lib/weekly-report/work";
import { calendarRecords, maxCalendarLookupPage, type AssistantReadAuthority } from "../read-tools";
import { calendarAvailability } from "./calendar-availability";
import { entities, type EntityName } from "./entity-registry";
import { defaultQueryPageSize, maxQueryPage, maxRecordId, pageMetadata, parseStructuredQuery, queryNumber, queryRecords, recordView, type StructuredResult } from "./structured-query";

export const contexts = {
  agenda: "events",
  available_slots: "events",
  overdue_deadlines: "tasks",
  upcoming_deadlines: "tasks",
  project_summary: "projects",
  weekly_work: "tasks",
} as const satisfies Record<string, EntityName>;
export type ContextName = keyof typeof contexts;

type DB = Prisma.TransactionClient;
export const contextKeys = ["kind", "from", "through", "projectId", "projectIds", "week", "page", "startTime", "endTime", "durationMinutes"] as const;

export const upcomingDeadlineBounds = { defaultDays: 7, maxDays: 31 } as const;
export const contextFields = {
  agenda: ["from", "through", "page"],
  available_slots: ["from", "through", "page", "startTime", "endTime", "durationMinutes"],
  overdue_deadlines: ["projectIds", "page"],
  upcoming_deadlines: ["projectIds", "from", "through", "page"],
  project_summary: ["projectId"],
  weekly_work: ["week"],
} as const satisfies Record<ContextName, readonly string[]>;

export function contextArguments(value: unknown): Record<string, unknown> & { kind: ContextName } {
  const input = allowedFields(value, contextKeys);
  if (typeof input.kind !== "string" || !Object.hasOwn(contexts, input.kind))
    throw new AccessError(`Choose a work context from ${Object.keys(contexts).join(", ")}.`, 400);
  const kind = input.kind as ContextName;
  const supported: readonly string[] = contextFields[kind];
  if (contextKeys.some((key) => key !== "kind" && input[key] != null && !supported.includes(key)))
    throw new AccessError(`Use only ${supported.join(", ")} for ${kind} and null for unused arguments.`, 400);
  return { ...input, kind };
}

async function deadlinePage(
  db: DB,
  where: Prisma.TodoWhereInput,
  pageValue: unknown,
  timeZone: string,
  canReadProjects: boolean,
  now: Date,
) {
  const page = queryNumber(pageValue, maxQueryPage, "page", 1);
  const limit = defaultQueryPageSize;
  const skip = (page - 1) * limit;
  const select = {
    id: true, title: true, status: true, priorityLevel: true, deadlineDate: true,
    deadlineAt: true, ...(canReadProjects && { projectId: true }),
  } as const;
  const totalCount = await db.todo.count({ where });
  const candidates = await Promise.all(
    totalCount > skip ? [false, true].map((timed) => db.todo.findMany({
      where: { AND: [where, { deadlineAt: timed ? { not: null } : null }] },
      select,
      // Each ordered partition only needs its prefix through this page.
      orderBy: [timed ? { deadlineAt: "asc" } : { deadlineDate: "asc" }, { id: "asc" }],
      take: skip + limit,
    })) : [],
  );
  const byDate = new Map<string, number>();
  const sorted = candidates.flat().map((row) => {
    if (row.deadlineAt) return { row, time: row.deadlineAt.getTime() };
    const day = row.deadlineDate!;
    if (!byDate.has(day))
      byDate.set(day, dateSortInstant({ date: day, at: null, timeZone: null }, "deadline", timeZone));
    return { row, time: byDate.get(day)! };
  }).sort((a, b) => a.time - b.time || a.row.id - b.row.id);
  const fields = Object.keys(select).filter((key) => key !== "title" && key !== "id");
  return {
    status: "ok", entity: "tasks", totalCount,
    ...pageMetadata(page, limit, totalCount > skip + limit),
    records: sorted.slice(skip, skip + limit).map(({ row }) => {
      const result = recordView(entities.tasks, fields, row);
      return {
        ...result,
        fields: { ...result.fields, ...(row.deadlineAt && { deadlineLocal: modelTime(row.deadlineAt, timeZone).local }) },
        deadline: deadlineState({ date: row.deadlineDate, at: row.deadlineAt, status: row.status, archived: false }, now, timeZone),
      };
    }),
  } as const;
}

export async function workContext(
  db: DB,
  authority: AssistantReadAuthority,
  input: ReturnType<typeof contextArguments>,
  timeZone: string,
  canReadTasks: boolean,
  canReadProjects: boolean,
  now = new Date(),
): Promise<StructuredResult> {
  const actor = authority.actor;
  const today = localToday(now, timeZone);
  if (input.kind === "available_slots")
    return calendarAvailability(db, actor, input, timeZone, canReadTasks, today);
  if (input.kind === "agenda") {
    const from = calendarDate(input.from ?? today);
    const through = calendarDate(input.through ?? from);
    const result = await calendarRecords(db, actor, {
      id: null, from, through, page: input.page,
    }, timeZone, authority.enabledSources);
    if (result.status !== "ok") return result;
    return {
      status: "ok",
      entity: "agenda",
      page: queryNumber(input.page, maxCalendarLookupPage, "page", 1),
      totalCount: result.totalCount,
      hasMore: result.hasMore,
      nextPage: result.nextPage,
      summary: { from, through, timeZone, scope: "Calendar dashboard feed" },
      records: result.records.map(({ id, title, href, kind, status, startAt, endAt, startLocal, endLocal, allDayStart, allDayEndExclusive }) => ({
        id, title, href,
        fields: {
          kind: kind ?? null, status, timeZone,
          allDay: !!allDayStart,
          ...(allDayStart ? { allDayStart, allDayEndExclusive: allDayEndExclusive ?? null } :
            { startAt: startAt ?? null, endAt: endAt ?? null, startLocal: startLocal ?? null, endLocal: endLocal ?? null }),
        },
      })),
      ...(result.records.length ? {} : { provenance: { title: "Calendar agenda", href: "/events" } }),
    };
  }
  if (input.kind === "project_summary") {
    const id = queryNumber(input.projectId, maxRecordId, "project ID");
    const query = parseStructuredQuery({
      entity: "projects", archive: "all", filters: [{ field: "id", op: "eq", value: id }],
      select: ["status", "startDate", "targetDate", "objective", "summary"],
    }, timeZone);
    const result = await queryRecords(db, actor, query);
    if (result.status !== "ok" || !result.records?.length) return { status: "unavailable" };
    const counts = canReadTasks
      ? await runAsActor(actor, () => runInTimeZone(timeZone, () => projectCounts(db, id)))
      : null;
    return { ...result, summary: counts ? { taskProgress: counts } : { taskProgress: null } };
  }
  if (input.kind === "weekly_work") {
    const params = new URLSearchParams();
    if (input.week != null) params.set("week", calendarDate(input.week));
    const period = weeklyPeriod(params, timeZone, now);
    const history = await runAsActor(actor, () => Promise.all(
      (["completed", "reopened", "cancelled"] as const).map(async (section) => {
        const result = await workHistory(db, period, section, 0, 0);
        return [section, result.total] as const;
      }),
    ));
    return {
      status: "ok", entity: "weekly_work",
      summary: { week: period.week, through: period.lastDay, timeZone, ...Object.fromEntries(history) },
      provenance: { title: `Weekly work report · ${period.week}`, href: "/weekly-report" },
    };
  }

  const params = new URLSearchParams();
  if (input.kind === "overdue_deadlines") {
    params.set("due", "overdue");
  } else {
    const from = calendarDate(input.from ?? today);
    const through = calendarDate(input.through ?? shiftDay(from, upcomingDeadlineBounds.defaultDays - 1));
    const days = (Date.parse(through) - Date.parse(from)) / 86_400_000;
    if (days < 0 || days >= upcomingDeadlineBounds.maxDays)
      throw new AccessError(`Choose an inclusive deadline range of at most ${upcomingDeadlineBounds.maxDays} days.`, 400);
    params.set("due", "upcoming");
    params.set("deadlineFrom", from);
    params.set("deadlineTo", through);
  }
  const where = workQueryWhere(parseWorkQuery(params), actor.id, now, timeZone);
  let projectIds: number[] | undefined;
  if (input.projectIds != null) {
    if (!Array.isArray(input.projectIds) || !input.projectIds.length || input.projectIds.length > 10)
      throw new AccessError("Use 1 to 10 project IDs for scoped deadlines, or null for all accessible tasks.", 400);
    projectIds = [...new Set(input.projectIds.map((id) => queryNumber(id, maxRecordId, "project ID")))].sort((a, b) => a - b);
    if (!canReadProjects || await db.workProject.count({ where: { userId: actor.id, id: { in: projectIds } } }) !== projectIds.length)
      return { status: "unavailable" };
  }
  const result = await deadlinePage(db, { AND: [where, ...(projectIds ? [{ projectId: { in: projectIds } }] : [])] },
    input.page, timeZone, canReadProjects, now);
  return {
    ...result,
    summary: { timeZone, kind: input.kind, projectIds, from: params.get("deadlineFrom"), through: params.get("deadlineTo") },
    provenance: { title: "Task deadlines", href: entities.tasks.href },
  };
}
