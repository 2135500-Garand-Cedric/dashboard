export type StoredWorkDate = {
  date: string | null;
  at: Date | string | null;
  timeZone: string | null;
};
export function localParts(value: Date | string, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(value));
  const get = (type: string) => parts.find((part) => part.type === type)!.value;
  return `${get("year").padStart(4, "0")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}`;
}
export function localToday(now: Date, timeZone: string): string {
  return localParts(now, timeZone).slice(0, 10);
}
export function localDaysAgo(
  timestamp: string | null | undefined,
  now: Date,
  timeZone: string,
): number | null {
  if (!timestamp || !Number.isFinite(Date.parse(timestamp))) return null;
  const today = Date.parse(localToday(now, timeZone));
  const previous = Date.parse(localToday(new Date(timestamp), timeZone));
  return Math.max(0, (today - previous) / 86400000);
}
export function describeWorkDate(
  value: StoredWorkDate,
  timeZone = value.timeZone || "UTC",
): string {
  return value.date
    ? `${value.date} · date only`
    : value.at
      ? localParts(value.at, timeZone).slice(0, 16).replace("T", " ")
      : "None";
}

export function shortTaskDate(
  date: string | null,
  at: string | null,
  timeZone: string,
) {
  if (!date && !at) return "";
  const now = new Date();
  const instant = new Date(at ?? `${date}T12:00:00Z`);
  const day = date ?? localToday(instant, timeZone);
  const today = localToday(now, timeZone);
  const tomorrow = new Date(`${today}T12:00:00Z`);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const label =
    day === today
      ? "Today"
      : day === tomorrow.toISOString().slice(0, 10)
        ? "Tomorrow"
        : new Intl.DateTimeFormat("en-US", {
            month: "short",
            day: "numeric",
            timeZone: date ? "UTC" : timeZone,
          }).format(instant);
  if (!at) return label;
  return `${label}, ${new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone }).format(instant)}`;
}
