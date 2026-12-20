import { getAppTimeZone } from "@/lib/time-zone-context";

// Intl formatters allocate native ICU memory. Reuse one per zone instead of
// constructing thousands per statistics request, and bound the process cache.
const dayFormatters = new Map<string, Intl.DateTimeFormat>();

export function torontoDateKey(date: Date): string {
  const timeZone = getAppTimeZone();
  let formatter = dayFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    if (dayFormatters.size >= 32) dayFormatters.delete(dayFormatters.keys().next().value!);
    dayFormatters.set(timeZone, formatter);
  }
  return formatter.format(date);
}

export function shiftDateKey(key: string, days: number): string {
  const date = new Date(`${key}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function torontoMidnight(key: string): Date {
  const target = new Date(`${key}T00:00:00Z`).getTime();
  let instant = target;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: getAppTimeZone(),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  for (let attempt = 0; attempt < 3; attempt++) {
    const parts = Object.fromEntries(
      formatter.formatToParts(new Date(instant)).map((part) => [part.type, part.value]),
    );
    const wallTime = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour),
      Number(parts.minute),
      Number(parts.second),
    );
    instant += target - wallTime;
  }
  return new Date(instant);
}

export function torontoDayRange(now = new Date()) {
  const day = torontoDateKey(now);
  return { start: torontoMidnight(day), end: torontoMidnight(shiftDateKey(day, 1)) };
}
