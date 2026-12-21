import "server-only";
import { effectiveDeadline, modelTime } from "../temporal";
import type { Prisma } from "@/generated/prisma";
import type { Actor } from "@/lib/accounts/context.mjs";
import { AccessError, allowedFields } from "@/lib/accounts/policy";
import { calendarDate, dayStart } from "@/lib/work-management/dates";
import { deadlineState } from "@/lib/work-management/planning-rules";
import { APP_TIME_ZONE } from "@/lib/app-time-zone";
import { getEntity, type Entity, type Field, type GroupRow, type RecordRow, type Where } from "./entity-registry";

export const maxQueryPage = 200;
export const defaultQueryPageSize = 8;
export const excerptQueryPageSize = 8;
export const maxRecordId = 2_147_483_647;
export const queryBounds = { select: 8, filters: 8, filterValues: 10, filterText: 120, sort: 3, groupBy: 2, metrics: 5 } as const;
const maxExcerptLength = 320;
export const queryKeys = ["operation", "archive", "select", "filters", "match", "sort", "page", "limit", "groupBy", "metrics"] as const;
export const queryOperations = ["list", "aggregate", "distinct"] as const;
export const archiveViews = ["active", "all", "archived"] as const;
export const filterMatches = ["all", "any"] as const;
export const sortDirections = ["asc", "desc"] as const;
export const filterOperators = ["eq", "ne", "lt", "lte", "gt", "gte", "contains", "starts_with", "in", "is_null", "not_null"] as const;
const metricColumns = { sum: "_sum", avg: "_avg", min: "_min", max: "_max" } as const;
export const metricNames = ["count", "sum", "avg", "min", "max"] as const;
type Metric = { fn: typeof metricNames[number]; field: string | null };
type Sort = Record<string, "asc" | "desc" | Record<string, "asc" | "desc">>;
type View = typeof archiveViews[number];

export type StructuredSource = { title: string; href: string };
export type StructuredRow = StructuredSource & { id: number; fields: RecordRow; clippedFields?: string[]; deadline?: ReturnType<typeof deadlineState> };
export type StructuredResult =
  | { status: "invalid" | "unavailable"; message?: string }
  | {
      status: "ok";
      entity?: string;
      totalCount?: number;
      archive?: View;
      page?: number;
      pageSize?: number;
      requestedPageSize?: number;
      hasMore?: boolean;
      nextPage?: number;
      pageLimitReached?: boolean;
      clipped?: boolean;
      records?: StructuredRow[];
      groups?: ReadonlyArray<{ by: RecordRow; metrics?: RecordRow; related?: StructuredSource }>;
      metrics?: RecordRow;
      summary?: Record<string, unknown>;
      provenance?: StructuredSource;
      querySnapshot?: Record<string, unknown>;
    };

function supportsChoice<T extends string>(options: readonly T[], value: unknown): value is T {
  return typeof value === "string" && options.some((option) => option === value);
}

function invalid(message: string): never {
  throw new AccessError(message, 400);
}

export function queryNumber(value: unknown, maximum: number, label: string, fallback?: number) {
  if (value == null && fallback !== undefined) return fallback;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > maximum)
    return invalid(`Use an integer from 1 to ${maximum} for ${label}${fallback === undefined ? "" : `, or null for ${fallback}`}.`);
  return value;
}

function array(value: unknown, limit: number, label: string): unknown[] {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > limit)
    return invalid(`Use at most ${limit} ${label}.`);
  return value;
}

export function fieldSupports(spec: Field, use: "select" | "query" | "group") {
  return (use === "select" || !spec.selectOnly) && (use !== "group" || !!spec.group);
}

function field(entity: Entity, key: unknown, use: "select" | "query" | "group" = "query") {
  const spec = typeof key === "string" && Object.hasOwn(entity.fields, key) ? entity.fields[key] : undefined;
  if (typeof key === "string" && spec && fieldSupports(spec, use)) return { key, spec };
  const options = Object.keys(entity.fields).filter((name) => fieldSupports(entity.fields[name], use));
  return invalid(`Choose a ${entity.name} ${use} field from ${options.join(", ")}.`);
}

