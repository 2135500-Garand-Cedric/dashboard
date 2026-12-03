import "server-only";
import type { Prisma } from "@/generated/prisma";
import type { ProviderTool, ProviderToolCall } from "@/lib/ai/provider";
import type { Actor } from "@/lib/accounts/context.mjs";
import type { Capability } from "@/lib/accounts/capabilities";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import {
  AccessError,
  allowedFields,
  assertWriteAccess,
} from "@/lib/accounts/policy";
import { APP_TIME_ZONE } from "@/lib/app-time-zone";
import { prisma } from "@/lib/prisma";
import {
  calendarDate,
  dayStart,
  nextCalendarDate,
} from "@/lib/work-management/dates";
import { localParts } from "@/lib/work-management/date-format";
import { assertPilot, readPolicy } from "./ledger";

export type AssistantReadSource = "tasks" | "projects" | "calendar" | "notepad";

const resultLimit = 5;
const titleLimit = 180;
const searchLimit = 120;
const maxId = 2_147_483_647;
const idField = { type: ["integer", "null"], minimum: 1, maximum: maxId };
const dateField = {
  type: ["string", "null"],
  description: "Calendar date in YYYY-MM-DD format.",
};
const lookupFields = {
  id: idField,
  query: { type: ["string", "null"], maxLength: searchLimit },
};

function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
): ProviderTool {
  return {
    name,
    description,
    parameters: {
      type: "object",
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    },
  };
}

const registry = {
  find_tasks: {
    source: "tasks",
    capability: "work.read",
    definition: tool(
      "find_tasks",
      "Look up a non-archived dashboard task by ID or search its title. Set the unused field to null. Ask which record the user means if the results are ambiguous.",
      lookupFields,
    ),
  },
  find_projects: {
    source: "projects",
    capability: "projects.read",
    definition: tool(
      "find_projects",
      "Look up a non-archived dashboard project by ID or search its name. Set the unused field to null. Ask which record the user means if the results are ambiguous.",
      lookupFields,
    ),
  },
  find_calendar_events: {
    source: "calendar",
    capability: "calendar.read",
    definition: tool(
      "find_calendar_events",
      "Read saved calendar events by ID or for an inclusive range of up to 14 local dates. Pass both dates for a date range. Set unused fields to null. Includes saved occurrences and excludes work sessions.",
      {
        id: idField,
        from: dateField,
        through: dateField,
      },
    ),
  },
} satisfies Record<
  string,
  {
    source: AssistantReadSource;
    capability: Capability;
    definition: ProviderTool;
  }
>;

type ToolName = keyof typeof registry;

export type AssistantReadAuthority = {
  actor: Actor;
  accessStamp: string;
  gateVersion: number;
  enabledSources: readonly AssistantReadSource[];
};

type SourceRecord = {
  id: number;
  title: string;
  href: string;
  status: string;
  dueDate?: string | null;
  dueLocal?: string | null;
  dueAt?: string | null;
  targetDate?: string | null;
  stages?: { id: number; name: string }[];
  startDate?: string | null;
  allDayStart?: string | null;
  allDayEndExclusive?: string | null;
  startLocal?: string | null;
  endLocal?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  recurring?: boolean;
};

export type AssistantReadResult =
  | {
      status: "ok";
      timeZone: string;
      records: SourceRecord[];
      hasMore: boolean;
    }
  | { status: "invalid" | "unavailable" };

export function assistantReadTools(
  actor: Actor,
  sources: readonly AssistantReadSource[],
) {
  if (!actorCan("assistant.use", actor)) return [];
  return Object.values(registry)
    .filter(
      ({ source, capability }) =>
        sources.includes(source) && actorCan(capability, actor),
    )
    .map(({ definition }) => definition);
}

export function prepareAssistantReadTools(
  actor: Actor,
  enabledSources: readonly AssistantReadSource[],
) {
  return prisma.$transaction(async (db) => {
    const accessStamp = await assertWriteAccess(db, "assistant.use", actor);
    if (actor.accessStamp !== accessStamp)
      throw new AccessError(
        "Your access changed. Reload the page before continuing.",
      );
    const policy = await readPolicy(db);
    assertPilot(policy);
    if (policy.paused)
      throw new AccessError("The owner paused Assistant generation.", 503);
    const authority: AssistantReadAuthority = {
      actor,
      accessStamp,
      gateVersion: policy.gateVersion,
      enabledSources: [...enabledSources],
    };
    return { authority, tools: assistantReadTools(actor, enabledSources) };
  });
}

function recordId(value: unknown) {
  if (value === null) return null;
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > maxId
  )
    throw new AccessError("Choose an integer record ID.", 400);
  return value;
}

function lookup(value: unknown) {
  const input = allowedFields(value, ["id", "query"]);
  const id = recordId(input.id);
  if (id !== null && input.query === null) return { id };
  if (
    id === null &&
    typeof input.query === "string" &&
    input.query.trim().length >= 2 &&
    input.query.length <= searchLimit
  )
    return {
      contains: input.query.trim().replace(/[\\%_]/g, "\\$&"),
      mode: "insensitive" as const,
    };
  throw new AccessError("Provide either a record ID or a search term.", 400);
}

