import { normalizeWallTime, shiftedDeadline } from "./temporal";
import type { Prisma } from "@/generated/prisma";
import type { Actor } from "@/lib/accounts/context.mjs";
import {
  AccessError,
  allowedFields,
  assertWriteAccess,
} from "@/lib/accounts/policy";
import { APP_TIME_ZONE } from "@/lib/app-time-zone";
import { taskDateCommand } from "@/lib/work-management/date-server";
import {
  calendarDate,
  localInstants,
  localParts,
  nextCalendarDate,
  parseWorkDate,
  validTimeZone,
  type StoredWorkDate,
} from "@/lib/work-management/dates";
import {
  checkEventTimes,
  parseEventFields,
} from "@/lib/work-management/event-core";
import { repeatRule } from "@/lib/work-management/recurrence-core";
import { saveRecurrence } from "@/lib/work-management/recurrence-server";
import { createEvent, patchEvent } from "@/lib/work-management/server";
import { isClosed } from "@/lib/work-management/types";
import {
  WorkValidationError,
  workId,
  workText,
  type WorkCommand,
} from "@/lib/work-management/validation";
import type {
  AssistantProposalKind,
  AssistantProposalValues,
  AssistantProposalView,
} from "./contracts";

type DB = Prisma.TransactionClient;
type CalendarKind =
  | "event-create"
  | "event-update"
  | "task-deadline"
  | "task-followup"
  | "task-session";
type CalendarDraft = {
  kind: CalendarKind;
  targetId: number | null;
  values: AssistantProposalValues;
};
export type CalendarCommand = {
  body: Prisma.InputJsonObject;
  repeat?: { frequency: string; until: string | null };
};
type CalendarRevisions = {
  task: number | null;
  project: null;
  event?: number;
  series?: number;
  linkedTask?: number;
  followUp?: number;
};
type DateInput =
  | { kind: "DATE"; date: string }
  | { kind: "TIME"; local: string; timeZone: string; occurrence?: string };

export function isCalendarProposal(
  kind: AssistantProposalKind,
): kind is CalendarKind {
  return (
    kind === "event-create" ||
    kind === "event-update" ||
    kind === "task-deadline" ||
    kind === "task-followup" ||
    kind === "task-session"
  );
}

function timedInput(
  value: unknown,
  zone: string,
  occurrence: unknown,
): Extract<DateInput, { kind: "TIME" }> {
  if (typeof value !== "string" || !value.includes("T"))
    throw new AccessError("Choose an exact local date and time.", 400);
  return {
    kind: "TIME",
    local: normalizeWallTime(value, zone, occurrence),
    timeZone: zone,
    ...(occurrence == null ? {} : { occurrence: String(occurrence) }),
  };
}

function instantInput(instant: Date, zone: string) {
  const local = localParts(instant, zone);
  const candidates = localInstants(local, zone);
  return timedInput(
    local,
    zone,
    candidates.length > 1
      ? candidates[0].getTime() === instant.getTime()
        ? "earlier"
        : "later"
      : null,
  );
}

function dateLabel(value: StoredWorkDate, accountZone: string) {
  if (value.date) return `${value.date} · date only · ${accountZone}`;
  if (!value.at) return null;
  const instant = new Date(value.at);
  const zone = value.timeZone || accountZone;
  const local = localParts(instant, zone);
  const readable = (timeZone: string) =>
    new Intl.DateTimeFormat("en-CA", {
      timeZone,
      dateStyle: "medium",
      timeStyle: "short",
      hourCycle: "h23",
    }).format(instant);
  const offset = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    timeZoneName: "shortOffset",
  })
    .formatToParts(instant)
    .find(({ type }) => type === "timeZoneName")?.value;
  const candidates = localInstants(local, zone);
  const occurrence =
    candidates.length > 1
      ? candidates[0].getTime() === instant.getTime()
        ? " · earlier occurrence"
        : " · later occurrence"
      : "";
  const accountTime =
    zone === accountZone ? "" : ` · ${readable(accountZone)} ${accountZone}`;
  return `${readable(zone)} · ${zone} (${offset})${occurrence}${accountTime}`;
}