function scalar(value: unknown, spec: Field, timeZone: string) {
  switch (spec.kind) {
    case "id":
      return queryNumber(value, maxRecordId, "record ID");
    case "number":
      if (typeof value === "number" && Number.isSafeInteger(value) && Math.abs(value) <= maxRecordId)
        return value;
      return invalid(`Use an integer from -${maxRecordId} to ${maxRecordId} for this filter.`);
    case "boolean":
      if (typeof value === "boolean") return value;
      return invalid("Use true or false for this filter.");
    case "enum":
      if (typeof value === "string" && spec.values?.includes(value)) return value;
      return invalid(`Choose a filter value from ${spec.values?.join(", ")}.`);
    case "text":
      if (typeof value === "string" && value.trim() && value.length <= queryBounds.filterText && !value.includes("\0")) return value;
      return invalid(`Use nonblank filter text up to ${queryBounds.filterText} characters without null characters.`);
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
  return invalid("Use YYYY-MM-DD for a local day or an ISO timestamp with a time zone offset for this filter.");
}

function predicate(entity: Entity, raw: unknown, timeZone: string, conjunction: boolean): Where | undefined {
  const input = allowedFields(raw, ["field", "op", "value"]);
  const { key, spec } = field(entity, input.field);
  const { op, value } = input;
  if (op === "is_null" || op === "not_null") {
    if (value != null) return invalid(`Filter ${key} with ${op} requires a null value.`);
    if (!spec.nullable) {
      // An always-true AND term cannot narrow or broaden the other filters.
      // Removing the same term from OR could change what the query returns.
      if (op === "not_null" && conjunction) return;
      return invalid(`Field ${key} is non-nullable. Remove the ${op} filter or use eq, ne, or in to match its values.`);
    }
    return { [key]: op === "is_null" ? null : { not: null } };
  }
  if (op === "in") {
    const entries = array(value, queryBounds.filterValues, "filter values");
    if (!entries.length) return invalid(`Use an array of 1 to ${queryBounds.filterValues} values with in.`);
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
  if ((supportsChoice(["lt", "lte", "gt", "gte"], op)) &&
      ["id", "number", "date", "instant"].includes(spec.kind))
    return { [key]: { [op]: scalar(value, spec, timeZone) } };
  return invalid(`Field ${key} (${spec.kind}) does not support ${typeof op === "string" ? JSON.stringify(op.slice(0, 32)) : "that operator"}. Use eq, ne, or in; text also accepts contains and starts_with, ordered fields accept lt/lte/gt/gte.`);
}

export function parseStructuredQuery(value: unknown, timeZone: string, visibleEntity?: Entity) {
  const args = allowedFields(value, ["entity", ...queryKeys]);
  const entity = visibleEntity ?? getEntity(args.entity);
  if (!entity) return invalid("Choose an available entity.");
  const operation = args.operation ?? "list";
  if (!supportsChoice(queryOperations, operation))
    return invalid("Choose list, aggregate, or distinct.");
  const archive = args.archive ?? "active";
  if (!supportsChoice(archiveViews, archive) || (!entity.archive && archive !== "active"))
    return invalid(entity.archive ? `Use ${archiveViews.join(", ")} for archive, or null for active.` : "Use active or null for Calendar archive scope.");
  const page = queryNumber(args.page, maxQueryPage, "page", 1);
  if (args.limit != null && (typeof args.limit !== "number" || !Number.isSafeInteger(args.limit) || args.limit < 1))
    return invalid(`Use an integer from 1 to ${entity.maxRows} for limit, or null for the default of ${defaultQueryPageSize}.`);
  const requestedLimit = typeof args.limit === "number" ? args.limit : defaultQueryPageSize;
  const selections = array(args.select, queryBounds.select, "selected fields");
  if (args.match != null && !supportsChoice(filterMatches, args.match))
    return invalid("Choose whether all or any filters must match.");
  const filters = array(args.filters, queryBounds.filters, "filters")
    .map((item) => predicate(entity, item, timeZone, args.match !== "any"))
    .filter((item): item is Where => item !== undefined);
  const group = [...new Set(array(args.groupBy, queryBounds.groupBy, "group fields").map((item) => field(entity, item, "group").key))];
  const metrics = array(args.metrics, queryBounds.metrics, "metrics").map((item): Metric => {
    const metric = allowedFields(item, ["fn", "field"]);
    if (metric.fn === "count" && metric.field == null) return { fn: "count", field: null };
    if (metric.fn !== "sum" && metric.fn !== "avg" && metric.fn !== "min" && metric.fn !== "max")
      return invalid("Use count with a null field, sum/avg with a numeric field, or min/max with a numeric or date field.");
    const { key, spec } = field(entity, metric.field);
    const allowed = metric.fn === "sum" || metric.fn === "avg" ? ["number"] : ["number", "date", "instant"];
    if (!allowed.includes(spec.kind)) return invalid(`Choose a field of type ${allowed.join(" or ")} for ${metric.fn}.`);
    return { fn: metric.fn, field: key };
  });
  if (
    (operation === "list" && (group.length || metrics.length)) ||
    (operation !== "list" && selections.length) ||
    (operation === "distinct" && (!group.length || metrics.length))
  ) return invalid("Use list for field selection, aggregate for metrics, or distinct for grouped values.");
  if (operation === "aggregate" && !group.length && page !== 1)
    return invalid("Use page 1 or null for an ungrouped aggregate.");
  if (operation === "aggregate" && !metrics.length) metrics.push({ fn: "count", field: null });

  const sorts = array(args.sort, queryBounds.sort, "sort fields");
  if (operation !== "list" && !group.length && sorts.length)
    return invalid("Sorting an aggregate requires group fields.");
  const order: Sort[] = [];
  const usedSorts = new Set<string>();
  for (const item of sorts) {
    const sort = allowedFields(item, ["field", "direction"]);
    if (!supportsChoice(sortDirections, sort.direction))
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
  if (operation === "list" && entity.name === "tasks" && selected.length < queryBounds.select) {
    const deadlinePair = ["deadlineDate", "deadlineAt"];
    if (deadlinePair.some((key) => selected.includes(key))) {
      for (const key of deadlinePair)
        if (!selected.includes(key) && Object.hasOwn(entity.fields, key)) selected.push(key);
    }
  }
  const maxLimit = operation === "list" && selected.some((key) => entity.fields[key].selectOnly) ? excerptQueryPageSize : entity.maxRows;
  const limit = Math.min(requestedLimit, maxLimit);
  return {
    entity, operation, archive, page, limit, requestedLimit, selected, group, metrics, order,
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

const deadlineKeys = new Set(["deadlineDate", "deadlineAt"]);

// Each partition is already ordered by its own deadline column. Only its
// prefix through this page can contribute, even if every result is timed.
async function orderedTaskPage(
  read: ReturnType<Entity["reader"]>, entity: Entity, where: Where, select: Record<string, true>,
  order: Sort[], skip: number, take: number, zone: string,
) {
  const sorts = order.map((part) => Object.entries(part)[0]);
  const first = sorts.findIndex(([field]) => deadlineKeys.has(field));
  const keys = sorts.filter(([key], index) => !deadlineKeys.has(key) || index === first);
  const columns = selectFields(["id", ...deadlineKeys, ...keys.map(([key]) => key)]);
  const partitions = await Promise.all(["deadlineDate", "deadlineAt", null].map((column) =>
    read.findMany({
      where: { AND: [where, column ? { [column]: { not: null } } : { deadlineDate: null, deadlineAt: null }] },
      select: columns,
      orderBy: keys.flatMap(([key, direction], i) => i !== first ? [{ [key]: direction }] :
        column ? [{ [column]: direction }] : []),
      skip: 0, take: skip + take,
    }),
  ));
  const times = new Map<string, number>();
  function instant(row: RecordRow) {
    if (row.deadlineAt instanceof Date) return row.deadlineAt.getTime();
    const day = String(row.deadlineDate ?? "");
    if (!times.has(day)) times.set(day, effectiveDeadline(row, zone).time);
    return times.get(day)!;
  }
  const sorted = partitions.flat().sort((a, b) => {
    for (const [key, direction] of keys) {
      const sign = direction === "asc" ? 1 : -1;
      if (deadlineKeys.has(key)) {
        const x = instant(a), y = instant(b);
        if (x !== y) return x === Infinity ? 1 : y === Infinity ? -1 : sign * (x - y);
      } else {
        const x = a[key], y = b[key];
        if (x === y) continue;
        if (x === null || y === null) return x === null ? sign : -sign;
        const values = entity.fields[key].values;
        const diff = values ? values.indexOf(String(x)) - values.indexOf(String(y)) :
          x instanceof Date && y instanceof Date ? x.getTime() - y.getTime() : x < y ? -1 : 1;
        if (diff) return sign * diff;
      }
    }
    return 0;
  });
  const ids = sorted.slice(skip, skip + take).map(({ id }) => id);
  const page = await read.findMany({
    where: { AND: [where, { id: { in: ids } }] }, select, orderBy: [{ id: "asc" }], skip: 0, take,
  });
  return page.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
}

export async function queryRecords(db: Prisma.TransactionClient, actor: Actor, query: Query, extra: Where = {}, now = new Date()): Promise<StructuredResult> {
  const { entity, operation, archive, page, limit, requestedLimit, selected, group, metrics, order, filters } = query;
  const where: Where = { AND: [entity.scope(actor, archive), filters, extra] };
  const read = entity.reader(db);
  const totalCount = await read.count({ where });
  const provenance = { title: `${entity.name} · ${totalCount} matching ${totalCount === 1 ? "record" : "records"}`, href: entity.href };
  const common = { status: "ok", entity: entity.name, totalCount, ...(entity.archive && { archive }) } as const;
  const skip = (page - 1) * limit;
  const reduction = requestedLimit > limit ? { requestedPageSize: requestedLimit } : {};
  if (operation === "list") {
    const includeDeadline = entity.name === "tasks" && selected.some((field) => field === "deadlineDate" || field === "deadlineAt");
    const deadlineFields = includeDeadline ? ["status", "priorityLevel", "archivedAt", "deadlineDate", "deadlineAt"] : [];
    const select = selectFields(["id", entity.titleField, ...selected, ...deadlineFields]);
    const byDeadline = entity.name === "tasks" && order.some((part) => deadlineKeys.has(Object.keys(part)[0]));
    const rows = totalCount <= skip ? [] : byDeadline
      ? await orderedTaskPage(read, entity, where, select, order, skip, limit, actor.timeZone || APP_TIME_ZONE)
      : await read.findMany({ where, select, orderBy: order, skip, take: limit });
    const records = rows.map((row) => recordView(entity, selected, row));
    let summary: Record<string, unknown> | undefined;
    if (includeDeadline) {
      const zone = actor.timeZone || APP_TIME_ZONE;
      const counts: Record<string, number> = {};
      const priority: Record<string, number> = {};
      const statuses: Record<string, number> = {};
      const projects = new Map<number | null, number>();
      let incomplete = 0;
      for (const [index, row] of rows.entries()) {
        const state = deadlineState({ status: String(row.status), archived: !!row.archivedAt,
          date: typeof row.deadlineDate === "string" ? row.deadlineDate : null,
          at: row.deadlineAt instanceof Date ? row.deadlineAt : null }, now, zone);
        records[index].deadline = state;
        if (row.deadlineAt instanceof Date && selected.includes("deadlineAt"))
          records[index].fields.deadlineLocal = modelTime(row.deadlineAt, zone).local;
        counts[state.deadlineState] = (counts[state.deadlineState] ?? 0) + 1;
        priority[String(row.priorityLevel)] = (priority[String(row.priorityLevel)] ?? 0) + 1;
        statuses[String(row.status)] = (statuses[String(row.status)] ?? 0) + 1;
        if (selected.includes("projectId")) {
          const id = typeof row.projectId === "number" ? row.projectId : null;
          projects.set(id, (projects.get(id) ?? 0) + 1);
        }
        if (state.incomplete) incomplete++;
      }
      summary = { scope: page === 1 && records.length === totalCount ? "matching-query" : "returned-page",
        evaluatedAt: now.toISOString(), timeZone: zone, incomplete, deadlineCounts: counts, priorityCounts: priority, statusCounts: statuses,
        ...(selected.includes("projectId") && { projectCounts: [...projects].map(([projectId, count]) => ({ projectId, count })) }) };
    }
    return {
      ...common, ...pageMetadata(page, limit, totalCount > skip + records.length), ...reduction,
      records, clipped: records.some((row) => !!row.clippedFields),
      ...(summary && { summary }),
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
    ...common, provenance, ...pageMetadata(page, limit, rows.length > limit), ...reduction,
    groups: rows.slice(0, limit).map((row) => ({
      by: Object.fromEntries(group.map((key) => [key, row[key] as RecordRow[string]])),
      ...(operation === "aggregate" ? { metrics: metricValues(metrics, row, row._count) } : {}),
    })),
  };
}
