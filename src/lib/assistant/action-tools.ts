import "server-only";
import type { Actor } from "@/lib/accounts/context.mjs";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import { AccessError, allowedFields } from "@/lib/accounts/policy";
import type { ProviderTool, ProviderToolCall } from "@/lib/ai/provider";
import { workId } from "@/lib/work-management/validation";
import type {
  AssistantProposalKind,
  AssistantProposalValues,
  AssistantSourceLink,
} from "./contracts";
import {
  proposalCapability,
  referenceId,
  type ProposalDraft,
} from "./proposals";
import type { AssistantReadSource } from "./read-tools";
import { isModuleAction, moduleTarget } from "./module-actions";
import { isCalendarProposal } from "./calendar-proposals";

const optionalText = { type: ["string", "null"] };
const choice = (...values: string[]) => ({
  ...optionalText,
  enum: [...values, null],
});
const startFields = {
  start: optionalText,
  timeZone: optionalText,
  startOccurrence: choice("earlier", "later"),
};
const eventFields = {
  title: optionalText,
  description: optionalText,
  activityLabel: optionalText,
  completion: choice("COMPLETED", "INCOMPLETE"),
  timingKind: choice("TIMED", "ALL_DAY"),
  ...startFields,
  start: {
    ...optionalText,
    description: "For ALL_DAY, send YYYY-MM-DD. For TIMED, send a local date and time.",
  },
  end: {
    ...optionalText,
    description: "For ALL_DAY, send the last included date as YYYY-MM-DD. For TIMED, send a local date and time.",
  },
  timeZone: { ...optionalText, description: "IANA time zone for TIMED events. Use null for ALL_DAY." },
  endOccurrence: startFields.startOccurrence,
  frequency: choice("DAILY", "WEEKLY", "BIWEEKLY", "MONTHLY", "YEARLY", "NONE"),
  repeatUntil: optionalText,
};
const scope = choice("CURRENT", "SERIES");
const target = { type: "string" };
const taskFields = {
  title: optionalText,
  description: optionalText,
  status: {
    type: ["string", "null"],
    enum: [
      null,
      "NEW",
      "BACKLOG",
      "WAITING",
      "CANCELLED",
      "TODO",
      "IN_PROGRESS",
      "DONE",
    ],
  },
  priorityLevel: {
    type: ["string", "null"],
    enum: [null, "URGENT", "HIGH", "NORMAL", "LOW"],
  },
  projectReference: {
    ...optionalText,
    description:
      "An exact project reference from a lookup, 'none' to remove membership, or null to leave it unchanged.",
  },
  stageId: {
    type: ["integer", "null"],
    description:
      "An active stage ID from the selected project lookup, or null.",
  },
};
const definitions = {
  propose_project: {
    kinds: ["project-create", "project-update"],
    source: "projects",
    description:
      "Draft a new project or edits to a looked-up project for approval. Use its exact lookup reference for updates and null target for creation. Use YYYY-MM-DD dates and an existing activity type name. Null leaves a field unchanged. Use an empty string to clear an optional field.",
    properties: {
      action: target,
      target: optionalText,
      name: optionalText,
      objective: optionalText,
      summary: optionalText,
      startDate: optionalText,
      targetDate: optionalText,
      activityType: optionalText,
    },
  },
  propose_task_create: {
    kinds: ["task-create"],
    source: "tasks",
    description: "Draft a task for user approval. Set unused fields to null.",
    properties: taskFields,
  },
  propose_task_update: {
    kinds: ["task-update"],
    source: "tasks",
    description:
      "Draft changes to a uniquely identified task. Resolve the target through a lookup first. Null leaves a field unchanged; an empty string clears the description. When drafting a cancellation, tell the user they can choose to unlink dependent tasks during approval if that option is available.",
    properties: { target: { type: "string" }, ...taskFields },
  },
  propose_task_note: {
    kinds: ["task-note"],
    source: "tasks",
    description:
      "Draft a task note and optional status change. Resolve the task through a lookup first. Use null to leave status unchanged.",
    properties: {
      target: { type: "string" },
      body: { type: "string" },
      status: taskFields.status,
    },
  },
  propose_task_people: {
    kinds: ["task-people"],
    source: "tasks",
    description:
      "Draft changes to the requester or affected people. Use exact existing contact names or #ID from the task lookup. Null leaves a field unchanged. An empty requester clears it. The affected people list replaces the whole list, so preserve existing people when adding or removing individuals unless asked to replace everyone. Use one contact per line or an empty string to clear the list.",
    properties: { target, requester: optionalText, affectedPeople: optionalText },
  },
  propose_task_checklist: {
    kinds: ["task-checklist-add", "task-checklist-check"],
    source: "tasks",
    description:
      "Draft adding a checklist item to a looked-up task or checking one off. For add, item is the new title. For check, use the exact title or #ID of an existing item.",
    properties: { action: target, target, item: { type: "string" } },
  },
  propose_notepad_note: {
    kinds: ["notepad-create"],
    source: "notepad",
    description: "Draft a new personal Notepad note for user approval.",
    properties: { body: { type: "string" } },
  },
  propose_notepad_edit: {
    kinds: ["notepad-edit"], source: "notepad",
    description: "Prepare a reviewed Notepad edit. Use an exact current note reference. Use append for an addition; use replace only when the user requests full replacement.",
    properties: { target, mode: { type: "string", enum: ["append", "replace"] }, body: { type: "string" } },
  },
  propose_finance_expense: {
    kinds: ["finance-expense"], source: "finance",
    description: "Prepare a manual expense for explicit approval. Date YYYY-MM-DD, positive amount as decimal text, matching account currency, exact owned account and expense category IDs. Counterparty can be null.",
    properties: { date: target, amount: target, currency: target, accountId: { type: "integer" },
      categoryId: { type: "integer" }, description: target, counterparty: optionalText },
  },
  propose_finance_update: {
    kinds: ["finance-update"], source: "finance",
    description: "Prepare a description or category edit to an exact editable manual Finance transaction for explicit approval. Supply its current lookup reference. Null leaves a field unchanged.",
    properties: { target, description: optionalText, categoryId: { type: ["integer", "null"] } },
  },
  propose_japanese_vocabulary: {
    kinds: ["japanese-add"], source: "japanese",
    description: "Prepare a non-verb word for explicit approval. Include Japanese spelling, kana reading, English meaning and exact existing category ID. Check for existing spelling or meaning and reading first.",
    properties: { japanese: target, hiragana: target, english: target, categoryId: { type: "integer" } },
  },
  propose_japanese_meaning: {
    kinds: ["japanese-meaning"], source: "japanese",
    description: "Prepare a saved English meaning edit for explicit approval. Supply a current exact vocabulary lookup reference.",
    properties: { target, english: target },
  },
  propose_calendar_event: {
    kinds: ["event-create", "event-update", "task-session"],
    source: "calendar",
    description:
      "Draft a Calendar event or work session. Use an event reference to edit, a task reference for a session, or null to create an event. To mark a saved event complete, use event-update with completion COMPLETED. For completion alone, leave timing and scope null. For ALL_DAY timing changes, send calendar dates with an inclusive end and null time fields. Confirm scope for other recurring edits.",
    properties: {
      action: target,
      target: optionalText,
      ...eventFields,
      scope: { ...scope, description: "For recurring edits only. Use null when creating an event, including a repeating event." },
      linkedTask: optionalText,
      durationMinutes: {
        type: ["integer", "null"],
        description: "Optional task-session duration. Use null for events. If end is also set, it must match.",
        minimum: 1,
        maximum: 10080,
      },
    },
  },
  propose_task_date: {
    kinds: ["task-deadline", "task-followup"],
    source: "calendar",
    description:
      "Draft a deadline or follow-up for a looked-up task. Use date for date-only or start for an exact time. Reason and followUpMode are for follow-ups only. Confirm recurring deadline scope.",
    properties: {
      action: target,
      target,
      date: optionalText,
      ...startFields,
      scope,
      followUpMode: choice("CREATE", "SNOOZE"),
      reason: optionalText,
    },
  },
} as const satisfies Record<
  string,
  {
    kinds: readonly AssistantProposalKind[];
    source: AssistantReadSource;
    description: string;
    properties: Record<string, unknown>;
  }
