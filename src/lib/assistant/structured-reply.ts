import "server-only";
import type { ProviderToolExchange } from "@/lib/ai/provider";
import type { AssistantSourceLink } from "./contracts";
import { taskQueryEvidence, resolvedProjectEvidence } from "./task-query-evidence";
import type { readOnlyTaskCountIntent } from "./live-prompt";

type CountIntent = ReturnType<typeof readOnlyTaskCountIntent>;
type FieldValue = string | number | boolean | null;
type Filter = { field: string; op: string; value?: FieldValue | FieldValue[] };
type Group = { by: Record<string, FieldValue>; metrics?: Record<string, FieldValue>; label?: string; reference?: string };
type Aggregate = {
  entity: string; totalCount: number; archive?: "active" | "all" | "archived";
  page?: number; hasMore?: boolean; groups?: Group[]; metrics?: Record<string, FieldValue>;
};
type Query = Record<string, unknown> & { match?: string; filters?: Filter[] };
type Evidence = { name: string; args: Query; query: Query; data: Aggregate; source: AssistantSourceLink };

function count(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function cleanLabel(value: string) {
  return value.replace(/[\[\]\r\n]/g, " ").trim();
}

function displayValue(value: Filter["value"]): string {
  if (Array.isArray(value)) return value.map(displayValue).join(", ");
  if (value == null) return "empty";
  return typeof value === "string" ? cleanLabel(value) : String(value);
}

function missingGroupCounts(data: Aggregate) {
  return !!data.groups && (data.page !== 1 || data.hasMore !== false);
}

function metricLabels(metrics: Record<string, FieldValue>, omitCount = false) {
  return Object.entries(metrics).flatMap(([name, value]) => {
    if (name === "count" && (omitCount || !count(value))) return [];
    const label = name.replace(":", " ");
    return [name === "count" && Object.keys(metrics).length === 1 ? String(value) : `${label} ${displayValue(value)}`];
  });
}

function projectCounts(
  intent: NonNullable<CountIntent>,
  exchanges: readonly ProviderToolExchange[],
  authorized: ReadonlyMap<string, AssistantSourceLink>,
  aggregates: Evidence[],
  zone: string,
) {
  const projects = resolvedProjectEvidence(intent.projects, exchanges, authorized);
  const ids = new Set([...projects.values()].map(({ id }) => id));
  const observations = new Map<number, { count: number; source: AssistantSourceLink }>();
  for (const { name, args, data, source } of aggregates) {
    if (data.entity !== "tasks" || data.archive !== "active" || missingGroupCounts(data)) continue;
    const scope = taskQueryEvidence(name, args, zone, true);
    if (!scope?.exact || scope.parsed.operation !== "aggregate" || scope.ids.some((id) => !ids.has(id))) continue;
    if (!data.groups) {
      if (scope.ids.length === 1 && !scope.parsed.group.length)
        observations.set(scope.ids[0], { count: data.totalCount, source });
      continue;
    }
    if (scope.parsed.group.length !== 1 || scope.parsed.group[0] !== "projectId") continue;
    const counts = new Map<number, number>();
    for (const { by, metrics } of data.groups) {
      const id = by.projectId;
      if (Object.keys(by).length !== 1 || typeof id !== "number" || !scope.ids.includes(id) ||
          counts.has(id) || !count(metrics?.count)) break;
      counts.set(id, metrics.count);
    }
    if (counts.size !== data.groups.length || [...counts.values()].reduce((sum, value) => sum + value, 0) !== data.totalCount) continue;
    for (const id of scope.ids) observations.set(id, { count: counts.get(id) ?? 0, source });
    if (projects.size === intent.projects.length && scope.ids.length === projects.size) {
      return {
        text: [
          `I verified ${data.totalCount} incomplete, unarchived ${data.totalCount === 1 ? "task" : "tasks"} [${source.reference}].`,
          ...[...projects.values()].map(({ id, title }) => `- ${cleanLabel(title)} — ${counts.get(id) ?? 0}`),
        ].join("\n"), sources: [source],
      };
    }
  }
  if (!observations.size) return;
  const missing = intent.projects.filter((name) => !observations.has(projects.get(name)?.id ?? 0));
  const complete = !missing.length && ids.size === projects.size;
  const total = [...observations.values()].reduce((sum, row) => sum + row.count, 0);
  return {
    text: [
      complete ? `Total from the separately retrieved project counts: ${total} incomplete, unarchived tasks.`
        : `I verified some incomplete, unarchived task counts. The full breakdown remains unverified for ${missing.map(cleanLabel).join(", ")}.`,
      ...[...projects.values()].flatMap(({ id, title }) => {
        const row = observations.get(id);
        return row ? [`- ${cleanLabel(title)} — ${row.count} [${row.source.reference}]`] : [];
      }),
    ].join("\n"),
    sources: [...new Set([...observations.values()].map(({ source }) => source))],
    partial: !complete, separateSnapshots: true as const,
  };
}

const operators: Record<string, string> = {
  eq: "equals", ne: "excludes", lt: "before or below", lte: "at or below", gt: "after or above",
  gte: "at or above", contains: "contains", starts_with: "starts with", in: "in", is_null: "is empty", not_null: "is set",
};

export function verifiedStructuredReply(
  exchanges: readonly ProviderToolExchange[],
  sources: readonly AssistantSourceLink[],
  intent?: CountIntent,
  zone = "UTC",
) {
  const authorized = new Map(sources.map((source) => [source.reference, source]));
  const aggregates: Evidence[] = [];
  for (const exchange of exchanges) {
    if (exchange.name !== "query_records" && exchange.name !== "get_related_records") continue;
    // Only current, authorized executor outputs are eligible as evidence.
    const args = JSON.parse(exchange.argumentsJson);
    const query = exchange.name === "get_related_records" ? args.query : args;
    const data = JSON.parse(exchange.outputJson);
    if (data.status === "ok" && query?.operation === "aggregate" && count(data.totalCount)) {
      const source = authorized.get(data.source);
      if (source?.readOnly) aggregates.push({ name: exchange.name, args, query, data, source });
    }
  }
  const scoped = intent && projectCounts(intent, exchanges, authorized, aggregates, zone);
  if (scoped) return scoped;
  const candidate = aggregates.find(({ data }) => data.groups?.length && !missingGroupCounts(data)) ??
    aggregates.find(({ data }) => !!data.groups?.length) ?? aggregates.at(-1);
  if (!candidate) return;
  const { data, source, query } = candidate;
  const archive = { active: "unarchived ", all: "", archived: "archived " };
  const citations = new Set([source]);
  const rows = (data.groups ?? []).flatMap(({ by, metrics, label, reference }) => {
    const values = metricLabels(metrics ?? {});
    if (!values.length) return [];
    const groupSource = reference ? authorized.get(reference) : undefined;
    if (groupSource) citations.add(groupSource);
    const key = Object.entries(by).map(([name, value]) => `${name} ${displayValue(value)}`).join(", ");
    return [`- ${label && groupSource ? cleanLabel(groupSource.title) : key} — ${values.join(" · ")}${groupSource ? ` [${groupSource.reference}]` : ""}`];
  });
  const filters = (query.filters ?? []).map(({ field, op, value }) =>
    `${field} ${operators[op]}${value == null ? "" : ` ${displayValue(value)}`}`,
  );
  const metrics = metricLabels(data.metrics ?? {}, true);
  const entity = data.totalCount === 1 ? data.entity.replace(/s$/, "") : data.entity;
  return {
    text: [
      `I verified part of the request. The query matched ${data.totalCount} ${data.archive ? archive[data.archive] : ""}${entity} [${source.reference}].`,
      ...(data.archive === "all" ? ["The count includes archived records."] : []),
      ...(filters.length ? [`Filters (${query.match === "any" ? "any" : "all"}) · ${filters.join(" · ")}`] : []),
      ...(metrics.length ? [metrics.join(" · ")] : []),
      ...(missingGroupCounts(data) ? [`Only page ${data.page} of the group breakdown is shown.`] : []),
      ...rows,
    ].join("\n"),
    sources: [...citations],
    partial: true,
    separateSnapshots: false,
  };
}
