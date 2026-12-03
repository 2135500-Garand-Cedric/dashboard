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

const optionalText = { type: ["string", "null"] };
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
  propose_task_create: {
    kind: "task-create",
    source: "tasks",
    description: "Draft a task for user approval. Set unused fields to null.",
    properties: taskFields,
  },
  propose_task_update: {
    kind: "task-update",
    source: "tasks",
    description:
      "Draft changes to a uniquely identified task. Resolve the target through a lookup first. Null leaves a field unchanged; an empty string clears the description.",
    properties: { target: { type: "string" }, ...taskFields },
  },
  propose_task_note: {
    kind: "task-note",
    source: "tasks",
    description:
      "Draft a task note and optional status change. Resolve the task through a lookup first. Use null to leave status unchanged.",
    properties: {
      target: { type: "string" },
      body: { type: "string" },
      status: taskFields.status,
    },
  },
  propose_notepad_note: {
    kind: "notepad-create",
    source: "notepad",
    description: "Draft a new personal Notepad note for user approval.",
    properties: { body: { type: "string" } },
  },
} as const satisfies Record<
  string,
  {
    kind: AssistantProposalKind;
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
  return Object.entries(definitions).flatMap(([name, tool]) =>
    sources.includes(tool.source) &&
    actorCan(proposalCapability(tool.kind), actor)
      ? [
          {
            name,
            description: tool.description,
            parameters: {
              type: "object",
              properties: tool.properties,
              required: Object.keys(tool.properties),
              additionalProperties: false,
            },
          },
        ]
      : [],
  );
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
  const kind = tool.kind;
  const targetId =
    "target" in tool.properties
      ? referenceId(input.target, sources, "todos")
      : null;
  if (kind === "notepad-create" || kind === "task-note")
    return {
      kind,
      targetId,
      values: {
        body: input.body,
        ...(kind === "task-note" ? { status: input.status ?? null } : {}),
      } as AssistantProposalValues,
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
  return { kind, targetId, values };
}
