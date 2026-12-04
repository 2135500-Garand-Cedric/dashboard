import type { Prisma } from "@/generated/prisma";
import { recurrenceVisibility } from "./recurrence-visibility";
import { ensureOccurrences } from "@/lib/recurrence/engine.mjs";
import { readSnapshot } from "./read-snapshot";
import { prisma } from "@/lib/prisma";
import { getAppTimeZone } from "@/lib/time-zone-context";
import { parseWorkQuery, workQueryWhere, workQueryOrder } from "./query";
import {
  DAILY_ATTENTION,
  PLANNING_SECTIONS,
  planningWhere,
  planningWindow,
} from "./planning-rules";
import { localToday, calendarDate, nextCalendarDate } from "./dates";
import {
  todoInclude,
  serializeTodos,
  todoRow,
  getTodoInDb,
  mutation,
  version,
  workUserId,
} from "./server";
import { appendTaskActivity } from "./activity-server";
import { localParts } from "./date-format";
import { isClosed, WORK_PRIORITIES } from "./types";
import {
  workBody,
  workId,
  WorkValidationError,
  type WorkCommand,
} from "./validation";
export async function readFocus(id: number, now = new Date()) {
  const date = localToday(now, getAppTimeZone());
  return readSnapshot(prisma, async (db) => {
    const task = await todoRow(db, id),
      pin = await db.workFocus.findUnique({
        where: {
          userId_todoId_date: { userId: workUserId(), todoId: id, date },
        },
      });
    return {
      date,
      nextDayAt: planningWindow(date, getAppTimeZone()).end.toISOString(),
      timeZone: getAppTimeZone(),
      active: pin?.active ?? false,
      actionable: !task.archivedAt && !isClosed(task.status),
      taskRevision: task.revision,
    };
  });
}
export async function setFocus(
  id: number,
  value: unknown,
  command: WorkCommand,
  now: Date | (() => Date) = () => new Date(),
) {
  const body = workBody(value, ["date", "active"]),
    date = calendarDate(body.date);
  if (typeof body.active !== "boolean")
    throw new WorkValidationError("Choose whether to focus this task.");
  const active = body.active;
  return mutation(`todo:${id}:focus`, body, command, async (db) => {
    const task = await todoRow(db, id);
    version(task, command);
    if (
      date !==
      localToday(typeof now === "function" ? now() : now, getAppTimeZone())
    )
      throw new WorkValidationError(
        "The planning day changed. Reload before changing today's focus.",
        409,
      );
    if (active && (task.archivedAt || isClosed(task.status)))
      throw new WorkValidationError(
        "Reopen/restore the task before adding it to today's focus.",
        409,
      );
    const key = { userId: workUserId(), todoId: id, date },
      previous = await db.workFocus.findUnique({
        where: { userId_todoId_date: key },
      });
    if ((previous?.active ?? false) === active) return getTodoInDb(db, id);
    const row = await db.workFocus.upsert({
      where: { userId_todoId_date: key },
      create: { ...key, active },
      update: { active, revision: { increment: 1 } },
    });
    await db.todo.update({
      where: { id },
      data: { revision: { increment: 1 } },
    });
    await appendTaskActivity(db, id, active ? "FOCUS_ADDED" : "FOCUS_REMOVED", {
      focus: {
        before: previous ? { date, active: previous.active } : null,
        after: { date, active: row.active },
      },
    });
    return getTodoInDb(db, id);
  });
}
async function dailyTasks(
  db: Prisma.TransactionClient,
  base: Prisma.TodoWhereInput,
  date: string,
  now: Date,
) {
  const zone = getAppTimeZone(),
    owner = workUserId();
  const actionable = {
    AND: [
      base,
      { status: { notIn: ["DONE", "CANCELLED"] as ("DONE" | "CANCELLED")[] } },
    ],
  };
  const focus = planningWhere("focus", date, zone, now, owner);
  const select = {
    id: true,
    priorityLevel: true,
    deadlineDate: true,
    deadlineAt: true,
    followUps: {
      where: { status: "ACTIVE" as const },
      select: { date: true, at: true },
      take: 1,
    },
  } satisfies Prisma.TodoSelect;
  const dateKey = (day: string | null, instant: Date | null) =>
    day ?? (instant ? localParts(instant, zone) : "");
  const [pinned, groups, upcoming, totalActive] = await Promise.all([
    db.todo.findMany({
      where: { AND: [base, focus, { status: { not: "CANCELLED" } }] },
      select: { id: true },
      orderBy: { id: "asc" },
    }),
    Promise.all(
      DAILY_ATTENTION.map((reason) =>
        db.todo.findMany({
          where: {
            AND: [actionable, planningWhere(reason, date, zone, now, owner)],
          },
          select,
        }),
      ),
    ),
    db.todo.findMany({
      where: {
        AND: [actionable, planningWhere("next-seven", date, zone, now, owner)],
      },
      select,
    }),
    db.todo.count({ where: actionable }),
  ]);
  const pinnedIds = new Set(pinned.map(({ id }) => id));
  const attention = new Map<number, (typeof DAILY_ATTENTION)[number][]>();
  groups.forEach((group, index) => {
    const reason = DAILY_ATTENTION[index];
    const key = (row: (typeof group)[number]) =>
      reason === "followups"
        ? dateKey(row.followUps[0]?.date ?? null, row.followUps[0]?.at ?? null)
        : reason === "overdue" || reason === "today"
          ? dateKey(row.deadlineDate, row.deadlineAt)
          : "";
    group.sort(
      (a, b) =>
        key(a).localeCompare(key(b)) ||
        WORK_PRIORITIES.indexOf(a.priorityLevel ?? "NORMAL") -
          WORK_PRIORITIES.indexOf(b.priorityLevel ?? "NORMAL") ||
        a.id - b.id,
    );
    for (const { id } of group) {
      if (pinnedIds.has(id)) continue;
      const reasons = attention.get(id) ?? [];
      reasons.push(reason);
      attention.set(id, reasons);
    }
  });
  const start = nextCalendarDate(date),
    end = planningWindow(start, zone).through;
  const upcomingRows = upcoming
    .map((row) => {
      const deadline = dateKey(row.deadlineDate, row.deadlineAt);
      const followUp = dateKey(
        row.followUps[0]?.date ?? null,
        row.followUps[0]?.at ?? null,
      );
      return {
        id: row.id,
        dates: [
          ...(deadline >= start && deadline < end
            ? [{ kind: "deadline" as const, date: deadline }]
            : []),
          ...(followUp >= start && followUp < end
            ? [{ kind: "followup" as const, date: followUp }]
            : []),
        ].sort((a, b) => a.date.localeCompare(b.date)),
      };
    })
    .filter(({ dates }) => dates.length)
    .sort(
      (a, b) => a.dates[0].date.localeCompare(b.dates[0].date) || a.id - b.id,
    );
  const attentionPreview = [...attention].slice(0, 8);
  const upcomingPreview = upcomingRows.slice(0, 7);
  const ids = [
    ...new Set([
      ...pinnedIds,
      ...attentionPreview.map(([id]) => id),
      ...upcomingPreview.map(({ id }) => id),
    ]),
  ];
  const rows = await serializeTodos(
    db,
    await db.todo.findMany({
      where: { userId: owner, id: { in: ids } },
      include: todoInclude,
    }),
    now,
  );
  const byId = new Map(
    rows.map((row) => [row.id, { ...row, focused: pinnedIds.has(row.id) }]),
  );
  return {
    counts: {
      inbox: groups[4].length,
      overdue: groups[0].length,
      followups: groups[2].length,
      active: totalActive,
    },
    focus: pinned.map(({ id }) => byId.get(id)!),
    attention: attentionPreview.map(([id, reasons]) => ({
      task: byId.get(id)!,
      reasons,
    })),
    attentionTotal: attention.size,
    upcoming: upcomingPreview.map(({ id, dates }) => ({
      task: byId.get(id)!,
      dates,
    })),
    upcomingTotal: upcomingRows.length,
  };
}

