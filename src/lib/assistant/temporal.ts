import "server-only";
import { AccessError } from "@/lib/accounts/policy";
import { localInstants, localParts } from "@/lib/work-management/dates";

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
