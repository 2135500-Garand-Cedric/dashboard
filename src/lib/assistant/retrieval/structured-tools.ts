import "server-only";
import { Prisma } from "@/generated/prisma";
import type { ProviderTool, ProviderToolCall } from "@/lib/ai/provider";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import { AccessError, allowedFields } from "@/lib/accounts/policy";
import { APP_TIME_ZONE } from "@/lib/app-time-zone";
import { prisma } from "@/lib/prisma";
import { WeeklyInputError } from "@/lib/weekly-report/period";
import { WorkValidationError } from "@/lib/work-management/validation";
import { readAuthorityIsCurrent, type AssistantReadAuthority } from "../read-tools";
import { entities, getEntity, type Entity, type Where } from "./entity-registry";
import {
  filterOperators, metricNames, parseStructuredQuery, queryNumber, queryRecords, recordView, type StructuredResult,
} from "./structured-query";
import { contextArguments, contexts, workContext, type ContextName } from "./work-context";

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
const nullableInteger = { type: ["integer", "null"] };
const scalar = [
  { type: "string" },
  { type: "integer" },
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
const queryProperties = {
  operation: nullableChoice(["list", "aggregate", "distinct"]),
  archive: nullableChoice(["active", "all", "archived"]),
  select: list(text, 8),
  filters: list(schema({
    field: text,
    op: { type: "string", enum: filterOperators },
    value: { anyOf: [...scalar, { type: "array", items: { anyOf: scalar }, maxItems: 10 }] },
  }), 8),
  match: nullableChoice(["all", "any"]),
  sort: list(schema({
    field: text, direction: { type: "string", enum: ["asc", "desc"] },
  }), 3),
  page: nullableInteger,
  limit: nullableInteger,
  groupBy: list(text, 2),
  metrics: list(schema({ fn: { type: "string", enum: metricNames }, field: nullableText }), 5),
};

export function structuredReadTools(authority: Pick<AssistantReadAuthority, "actor" | "enabledSources">): ProviderTool[] {
  const enabled = Object.values(entities).filter((entity) => isAvailable(authority, entity));
  if (!enabled.length) return [];
  const exposed = enabled.map((entity) => visibleEntity(authority, entity));
  const entityParameter = { type: "string", enum: enabled.map(({ name }) => name) };
  const entityDetails = exposed.map(({ name, description, fields }) =>
    `${name}: ${description} Fields: ${Object.keys(fields).join(", ")}. Groupable: ${Object.keys(fields).filter((field) => fields[field].group).join(", ")}.`,
  ).join(" ");
  const relations = exposed.flatMap((entity) => {
    const names = Object.entries(entity.relations).filter(([, relation]) =>
      enabled.some((entry) => entry.name === relation.target),
    ).map(([name]) => name);
    return names.length ? [`${entity.name}: ${names.join(", ")}`] : [];
  });
  const kinds = (Object.keys(contexts) as ContextName[]).filter((kind) =>
    isAvailable(authority, entities[contexts[kind]]),
  );
  return [
    {
      name: queryName,
      description: `Filter and list saved records, compute exact database aggregates or get distinct groupBy values. Default archive is active (unarchived). Null for unused options. Select names are case-sensitive. Use YYYY-MM-DD for dates and account-local day boundaries, with gte/lt for half-open ranges. Text excerpts are display-only. Numeric metrics apply to raw events.reminderMinutes settings. Filter out negative values to exclude inherited settings. Count has a null field. Use page/nextPage until done. ${entityDetails}`,
      parameters: schema({ entity: entityParameter, ...queryProperties }),
    },
    ...(relations.length ? [{
      name: relationName,
      description: `Traverse one authorized relationship from a known saved record ID. The optional query applies to the target entity. Relations: ${relations.join("; ")}.`,
      parameters: schema({
        entity: entityParameter, id: { type: "integer" }, relation: text,
        query: { anyOf: [schema(queryProperties), { type: "null" }] },
      }),
    }] : []),
    {
      name: contextName,
      description: "Get the dashboard agenda, open overdue or upcoming deadlines, project progress, availability or completed-week work counts. Availability takes local HH:MM startTime/endTime (defaults 09:00–17:00) and durationMinutes, then returns free windows from visible saved commitments. Agenda and upcoming ranges use inclusive local dates. Project summary takes projectId. Weekly work takes the Monday of a completed week, or null for the latest completed week. Leave unrelated arguments null.",
      parameters: schema({
        kind: { type: "string", enum: kinds },
        from: nullableText, through: nullableText, projectId: nullableInteger, week: nullableText, page: nullableInteger,
        startTime: nullableText, endTime: nullableText, durationMinutes: nullableInteger,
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
      : context ?? allowedFields(call.arguments, [
        "entity", ...Object.keys(queryProperties),
      ]);
    const source = context ? entities[contexts[context.kind]] : getEntity(input.entity);
    if (!source) return { status: "invalid", message: "Choose a registered entity." };
    if (!isAvailable(authority, source)) return { status: "unavailable" };

    const capabilities = new Set([source.capability]);
    if (context?.kind === "agenda" || context?.kind === "project_summary" || source.name === "events") {
      if (canReadTasks) capabilities.add("work.read");
    }
    if (context?.kind === "agenda" && canReadProjects) capabilities.add("projects.read");

    let relation: Entity["relations"][string] | undefined;
    let id: number | undefined;
    if (call.name === relationName) {
      id = queryNumber(input.id, 2_147_483_647, "source ID");
      if (typeof input.relation !== "string" || !Object.hasOwn(source.relations, input.relation))
        return { status: "invalid", message: "Choose a registered relationship." };
      relation = source.relations[input.relation];
    }
    const target = relation ? entities[relation.target] : source;
    if (!isAvailable(authority, target)) return { status: "unavailable" };
    capabilities.add(target.capability);
    if (canReadTasks && target.name === "events") capabilities.add("work.read");
    if (canReadProjects && target.name === "tasks") capabilities.add("projects.read");

    const query = context ? null : parseStructuredQuery(
      relation ? { ...allowedFields(input.query ?? {}, Object.keys(queryProperties)), entity: target.name } : input,
      timeZone, visibleEntity(authority, target),
    );
    return await prisma.$transaction(async (db) => {
      if (signal?.aborted) return { status: "unavailable" };
      await db.$queryRaw`SELECT set_config('statement_timeout', '2400ms', true)`;
      if (!(await readAuthorityIsCurrent(db, authority, [...capabilities])) || signal?.aborted)
        return { status: "unavailable" };
      if (context) return workContext(db, authority, context, timeZone, canReadTasks, canReadProjects);
      if (!query) return { status: "invalid" };
      const targetScope = recordScope(target, canReadTasks);
      if (!relation || id === undefined)
        return withProjectLabels(db, actor, await queryRecords(db, actor, query, targetScope), canReadProjects);
      const [root] = await source.reader(db).findMany({
        where: { AND: [source.scope(actor, "all"), recordScope(source, canReadTasks), { id }] },
        select: { id: true, [source.titleField]: true },
        orderBy: [{ id: "asc" }], skip: 0, take: 1,
      });
      if (!root) return { status: "unavailable" };
      const result = await queryRecords(db, actor, query, { AND: [targetScope, relation.scope(id, actor)] });
      if (result.status !== "ok") return result;
      const { title, href } = recordView(source, [], root);
      return withProjectLabels(db, actor, {
        ...result, provenance: { title: `${title} · related ${target.name}`, href },
      }, canReadProjects);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead, maxWait: 1200, timeout: 4800 });
  } catch (error) {
    if (error instanceof WorkValidationError || error instanceof WeeklyInputError ||
        (error instanceof AccessError && error.status === 400))
      return { status: "invalid", message: error.message };
    if (!(error instanceof AccessError))
      console.error("Assistant: structured retrieval did not complete.");
    return { status: "unavailable" };
  }
}
