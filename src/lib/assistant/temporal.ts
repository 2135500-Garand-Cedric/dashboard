import "server-only";
import { AccessError } from "@/lib/accounts/policy";
import { dateSortInstant, localInstants, localParts } from "@/lib/work-management/dates";

export function modelTime(instant: Date, timeZone: string) {
  return { instant: instant.toISOString(), local: localParts(instant, timeZone), timeZone };
}

export function normalizeWallTime(value: string, timeZone: string, occurrence?: unknown) {
  const match = /^(\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d)?)(Z|[+-]\d\d:\d\d)?$/.exec(value);
  if (!match) throw new AccessError("Use YYYY-MM-DDTHH:MM, for example 2027-01-15T17:00.", 400);
  const [, wall, offset] = match;
  const candidates = localInstants(wall, timeZone);
  if (!candidates.length) throw new AccessError("This local time does not exist in the selected time zone. Choose a valid time.", 400);
  if (candidates.length > 1 && occurrence !== "earlier" && occurrence !== "later")
    throw new AccessError("The local time repeats. Explicitly choose occurrence earlier or later.", 400);
  const selected = occurrence === "later" ? candidates.at(-1)! : candidates[0];
  if (offset && Date.parse(value) !== selected.getTime())
    throw new AccessError("The timestamp offset conflicts with the selected time zone or occurrence. Use local YYYY-MM-DDTHH:MM.", 400);
  return wall;
}

// Date-only deadlines expire at the end of the account's local day.
export function effectiveDeadline(fields: Record<string, unknown>, zone: string) {
  const date = typeof fields.deadlineDate === "string" ? fields.deadlineDate : null;
  const at = fields.deadlineAt instanceof Date ? fields.deadlineAt :
    typeof fields.deadlineAt === "string" ? new Date(fields.deadlineAt) : null;
  const time = dateSortInstant({ date, at, timeZone: zone }, "deadline", zone);
  const label = at ? `${localParts(at, zone).slice(0, 16).replace("T", " ")} ${zone}` :
    date ?? (fields.deadlineDate === null && fields.deadlineAt === null ? "no deadline" : undefined);
  return { time, label };
}

// Interpret only explicit calendar-day offsets on an existing deadline.
// A request for a different clock time, date-only value or zone stays explicit.
export function postponementDays(message: string) {
  const match = /\b(?:postpone|push(?: back)?|move|delay|extend)\b[^.!?\n]{0,140}?\b(?:deadline|due date)\s+(?:(?:of|for)\s+[^.!?\n]{1,140}?\s+by\s+|(?:back\s+)?(?:by\s+)?)(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:calendar )?days?\b/i.exec(message);
  if (!match || /\b(?:at\s+\d|noon|midnight|date.only|without (?:a )?time|remove (?:the )?time|time ?zone|utc|gmt|[a-z]+\/[a-z_]+)\b|\d{1,2}:\d\d|\d\s*(?:am|pm)\b/i.test(message)) return;
  const days = Number(match[1]) || "zero one two three four five six seven eight nine ten".split(" ").indexOf(match[1].toLowerCase());
  if (!Number.isSafeInteger(days) || days < 1) throw new AccessError("Specify a positive whole number of days.", 400);
  return days;
}

export function shiftedDeadline(task: { deadlineDate: string | null; deadlineAt: Date | null; deadlineTimeZone: string | null }, days: number, accountZone: string) {
  const timeZone = task.deadlineTimeZone || accountZone;
  const local = task.deadlineAt ? localParts(task.deadlineAt, timeZone) : null;
  const day = local?.slice(0, 10) ?? task.deadlineDate;
  if (!day) throw new AccessError("There is no current deadline to postpone. Specify a new deadline.", 400);
  const shifted = new Date(day + "T00:00:00Z");
  shifted.setUTCDate(shifted.getUTCDate() + days);
  if (!Number.isFinite(shifted.getTime()) || shifted.getUTCFullYear() > 9999)
    throw new AccessError("The postponed date is out of range.", 400);
  const date = shifted.toISOString().slice(0, 10);
  if (!local) return { date };
  const clock = local.endsWith(":00") ? local.slice(10, 16) : local.slice(10);
  return { start: date + clock, timeZone };
}
