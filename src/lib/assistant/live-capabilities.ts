import "server-only";
import type { Actor } from "@/lib/accounts/context.mjs";
import { type ProviderTool } from "@/lib/ai/provider";
import { actionPlanTool, type PlanAuthority } from "./action-plan";
import { assistantActionTools } from "./action-tools";
import { knowledgeActionTools } from "./knowledge-proposals";
import { knowledgeSearchTool } from "./knowledge-sources";
import { assistantReadTools, type AssistantReadAuthority, type AssistantReadSource } from "./read-tools";
import { structuredReadTools } from "./retrieval/structured-tools";
import { searchTool } from "./search/retrieval";
import { assistantTaskFileTools } from "./task-files";

export const discoveryTool = "discover_capabilities";

const family = {
  records: "Exact task and project lookup",
  structured: "Structured lists, aggregates, and relationships",
  context: "Dashboard agenda, availability, deadlines, and work summaries",
  calendar: "Calendar record lookup, including exact targets for changes",
  plans: "Grouped proposals with dependencies and review",
  individual: "Individual proposals, including task closure and specialized edits",
  dates: "Individual task deadline and follow-up proposals",
  files: "Task file cards and user-confirmed upload",
  knowledge: "Knowledge lookup and editor drafts",
  content: "Search authorized procedures, descriptions and notes",
} as const;
type Family = keyof typeof family;

export function liveCapabilities(
  actor: Actor,
  authority: AssistantReadAuthority,
  sources: readonly AssistantReadSource[],
  planAuthority: PlanAuthority,
  options: { message: string; drafting: boolean; readOnly: boolean; filesRequested: boolean; attachFile?: boolean; scopedTasks: boolean; contextModule?: AssistantReadSource; workspaceSearch?: boolean },
) {
  const catalog = new Map<Family, ProviderTool[]>();
  function add(group: Family, tools: ProviderTool[]) {
    if (tools.length) catalog.set(group, [...(catalog.get(group) ?? []), ...tools]);
  }
  if (options.drafting) {
    add("records", assistantReadTools(actor, sources.filter((source) => source === "tasks" || source === "projects")));
    add("knowledge", [...knowledgeSearchTool(actor), ...knowledgeActionTools(actor)]);
  } else {
    for (const tool of assistantReadTools(actor, sources)) add(tool.name === "find_calendar_events" ? "calendar" : "records", [tool]);
    for (const tool of structuredReadTools(authority)) add(tool.name === "get_work_context" ? "context" : "structured", [tool]);
    if (!options.readOnly) {
      for (const tool of assistantActionTools(actor, sources))
        add(tool.name === "propose_task_date" ? "dates" : "individual", [tool]);
      add("plans", actionPlanTool(planAuthority));
    }
    add("files", assistantTaskFileTools(authority).filter(({ name }) => !options.readOnly || name === "show_task_files"));
  }

  const contentIntent = /\b(?:knowledge|procedure|documentation|troubleshoot\w*|instructions?|manual|notepad|notes?|descriptions?|documented|article|excerpt|error code|procédure|dépannage|article)\b/i.test(options.message);
  const mixed = /\b(?:find|search|research|compare|relevant|related|sources|summarize)\b/i.test(options.message);
  if (options.workspaceSearch && !options.drafting && !options.attachFile && (contentIntent || (!options.scopedTasks && mixed)))
    add("content", searchTool(authority));
  const active = new Set(catalog.keys());
  if (!contentIntent) active.delete("content");
  if (options.readOnly && !options.filesRequested) active.delete("files");
  const availability = options.readOnly && /\b(?:availab(?:le|ility)|free (?:calendar )?(?:window|slot|time)|no calendar commitments)\b/i.test(options.message);
  const contextualDeadline = options.readOnly && options.contextModule === "tasks" && /\b(?:its|this task|it)\b/i.test(options.message) &&
      /\b(?:deadline|due)\b/i.test(options.message) && !/\b(?:calendar|agenda|project|projects|events|sessions)\b/i.test(options.message);
  if (contextualDeadline) {
    active.delete("context");
    active.delete("calendar");
  }
  if (availability && catalog.has("context")) {
    active.delete("records");
    active.delete("structured");
    active.delete("calendar");
    if (!contentIntent) catalog.delete("content");
  } else if (options.scopedTasks) {
    active.delete("calendar");
  }
  const existingDeadline = !options.readOnly && !options.drafting && !options.attachFile && (catalog.has("dates") || catalog.has("plans")) &&
    /\bdeadline\b/i.test(options.message) &&
    /^(?:(?:please|(?:can|could|would) you)\s+)*(?:change|set|move|postpone|push|update|adjust|propose|reschedule)\b/i.test(options.message.trim());
  const dependent = catalog.has("plans") && (existingDeadline
    ? /\b(?:priority|status|description|rename|rename it|checklist)\b/i.test(options.message)
    : /\b(?:create|add|make|schedule)\b/i.test(options.message) &&
      /\b(?:deadline|due|follow[- ]?up|work session|checklist|stage)\b/i.test(options.message));
  if (existingDeadline) {
    active.delete("structured");
    active.delete("context");
    active.delete("calendar");
    active.delete("individual");
    if (!options.filesRequested) active.delete("files");
  }
  if (dependent) {
    active.delete("individual");
    active.delete("dates");
    if (!options.filesRequested && !options.attachFile) active.delete("files");
  }
  const authorized = [...catalog.keys()];
  const reason = options.drafting ? "knowledge" : availability ? "domain-context" : contextualDeadline ? "contextual-task" : contentIntent && catalog.has("content") ? "workspace-content" : dependent ? "dependent-action"
    : existingDeadline ? "task-deadline" : options.readOnly ? "read-only" : "authorized-all";
  function tools() {
    const offered = [...catalog].flatMap(([key, members]) => active.has(key) ? members : []);
    const omitted = authorized.filter((key) => !active.has(key));
    if (!omitted.length) return offered;
    return [...offered, {
      name: discoveryTool,
      description: `Enable an available family only when the listed tools cannot complete required work. ${omitted.map((key) => `${key} — ${family[key]}`).join(". ")}`,
      parameters: { type: "object", additionalProperties: false, required: ["family"],
        properties: { family: { type: "string", enum: omitted } } },
    }];
  }
  function discover(input: unknown) {
    const key = input && typeof input === "object" && Object.keys(input).length === 1 && "family" in input ? input.family : null;
    if (typeof key !== "string" || !authorized.some((candidate) => candidate === key) || active.has(key as Family))
      return { status: "invalid", message: "Choose an available family from the discovery schema." } as const;
    active.add(key as Family);
    return { status: "ok", family: key, tools: catalog.get(key as Family)!.map(({ name }) => name) } as const;
  }
  return { tools, discover, authorized, reason };
}
