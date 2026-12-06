import "server-only";
import type { Prisma } from "@/generated/prisma";
import type { Actor } from "@/lib/accounts/context.mjs";
import { AccessError, allowedFields } from "@/lib/accounts/policy";
import { calendarDate, dayStart } from "@/lib/work-management/dates";
import { getEntity, type Entity, type Field, type GroupRow, type RecordRow, type Where } from "./entity-registry";

export const maxQueryPage = 200;
const listLimit = 8;
const maxExcerptLength = 320;
const queryKeys = ["entity", "operation", "archive", "select", "filters", "match", "sort", "page", "limit", "groupBy", "metrics"];
export const filterOperators = ["eq", "ne", "lt", "lte", "gt", "gte", "contains", "starts_with", "in", "is_null", "not_null"] as const;
const metricColumns = { sum: "_sum", avg: "_avg", min: "_min", max: "_max" } as const;
export const metricNames = ["count", "sum", "avg", "min", "max"] as const;
type Metric = { fn: typeof metricNames[number]; field: string | null };
type Sort = Record<string, "asc" | "desc" | Record<string, "asc" | "desc">>;
type View = "active" | "all" | "archived";

export type StructuredSource = { title: string; href: string };
export type StructuredRow = StructuredSource & { id: number; fields: RecordRow; clippedFields?: string[] };
export type StructuredResult =
  | { status: "invalid" | "unavailable"; message?: string }
  | {
      status: "ok";
      entity?: string;
      totalCount?: number;
      archive?: View;
      page?: number;
      pageSize?: number;
      hasMore?: boolean;
      nextPage?: number;
      pageLimitReached?: boolean;
      clipped?: boolean;
      records?: StructuredRow[];
      groups?: ReadonlyArray<{ by: RecordRow; metrics?: RecordRow; related?: StructuredSource }>;
      metrics?: RecordRow;
      summary?: Record<string, unknown>;
      provenance?: StructuredSource;
    };

function invalid(message: string): never {
  throw new AccessError(message, 400);
}

export function queryNumber(value: unknown, maximum: number, label: string, fallback?: number) {
  if (value == null && fallback !== undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > maximum)
    return invalid(`Choose a valid ${label}.`);
  return value;
}

function array(value: unknown, limit: number, label: string): unknown[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > limit)
    return invalid(`Use at most ${limit} ${label}.`);
  return value;
}

function field(entity: Entity, key: unknown, use: "select" | "query" | "group" = "query") {
  if (typeof key !== "string" || !Object.hasOwn(entity.fields, key))
    return invalid(`Choose an allowed field for ${entity.name}.`);
  const spec = entity.fields[key];
  if ((use !== "select" && spec.selectOnly) || (use === "group" && !spec.group))
    return invalid("This field does not support that operation.");
  return { key, spec };
}

function scalar(value: unknown, spec: Field, timeZone: string) {
  switch (spec.kind) {
    case "id":
      return queryNumber(value, 2_147_483_647, "record ID");
    case "number":
      if (typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= 2_147_483_647)
        return value;
      break;
    case "boolean":
      if (typeof value === "boolean") return value;
      break;
    case "enum":
      if (typeof value === "string" && spec.values?.includes(value)) return value;
      break;
    case "text":
      if (typeof value === "string" && value.trim() && value.length <= 120 && !value.includes("\0")) return value;
      break;
    case "date":
      return calendarDate(value);
    case "instant":
      if (typeof value === "string" && /^\d{4}-\d\d-\d\d$/.test(value))
        return dayStart(calendarDate(value), timeZone);
      if (typeof value === "string" &&
          /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) {
        calendarDate(value.slice(0, 10));
        const timestamp = new Date(value);
        if (Number.isFinite(timestamp.getTime())) return timestamp;
      }
  }
  return invalid(`Choose a supported ${spec.kind} value for the filter.`);
}