>;

export function assistantActionTools(
  actor: Actor,
  sources: readonly AssistantReadSource[],
): ProviderTool[] {
  if (!actorCan("assistant.actions", actor)) return [];
  return Object.entries(definitions).flatMap(([name, tool]) => {
    if (!sources.includes(tool.source)) return [];
    const kinds = tool.kinds.filter((kind) => canUseAction(actor, sources, kind));
    if (!kinds.length) return [];
    const properties =
      "action" in tool.properties
        ? { ...tool.properties, action: { type: "string", enum: kinds } }
        : tool.properties;
    return [
      {
        name,
        description: tool.description,
        parameters: {
          type: "object",
          properties,
          required: Object.keys(properties),
          additionalProperties: false,
        },
      },
    ];
  });
}

export function canUseAction(actor: Actor, sources: readonly AssistantReadSource[], kind: string) {
  const entry = Object.values(definitions).find(({ kinds }) =>
    (kinds as readonly string[]).includes(kind),
  );
  return !!entry && actorCan("assistant.actions", actor) && sources.includes(entry.source) &&
    (!["task-deadline", "task-followup", "task-session"].includes(kind) || sources.includes("tasks")) &&
    (kind !== "task-people" || actorCan("people.read", actor)) &&
    actorCan(proposalCapability(kind as AssistantProposalKind), actor);
}

export function actionKinds(actor: Actor, sources: readonly AssistantReadSource[]) {
  return Object.values(definitions).flatMap(({ kinds }) =>
    [...kinds].filter((kind) => canUseAction(actor, sources, kind)),
  );
}

