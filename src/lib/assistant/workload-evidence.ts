import "server-only";
import type { ProviderToolExchange } from "@/lib/ai/provider";
import { localToday, nextCalendarDate } from "@/lib/work-management/dates";
import type { AssistantSourceLink } from "./contracts";
import { resolvedProjectEvidence } from "./task-query-evidence";

export function workloadIntent(message: string) {
  const match = /\boverdue tasks in ([\p{L}\p{N}][\p{L}\p{N} '&-]{0,159})(?=[,.;!?])/iu.exec(message);
  if (!match || !/\b(?:calendar|agenda)\b/i.test(message) || !/\btomorrow\b/i.test(message)) return;
  return { names: match[1].split(/\s+and\s+/i).map((name) => name.trim()),
    availability: /\b(?:when|availability|free|schedule)\b/i.test(message) };
}

type Page = { page: number; totalCount: number; pageSize?: number; hasMore: boolean };
type Context = Page & {
  entity: string;
  source?: string;
  records?: { id: number; reference: string; fields?: { projectId?: number } }[];
  summary?: { kind?: string; projectIds?: number[]; from?: string; through?: string; timeZone?: string; startTime?: string;
    endTime?: string; minimumMinutes?: number; free?: { start: string; end: string }[] };
};

function completeSeries(rows: Context[], keys: (page: Context) => string[]) {
  const pages = new Map(rows.map((row) => [row.page, row]));
  const first = pages.get(1);
  if (!first) return false;
  const observed = new Set<string>();
  for (let page = 1; pages.has(page); page++) {
    const current = pages.get(page)!;
    if (current.totalCount !== first.totalCount || current.pageSize !== first.pageSize) return false;
    for (const key of keys(current)) {
      if (observed.has(key)) return false;
      observed.add(key);
    }
    if (!current.hasMore) return observed.size === first.totalCount;
  }
  return false;
}

export function verifyWorkload(
  intent: NonNullable<ReturnType<typeof workloadIntent>>,
  exchanges: readonly ProviderToolExchange[],
  sources: readonly AssistantSourceLink[],
  now: Date,
  zone: string,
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
    if (completeSeries(pages, (entry) => entry.records?.map(({ id }) => String(id)) ?? []))
      for (const id of ids) covered.add(id);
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
    return [...scopes.values()].some((pages) => completeSeries(pages, (entry) => entity === "agenda"
      ? entry.records?.map(({ reference }) => reference) ?? []
      : entry.summary?.free?.map(({ start, end }) => `${start}/${end}`) ?? []));
  }
  return [
    ...(!overdue ? ["scoped overdue tasks"] : []),
    ...(!day("agenda") ? ["Calendar agenda"] : []),
    ...(intent.availability && !day("calendar_availability") ? ["Calendar availability"] : []),
  ];
}