function predicate(entity: Entity, raw: unknown, timeZone: string): Where {
  const input = allowedFields(raw, ["field", "op", "value"]);
  const { key, spec } = field(entity, input.field);
  const { op, value } = input;
  if (op === "is_null" || op === "not_null") {
    if (value != null || !spec.nullable) return invalid("Use a nullable field and leave its value null.");
    return { [key]: op === "is_null" ? null : { not: null } };
  }
  if (op === "in") {
    const entries = array(value, 10, "filter values");
    if (!entries.length) return invalid("Provide at least one filter value.");
    return { [key]: { in: entries.map((entry) => scalar(entry, spec, timeZone)) } };
  }
  if (op === "eq" || op === "ne")
    return { [key]: { [op === "eq" ? "equals" : "not"]: scalar(value, spec, timeZone) } };
  if ((op === "contains" || op === "starts_with") && spec.kind === "text") {
    const text = scalar(value, spec, timeZone);
    if (typeof text !== "string" || text.trim().length < 2)
      return invalid("Enter at least two characters for a text match.");
    return { [key]: {
      [op === "contains" ? "contains" : "startsWith"]: text.replace(/[\\%_]/g, "\\$&"),
      mode: "insensitive",
    } };
  }
  if ((op === "lt" || op === "lte" || op === "gt" || op === "gte") &&
      ["id", "number", "date", "instant"].includes(spec.kind))
    return { [key]: { [op]: scalar(value, spec, timeZone) } };
  return invalid("The field does not support this comparison.");
}

export function parseStructuredQuery(value: unknown, timeZone: string, visibleEntity?: Entity) {
  const args = allowedFields(value, queryKeys);
  const entity = visibleEntity ?? getEntity(args.entity);
  if (!entity) return invalid("Choose an available entity.");
  const operation = args.operation ?? "list";
  if (operation !== "list" && operation !== "aggregate" && operation !== "distinct")
    return invalid("Choose list, aggregate, or distinct.");
  const archive = args.archive ?? "active";
  if ((archive !== "active" && archive !== "archived" && archive !== "all") || (!entity.archive && archive !== "active"))
    return invalid("This entity does not support that archive filter.");
  const page = queryNumber(args.page, maxQueryPage, "page", 1);
  const requestedLimit = queryNumber(args.limit, entity.maxRows, "result limit", listLimit);
  const selections = array(args.select, 8, "selected fields");
  const filters = array(args.filters, 8, "filters").map((item) => predicate(entity, item, timeZone));
  if (args.match != null && args.match !== "all" && args.match !== "any")
    return invalid("Choose whether all or any filters must match.");
  const group = [...new Set(array(args.groupBy, 2, "group fields").map((item) => field(entity, item, "group").key))];
  const metrics = array(args.metrics, 5, "metrics").map((item): Metric => {
    const metric = allowedFields(item, ["fn", "field"]);
    if (metric.fn === "count" && metric.field == null) return { fn: "count", field: null };
    if (metric.fn !== "sum" && metric.fn !== "avg" && metric.fn !== "min" && metric.fn !== "max")
      return invalid("Choose a supported aggregation.");
    const { key, spec } = field(entity, metric.field);
    const allowed = metric.fn === "sum" || metric.fn === "avg" ? ["number"] : ["number", "date", "instant"];
    if (!allowed.includes(spec.kind)) return invalid("Choose a compatible field for this aggregation.");
    return { fn: metric.fn, field: key };
  });
  if (
    (operation === "list" && (group.length || metrics.length)) ||
    (operation !== "list" && selections.length) ||
    (operation === "distinct" && (!group.length || metrics.length)) ||
    (operation === "aggregate" && !group.length && page !== 1)
  ) return invalid("Use list for field selection, aggregate for metrics, or distinct for grouped values.");
  if (operation === "aggregate" && !metrics.length) metrics.push({ fn: "count", field: null });

  const sorts = array(args.sort, 3, "sort fields");
  if (operation !== "list" && !group.length && sorts.length)
    return invalid("Sorting an aggregate requires group fields.");
  const order: Sort[] = [];
  const usedSorts = new Set<string>();
  for (const item of sorts) {
    const sort = allowedFields(item, ["field", "direction"]);
    if (sort.direction !== "asc" && sort.direction !== "desc")
      return invalid("Choose asc or desc.");
    const count = sort.field === "count" && operation === "aggregate" && group.length > 0;
    const key = count ? "count" : field(entity, sort.field).key;
    if (usedSorts.has(key) || (operation !== "list" && !count && !group.includes(key)))
      return invalid("Use distinct sort fields from the result groups.");
    usedSorts.add(key);
    order.push(count ? { _count: { id: sort.direction } } : { [key]: sort.direction });
  }
  for (const key of operation === "list" ? ["id"] : group)
    if (!usedSorts.has(key)) order.push({ [key]: "asc" });
  const selected = [...new Set((selections.length ? selections : entity.defaults)
    .map((item) => field(entity, item, "select").key)
    .filter((key) => key !== "id" && key !== entity.titleField))];
  const limit = selected.some((key) => entity.fields[key].selectOnly) ? Math.min(requestedLimit, listLimit) : requestedLimit;
  return {
    entity, operation, archive: archive as View, page, limit, selected, group, metrics, order,
    filters: filters.length ? { [args.match === "any" ? "OR" : "AND"]: filters } : {},
  };
}
type Query = ReturnType<typeof parseStructuredQuery>;

