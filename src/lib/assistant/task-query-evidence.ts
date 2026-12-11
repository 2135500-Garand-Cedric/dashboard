import "server-only";
import type { ProviderToolExchange } from "@/lib/ai/provider";
import { closedTaskStatuses } from "@/lib/work-management/planning-rules";
import { entities } from "./retrieval/entity-registry";
import { parseStructuredQuery } from "./retrieval/structured-query";
import type { AssistantSourceLink } from "./contracts";

type Project = { id: number; title: string; stages?: { id: number; name: string }[] };

function normalizedWords(value: string) {
  return value.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
}

export function projectNameContains(title: string, name: string) {
  const alias = normalizedWords(name.trim().toLowerCase());
  return !!alias && ` ${normalizedWords(title.trim().toLowerCase())} `.includes(` ${alias} `);
}

const statuses = entities.tasks.fields.status.values!;
const incompleteStatuses = statuses.filter((status) => !closedTaskStatuses.some((closed) => closed === status));

export function resolvedProjectEvidence(
  names: readonly string[],
  exchanges: readonly ProviderToolExchange[],
  authorized: ReadonlyMap<string, AssistantSourceLink>,
) {
  const wanted = new Set(names.map((name) => name.toLowerCase()));
  const matches = new Map<string, Map<number, Project>>();
  for (const exchange of exchanges) {
    if (exchange.name !== "find_projects") continue;
    const args = JSON.parse(exchange.argumentsJson);
    const data = JSON.parse(exchange.outputJson);
    if (data.status !== "ok" || data.hasMore !== false || args.id != null || args.activityType != null ||
        typeof args.query !== "string") continue;
    const name = args.query.trim().toLowerCase();
    if (!wanted.has(name)) continue;
    const candidates = matches.get(name) ?? new Map<number, Project>();
    for (const project of data.records) {
      const title = project.title.trim().toLowerCase();
      // An exact name wins. A shorthand is usable only when that search
      // returned one untruncated candidate containing the whole name.
      const shorthand = data.records.length === 1 && projectNameContains(title, name);
      if ((title === name || shorthand) && authorized.get(project.reference)?.href === `/projects/${project.id}`)
        candidates.set(project.id, project);
    }
    matches.set(name, candidates);
  }
  return new Map(names.flatMap((name) => {
    const candidates = matches.get(name.toLowerCase());
    return candidates?.size === 1 ? [[name, [...candidates.values()][0]] as const] : [];
  }));
}

type ScalarPredicate = { equals?: unknown; not?: unknown; in?: unknown[] };

export function enumMembers(values: readonly string[], predicate: ScalarPredicate) {
  const inclusions = predicate.in ?? (predicate.equals !== undefined ? [predicate.equals] : undefined);
  if (inclusions) return values.filter((value) => inclusions.includes(value));
  if (typeof predicate.not === "string") return values.filter((value) => predicate.not !== value);
}

// Prove only a bounded conjunction over the registered status enum and a
// finite set of authorized project IDs. Other predicates may change scope.
export function taskQueryEvidence(name: string, args: Record<string, unknown>, zone: string, incomplete: boolean) {
  const related = name === "get_related_records";
  if (related ? args.entity !== "projects" || args.relation !== "tasks" ||
    typeof args.id !== "number" || !Number.isSafeInteger(args.id) || args.id < 1
    : name !== "query_records" || args.entity !== "tasks") return;
  const parsed = parseStructuredQuery(related ? args.query ?? {} : args, zone, entities.tasks);
  const predicates = (parsed.filters.OR ?? parsed.filters.AND ?? []) as Record<string, ScalarPredicate>[];
  if (parsed.archive !== "active" || (parsed.filters.OR && predicates.length > 1)) return;
  let ids: number[] | undefined = related ? [args.id as number] : undefined;
  let allowedStatuses = [...statuses];
  let extraPredicates = false;
  for (const predicate of predicates) {
    const [[field, condition]] = Object.entries(predicate);
    if (!condition || typeof condition !== "object") {
      extraPredicates = true;
      continue;
    }
    const includes = condition.in ?? (condition.equals !== undefined ? [condition.equals] : undefined);
    if (field === "status" && (includes || typeof condition.not === "string")) {
      allowedStatuses = enumMembers(allowedStatuses, condition)!;
    } else if (field === "projectId" && includes?.every((id) => typeof id === "number")) {
      const candidates = includes as number[];
      ids = ids ? ids.filter((id) => candidates.includes(id)) : candidates;
    } else extraPredicates = true;
  }
  const expected = incomplete ? incompleteStatuses : statuses;
  if (!ids?.length || !allowedStatuses.some((status) => expected.includes(status))) return;
  const exact = !extraPredicates && allowedStatuses.length === expected.length && expected.every((status) => allowedStatuses.includes(status));
  const subset = allowedStatuses.every((status) => expected.includes(status));
  return { ids: [...new Set(ids)].sort((a, b) => a - b), parsed, exact, subset, expected };
}
