import "server-only";
import { APP_TIME_ZONE } from "@/lib/app-time-zone";
import { runAsActor, type Actor } from "@/lib/accounts/context.mjs";
import type { Capability } from "@/lib/accounts/capabilities";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import { AccessError } from "@/lib/accounts/policy";
import { FinanceValidationError } from "@/lib/finance/validation";
import type { ProviderToolCall } from "@/lib/ai/provider";
import { prisma } from "@/lib/prisma";
import { runInTimeZone } from "@/lib/time-zone-context";
import {
  fileParentInfo, filesReadTool, knowledgeLabelsTool, knowledgeReadTool, noteReadTool,
  readArticles, readFiles, readKnowledgeLabels, readNotes,
} from "./content-query";
import {
  financeLabelsTool, financeLedgerTool, financeReimbursementsTool, financeReportTool,
  readFinanceLabels, readFinanceLedger, readFinanceReimbursements, readFinanceReport,
} from "./finance-query";
import {
  japaneseLabelsTool, japaneseStatsTool, japaneseVocabularyTool, readJapaneseLabels, readJapanesePractice, readJapaneseWords,
} from "./japanese-query";
import { choice, moduleFields, type ModuleResult } from "./module-query";
import { readAuthorityIsCurrent, type AssistantReadAuthority, type AssistantReadSource } from "./read-tools";

const entries = {
  finance: [
    [financeReportTool, "finance.read", readFinanceReport],
    [financeLedgerTool, "finance.read", readFinanceLedger],
    [financeLabelsTool, "finance.read", readFinanceLabels],
    [financeReimbursementsTool, "finance.read", readFinanceReimbursements],
  ],
  japanese: [
    [japaneseVocabularyTool, "japanese.vocabulary.read", readJapaneseWords],
    [japaneseStatsTool, "japanese.statistics.read", readJapanesePractice],
    [japaneseLabelsTool, "japanese.vocabulary.read", readJapaneseLabels],
  ],
  notepad: [[noteReadTool, "notepad.read", readNotes]],
  knowledgeRead: [[knowledgeReadTool, "knowledge.read", readArticles], [knowledgeLabelsTool, "knowledge.read", readKnowledgeLabels]],
} as const;

const sourceFor = { finance: "finance", japanese: "japanese", notepad: "notepad", knowledgeRead: "knowledge", documents: "files" } as const;
export type ModuleFamily = keyof typeof sourceFor;
const families = Object.keys(entries) as (keyof typeof entries)[];

function parents(actor: Actor, sources: readonly AssistantReadSource[]) {
  return (Object.keys(fileParentInfo) as (keyof typeof fileParentInfo)[]).filter((parent) => {
    const { source, capability, files } = fileParentInfo[parent];
    return sources.includes(source) && actorCan(capability, actor) && actorCan(files, actor);
  });
}

export function moduleReadTools(actor: Actor, sources: readonly AssistantReadSource[]) {
  if (!actorCan("assistant.use", actor)) return [];
  const tools = families.flatMap((family) => {
    if (!sources.includes(sourceFor[family])) return [];
    return entries[family].filter(([tool, cap]) => actorCan(cap, actor) ||
      (tool.name === knowledgeReadTool.name && actorCan("knowledge.published.read", actor)))
      .map(([tool]) => ({ family: family as ModuleFamily, tool }));
  });
  const allowed = parents(actor, sources);
  if (sources.includes("files") && allowed.length) tools.push({ family: "documents", tool: {
    ...filesReadTool, parameters: { ...filesReadTool.parameters,
      properties: { ...filesReadTool.parameters.properties as object, parent: { type: "string", enum: allowed } } },
  } });
  return tools;
}

export function isModuleRead(name: string) {
  return name === filesReadTool.name || families.some((family) => entries[family].some(([tool]) => tool.name === name));
}

export function moduleIntent(message: string, context?: AssistantReadSource) {
  const selected = new Set<ModuleFamily>();
  if (/\b(?:financ\w*|spend\w*|spent|income|transactions?|grocer\w*|reimburs\w*|refund\w*|purchases?|expenses?|cash flow|financial account)\b/i.test(message)) selected.add("finance");
  if (/\b(?:japanese|vocabulary|hiragana|katakana|kanji|study activity|study progress)\b/i.test(message) || /[ぁ-ヿ]/.test(message)) selected.add("japanese");
  if (/\b(?:notepad|(?:this|these|my|compare|named|titled) notes?)\b/i.test(message)) selected.add("notepad");
  if (/\b(?:knowledge|articles?|procedure|documentation|troubleshoot\w*|documented)\b/i.test(message)) selected.add("knowledgeRead");
  if (/\b(?:attachments?|pdfs?|preview|attached files?|(?:open|list|show|find) (?:the |my )?files?)\b/i.test(message)) selected.add("documents");
  if (context === "knowledge" && /\bsection\b/i.test(message)) selected.add("knowledgeRead");
  if (context && /\b(?:this|these|here|its|it|those|same|that|previous|earlier|which category|which merchant)\b/i.test(message))
    for (const [family, source] of Object.entries(sourceFor)) if (source === context) selected.add(family as ModuleFamily);
  return selected;
}

