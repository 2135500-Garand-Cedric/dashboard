import "server-only";
import { Prisma } from "@/generated/prisma";
import type { ProviderTool, ProviderToolCall } from "@/lib/ai/provider";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import { AccessError, allowedFields } from "@/lib/accounts/policy";
import { APP_TIME_ZONE } from "@/lib/app-time-zone";
import { prisma } from "@/lib/prisma";
import { WeeklyInputError } from "@/lib/weekly-report/period";
import { WorkValidationError } from "@/lib/work-management/validation";
import { maxCalendarLookupDays, maxCalendarLookupPage, readAuthorityIsCurrent, type AssistantReadAuthority } from "../read-tools";
import { entities, getEntity, type Entity, type Where } from "./entity-registry";
import {
  archiveViews, defaultQueryPageSize, excerptQueryPageSize, fieldSupports, filterMatches, filterOperators, maxQueryPage,
  maxRecordId, metricNames, parseStructuredQuery, queryBounds, queryKeys, queryNumber, queryOperations, queryRecords,
  recordView, sortDirections, type StructuredResult,
} from "./structured-query";
import { contextArguments, contextFields, contexts, upcomingDeadlineBounds, workContext, type ContextName } from "./work-context";
import { availabilityBounds } from "./calendar-availability";

const queryName = "query_records";
const relationName = "get_related_records";
const contextName = "get_work_context";
const known = new Set([queryName, relationName, contextName]);

export function isStructuredTool(name: string) {
  return known.has(name);
}

function isAvailable(authority: Pick<AssistantReadAuthority, "actor" | "enabledSources">, entity: Entity) {
  return authority.enabledSources.includes(entity.source) &&
    actorCan("assistant.use", authority.actor) && actorCan(entity.capability, authority.actor);
}

function visibleEntity(authority: Pick<AssistantReadAuthority, "actor" | "enabledSources">, entity: Entity): Entity {
  if (entity.name !== "tasks" || isAvailable(authority, entities.projects)) return entity;
  const fields = Object.fromEntries(Object.entries(entity.fields).filter(([name]) =>
    name !== "projectId" && name !== "stageId",
  ));
  return { ...entity, fields, defaults: entity.defaults.filter((name) => Object.hasOwn(fields, name)) };
}

function recordScope(entity: Entity, canReadTasks: boolean): Where {
  return entity.name === "events" && !canReadTasks ? { kind: { not: "WORK_SESSION" } } : {};
}

const text = { type: "string" };
const nullableText = { type: ["string", "null"] };
const localDate = { ...nullableText, description: "Local YYYY-MM-DD, or null." };
const localTime = { ...nullableText, description: "Local HH:MM (24-hour), or null." };
function boundedInteger(maximum: number, description: string, nullable = true) {
  return { type: nullable ? ["integer", "null"] : "integer", minimum: 1, maximum, description };
}
const scalar = [
  { type: "string", maxLength: queryBounds.filterText },
  { type: "integer", minimum: -maxRecordId, maximum: maxRecordId },
  { type: "boolean" },
  { type: "null" },
];
function schema(properties: Record<string, unknown>) {
  return { type: "object", additionalProperties: false, required: Object.keys(properties), properties };
}
function list(items: unknown, maxItems: number) {
  return { type: ["array", "null"], items, maxItems };
}
function nullableChoice(values: readonly string[]) {
  return { type: ["string", "null"], enum: [...values, null] };
}
function queryProperties(maxRows: number, compact = false) {
  const properties = {
    operation: { ...nullableChoice(queryOperations), description: "Default list. Aggregate for metrics, distinct for group values." },
    archive: { ...nullableChoice(archiveViews), description: "Default active (unarchived). Events only accept active or null." },
    select: list(text, queryBounds.select),
    filters: list(schema({
      field: text,
      op: { type: "string", enum: filterOperators },
      value: { anyOf: [...scalar, { type: "array", items: { anyOf: scalar }, minItems: 1, maxItems: queryBounds.filterValues }] },
    }), queryBounds.filters),
    match: { ...nullableChoice(filterMatches), description: "Default all (AND). any uses OR." },
    sort: list(schema({
      field: text, direction: { type: "string", enum: sortDirections },
    }), queryBounds.sort),
    page: boundedInteger(maxQueryPage, "Default 1. Use nextPage to continue; ungrouped aggregate uses page 1."),
    limit: boundedInteger(maxRows, `Prefer null (default ${defaultQueryPageSize}). Excerpts cap the page at ${excerptQueryPageSize}. Continue with the returned pageSize.`),
    groupBy: list(text, queryBounds.groupBy),
    metrics: list(schema({ fn: { type: "string", enum: metricNames }, field: nullableText }), queryBounds.metrics),
  } satisfies Record<typeof queryKeys[number], unknown>;
  if (!compact) return properties;
  return Object.fromEntries(Object.entries(properties).map(([key, value]) =>
    [key, Object.fromEntries(Object.entries(value).filter(([field]) => field !== "description"))],
  ));
}