function scopeFor(value: unknown, recurring: boolean) {
  if (value != null && value !== "CURRENT" && value !== "SERIES")
    throw new AccessError("Choose this occurrence or the entire series.", 400);
  if (recurring && value == null)
    throw new AccessError(
      "Ask whether to change this occurrence or the entire series.",
      400,
    );
  if (!recurring && value === "SERIES")
    throw new AccessError("This entry does not belong to a series.", 400);
  return value === "SERIES" ? ("SERIES" as const) : ("CURRENT" as const);
}

function previewScope(scope: ReturnType<typeof scopeFor>) {
  return scope === "SERIES" ? "Entire series" : "This occurrence";
}

function repeatLabel(rule: { frequency: string; until: string | null } | null) {
  return rule
    ? `${rule.frequency.toLowerCase()}${rule.until ? ` through ${rule.until}` : ""}`
    : null;
}

function allDayLabel(start: string, end: string, zone: string) {
  return start === end
    ? `${start} · all day · ${zone}`
    : `${start} through ${end} · all day · ${zone}`;
}

function previousDay(date: string) {
  return new Date(Date.parse(`${date}T12:00:00Z`) - 86400000)
    .toISOString()
    .slice(0, 10);
}

async function ownedTask(db: DB, actor: Actor, id: number | null) {
  const row =
    id &&
    (await db.todo.findFirst({
      where: { id, userId: actor.id, archivedAt: null },
      select: {
        id: true,
        title: true,
        revision: true,
        status: true,
        deadlineDate: true,
        deadlineAt: true,
        deadlineTimeZone: true,
        recurrence: {
          select: {
            revision: true,
            frequency: true,
            until: true,
            active: true,
          },
        },
        activityType: { select: { name: true } },
      },
    }));
  if (!row) throw new AccessError("Choose an available task.", 404);
  return row;
}

export function taskDateInput(fields: Record<string, unknown>, accountZone: string) {
  const zone = validTimeZone(fields.timeZone ?? accountZone);
  if (fields.date != null && fields.start != null)
    throw new AccessError("Choose either a date or an exact time.", 400);
  if (
    fields.date != null &&
    (fields.timeZone != null || fields.startOccurrence != null)
  )
    throw new AccessError(
      "A date-only value uses the account calendar date.",
      400,
    );
  const date: DateInput =
    fields.date != null
      ? { kind: "DATE", date: calendarDate(fields.date) }
      : timedInput(fields.start, zone, fields.startOccurrence);
  const parsed = parseWorkDate(date, zone);
  return { zone, date, parsed };
}