export function requiredModuleReads(message: string, context?: AssistantReadSource) {
  const selected = moduleIntent(message, context);
  if (context !== "knowledge" && !/\b(?:knowledge|articles?|published snapshot)\b/i.test(message)) selected.delete("knowledgeRead");
  if (context !== "notepad" && !/\b(?:notepad|(?:this|these|compare) notes?)\b/i.test(message)) selected.delete("notepad");
  // An output destination does not imply that its existing contents are required.
  if (/\b(?:create|prepare|draft|write|make)\b[^.!?]{0,100}\b(?:knowledge (?:article|draft|troubleshooting draft)|documentation|an? article)\b/i.test(message) &&
      !message.split(/\s+and\s+|[.!?]/i).some((clause) => /\b(?:find|read|search|compare)\b.{0,70}\b(?:knowledge|articles?)\b/i.test(clause)))
    selected.delete("knowledgeRead");
  if (/\b(?:create|write|make|save|prepare)\b[^.!?]{0,60}\b(?:an?|new) note\b/i.test(message)) selected.delete("notepad");
  if (/\b(?:add|create)\b[^.!?]{0,55}\bvocabulary\b/i.test(message) && !/\b(?:find|duplicate|search|review|practice)\b/i.test(message)) selected.delete("japanese");
  if (/\b(?:record|add|create|log|enter)\b[^.!?]{0,60}\b(?:an?|new) (?:(?:finance|manual) )?expense\b/i.test(message) && !/\b(?:find|search|total|spending|compare|show)\b/i.test(message)) selected.delete("finance");
  return selected;
}

export function requiredModuleActions(message: string, context?: AssistantReadSource) {
  const selected = new Set<ModuleFamily>();
  if (/\b(?:record|log|enter|create|add)\s+(?:an?\s+)?(?:new\s+)?(?:(?:manual|finance)\s+)?expense\b/i.test(message) ||
      (/\b(?:update|change|edit|correct)\b[^.!?]{0,55}\b(?:category|description|transaction)\b/i.test(message) &&
        (context === "finance" || /\b(?:finance|transaction)\b/i.test(message)))) selected.add("finance");
  if (/\b(?:add|create|edit|change|update)\b[^.!?]{0,50}\b(?:japanese vocabulary|vocabulary entry|saved meaning)\b/i.test(message))
    selected.add("japanese");
  if (/\b(?:append|replace|rewrite|overwrite)\b[^.!?]{0,110}\b(?:notepad|note)\b/i.test(message) ||
      (context === "notepad" && /\b(?:append|replace|rewrite|overwrite)\b/i.test(message))) selected.add("notepad");
  if (/\b(?:create|prepare|draft|write)\b[^.!?]{0,70}\b(?:knowledge (?:article|draft|troubleshooting draft)|article draft)\b/i.test(message))
    selected.add("knowledgeRead");
  if (context === "knowledge" && /\b(?:append|add)\b[^.!?]{0,60}\bsection\b/i.test(message)) selected.add("knowledgeRead");
  return selected;
}

export const moduleFamilyLabel: Record<ModuleFamily, string> = {
  finance: "Finance", japanese: "Japanese", notepad: "Notepad", knowledgeRead: "Knowledge", documents: "workspace attachments",
};

type ModuleRead = { status: "ok"; family: ModuleFamily; output: ModuleResult } |
  { status: "invalid" | "unavailable"; message: string };

export async function executeModuleRead(
  authority: AssistantReadAuthority, call: ProviderToolCall, signal: AbortSignal, now: Date,
): Promise<ModuleRead> {
  const { actor, enabledSources } = authority;
  const available = moduleReadTools(actor, enabledSources).find(({ tool }) => tool.name === call.name);
  if (!available || signal.aborted) return { status: "unavailable", message: "This source is unavailable." };
  const { family } = available;
  try {
    const fields = moduleFields(available.tool, call.arguments);
    const parent = call.name === filesReadTool.name
      ? choice(fields.parent, "attachment parent type", ["task", "project", "knowledge"]) : undefined;
    if (call.name === filesReadTool.name && !parent) throw new AccessError("Choose an authorized attachment parent type.", 400);
    if (parent && !parents(actor, enabledSources).includes(parent)) throw new AccessError("This attachment source is unavailable.", 403);
    const entry = family === "documents" ? undefined : entries[family].find(([tool]) => tool.name === call.name);
    const grants: Capability[] = parent ? [fileParentInfo[parent].capability, fileParentInfo[parent].files] :
      [call.name === knowledgeReadTool.name && fields.scope === "published" ? "knowledge.published.read" : entry![1]];
    const zone = actor.timeZone || APP_TIME_ZONE;
    const output = await runAsActor(actor, () => runInTimeZone(zone, () => prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT set_config('statement_timeout', '3500ms', true)`;
      if (signal.aborted || !await readAuthorityIsCurrent(db, authority, grants)) throw new AccessError("This source is unavailable.", 403);
      return parent ? readFiles(db, actor, parent, fields) : entry![2](db, actor.id, fields, now);
    }, { isolationLevel: "RepeatableRead", timeout: 6500 })));
    if (signal.aborted) return { status: "unavailable", message: "This lookup was interrupted." };
    return { status: "ok", family, output };
  } catch (error) {
    if (error instanceof FinanceValidationError || (error instanceof AccessError && (error.status === 400 || error.status === 404)))
      return { status: "invalid", message: error.message };
    if (!(error instanceof AccessError)) console.error("Assistant: dashboard module lookup failed.", call.name);
    return { status: "unavailable", message: "This source could not be verified." };
  }
}