export function structuredReadTools(authority: Pick<AssistantReadAuthority, "actor" | "enabledSources">): ProviderTool[] {
  const enabled = Object.values(entities).filter((entity) => isAvailable(authority, entity));
  if (!enabled.length) return [];
  const exposed = enabled.map((entity) => visibleEntity(authority, entity));
  const entityParameter = { type: "string", enum: enabled.map(({ name }) => name) };
  const entityDetails = exposed.map(({ name, description, fields, defaults, maxRows }) => {
    const names = Object.keys(fields);
    const enums = Object.entries(fields).flatMap(([key, spec]) => spec.values ? [`${key}=${spec.values.join("/")}`] : []);
    return `${name} (max ${maxRows}): ${description} Fields: ${names.join(", ")}. Defaults: ${defaults.join(", ")}. Select-only: ${names.filter((key) => fields[key].selectOnly).join(", ")}. Groupable: ${names.filter((key) => fieldSupports(fields[key], "group")).join(", ")}. Nullable: ${names.filter((key) => fields[key].nullable).join(", ") || "none"}. ${enums.join("; ")}`;
  }).join(" ");
  const relations = exposed.flatMap((entity) => {
    const entries = Object.entries(entity.relations).filter(([, relation]) =>
      enabled.some(({ name }) => name === relation.target),
    );
    return entries.length ? [{ root: entity.name, entries }] : [];
  });
  const maxRows = Math.max(...enabled.map((entity) => entity.maxRows));
  const kinds = (Object.keys(contexts) as ContextName[]).filter((kind) =>
    isAvailable(authority, entities[contexts[kind]]),
  );
  const contextParameters = {
    from: localDate, through: localDate,
    projectId: boundedInteger(maxRecordId, "Saved project ID, required for project_summary."),
    projectIds: { type: ["array", "null"], minItems: 1, maxItems: 10, items: boundedInteger(maxRecordId, "Saved project ID.", false),
      description: "Use resolved project IDs to scope deadlines. Null covers all accessible tasks." },
    week: localDate,
    page: boundedInteger(kinds.includes("agenda") ? maxCalendarLookupPage : maxQueryPage,
      kinds.includes("agenda") ? `Default 1. Agenda max ${maxCalendarLookupPage}; other paged contexts max ${maxQueryPage}.` : "Default 1."),
    startTime: localTime, endTime: localTime,
    durationMinutes: boundedInteger(availabilityBounds.maxDuration, `Minimum free-window duration, default ${availabilityBounds.minDuration}.`),
  };
  const hasProjects = isAvailable(authority, entities.projects);
  const visibleContextFields = new Set<string>(kinds.flatMap((kind) => [...contextFields[kind]]));
  if (!hasProjects) visibleContextFields.delete("projectIds");
  const contextGuidance = {
    agenda: `Up to ${maxCalendarLookupDays} inclusive days, default today.`,
    available_slots: `Up to ${availabilityBounds.days} inclusive days, default today, ${availabilityBounds.start}–${availabilityBounds.end}, ${availabilityBounds.minDuration} minutes.`,
    upcoming_deadlines: `${upcomingDeadlineBounds.defaultDays} inclusive days by default, max ${upcomingDeadlineBounds.maxDays}.`,
    weekly_work: "Defaults to the latest completed week. Supply a Monday.",
    overdue_deadlines: "Uses dashboard overdue rules for both timed and date-only deadlines.",
    project_summary: "",
  } satisfies Record<ContextName, string>;
  return [
    {
      name: queryName,
      description: `Group aggregates for totalCount and breakdown. List always returns ID/title. Count uses null field; sum/avg need numbers; min/max also accept dates. Distinct uses groupBy without metrics. Sort groups by group fields or aggregate count. Operators: eq/ne/in; text adds contains/starts_with; ordered fields add lt/lte/gt/gte; only Nullable fields accept is_null/not_null, with null value. Text filters max ${queryBounds.filterText} chars. Dates use local YYYY-MM-DD or ISO instant with offset. Negative reminderMinutes means inherited. Continue using nextPage. ${entityDetails}`,
      parameters: schema({ entity: entityParameter, ...queryProperties(maxRows) }),
    },
    ...(relations.length ? [{
      name: relationName,
      description: `Read authorized related records. The optional query uses the query_records contract for the target entity. Prefer null limit and follow nextPage using the returned pageSize. ${relations.map(({ root, entries }) =>
        `${root}: ${entries.map(([name, { target }]) => `${name} → ${target}`).join(", ")}`,
      ).join("; ")}.`,
      parameters: schema({
        entity: { type: "string", enum: relations.map(({ root }) => root) },
        id: boundedInteger(maxRecordId, "ID of the saved relationship root.", false),
        relation: { type: "string", enum: [...new Set(relations.flatMap(({ entries }) => entries.map(([name]) => name)))] },
        query: { anyOf: [schema(queryProperties(maxRows, true)), { type: "null" }] },
      }),
    }] : []),
    {
      name: contextName,
      description: `Use only these arguments for each kind, null otherwise. ${kinds.map((kind) =>
        `${kind} (${contextFields[kind].filter((field) => visibleContextFields.has(field)).join(", ")}). ${contextGuidance[kind]}`.trim(),
      ).join(" ")} Follow nextPage when present.`,
      parameters: schema({
        kind: { type: "string", enum: kinds },
        ...Object.fromEntries(Object.entries(contextParameters).filter(([field]) => visibleContextFields.has(field))),
      }),
    },
  ];
}

