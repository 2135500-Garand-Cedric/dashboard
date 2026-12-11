import type { Prisma } from "@/generated/prisma";
import { dayStart, nextCalendarDate, calendarDate, localToday } from "./dates";

export const closedTaskStatuses = ["DONE", "CANCELLED"] as const;

export function overdueDeadlineFilter(today: string, now: Date): Prisma.TodoWhereInput {
  return { OR: [{ deadlineDate: { lt: today } }, { deadlineAt: { lt: now } }] };
}

export function deadlineState(task: { status: string; archived: boolean; date: string | null; at: Date | null }, now: Date, zone: string) {
  const today = localToday(now, zone);
  const incomplete = !closedTaskStatuses.some((status) => status === task.status);
  if (!incomplete || task.archived) return { deadlineState: "inactive" as const, incomplete, attention: "inactive" };
  const attention = task.status === "WAITING" ? "waiting" : task.status === "BACKLOG" ? "backlog" : "check dependencies";
  const day = task.date ?? (task.at && localToday(task.at, zone));
  if (!day) return { deadlineState: "none" as const, incomplete, attention };
  const overdue = task.at ? task.at < now : day < today;
  return {
    deadlineState: overdue ? "overdue" as const : day === today ? "today" as const : "upcoming" as const,
    ...(overdue && { daysOverdue: (Date.parse(today) - Date.parse(day)) / 86_400_000 }),
    incomplete, attention,
  };
}
export const PLANNING_SECTIONS = [
  "new",
  "focus",
  "overdue",
  "upcoming",
  "followups",
  "waiting",
  "blocked",
  "urgent",
  "undated",
  "backlog",
] as const;
export const DAILY_ATTENTION = [
  "overdue",
  "today",
  "followups",
  "actionable-urgent",
  "new",
  "intervention",
] as const;
export const DAILY_FILTERS = [
  "active",
  "today",
  "next-seven",
  "attention",
  "actionable-urgent",
  "intervention",
] as const;
export type PlanningSection =
  | (typeof PLANNING_SECTIONS)[number]
  | (typeof DAILY_FILTERS)[number];
export function planningWindow(day: string, zone: string) {
  calendarDate(day);
  let through = day;
  for (let i = 0; i < 7; i++) through = nextCalendarDate(through);
  return {
    start: dayStart(day, zone),
    end: dayStart(nextCalendarDate(day), zone),
    through,
    upcomingEnd: dayStart(through, zone),
  };
}
export function blockingDependencyWhere(
  owner: number,
): Prisma.TodoDependencyWhereInput {
  return {
    OR: [
      { legacyReviewReason: { not: null } },
      { prerequisite: { userId: { not: owner } } },
      { prerequisite: { status: { not: "DONE" } } },
    ],
  };
}
export function planningWhere(
  section: PlanningSection,
  day: string,
  zone: string,
  now: Date,
  owner: number,
): Prisma.TodoWhereInput {
  switch (section) {
    case "active":
      return {};
    case "attention":
      return {
        OR: DAILY_ATTENTION.map((reason) =>
          planningWhere(reason, day, zone, now, owner),
        ),
      };
    case "today":
      return {
        OR: [
          { deadlineDate: day },
          {
            deadlineAt: { gte: now, lt: dayStart(nextCalendarDate(day), zone) },
          },
        ],
      };
    case "next-seven": {
      const from = nextCalendarDate(day);
      const to = planningWindow(from, zone).through;
      const dates = { gte: from, lt: to };
      const times = { gte: dayStart(from, zone), lt: dayStart(to, zone) };
      return {
        OR: [
          { deadlineDate: dates },
          { deadlineAt: times },
          {
            followUps: {
              some: { status: "ACTIVE", OR: [{ date: dates }, { at: times }] },
            },
          },
        ],
      };
    }
    case "actionable-urgent":
      return {
        priorityLevel: "URGENT",
        status: { in: ["NEW", "TODO", "IN_PROGRESS"] },
        NOT: planningWhere("blocked", day, zone, now, owner),
      };
    case "intervention":
      return {
        status: "IN_PROGRESS",
        ...planningWhere("blocked", day, zone, now, owner),
      };
    case "new":
      return { status: "NEW" };
    case "focus":
      return {
        focusRecords: { some: { userId: owner, date: day, active: true } },
      };
    case "overdue":
      return overdueDeadlineFilter(day, now);
    case "upcoming": {
      const window = planningWindow(day, zone);
      return {
        OR: [
          { deadlineDate: { gte: day, lt: window.through } },
          { deadlineAt: { gte: now, lt: window.upcomingEnd } },
        ],
      };
    }
    case "followups":
      return {
        followUps: {
          some: {
            status: "ACTIVE",
            OR: [{ date: { lte: day } }, { at: { lte: now } }],
          },
        },
      };
    case "waiting":
      return { status: "WAITING" };
    case "blocked":
      return {
        prerequisites: {
          some: blockingDependencyWhere(owner),
        },
      };
    case "urgent":
      return { priorityLevel: "URGENT" };
    case "undated":
      return { deadlineDate: null, deadlineAt: null };
    case "backlog":
      return { status: "BACKLOG" };
  }
}
