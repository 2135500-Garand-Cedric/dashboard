import "server-only";
import { modelTime } from "../temporal";
import type { Prisma } from "@/generated/prisma";
import type { Actor } from "@/lib/accounts/context.mjs";
import { AccessError } from "@/lib/accounts/policy";
import { calendarEventOverlap } from "@/lib/work-management/calendar-server";
import { calendarDate, dayStart, localInstants, nextCalendarDate } from "@/lib/work-management/dates";
import { defaultQueryPageSize, maxQueryPage, pageMetadata, queryNumber, type StructuredResult } from "./structured-query";
import { entities } from "./entity-registry";

export const availabilityBounds = { days: 7, minDuration: 30, maxDuration: 720, start: "09:00", end: "17:00" } as const;

type Interval = { start: number; end: number };

export function freeWindows(range: Interval, busy: readonly Interval[], minimumMs: number) {
  const result: Interval[] = [];
  let start = range.start;
  for (const event of busy.slice().sort((a, b) => a.start - b.start)) {
    if (event.end <= start) continue;
    if (event.start >= range.end) break;
    if (event.start - start >= minimumMs) result.push({ start, end: event.start });
    start = Math.max(start, event.end);
  }
  if (range.end - start >= minimumMs) result.push({ start, end: range.end });
  return result;
}

function wallBoundary(day: string, value: unknown, fallback: string, timeZone: string) {
  const time = value ?? fallback;
  if (typeof time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw new AccessError("Choose a local time in HH:MM format.", 400);
  const matches = localInstants(`${day}T${time}`, timeZone);
  if (matches.length !== 1)
    throw new AccessError("Choose hours outside an ambiguous or missing local time.", 400);
  return matches[0].getTime();
}

export async function calendarAvailability(
  db: Prisma.TransactionClient,
  actor: Actor,
  args: Record<string, unknown>,
  timeZone: string,
  canReadTasks: boolean,
  today: string,
): Promise<StructuredResult> {
  const from = calendarDate(args.from ?? today);
  const through = calendarDate(args.through ?? from);
  const days = (Date.parse(through) - Date.parse(from)) / 86_400_000;
  if (days < 0 || days >= availabilityBounds.days || through >= "9999-12-31")
    throw new AccessError(`Choose an inclusive availability range of at most ${availabilityBounds.days} days.`, 400);
  const minimum = queryNumber(args.durationMinutes, availabilityBounds.maxDuration, "minimum duration in minutes", availabilityBounds.minDuration);
  const page = queryNumber(args.page, maxQueryPage, "page", 1);
  const ranges: Interval[] = [];
  for (let day = from; day <= through; day = nextCalendarDate(day)) {
    const start = wallBoundary(day, args.startTime, availabilityBounds.start, timeZone);
    const end = wallBoundary(day, args.endTime, availabilityBounds.end, timeZone);
    if (end <= start) throw new AccessError("Choose a daily end time after the start time.", 400);
    ranges.push({ start, end });
  }

  const after = nextCalendarDate(through);
  const busyKinds = canReadTasks ? ["ORDINARY", "WORK_SESSION"] : ["ORDINARY"];
  const [gap, events] = await Promise.all([
    db.recurrenceSeries.findFirst({
      where: {
        userId: actor.id, kind: "EVENT", active: true,
        anchor: { lt: after }, generatedThrough: { lt: after },
        AND: [
          { OR: [{ until: null }, { until: { gt: db.recurrenceSeries.fields.generatedThrough } }] },
          { OR: busyKinds.map((kind) => ({ template: { path: ["data", "kind"], equals: kind } })) },
        ],
      },
      select: { id: true },
    }),
    db.event.findMany({
      where: {
        AND: [
          entities.events.scope(actor, "active"),
          { kind: { in: busyKinds } },
          calendarEventOverlap(dayStart(from, timeZone), dayStart(after, timeZone), from, after),
        ],
      },
      select: { date: true, endDate: true, allDayStart: true, allDayEnd: true },
      take: 401,
    }),
  ]);
  if (gap) return {
    status: "unavailable",
    message: "Recurring events have not been saved through the requested dates. Open Calendar for that range before checking availability again.",
  };
  if (events.length > 400) return {
    status: "invalid", message: "Too many commitments in this range. Choose fewer days.",
  };
  const dayBoundaries = new Map<string, number>();
  function atStart(day: string) {
    if (!dayBoundaries.has(day)) dayBoundaries.set(day, dayStart(day, timeZone).getTime());
    return dayBoundaries.get(day)!;
  }
  const busy = events.flatMap((event) => {
    if (event.allDayStart && event.allDayEnd) return [{
      start: atStart(event.allDayStart < from ? from : event.allDayStart),
      end: atStart(event.allDayEnd > after ? after : event.allDayEnd),
    }];
    // A timed item with no end marks a point on the calendar. Treat that
    // minute as busy so a suggested start cannot coincide with the event.
    return event.date ? [{
      start: event.date.getTime(),
      end: event.endDate?.getTime() ?? event.date.getTime() + 60_000,
    }] : [];
  });
  const windows = ranges.flatMap((range) => freeWindows(range, busy, minimum * 60_000));
  const limit = defaultQueryPageSize;
  const skip = (page - 1) * limit;
  const free = windows.slice(skip, skip + limit).map(({ start, end }) => {
    const from = modelTime(new Date(start), timeZone);
    const through = modelTime(new Date(end), timeZone);
    return {
      start: from.instant, end: through.instant, startLocal: from.local, endLocal: through.local, timeZone,
      minutes: (end - start) / 60_000,
    };
  });
  return {
    status: "ok", entity: "calendar_availability", totalCount: windows.length,
    ...pageMetadata(page, limit, windows.length > skip + free.length),
    summary: {
      from, through, timeZone, minimumMinutes: minimum,
      startTime: args.startTime ?? availabilityBounds.start, endTime: args.endTime ?? availabilityBounds.end,
      workSessionsIncluded: canReadTasks, free,
    },
    provenance: { title: "Calendar availability", href: "/events" },
  };
}