async function inspectTaskDate(
  db: DB,
  actor: Actor,
  draft: CalendarDraft,
  accountZone: string,
  provisional?: { title: string; status: string },
  postponeDays?: number,
) {
  const fields = allowedFields(draft.values, [
    "date",
    "start",
    "timeZone",
    "startOccurrence",
    "scope",
    "followUpMode",
    "reason",
  ]);
  await assertWriteAccess(db, "work.read", actor);
  const task = provisional ? {
    ...provisional, id: 0, revision: 0, recurrence: null,
    deadlineDate: null, deadlineAt: null, deadlineTimeZone: null,
  } : await ownedTask(db, actor, draft.targetId);
  const values: AssistantProposalValues = {};
  if (draft.kind === "task-deadline" && postponeDays && !provisional) {
    for (const key of ["start", "date", "timeZone", "startOccurrence"]) delete fields[key];
    Object.assign(fields, shiftedDeadline(task, postponeDays, accountZone));
  }
  const { zone, date, parsed } = taskDateInput(fields, accountZone);
  if (date.kind === "DATE") values.date = date.date;
  else
    Object.assign(values, {
      start: date.local,
      timeZone: zone,
      startOccurrence: date.occurrence ?? null,
    });
  const deadline = draft.kind === "task-deadline";
  const target = { title: task.title, href: `/todos/${task.id}#task-dates` };
  const revisions: CalendarRevisions = { task: task.revision, project: null };
  const before: AssistantProposalValues = {};
  const after: AssistantProposalValues = {};
  let calendar: CalendarCommand;
  if (deadline) {
    if (fields.followUpMode != null || fields.reason != null)
      throw new AccessError(
        "Deadline changes do not accept reason or followUpMode. Use the dedicated follow-up action for follow-ups.",
        400,
      );
    const scope = scopeFor(fields.scope, Boolean(task.recurrence));
    const series = task.recurrence;
    if (series) {
      revisions.series = series.revision;
      values.scope = scope;
      after.scope = previewScope(scope);
    }
    if (scope === "SERIES" && !series?.active)
      throw new AccessError(
        "Choose an occurrence of this inactive series.",
        400,
      );
    const localDate =
      date.kind === "DATE" ? date.date : date.local.slice(0, 10);
    if (scope === "SERIES" && series?.until && series.until < localDate)
      throw new AccessError("The new date is after the series end.", 400);
    before.deadline = dateLabel(
      {
        date: task.deadlineDate,
        at: task.deadlineAt,
        timeZone: task.deadlineTimeZone,
      },
      accountZone,
    );
    after.deadline = dateLabel(parsed, accountZone);
    calendar = {
      body: { action: "deadline", date },
      ...(scope === "SERIES" && series
        ? { repeat: { frequency: series.frequency, until: series.until } }
        : {}),
    };
  } else {
    if (fields.scope != null)
      throw new AccessError("A follow-up applies to the selected task.", 400);
    if (isClosed(task.status))
      throw new AccessError(
        "Reopen this task before scheduling a follow-up.",
        409,
      );
    const mode = fields.followUpMode ?? "CREATE";
    if (mode !== "CREATE" && mode !== "SNOOZE")
      throw new AccessError(
        "Choose a new follow-up or reschedule the active follow-up.",
        400,
      );
    const active = provisional ? null : await db.workFollowUp.findFirst({
      where: { todoId: task.id, status: "ACTIVE" },
    });
    if (mode === "CREATE" && active)
      throw new AccessError(
        "This task already has an active follow-up. Ask whether to reschedule it.",
        400,
      );
    if (mode === "SNOOZE" && !active)
      throw new AccessError(
        "This task has no active follow-up to reschedule.",
        400,
      );
    if (active) revisions.followUp = active.id;
    const reason =
      fields.reason == null
        ? null
        : workText(fields.reason, "follow-up reason", 2000, true) || null;
    Object.assign(values, { followUpMode: mode, reason });
    if (active) before.followUp = dateLabel(active, accountZone);
    after.followUp = dateLabel(parsed, accountZone);
    if (reason || active?.reason) {
      before.reason = active?.reason ?? null;
      after.reason = reason ?? active?.reason ?? null;
    }
    calendar = {
      body: {
        action: active ? "followup-snooze" : "followup-create",
        date,
        ...(active ? { id: active.id } : {}),
        ...(reason ? { reason } : {}),
      },
    };
  }
  return {
    args: { targetId: task.id, values, revisions, calendar },
    preview: { target, before, after },
  };
}

export async function previewNewTaskDate(db: DB, actor: Actor, draft: CalendarDraft, task: { title: string; status: string }) {
  return (await inspectTaskDate(db, actor, draft, actor.timeZone || APP_TIME_ZONE, task)).preview;
}

