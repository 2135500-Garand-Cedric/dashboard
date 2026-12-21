import "server-only";
import { effectiveDeadline } from "./temporal";
import type { ProviderToolExchange } from "@/lib/ai/provider";
import { localToday, nextCalendarDate } from "@/lib/work-management/dates";
import type { AssistantSourceLink } from "./contracts";
import { resolvedProjectEvidence } from "./task-query-evidence";

export function workloadIntent(message: string) {
  const match = /\b(?:overdue tasks (?:in|for)|tasks are overdue in) ([\p{L}\p{N}][\p{L}\p{N} '&-]{0,159}?)(?=[,.;!?]| and (?:check|review|look at) )/iu.exec(message);
  if (!match || !/\b(?:calendar|agenda|booked|commitments?)\b/i.test(message) || !/\btomorrow\b/i.test(message)) return;
  return { names: match[1].split(/\s+and\s+/i).map((name) => name.trim()),
    availability: /\b(?:when|availability|free|schedule)\b/i.test(message) };
}

type Page = { page: number; totalCount: number; pageSize?: number; hasMore: boolean };
type Context = Page & {
  entity: string;
  source?: string;
  records?: { id: number; title?: string; reference: string; fields?: { projectId?: number; status?: string; priorityLevel?: string; startLocal?: string; endLocal?: string; allDayStart?: string } }[];
  summary?: { kind?: string; projectIds?: number[]; from?: string; through?: string; timeZone?: string; startTime?: string;
    endTime?: string; minimumMinutes?: number; free?: { start: string; end: string; startLocal?: string; endLocal?: string }[] };
};

function completeSeries(rows: Context[], keys: (page: Context) => string[]) {
  const pages = new Map(rows.map((row) => [row.page, row]));
  const first = pages.get(1);
  if (!first) return false;
  const observed = new Set<string>();
  const selected: Context[] = [];
  for (let page = 1; pages.has(page); page++) {
    const current = pages.get(page)!;
    if (current.totalCount !== first.totalCount || current.pageSize !== first.pageSize) return false;
    for (const key of keys(current)) {
      if (observed.has(key)) return false;
      observed.add(key);
    }
    selected.push(current);
    if (!current.hasMore) return observed.size === first.totalCount ? selected : false;
  }
  return false;
}

export function verifyWorkload(
  intent: NonNullable<ReturnType<typeof workloadIntent>>,
  exchanges: readonly ProviderToolExchange[],
  sources: readonly AssistantSourceLink[],
  now: Date,
  zone: string,
  verified?: Context[],
) {
  const authorized = new Map(sources.map((source) => [source.reference, source]));
  const projects = resolvedProjectEvidence(intent.names, exchanges, authorized);
  const expected = [...new Set([...projects.values()].map(({ id }) => id))].sort((a, b) => a - b);
  const tomorrow = nextCalendarDate(localToday(now, zone));
  const context: Context[] = exchanges.filter(({ name }) => name === "get_work_context").map(({ outputJson }) => JSON.parse(outputJson))
    .filter((entry) => entry.status === "ok");
  const cited = (entry: Context) =>
    !!(entry.source && authorized.has(entry.source)) || !!entry.records?.length &&
      entry.records.every(({ reference }) => authorized.has(reference));
  const deadlines = new Map<string, { ids: number[]; pages: Context[] }>();
  for (const entry of context) {
    const ids = entry.summary?.projectIds;
    if (entry.summary?.kind !== "overdue_deadlines" || !ids?.length || ids.some((id) => !expected.includes(id)) || !cited(entry)) continue;
    if (entry.records?.some(({ fields }) => fields && !ids.includes(fields.projectId ?? 0))) continue;
    const key = JSON.stringify([ids, entry.pageSize]);
    const series = deadlines.get(key) ?? { ids, pages: [] };
    series.pages.push(entry);
    deadlines.set(key, series);
  }
  const covered = new Set<number>();
  for (const { ids, pages } of deadlines.values()) {
    const series = completeSeries(pages, (entry) => entry.records?.map(({ id }) => String(id)) ?? []);
    if (series) {
      verified?.push(...series);
      for (const id of ids) covered.add(id);
    }
  }
  const overdue = projects.size === intent.names.length && expected.length === projects.size &&
    expected.every((id) => covered.has(id));
  function day(entity: string) {
    const scopes = new Map<string, Context[]>();
    for (const entry of context) {
      if (entry.entity !== entity || entry.summary?.from !== tomorrow || entry.summary?.through !== tomorrow ||
          entry.summary?.timeZone !== zone || !cited(entry)) continue;
      const key = JSON.stringify([entry.pageSize, entry.summary.startTime, entry.summary.endTime, entry.summary.minimumMinutes]);
      const pages = scopes.get(key) ?? [];
      pages.push(entry);
      scopes.set(key, pages);
    }
    for (const pages of scopes.values()) {
      const series = completeSeries(pages, (entry) => entity === "agenda"
        ? entry.records?.map(({ reference }) => reference) ?? []
        : entry.summary?.free?.map(({ start, end }) => `${start}/${end}`) ?? []);
      if (series) {
        verified?.push(...series);
        return true;
      }
    }
    return false;
  }
  return [
    ...(!overdue ? ["scoped overdue tasks"] : []),
    ...(!day("agenda") ? ["Calendar agenda"] : []),
    ...(intent.availability && !day("calendar_availability") ? ["Calendar availability"] : []),
  ];
}

// Only render complete page sets selected by the same scope checks as admission.
export function workloadFallback(
  intent: NonNullable<ReturnType<typeof workloadIntent>>,
  exchanges: readonly ProviderToolExchange[],
  sources: readonly AssistantSourceLink[],
  now: Date,
  zone: string,
  recommend = false,
) {
  const pages: Context[] = [];
  const missing = verifyWorkload(intent, exchanges, sources, now, zone, pages);
  if (missing.includes("scoped overdue tasks") || (!recommend && missing.length)) return;
  const verifiedSlots = !missing.length && intent.availability;
  const ranked: { label: string; priority: number; due: number; waiting: boolean }[] = [];
  const authorized = new Map(sources.map((source) => [source.reference, source]));
  const cited = new Set<string>();
  const tasks = new Map<number, string>();
  const agenda = new Map<string, string>();
  const slots = new Set<string>();
  const time = (local: string) => local.slice(11, 16);
  for (const page of pages) {
    if (page.source && authorized.has(page.source)) cited.add(page.source);
    for (const row of page.records ?? []) {
      const ref = authorized.has(row.reference) ? row.reference : page.source;
      if (!ref || !authorized.has(ref) || !row.fields || !row.title) return;
      cited.add(ref);
      const title = row.title.replace(/[\[\]\r\n]/g, " ");
      if (page.entity === "agenda") {
        const { startLocal, endLocal, allDayStart } = row.fields;
        const when = allDayStart ? "All day" : startLocal ?
          time(startLocal) + (endLocal ? "–" + time(endLocal) : "") : "Time unspecified";
        agenda.set(ref, `- ${when} · ${title} [${ref}]`);
      } else {
        const { label: due, time: instant } = effectiveDeadline(row.fields, zone);
        if (!due || due === "no deadline") return;
        const waiting = row.fields.status === "WAITING" ? " · WAITING" : "";
        if (!tasks.has(row.id)) {
          const level = row.fields.priorityLevel;
          ranked.push({ label: title + (level ? " · " + level : "") + " [" + ref + "]",
            priority: ["LOW", "NORMAL", "HIGH", "URGENT"].indexOf(level ?? ""), due: instant, waiting: !!waiting });
        }
        tasks.set(row.id, `- ${title} · ${due}${waiting} [${ref}]`);
      }
    }
    for (const slot of page.summary?.free ?? []) {
      if (!page.source || !authorized.has(page.source) || !slot.startLocal || !slot.endLocal) return;
      slots.add(`- ${time(slot.startLocal)}–${time(slot.endLocal)} [${page.source}]`);
    }
  }
  if (!cited.size) return;
  // Do not parse arbitrary model prose for times. Only offer complete windows
  // from the verified calculator, never agenda gaps inferred by the model.
  const advice = ranked.sort((a, b) => Number(a.waiting) - Number(b.waiting) ||
    b.priority - a.priority || a.due - b.due).map(({ label, waiting }) =>
    "- " + (waiting ? "Check the blocker before starting " : "Check dependencies before starting ") + label);
  const calendar = missing.includes("Calendar agenda") ? [] : [
    "Calendar · " + nextCalendarDate(localToday(now, zone)) + " · " + zone,
    ...(agenda.size ? agenda.values() : ["No commitments"]),
  ];
  return {
    text: [
      `Verified overdue tasks · ${intent.names.join(", ")}`, ...(tasks.size ? tasks.values() : ["None"]),
      ...calendar,
      ...(recommend && advice.length ? ["Suggested order by priority, then earliest deadline", ...advice] : []),
      ...(verifiedSlots ? ["Available windows", ...(slots.size ? slots : ["No matching windows"])] : []),
      ...(missing.length ? ["I could not verify a work period."] : []),
      ...(!recommend ? ["The final analysis could not be completed. No recommendations were generated."] : []),
    ].join("\n"),
    sources: sources.filter(({ reference }) => cited.has(reference)),
    strategy: "structured" as const, partial: !recommend || !!missing.length, verifiedWorkload: !missing.length,
  };
}