async function withProjectLabels(
  db: Prisma.TransactionClient,
  actor: AssistantReadAuthority["actor"],
  result: StructuredResult,
  canReadProjects: boolean,
): Promise<StructuredResult> {
  if (!canReadProjects || result.status !== "ok" || !result.groups) return result;
  const ids = [...new Set(result.groups.flatMap(({ by }) =>
    typeof by.projectId === "number" ? [by.projectId] : [],
  ))];
  if (!ids.length) return result;
  const project = entities.projects;
  const rows = await project.reader(db).findMany({
    where: { ...project.scope(actor, "all"), id: { in: ids } },
    select: { id: true, name: true }, orderBy: [{ id: "asc" }], skip: 0, take: ids.length,
  });
  const sources = new Map(rows.map((row) => {
    const { id, title, href } = recordView(project, [], row);
    return [id, { title, href }] as const;
  }));
  return { ...result, groups: result.groups.map((group) => {
    const related = typeof group.by.projectId === "number" ? sources.get(group.by.projectId) : undefined;
    return { ...group, ...(related && { related }) };
  }) };
}

export async function executeStructuredReadTool(
  authority: AssistantReadAuthority,
  call: ProviderToolCall,
  signal?: AbortSignal,
  now = new Date(),
  retainSnapshot = false,
): Promise<StructuredResult> {
  if (!isStructuredTool(call.name) || signal?.aborted) return { status: "unavailable" };
  const { actor } = authority;
  const timeZone = actor.timeZone || APP_TIME_ZONE;
  const canReadTasks = isAvailable(authority, entities.tasks);
  const canReadProjects = isAvailable(authority, entities.projects);
  try {
    const context = call.name === contextName ? contextArguments(call.arguments) : null;
    const input = call.name === relationName
      ? allowedFields(call.arguments, ["entity", "id", "relation", "query"])
      : context ?? allowedFields(call.arguments, ["entity", ...queryKeys]);
    const source = context ? entities[contexts[context.kind]] : getEntity(input.entity);
    if (!source) {
      const available = Object.values(entities).filter((entity) => isAvailable(authority, entity));
      return available.length ? { status: "invalid", message: `Choose an entity from ${available.map(({ name }) => name).join(", ")}.` }
        : { status: "unavailable" };
    }
    if (!isAvailable(authority, source)) return { status: "unavailable" };

    const capabilities = new Set([source.capability]);
    if (context?.kind === "agenda" || context?.kind === "project_summary" || source.name === "events") {
      if (canReadTasks) capabilities.add("work.read");
    }
    if (context && (context.kind === "agenda" || context.projectIds != null) && canReadProjects) capabilities.add("projects.read");

    let relation: Entity["relations"][string] | undefined;
    let id: number | undefined;
    if (call.name === relationName) {
      id = queryNumber(input.id, maxRecordId, "source ID");
      if (typeof input.relation !== "string" || !Object.hasOwn(source.relations, input.relation)) {
        const allowed = Object.keys(source.relations).filter((name) => isAvailable(authority, entities[source.relations[name].target]));
        return { status: "invalid", message: allowed.length
          ? `Choose a ${source.name} relationship from ${allowed.join(", ")}.`
          : "No relationships are available for that entity." };
      }
      relation = source.relations[input.relation];
    }
    const target = relation ? entities[relation.target] : source;
    if (!isAvailable(authority, target)) return { status: "unavailable" };
    capabilities.add(target.capability);
    if (canReadTasks && target.name === "events") capabilities.add("work.read");
    if (canReadProjects && target.name === "tasks") capabilities.add("projects.read");

    const query = context ? null : parseStructuredQuery(
      relation ? { ...allowedFields(input.query ?? {}, queryKeys), entity: target.name } : input,
      timeZone, visibleEntity(authority, target),
    );
    function snapshot(result: StructuredResult): StructuredResult {
      if (!retainSnapshot || result.status !== "ok") return result;
      if (!query) return { ...result, querySnapshot: { context } };
      const { entity, ...canonical } = query;
      return { ...result, querySnapshot: { ...canonical, entity: entity.name,
        ...(relation && { root: { entity: source!.name, id, relation: input.relation } }),
      } };
    }
    const result = await prisma.$transaction(async (db): Promise<StructuredResult> => {
      if (signal?.aborted) return { status: "unavailable" };
      await db.$queryRaw`SELECT set_config('statement_timeout', '2400ms', true)`;
      if (!(await readAuthorityIsCurrent(db, authority, [...capabilities])) || signal?.aborted)
        return { status: "unavailable" };
      if (context) return workContext(db, authority, context, timeZone, canReadTasks, canReadProjects, now);
      if (!query) return { status: "invalid" };
      const targetScope = recordScope(target, canReadTasks);
      if (!relation || id === undefined)
        return withProjectLabels(db, actor, await queryRecords(db, actor, query, targetScope, now), canReadProjects);
      const [root] = await source.reader(db).findMany({
        where: { AND: [source.scope(actor, "all"), recordScope(source, canReadTasks), { id }] },
        select: { id: true, [source.titleField]: true },
        orderBy: [{ id: "asc" }], skip: 0, take: 1,
      });
      if (!root) return { status: "unavailable" };
      const result = await queryRecords(db, actor, query, { AND: [targetScope, relation.scope(id, actor)] }, now);
      if (result.status !== "ok") return result;
      const { title, href } = recordView(source, [], root);
      return withProjectLabels(db, actor, {
        ...result, provenance: { title: `${title} · related ${target.name}`, href },
      }, canReadProjects);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 1200, timeout: 4800 });
    return snapshot(result);
  } catch (error) {
    if (error instanceof WorkValidationError || error instanceof WeeklyInputError ||
        (error instanceof AccessError && error.status === 400))
      return { status: "invalid", message: error.message };
    if (!(error instanceof AccessError))
      console.error("Assistant: structured retrieval did not complete.");
    return { status: "unavailable" };
  }
}