function allDayDate(value: unknown, field: "start" | "end") {
  // An all-day date may arrive wrapped in a midnight timestamp. Keep the
  // written calendar date so an offset cannot shift it backward or forward.
  const text = typeof value === "string" ? value.trim() : value;
  const midnight =
    typeof text === "string"
      ? /^(\d{4}-\d{2}-\d{2})T00:00(?::00(?:\.0+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/.exec(text)
      : null;
  try {
    return calendarDate(midnight?.[1] ?? text);
  } catch (error) {
    if (!(error instanceof WorkValidationError)) throw error;
    throw new AccessError(
      `Enter the all-day event's ${field} as a valid YYYY-MM-DD date.`,
      400,
    );
  }
}

function eventTiming(
  fields: Record<string, unknown>,
  zone: string,
  values: AssistantProposalValues,
  event: {
    date: Date | null;
    endDate: Date | null;
    allDayStart: string | null;
    allDayEnd: string | null;
  } | null,
) {
  const kind = fields.timingKind;
  if (kind == null) {
    if (
      [
        "start",
        "end",
        "timeZone",
        "startOccurrence",
        "endOccurrence",
        "durationMinutes",
      ].some((field) => fields[field] != null)
    )
      throw new AccessError(
        "Choose whether this is a timed or all-day event.",
        400,
      );
    return undefined;
  }
  values.timingKind = String(kind);
  if (kind === "ALL_DAY") {
    if (
      ["startOccurrence", "endOccurrence", "durationMinutes"].some(
        (field) => fields[field] != null,
      )
    )
      throw new AccessError("All-day events use dates only.", 400);
    const startDate = allDayDate(fields.start ?? event?.allDayStart, "start");
    const duration =
      event?.allDayStart && event.allDayEnd
        ? Date.parse(event.allDayEnd) - Date.parse(event.allDayStart)
        : 86400000;
    const last =
      fields.end == null || fields.end === ""
        ? new Date(Date.parse(startDate) + duration - 86400000)
            .toISOString()
            .slice(0, 10)
        : allDayDate(fields.end, "end");
    if (last < startDate)
      throw new AccessError(
        "The inclusive end date must be on or after the start date.",
        400,
      );
    const endExclusive = calendarDate(nextCalendarDate(last));
    Object.assign(values, { start: startDate, end: last });
    return { kind, startDate, endExclusive };
  }
  if (kind !== "TIMED")
    throw new AccessError("Choose timed or all-day scheduling.", 400);
  const start =
    fields.start == null && event?.date && fields.startOccurrence == null
      ? instantInput(event.date, zone)
      : timedInput(fields.start, zone, fields.startOccurrence);
  const parsed = parseWorkDate(start, zone);
  let end =
    fields.end == null || fields.end === ""
      ? null
      : timedInput(fields.end, zone, fields.endOccurrence);
  if (!end && fields.endOccurrence != null)
    throw new AccessError(
      "Enter an end time before choosing its occurrence.",
      400,
    );
  if (fields.durationMinutes != null) {
    if (
      typeof fields.durationMinutes !== "number" ||
      !Number.isInteger(fields.durationMinutes) ||
      fields.durationMinutes < 1 ||
      fields.durationMinutes > 10080
    )
      throw new AccessError(
        "Choose a duration between 1 and 10,080 minutes.",
        400,
      );
    const instant = new Date(
      new Date(parsed.at!).getTime() + fields.durationMinutes * 60000,
    );
    if (end && new Date(parseWorkDate(end, zone).at!).getTime() !== instant.getTime())
      throw new AccessError("The end time does not match the duration. Ask which to use.", 400);
    end = instantInput(instant, zone);
    values.durationMinutes = fields.durationMinutes;
  } else if (!end && event?.date && event.endDate && fields.end !== "") {
    end = instantInput(
      new Date(
        new Date(parsed.at!).getTime() +
          event.endDate.getTime() -
          event.date.getTime(),
      ),
      zone,
    );
  }
  Object.assign(values, {
    start: start.local,
    timeZone: zone,
    startOccurrence: start.occurrence ?? null,
    ...(fields.durationMinutes == null
      ? {
          end: end?.local ?? (fields.end === "" ? "" : null),
          endOccurrence: end?.occurrence ?? null,
        }
      : {}),
  });
  return { kind, start, end };
}

async function inspectEvent(
  db: DB,
  actor: Actor,
  draft: CalendarDraft,
  accountZone: string,
  provisionalTaskTitle?: string,
) {
  const fields = allowedFields(draft.values, [
    "title",
    "description",
    "activityLabel",
    "completion",
    "timingKind",
    "start",
    "end",
    "timeZone",
    "startOccurrence",
    "endOccurrence",
    "durationMinutes",
    "scope",
    "frequency",
    "repeatUntil",
    "linkedTaskId",
  ]);
  const session = draft.kind === "task-session";
  const update = draft.kind === "event-update";
  const event =
    (update &&
      draft.targetId &&
      (await db.event.findFirst({
        where: {
          id: draft.targetId,
          userId: actor.id,
          conversions: { none: { active: true, mode: "PLACEHOLDER" } },
        },
        include: {
          recurrence: {
            select: {
              revision: true,
              frequency: true,
              until: true,
              active: true,
            },
          },
        },
      }))) ||
    null;
  if (update && !event)
    throw new AccessError("Choose a saved event or work session.", 404);
  const completion = fields.completion;
  if (completion != null) {
    if (!event || (completion !== "COMPLETED" && completion !== "INCOMPLETE"))
      throw new AccessError("Choose a completion status for a saved event.", 400);
    if (fields.scope === "SERIES")
      throw new AccessError("Complete each occurrence individually.", 400);
  }
  if (!session && fields.durationMinutes != null)
    throw new AccessError(
      "Enter an exact end time, or leave the event without an end time.",
      400,
    );
  if (update && fields.linkedTaskId != null)
    throw new AccessError(
      "Edit links on the existing Calendar event form.",
      400,
    );
  if (session && fields.linkedTaskId != null)
    throw new AccessError("Review the selected session task.", 400);
  if (session || event?.kind === "WORK_SESSION")
    await assertWriteAccess(db, ["work.read", "work.schedule"], actor);
  const task =
    session && provisionalTaskTitle !== undefined
      ? { id: 0, revision: 0, title: provisionalTaskTitle, activityType: null }
      : session || fields.linkedTaskId != null
      ? await ownedTask(
          db,
          actor,
          session ? draft.targetId : workId(fields.linkedTaskId),
        )
      : null;
  if (task) await assertWriteAccess(db, "work.read", actor);
  const revisions: CalendarRevisions = {
    task: session ? task!.revision : null,
    project: null,
  };
  if (event) revisions.event = event.revision;
  if (event?.recurrence) revisions.series = event.recurrence.revision;
  if (task && !session) revisions.linkedTask = task.revision;
  const values: AssistantProposalValues = {};
  const before: AssistantProposalValues = {};
  const after: AssistantProposalValues = {};
  const body: Record<string, Prisma.InputJsonValue | null> = {};
  const scope = scopeFor(
    draft.kind === "event-create"
      ? null
      : fields.scope ?? (completion != null ? "CURRENT" : null),
    Boolean(event?.recurrence),
  );
  if (event?.recurrence) {
    values.scope = scope;
    after.scope = previewScope(scope);
    body.scope = scope;
    body.seriesRevision = event.recurrence.revision;
  }
  const zone = validTimeZone(
    (fields.timingKind === "ALL_DAY" ? null : fields.timeZone) ??
    event?.timeZone ?? accountZone,
  );
  const timing = eventTiming(fields, zone, values, event);
  if (!update && !timing)
    throw new AccessError(
      "Ask for a start time or confirm that this is an all-day event.",
      400,
    );
  if (session && timing?.kind !== "TIMED")
    throw new AccessError(
      "A work session requires a start and an end time or duration.",
      400,
    );
  if (timing) body.timing = timing;
  const kind = session ? "WORK_SESSION" : (event?.kind ?? "ORDINARY");
  if (session) body.kind = kind;
  for (const [key, field, max] of [
    ["title", "title", 500],
    ["description", "description", 50000],
    ["activityLabel", "type", 100],
  ] as const) {
    if (!Object.hasOwn(fields, key) && (key !== "title" || update)) continue;
    const raw =
      fields[key] ??
      (session && key === "title"
        ? `Work on ${task!.title}`.slice(0, 500)
        : null);
    const value = workText(raw, key, max, key !== "title");
    values[key] = value;
    after[key] = value;
    if (event) before[key] = event[field];
    body[field] = value;
  }
  if (event && completion != null) {
    const completed = completion === "COMPLETED";
    values.completion = completion;
    before.completion = event.completed ? "Completed" : "Incomplete";
    after.completion = completed ? "Completed" : "Incomplete";
    body.completed = completed;
  }
  if (task && !session) {
    values.linkedTaskId = task.id;
    after.linkedTaskId = task.title;
  }
  if (task && provisionalTaskTitle === undefined) {
    body.links = [
      {
        todoId: task.id,
        role: session ? "SESSION_TARGET" : "RELATED",
        revision: task.revision,
      },
    ];
    if (session && task.activityType)
      after.activityLabel = task.activityType.name;
  }
  const current = {
    kind,
    date: event?.date ?? null,
    endDate: event?.endDate ?? null,
    timeZone: event?.timeZone ?? null,
    allDayStart: event?.allDayStart ?? null,
    allDayEnd: event?.allDayEnd ?? null,
  };
  const next = { ...current, ...parseEventFields(body) };
  checkEventTimes(next);
  if (
    timing &&
    scope === "SERIES" &&
    event?.recurrence?.until &&
    fields.frequency == null
  ) {
    const anchor =
      next.allDayStart ??
      (next.date
        ? localParts(next.date, next.timeZone || accountZone).slice(0, 10)
        : null);
    if (anchor && event.recurrence.until < anchor)
      throw new AccessError("The new date is after the series end.", 400);
  }
  if (timing) {
    const times = (row: typeof current, preview: AssistantProposalValues) => {
      if (row.allDayStart && row.allDayEnd) {
        preview.start = allDayLabel(
          row.allDayStart,
          previousDay(row.allDayEnd),
          accountZone,
        );
        preview.end = null;
      } else {
        preview.start = dateLabel(
          { date: null, at: row.date, timeZone: row.timeZone },
          accountZone,
        );
        preview.end = dateLabel(
          { date: null, at: row.endDate, timeZone: row.timeZone },
          accountZone,
        );
      }
    };
    if (event) times(current, before);
    times(next, after);
  }
  if (fields.frequency != null) {
    if (event?.recurrence && scope !== "SERIES")
      throw new AccessError(
        "Choose the entire series to change its repeat rule.",
        400,
      );
    const rule =
      fields.frequency === "NONE"
        ? null
        : repeatRule({
            frequency: fields.frequency,
            until: fields.repeatUntil,
          });
    if (rule && !next.date && !next.allDayStart)
      throw new AccessError("A repeating event requires a date.", 400);
    const anchor =
      next.allDayStart ??
      (next.date
        ? localParts(next.date, next.timeZone || accountZone).slice(0, 10)
        : null);
    if (rule?.until && anchor && rule.until < anchor)
      throw new AccessError(
        "The repeat end date cannot precede this occurrence.",
        400,
      );
    if (!rule && fields.repeatUntil != null)
      throw new AccessError(
        "Remove the repeat end date when stopping the series.",
        400,
      );
    if (rule || event?.recurrence?.active)
      body.recurrence = rule ?? { frequency: "" };
    values.frequency = fields.frequency as string;
    values.repeatUntil = rule?.until ?? null;
    before.frequency = repeatLabel(
      event?.recurrence?.active ? event.recurrence : null,
    );
    after.frequency = repeatLabel(rule);
  } else if (fields.repeatUntil != null) {
    throw new AccessError("Choose a frequency for the repeat end date.", 400);
  }
  if (!Object.keys(after).some((key) => key !== "scope"))
    throw new AccessError("Choose at least one event field to change.", 400);
  const target = event
    ? { title: event.title, href: `/events/${event.id}` }
    : task && provisionalTaskTitle === undefined
      ? { title: task.title, href: `/todos/${task.id}#task-dates` }
      : null;
  return {
    args: { targetId: draft.targetId, values, revisions, calendar: { body } },
    preview: { target, before, after },
  };
}

export async function previewNewTaskSession(
  db: DB, actor: Actor, draft: CalendarDraft, title: string,
) {
  return (await inspectEvent(db, actor, draft, actor.timeZone || APP_TIME_ZONE, title)).preview;
}

export async function inspectCalendarDraft(
  db: DB,
  actor: Actor,
  draft: CalendarDraft,
  postponeDays?: number,
): Promise<{
  args: {
    targetId: number | null;
    values: AssistantProposalValues;
    revisions: CalendarRevisions;
    calendar: CalendarCommand;
  };
  preview: Pick<AssistantProposalView, "target" | "before" | "after">;
}> {
  const zone = actor.timeZone || APP_TIME_ZONE;
  return draft.kind === "task-deadline" || draft.kind === "task-followup"
    ? inspectTaskDate(db, actor, draft, zone, undefined, postponeDays)
    : inspectEvent(db, actor, draft, zone);
}

export async function applyCalendarProposal(
  kind: CalendarKind,
  targetId: number | null,
  calendar: CalendarCommand,
  revisions: { task: number | null; event?: number; series?: number },
  command: WorkCommand,
  seriesKey: string,
) {
  if (kind === "event-update") {
    await patchEvent(targetId!, calendar.body, {
      ...command,
      revision: revisions.event,
    });
    return `/events/${targetId}`;
  }
  if (kind === "event-create" || kind === "task-session") {
    const saved = (await createEvent(calendar.body, command)) as { id: number };
    return `/events/${saved.id}`;
  }
  const saved = (await taskDateCommand(targetId!, calendar.body, command)) as {
    revision: number;
  };
  if (calendar.repeat)
    await saveRecurrence(
      "TASK",
      targetId!,
      { ...calendar.repeat, sourceRevision: saved.revision },
      {
        ...command,
        requestKey: seriesKey,
        revision: revisions.series,
      },
    );
  return `/todos/${targetId}#task-dates`;
}