function eventRange(value: unknown, timeZone: string): Prisma.EventWhereInput {
  const input = allowedFields(value, ["id", "from", "through"]);
  const id = recordId(input.id);
  if (id !== null && input.from === null && input.through === null)
    return { id };
  if (id !== null)
    throw new AccessError("Provide either an event ID or a date range.", 400);
  let from: string, endDate: string;
  try {
    from = calendarDate(input.from);
    endDate = nextCalendarDate(calendarDate(input.through));
  } catch {
    throw new AccessError("Provide valid calendar dates.", 400);
  }
  const days = (Date.parse(endDate) - Date.parse(from)) / 86400000;
  if (!Number.isFinite(days) || days < 1 || days > 14)
    throw new AccessError(
      "Choose an inclusive date range of up to 14 days.",
      400,
    );
  const start = dayStart(from, timeZone);
  const end = dayStart(endDate, timeZone);
  return {
    OR: [
      { allDayStart: { lt: endDate }, allDayEnd: { gt: from } },
      {
        date: { lt: end },
        OR: [
          { endDate: { gt: start } },
          { endDate: null, date: { gte: start } },
        ],
      },
    ],
  };
}

async function recordsFor(
  db: Prisma.TransactionClient,
  name: ToolName,
  args: unknown,
  userId: number,
  timeZone: string,
): Promise<SourceRecord[]> {
  const local = (instant: Date | null) =>
    instant ? localParts(instant, timeZone) : null;
  if (name === "find_tasks") {
    const selector = lookup(args);
    const rows = await db.todo.findMany({
      where: {
        userId,
        archivedAt: null,
        ...("id" in selector ? { id: selector.id } : { title: selector }),
      },
      select: {
        id: true,
        title: true,
        status: true,
        deadlineDate: true,
        deadlineAt: true,
        recurrenceId: true,
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: resultLimit + 1,
    });
    return rows.map((row) => ({
      id: row.id,
      title: row.title.slice(0, titleLimit),
      href: `/todos/${row.id}`,
      status: row.status,
      dueDate: row.deadlineDate,
      dueLocal: local(row.deadlineAt),
      dueAt: row.deadlineAt?.toISOString() ?? null,
      recurring: row.recurrenceId !== null,
    }));
  }
  if (name === "find_projects") {
    const selector = lookup(args);
    const rows = await db.workProject.findMany({
      where: {
        userId,
        archivedAt: null,
        ...("id" in selector ? { id: selector.id } : { name: selector }),
      },
      select: {
        id: true,
        name: true,
        status: true,
        startDate: true,
        targetDate: true,
        stages: {
          where: { active: true },
          orderBy: [{ position: "asc" }, { id: "asc" }],
          take: 10,
          select: { id: true, name: true },
        },
      },
      orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      take: resultLimit + 1,
    });
    return rows.map((row) => ({
      id: row.id,
      title: row.name.slice(0, titleLimit),
      href: `/projects/${row.id}`,
      status: row.status,
      startDate: row.startDate,
      targetDate: row.targetDate,
      stages: row.stages.map((stage) => ({
        id: stage.id,
        name: stage.name.slice(0, titleLimit),
      })),
    }));
  }
  const rows = await db.event.findMany({
    where: {
      userId,
      kind: { not: "WORK_SESSION" },
      conversions: { none: { active: true, mode: "PLACEHOLDER" } },
      ...eventRange(args, timeZone),
    },
    select: {
      id: true,
      title: true,
      date: true,
      endDate: true,
      allDayStart: true,
      allDayEnd: true,
      completed: true,
      recurrenceId: true,
    },
    orderBy: [
      { allDayStart: { sort: "asc", nulls: "last" } },
      { date: { sort: "asc", nulls: "last" } },
      { id: "asc" },
    ],
    take: resultLimit + 1,
  });
  return rows.map((row) => ({
    id: row.id,
    title: row.title.slice(0, titleLimit),
    href: `/events/${row.id}`,
    status: row.completed ? "completed" : "scheduled",
    allDayStart: row.allDayStart,
    allDayEndExclusive: row.allDayEnd,
    startLocal: local(row.date),
    endLocal: local(row.endDate),
    startAt: row.date?.toISOString() ?? null,
    endAt: row.endDate?.toISOString() ?? null,
    recurring: row.recurrenceId !== null,
  }));
}

export async function executeAssistantReadTool(
  authority: AssistantReadAuthority,
  call: ProviderToolCall,
): Promise<AssistantReadResult> {
  if (!Object.hasOwn(registry, call.name)) return { status: "unavailable" };
  const name = call.name as ToolName;
  const { source, capability } = registry[name];
  const { actor, accessStamp, enabledSources, gateVersion } = authority;
  if (!enabledSources.includes(source) || !actorCan(capability, actor))
    return { status: "unavailable" };
  try {
    return await prisma.$transaction(async (db) => {
      const stamp = await assertWriteAccess(
        db,
        ["assistant.use", capability],
        actor,
      );
      if (stamp !== accessStamp) return { status: "unavailable" };
      const policy = await db.assistantPolicy.findUnique({
        where: { id: 1 },
        select: { pilotEnabled: true, paused: true, gateVersion: true },
      });
      if (
        !policy?.pilotEnabled ||
        policy.paused ||
        policy.gateVersion !== gateVersion
      )
        return { status: "unavailable" };
      const timeZone = actor.timeZone || APP_TIME_ZONE;
      const records = await recordsFor(
        db,
        name,
        call.arguments,
        actor.id,
        timeZone,
      );
      return {
        status: "ok",
        timeZone,
        records: records.slice(0, resultLimit),
        hasMore: records.length > resultLimit,
      };
    });
  } catch (error) {
    if (error instanceof AccessError)
      return { status: error.status === 400 ? "invalid" : "unavailable" };
    throw error;
  }
}