export function registeredActionFields(kind: string, legacy = false) {
  const tool = Object.values(definitions).find(({ kinds }) => (kinds as readonly string[]).includes(kind));
  if (!tool) return {};
  return Object.fromEntries(Object.entries(tool.properties).filter(([key]) => key !== "action" && key !== "target" &&
    (legacy || ((kind !== "task-session" || !["timingKind", "linkedTask", "completion", "scope"].includes(key)) &&
    (kind !== "event-create" || !["completion", "scope", "durationMinutes"].includes(key)) &&
    (kind !== "event-update" || !["linkedTask", "durationMinutes"].includes(key)) &&
    (kind !== "task-deadline" || !["followUpMode", "reason"].includes(key))))));
}

export function parseRegisteredAction(
  kind: string,
  target: string | null,
  values: Record<string, unknown>,
  sources: AssistantSourceLink[],
) {
  const entry = Object.entries(definitions).find(([, { kinds }]) =>
    (kinds as readonly string[]).includes(kind),
  );
  if (!entry) throw new AccessError("Choose a registered action.", 400);
  const [name, tool] = entry;
  const fields = allowedFields(values, Object.keys(registeredActionFields(kind)));
  if (target !== null && !("target" in tool.properties))
    throw new AccessError("This action creates a record and does not take a target.", 400);
  return parseActionTool({
    name,
    arguments: {
      ...fields,
      ...("target" in tool.properties && { target }),
      ...("action" in tool.properties && { action: kind }),
    },
  }, sources);
}

export function isActionTool(name: string): name is keyof typeof definitions {
  return Object.hasOwn(definitions, name);
}

export function parseActionTool(
  call: ProviderToolCall,
  sources: AssistantSourceLink[],
): ProposalDraft {
  if (!isActionTool(call.name))
    throw new AccessError("Action unavailable.", 403);
  const tool = definitions[call.name];
  const input = allowedFields(call.arguments, Object.keys(tool.properties));
  const kind = "action" in tool.properties ? input.action : tool.kinds[0];
  if (!tool.kinds.some((option) => option === kind))
    throw new AccessError("Choose a supported action.", 400);
  const proposalKind = kind as AssistantProposalKind;
  if (isModuleAction(proposalKind)) return {
    kind: proposalKind,
    targetId: "target" in tool.properties ? moduleTarget(proposalKind, input.target, sources) : null,
    values: Object.fromEntries(Object.entries(input).filter(([key, value]) => key !== "target" && value != null)) as AssistantProposalValues,
  };
  if (proposalKind === "project-create" || proposalKind === "project-update") {
    const { target } = input;
    if (proposalKind === "project-create" && target != null)
      throw new AccessError("Choose project update to edit an existing project.", 400);
    return {
      kind: proposalKind,
      targetId: proposalKind === "project-update" ? referenceId(target, sources, "projects") : null,
      values: Object.fromEntries(Object.entries(input).filter(
        ([key, value]) => key !== "action" && key !== "target" && value != null,
      )) as AssistantProposalValues,
    };
  }
  if (proposalKind === "event-create" && input.target != null)
    throw new AccessError(
      "Choose event update to edit an existing entry.",
      400,
    );
  const targetId =
    "target" in tool.properties && proposalKind !== "event-create"
      ? referenceId(
          input.target,
          sources,
          proposalKind === "event-update" ? "events" : "todos",
        )
      : null;
  if (isCalendarProposal(proposalKind)) {
    const { linkedTask } = input;
    const values = Object.fromEntries(
      Object.entries(input).filter(
        ([key, value]) =>
          !["action", "target", "linkedTask"].includes(key) && value != null,
      ),
    ) as AssistantProposalValues;
    if (linkedTask != null)
      values.linkedTaskId = referenceId(linkedTask, sources, "todos");
    if (proposalKind === "task-session") values.timingKind = "TIMED";
    return { kind: proposalKind, targetId, values };
  }
  if (proposalKind === "notepad-create" || proposalKind === "task-note")
    return {
      kind: proposalKind,
      targetId,
      values: {
        body: input.body,
        ...(proposalKind === "task-note"
          ? { status: input.status ?? null }
          : {}),
      } as AssistantProposalValues,
    };
  if (proposalKind === "task-people")
    return {
      kind: proposalKind,
      targetId,
      values: Object.fromEntries(
        ["requester", "affectedPeople"]
          .filter((key) => input[key] != null)
          .map((key) => [key, input[key]]),
      ) as AssistantProposalValues,
    };
  if (proposalKind === "task-checklist-add" || proposalKind === "task-checklist-check")
    return {
      kind: proposalKind,
      targetId,
      values: { item: input.item } as AssistantProposalValues,
    };

  const values = Object.fromEntries(
    ["title", "description", "status", "priorityLevel"]
      .filter((key) => input[key] !== null && input[key] !== undefined)
      .map((key) => [key, input[key]]),
  ) as AssistantProposalValues;
  if (input.projectReference !== null && input.projectReference !== undefined) {
    values.projectId =
      input.projectReference === "none"
        ? null
        : referenceId(input.projectReference, sources, "projects");
    values.stageId = input.stageId == null ? null : workId(input.stageId);
  } else if (input.stageId != null) {
    throw new AccessError("Choose a project for the requested stage.", 400);
  }
  return { kind: proposalKind, targetId, values };
}