export async function myWork(params: URLSearchParams, now = new Date()) {
  // Only organizational filters are accepted; callers cannot change section semantics.
  for (const key of params.keys())
    if (
      !["activityType", "context", "project", "sessionPage", "layout"].includes(
        key,
      )
    )
      throw new WorkValidationError("Choose valid My Work filters.");
  const compact = params.get("layout") === "compact";
  const query = parseWorkQuery(params),
    base = workQueryWhere(query, workUserId(), now),
    date = localToday(now, getAppTimeZone()),
    window = planningWindow(date, getAppTimeZone()),
    pageSize = 6;
  await ensureOccurrences(prisma, workUserId(), now);
  return prisma.$transaction(
    async (db) => {
      const visible = await recurrenceVisibility(db, now);
      const sections: Record<
        string,
        {
          total: number;
          items: (Awaited<ReturnType<typeof serializeTodos>>[number] & {
            focused?: boolean;
          })[];
        }
      > = {};
      for (const name of compact ? [] : PLANNING_SECTIONS) {
        const where = {
          AND: [
            base,
            visible.task,
            { status: { notIn: ["DONE" as const, "CANCELLED" as const] } },
            planningWhere(name, date, getAppTimeZone(), now, workUserId()),
          ],
        };
        const total = await db.todo.count({ where });
        const rows = await serializeTodos(
          db,
          await db.todo.findMany({
            where,
            include: todoInclude,
            take: pageSize,
            orderBy: workQueryOrder("priority"),
          }),
          now,
        );
        sections[name] = { total, items: rows };
      }
      const visibleIds = [
        ...new Set(
          Object.values(sections).flatMap((section) =>
            section.items.map((task) => task.id),
          ),
        ),
      ];
      const focused = new Set(
        (
          await db.workFocus.findMany({
            where: {
              userId: workUserId(),
              date,
              active: true,
              todoId: { in: visibleIds },
            },
            select: { todoId: true },
          })
        ).map((row) => row.todoId),
      );
      for (const section of Object.values(sections))
        for (const task of section.items) task.focused = focused.has(task.id);
      const sessionFilter = workQueryWhere(
        { ...query, view: "all" },
        workUserId(),
        now,
      );
      const organizational = {
        AND: (
          sessionFilter.AND as import("@/generated/prisma").Prisma.TodoWhereInput[]
        ).filter((part) => !("archivedAt" in part)),
      };
      const where = {
        userId: workUserId(),
        ...visible.event,
        kind: "WORK_SESSION",
        ...(compact ? {} : { completed: false }),
        date: { lt: window.end },
        endDate: { gt: window.start },
        taskLinks: { some: { role: "SESSION_TARGET", todo: organizational } },
      };
      const total = await db.event.count({ where }),
        requested = params.has("sessionPage")
          ? workId(params.get("sessionPage"))
          : 1,
        page = Math.min(requested, Math.max(1, Math.ceil(total / pageSize)));
      const sessions = await db.event.findMany({
        where,
        select: {
          id: true,
          title: true,
          date: true,
          endDate: true,
          completed: true,
          timeZone: true,
          taskLinks: {
            where: { role: "SESSION_TARGET", todo: { userId: workUserId() } },
            select: {
              todo: {
                select: {
                  id: true,
                  title: true,
                  status: true,
                  archivedAt: true,
                  ...(compact
                    ? {
                        activityType: { select: { name: true } },
                        project: { select: { name: true } },
                      }
                    : {}),
                },
              },
            },
          },
        },
        orderBy: [{ date: "asc" }, { id: "asc" }],
        take: pageSize,
        skip: (page - 1) * pageSize,
      });
      const daily = compact
        ? await dailyTasks(db, { AND: [base, visible.task] }, date, now)
        : undefined;
      return {
        date,
        timeZone: getAppTimeZone(),
        generatedAt: now.toISOString(),
        nextDayAt: window.end.toISOString(),
        totalActive:
          daily?.counts.active ??
          (await db.todo.count({
            where: {
              AND: [
                base,
                visible.task,
                { status: { notIn: ["DONE", "CANCELLED"] } },
              ],
            },
          })),
        pageSize,
        ...(daily ? { daily } : {}),
        sections,
        sessions: { items: sessions, total, page, pageSize },
      };
    },
    { isolationLevel: "RepeatableRead", timeout: 15000 },
  );
}
