import "server-only";
import { entities, getEntity } from "./retrieval/entity-registry";
import { parseStructuredQuery } from "./retrieval/structured-query";
import type { ProviderToolExchange } from "@/lib/ai/provider";
import { enumMembers, taskQueryEvidence } from "./task-query-evidence";

type CoverageResult = {
  hasMore?: boolean;
  nextPage?: number;
  pageSize?: number;
  totalCount?: number;
  records?: readonly {
    id?: number;
    clippedFields?: readonly string[];
    nextDescriptionOffset?: number;
    checklistHasMore?: boolean;
    projectTextTruncated?: boolean;
  }[];
};

function ordered(values: unknown[]) {
  return values.map((value) => JSON.stringify(value)).sort();
}

function structuredLookup(name: string, args: Record<string, unknown>, zone: string) {
  const related = name === "get_related_records";
  const fields = related ? (args.query ?? {}) as Record<string, unknown> : args;
  const root = related ? [args.entity, args.id, args.relation] : [];
  const page = fields.page ?? 1;
  const filters = Object.fromEntries(Object.entries(fields).filter(([key, value]) =>
    key !== "page" && key !== "limit" && value != null,
  ));
  const origin = getEntity(args.entity);
  const target = related && origin && typeof args.relation === "string" && Object.hasOwn(origin.relations, args.relation)
    ? entities[origin.relations[args.relation].target] : related ? undefined : origin;
  if (target && name !== "get_work_context") {
    try {
      // Parse the query shape independently of the page controls. The actual
      // returned page size or requested page window is tracked separately.
      const parsed = parseStructuredQuery({ ...filters, limit: page === 1 ? null : fields.limit }, zone, target);
      const mode = parsed.filters.OR ? "OR" : "AND";
      const predicates = (parsed.filters[mode] ?? []) as Record<string, unknown>[];
      const exactEnums = new Map<string, readonly string[]>();
      const canonical = predicates.flatMap((predicate) => {
        const [[field, value]] = Object.entries(predicate);
        const spec = target.fields[field];
        if (mode === "AND" && spec?.values && !spec.nullable && value && typeof value === "object") {
          const options = enumMembers(exactEnums.get(field) ?? spec.values, value);
          if (options) {
            exactEnums.set(field, options);
            return [];
          }
        }
        return [{ [field]: value && typeof value === "object" && "in" in value && Array.isArray(value.in)
          ? { in: [...new Set(ordered(value.in))] } : value }];
      });
      for (const [field, values] of exactEnums) canonical.push({ [field]: { in: [...values].sort() } });
      return {
        key: `${name}:${JSON.stringify([root, target.name, parsed.operation, parsed.archive, parsed.selected.slice().sort(),
          mode, [...new Set(ordered(canonical))], parsed.order, parsed.group, ordered(parsed.metrics)])}`,
        page, pageSize: parsed.limit,
      };
    } catch {
      // Invalid filters cannot be marked repaired by a different scope.
    }
  }
  return { key: `${name}:${JSON.stringify([root, filters])}`, page, pageSize: fields.limit };
}

function isStructuredRead(name: string) {
  return name === "query_records" || name === "get_related_records" || name === "get_work_context";
}

export function readFailureKey(name: string, argsJson: string, zone = "UTC") {
  if (!isStructuredRead(name)) return `${name}:${argsJson}`;
  const { key, page, pageSize } = structuredLookup(name, JSON.parse(argsJson) ?? {}, zone);
  // A first-page retry may fix its size. Pagination still tracks the
  // effective size of the successful query and any later pages it needs.
  return `${key}:${JSON.stringify([page, page === 1 ? null : pageSize ?? null])}`;
}

export class LookupCoverage extends Map<string, number | null> {
  readonly completed = new Map<string, { page: number; total?: number }>();
}

export function updateLookupCoverage(
  pending: Map<string, number | null>,
  name: string,
  argsJson: string,
  result: CoverageResult,
  zone = "UTC",
) {
  const args = JSON.parse(argsJson) ?? {};
  const { page, descriptionOffset, ...filters } = args;
  const structured = isStructuredRead(name) ? structuredLookup(name, args, zone) : undefined;
  const query = structured ? `${structured.key}:${result.pageSize ?? "fixed"}` : `${name}:${JSON.stringify(filters)}`;
  const requestedPage = structured?.page ?? page;
  const currentPage = Number.isInteger(requestedPage) ? requestedPage : 1;
  const completed = pending instanceof LookupCoverage ? pending.completed : undefined;
  const terminal = completed?.get(query);
  const redundant = !!terminal && currentPage > terminal.page && result.hasMore === false &&
    result.totalCount !== undefined && terminal.total === result.totalCount && !result.records?.length;
  if (!redundant) {
    if (typeof result.hasMore === "boolean" && structured && currentPage > 1 && !pending.has(query)) {
      // An isolated page cannot certify its missing prefix.
      pending.set(query, 1);
    } else if (result.hasMore || pending.has(query)) {
      const expected = pending.get(query);
      if (expected === undefined || expected === currentPage) {
        if (result.hasMore) pending.set(query, result.nextPage ?? null);
        else pending.delete(query);
      }
    }
    if (structured && result.hasMore === false && !pending.has(query))
      completed?.set(query, { page: currentPage, total: result.totalCount });
    else if (pending.has(query)) completed?.delete(query);
  }
  for (const record of result.records ?? []) {
    if (!record.id) continue;
    const recordKey = `${name}:${record.id}`;
    if (record.projectTextTruncated || record.checklistHasMore || record.clippedFields?.length)
      pending.set(recordKey, null);
    if (name === "find_tasks" && filters.detail === "description") {
      const description = `${recordKey}:description`;
      const offset = Number.isInteger(descriptionOffset) ? descriptionOffset : 0;
      const expected = pending.get(description);
      if (expected === undefined || expected === offset) {
        if (record.nextDescriptionOffset !== undefined)
          pending.set(description, record.nextDescriptionOffset);
        else pending.delete(description);
      }
    }
  }
}

export function pendingTaskPages(
  exchanges: readonly ProviderToolExchange[],
  coverage: LookupCoverage,
  missingProjectIds: ReadonlySet<number>,
  incomplete: boolean,
  zone: string,
) {
  const pages = new Map<string, { name: string; arguments: Record<string, unknown>; expectedTotal: number }>();
  for (const { name, argumentsJson, outputJson } of exchanges) {
    if (name !== "query_records" && name !== "get_related_records") continue;
    const result = JSON.parse(outputJson);
    if (result.status !== "ok" || result.hasMore !== true || !Array.isArray(result.records) ||
        !Number.isSafeInteger(result.totalCount) || !Number.isSafeInteger(result.nextPage) ||
        result.nextPage !== result.page + 1 || !Number.isSafeInteger(result.pageSize)) continue;
    const args = JSON.parse(argumentsJson);
    const scope = taskQueryEvidence(name, args, zone, incomplete);
    if (!scope?.exact || scope.parsed.operation !== "list" || scope.parsed.page !== result.page ||
        !scope.ids.every((id) => missingProjectIds.has(id))) continue;
    const { key } = structuredLookup(name, args, zone);
    const series = `${key}:${result.pageSize}`;
    if (coverage.get(series) !== result.nextPage) continue;
    const controls = { page: result.nextPage, limit: result.pageSize };
    pages.set(series, {
      name, expectedTotal: result.totalCount,
      arguments: name === "get_related_records" ? { ...args, query: { ...args.query, ...controls } } : { ...args, ...controls },
    });
  }
  return [...pages.values()];
}