export function pageMetadata(page: number, pageSize: number, hasMore: boolean) {
  return {
    page, pageSize, hasMore,
    ...(hasMore && page < maxQueryPage ? { nextPage: page + 1 } : {}),
    ...(hasMore && page === maxQueryPage ? { pageLimitReached: true } : {}),
  };
}

function selectFields(keys: readonly string[]): Record<string, true> {
  return Object.fromEntries(keys.map((key) => [key, true]));
}

export function recordView(entity: Entity, fields: readonly string[], row: RecordRow): StructuredRow {
  const id = Number(row.id);
  const fullTitle = String(row[entity.titleField]);
  const title = fullTitle.slice(0, 180);
  const clippedFields = fullTitle.length > title.length ? [entity.titleField] : [];
  const projected = Object.fromEntries(fields.map((key) => {
    const value = row[key];
    if (typeof value !== "string" || value.length <= maxExcerptLength) return [key, value];
    clippedFields.push(key);
    return [key, value.slice(0, maxExcerptLength)];
  }));
  return {
    id, title, href: `${entity.href}/${id}`, fields: projected,
    ...(clippedFields.length ? { clippedFields } : {}),
  };
}

function selectMetrics(metrics: Metric[]) {
  const columns: Partial<Record<typeof metricColumns[keyof typeof metricColumns], Record<string, true>>> = {};
  for (const { fn, field } of metrics) {
    if (fn === "count" || !field) continue;
    (columns[metricColumns[fn]] ??= {})[field] = true;
  }
  return columns;
}

function metricValues(metrics: Metric[], row: GroupRow | Record<string, RecordRow>, count: number): RecordRow {
  return Object.fromEntries(metrics.map(({ fn, field }) => {
    if (fn === "count" || !field) return ["count", count];
    const columns = row[metricColumns[fn]] as RecordRow | undefined;
    return [`${fn}:${field}`, columns?.[field] ?? null];
  }));
}

export async function queryRecords(db: Prisma.TransactionClient, actor: Actor, query: Query, extra: Where = {}): Promise<StructuredResult> {
  const { entity, operation, archive, page, limit, selected, group, metrics, order, filters } = query;
  const where: Where = { AND: [entity.scope(actor, archive), filters, extra] };
  const read = entity.reader(db);
  const totalCount = await read.count({ where });
  const provenance = { title: `${entity.name} · ${totalCount} matching ${totalCount === 1 ? "record" : "records"}`, href: entity.href };
  const common = { status: "ok", entity: entity.name, totalCount, ...(entity.archive && { archive }) } as const;
  const skip = (page - 1) * limit;
  if (operation === "list") {
    const rows = totalCount > skip ? await read.findMany({
      where, select: selectFields(["id", entity.titleField, ...selected]), orderBy: order, skip, take: limit,
    }) : [];
    const records = rows.map((row) => recordView(entity, selected, row));
    return {
      ...common, ...pageMetadata(page, limit, totalCount > skip + records.length),
      records, clipped: records.some((row) => !!row.clippedFields),
      ...(!records.length ? { provenance } : {}),
    };
  }
  const columns = selectMetrics(metrics);
  if (!group.length) {
    const result = Object.keys(columns).length ? await read.aggregate({ where, ...columns }) : {};
    return { ...common, provenance, metrics: metricValues(metrics, result, totalCount) };
  }
  const rows = await read.groupBy({ where, by: group, orderBy: order, skip, take: limit + 1, _count: true, ...columns });
  return {
    ...common, provenance, ...pageMetadata(page, limit, rows.length > limit),
    groups: rows.slice(0, limit).map((row) => ({
      by: Object.fromEntries(group.map((key) => [key, row[key] as RecordRow[string]])),
      ...(operation === "aggregate" ? { metrics: metricValues(metrics, row, row._count) } : {}),
    })),
  };
}
