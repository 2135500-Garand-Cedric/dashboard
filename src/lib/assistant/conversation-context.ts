import "server-only";
import { createHash } from "node:crypto";
import type { Prisma } from "@/generated/prisma";
import type { Actor } from "@/lib/accounts/context.mjs";
import { OWNER_DATABASE_USER_ID } from "@/lib/owner-policy";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import { reportFilters, type ReportFilters } from "@/lib/finance/reporting";
import { FinanceValidationError } from "@/lib/finance/validation";
import { APP_TIME_ZONE } from "@/lib/app-time-zone";
import { localToday } from "@/lib/work-management/date-format";
import { estimateTextTokens } from "@/lib/ai/context-budget";
import { entities, type Entity } from "./retrieval/entity-registry";
import { storedSearchProofs, verifySearchProofs, type SearchProof } from "./search/sources";
import { currentFileParent, fileParentInfo, noteTitle } from "./content-query";
import { currentPrivateArticle } from "./knowledge-sources";
import { phaseSixPath } from "./module-query";
import type { AssistantReadSource } from "./read-tools";

type DB = Prisma.TransactionClient;
type Authority = { actor: Actor; enabledSources: readonly AssistantReadSource[] };
type Reference = { module: AssistantReadSource; entity: string; id?: number; title?: string; href: string; filters?: ReportFilters };

export function historyScopeStamp(access: string, gateVersion: number, sources: readonly AssistantReadSource[]) {
  return createHash("sha256").update(JSON.stringify([access, gateVersion, [...sources].sort()])).digest("hex");
}

const registeredPages: { path: string; entity: Entity }[] = [
  { path: "/todos", entity: entities.tasks },
  { path: "/my-work", entity: entities.tasks },
  { path: "/projects", entity: entities.projects },
  { path: "/events", entity: entities.events },
];

export async function resolveDashboardContext(db: DB, authority: Authority, path: unknown, historical = false): Promise<Reference | null> {
  if (typeof path !== "string" || path.length > 120) return null;
  const { actor, enabledSources } = authority;
  const occasion = historical && /^\/events\/(birthdays|holidays)\/([1-9]\d{0,9})\?date=\d{4}-\d{2}-\d{2}$/.exec(path);
  if (occasion && Number(occasion[2]) <= 2_147_483_647 && enabledSources.includes("calendar") && actorCan("calendar.read", actor)) {
    const where = { id: Number(occasion[2]), userId: actor.id };
    const row = occasion[1] === "birthdays" ? await db.calendarBirthday.findFirst({ where, select: { name: true } })
      : await db.calendarHoliday.findFirst({ where, select: { name: true } });
    return row ? { module: "calendar", entity: occasion[1], title: row.name, href: path } : null;
  }
  const notepad = /^\/notepad(?:\?note=([1-9]\d{0,9}))?$/.exec(path);
  if (notepad && enabledSources.includes("notepad") && actorCan("notepad.read", actor)) {
    if (!notepad[1]) return { module: "notepad", entity: "notepad", href: path };
    const id = Number(notepad[1]);
    if (id > 2_147_483_647) return null;
    const row = await db.notepadNote.findFirst({ where: { id, userId: actor.id, deletedAt: null }, select: { body: true } });
    return row ? { module: "notepad", entity: "notepad", id, title: noteTitle(row.body), href: path } : null;
  }
  const financeView = /^(\/finance(?:\/(?:expenses|income))?)\?(.+)$/.exec(path);
  if (financeView && enabledSources.includes("finance") && actorCan("finance.read", actor)) {
    const params = new URLSearchParams(financeView[2]);
    const keys = [...params.keys()];
    if (new Set(keys).size !== keys.length ||
        keys.some((key) => !["mode", "month", "year", "from", "to", "currency", "account", "category", "dataset"].includes(key))) return null;
    if (!params.has("mode") && (params.has("from") || params.has("to"))) params.set("mode", "custom");
    try {
      const filters = reportFilters(params, localToday(new Date(), actor.timeZone || APP_TIME_ZONE));
      const [account, category] = await Promise.all([
        filters.accountId ? db.financialAccount.findFirst({ where: { id: filters.accountId, userId: actor.id, currency: filters.currency }, select: { id: true } }) : true,
        filters.categoryId ? db.financeCategory.findFirst({ where: { id: filters.categoryId, userId: actor.id }, select: { id: true } }) : true,
      ]);
      return account && category ? { module: "finance", entity: "finance", filters, href: path } : null;
    } catch (error) {
      if (error instanceof FinanceValidationError) return null;
      throw error;
    }
  }
  const source = phaseSixPath(path);
  if (source && !enabledSources.includes(source)) return null;
  if (source === "finance" && actorCan("finance.read", actor)) {
    const match = /^\/finance\/transactions\/(\d+)$/.exec(path);
    if (!match) return { module: source, entity: "finance", href: path };
    const id = Number(match[1]);
    if (id > 2147483647) return null;
    const row = await db.financialTransaction.findFirst({ where: { id, userId: actor.id, account: { userId: actor.id } },
      select: { description: true } });
    return row ? { module: source, entity: "transaction", id, title: row.description.slice(0, 120), href: path } : null;
  }
  if (source === "japanese") {
    const stats = path === "/japanese/statistics" || path === "/japanese/practice/history";
    if (!actorCan(stats ? "japanese.statistics.read" : "japanese.vocabulary.read", actor)) return null;
    const match = /^\/japanese\/vocabulary\/(\d+)$/.exec(path);
    if (!match) return { module: source, entity: stats ? "practice statistics" : "vocabulary", href: path };
    const id = Number(match[1]);
    if (id > 2147483647) return null;
    const row = await db.vocabulary.findFirst({ where: { id, userId: actor.id }, select: { japanese: true, hiragana: true } });
    return row ? { module: source, entity: "vocabulary", id, title: (row.japanese ?? row.hiragana).slice(0, 120), href: path } : null;
  }
  if (source === "files" && historical) {
    const [, route, parentId, attachmentId] = /^\/api\/(todos|projects|knowledge)\/(\d+)\/attachments\/(\d+)\/file$/.exec(path)!;
    const parent = route === "todos" ? "task" : route === "projects" ? "project" : "knowledge";
    const { source: parentSource, files, capability, field } = fileParentInfo[parent];
    const id = Number(attachmentId);
    if (!enabledSources.includes(parentSource) || !actorCan(files, actor) || !actorCan(capability, actor) ||
        Number(parentId) > 2147483647 || id > 2147483647 || !await currentFileParent(db, actor, parent, Number(parentId))) return null;
    const row = await db.workAttachment.findFirst({
      where: { id, userId: actor.id, [field]: Number(parentId), removedAt: null, inlineImage: false },
      select: { originalName: true },
    });
    return row ? { module: source, entity: "attachment", id, title: row.originalName.slice(0, 120), href: path } : null;
  }
  if (source === "knowledge" && actorCan(path === "/knowledge/published" ? "knowledge.published.read" : "knowledge.read", actor))
    return { module: source, entity: "knowledge", href: path };
  const route = historical ? path.replace(/#(?:task-dates|project-milestones)$/, "") : path;
  for (const { path: prefix, entity } of registeredPages) {
    if (route !== prefix && !route.startsWith(prefix + "/")) continue;
    if (!enabledSources.includes(entity.source) || !actorCan(entity.capability, actor)) return null;
    if (route === prefix) return { module: entity.source, entity: entity.name, href: route };
    const suffix = route.slice(prefix.length + 1);
    if (!/^[1-9]\d{0,9}$/.test(suffix) || Number(suffix) > 2_147_483_647) return null;
    const id = Number(suffix);
    const scope = entity.scope(actor, historical ? "all" : "active");
    const [record] = await entity.reader(db).findMany({
      where: { AND: [scope, { id }, entity.name === "events" && !enabledSources.includes("tasks") ? { kind: { not: "WORK_SESSION" } } : {}] },
      select: { [entity.titleField]: true }, orderBy: [{ id: "asc" }], skip: 0, take: 1,
    });
    return record ? { module: entity.source, entity: entity.name, id, title: String(record[entity.titleField]), href: route } : null;
  }
  if (route === "/knowledge" && enabledSources.includes("knowledge") && actorCan("knowledge.read", actor))
    return { module: "knowledge", entity: "knowledge", href: route };
  const article = /^\/knowledge\/(published\/)?([1-9]\d{0,9})$/.exec(route);
  if (article && Number(article[2]) <= 2_147_483_647 && enabledSources.includes("knowledge") && actorCan(article[1] ? "knowledge.published.read" : "knowledge.read", actor)) {
    const id = Number(article[2]);
    const row = article[1]
      ? await db.knowledgePublication.findFirst({ where: { id, publisherId: OWNER_DATABASE_USER_ID, active: true }, select: { title: true } })
      : await currentPrivateArticle(db, actor.id, id);
    return row ? { module: "knowledge", entity: "knowledge", href: route, id, title: row.title } : null;
  }
  if (historical && route === "/weekly-report" && enabledSources.includes("tasks") && actorCan("work.read", actor))
    return { module: "tasks", entity: "weekly-report", href: route };
  return null;
}

type HistoricalTurn = { prompt: string; answer: string; sources: Prisma.JsonValue; provenance: Prisma.JsonValue };

function objects(value: Prisma.JsonValue) {
  return Array.isArray(value)
    ? value.filter((item): item is Prisma.JsonObject => !!item && typeof item === "object" && !Array.isArray(item))
    : [];
}

export function turnPaths(turn: Pick<HistoricalTurn, "sources" | "provenance">) {
  return [...new Set([...objects(turn.sources).map(({ href }) => href),
    ...objects(turn.provenance).flatMap(({ sources }) => Array.isArray(sources) ? sources : [])]
    .filter((href): href is string => typeof href === "string"))];
}

const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}-]{3,}/gu) ?? []);
const stopWords = words("the and for with this that those from into about when what which how did does are was were can could tell show please tasks project projects calendar deadline today tomorrow earlier");

const followUpLanguage = /\b(?:it|its|they|them|those|that|these|ones|which one|(?:the )?other one|earlier|previous|same|why|follow up|this (?:task|project|event)|which (?:category|merchant))\b/i;

export function usesConversationReference(message: string) {
  return followUpLanguage.test(message);
}

export function selectConversationTurns<T extends HistoricalTurn>(newest: T[], message: string) {
  const terms = [...words(message)].filter((word) => !stopWords.has(word));
  const followUp = usesConversationReference(message);
  const ranked = newest.map((turn, index) => {
    const haystack = words([turn.prompt, ...objects(turn.sources).map(({ title }) => title),
      ...objects(turn.provenance).filter(({ query }) => query).map(({ query }) => JSON.stringify(query))].join(" "));
    return { turn, index, score: terms.filter((term) => haystack.has(term)).length };
  });
  // Short anaphoric questions often have no shared keywords. Keep the
  // immediately preceding scope ahead of older coincidental keyword hits.
  if (followUp && message.length <= 100) return ranked.slice(0, 3);
  return ranked.filter(({ index, score }) => score > 0 || (followUp && index < 3))
    .sort((a, b) => b.score - a.score || a.index - b.index).slice(0, 6);
}

export async function conversationContext(db: DB, authority: Authority, newest: HistoricalTurn[], message: string, budget: number) {
  const selected = selectConversationTurns(newest, message);
  const authorized: { index: number; prompt: string; answer: string }[] = [];
  let historyBudget = Math.floor(budget / 2);
  const references = new Map<string, Promise<Reference | null>>();
  const stable = new Map<string, Reference>();
  const observations: Prisma.JsonObject[] = [];
  let focusedTask: string | undefined;
  let recentModule: AssistantReadSource | undefined;
  const authorizedPaths = new Set<string>();
  const proofs: SearchProof[] = [];
  for (const { turn, index } of selected) {
    const searchRefs = storedSearchProofs(turn.provenance);
    if (proofs.length + searchRefs.length > 60 || !await verifySearchProofs(db, authority, searchRefs)) continue;
    const paths = turnPaths(turn);
    if (new Set([...authorizedPaths, ...paths]).size > 120) continue;
    const resolved = await Promise.all(paths.map((path) => {
      let lookup = references.get(path);
      if (!lookup) {
        lookup = resolveDashboardContext(db, authority, path, true);
        references.set(path, lookup);
      }
      return lookup;
    }));
    if (resolved.some((record) => !record)) continue;
    recentModule ??= resolved.find((record) => record && ["finance", "japanese", "notepad", "knowledge", "files"].includes(record.module))?.module;
    if (index === 0) {
      const tasks = new Set(objects(turn.sources).map(({ href }) => href)
        .filter((path): path is string => typeof path === "string" && /^\/todos\/\d+$/.test(path)));
      // A grouped review may cite no rows in its text. Only recover a
      // named referent if it was read and still resolves in this turn.
      if (!tasks.size) {
        for (const record of resolved) {
          if (record?.module === "tasks" && record.id && record.title &&
              turn.prompt.toLowerCase().includes(record.title.toLowerCase())) tasks.add(record.href);
        }
      }
      if (tasks.size === 1) focusedTask = [...tasks][0];
    }
    const labels = new Map(objects(turn.sources).map(({ reference, href }) => {
      const record = resolved.find((field) => field?.href === href);
      return [reference, record?.id ? ` (${record.entity} ID ${record.id})` : ""];
    }));
    const prompt = turn.prompt.slice(0, 600);
    const answer = turn.answer.replace(/\[(S\d+)\]/g, (_, key) => labels.get(key) ?? "").slice(0, 950);
    const tokens = estimateTextTokens(prompt) + estimateTextTokens(answer) + 16;
    if (tokens <= historyBudget) {
      historyBudget -= tokens;
      authorized.push({ index, prompt, answer });
    }
    proofs.push(...searchRefs);
    paths.forEach((path) => authorizedPaths.add(path));
    for (const record of resolved) {
      if (record?.id && stable.size < 12 && !stable.has(record.href)) stable.set(record.href, record);
    }
    if (observations.length < 4) {
      for (const entry of objects(turn.provenance).slice(0, 4 - observations.length)) {
        if (!entry.query && !entry.search) continue;
        const observation = Object.fromEntries(Object.entries(entry).filter(([key]) => key !== "sources" && key !== "rowKeys" && key !== "searchRefs"));
        if (estimateTextTokens(JSON.stringify(observation)) < 420) observations.push(observation);
      }
    }
  }
  const history = authorized.sort((a, b) => b.index - a.index).flatMap(({ prompt, answer }) => [
    { role: "user" as const, content: prompt }, { role: "assistant" as const, content: answer },
  ]);
  return { history, focusedTask, records: [...stable.values()], recentModule, observations, proofs, paths: [...authorizedPaths], omitted: newest.length - history.length / 2 };
}


// Coverage is an observation over independent reads. A matching count and
// contiguous pages cannot guarantee that records stayed unchanged between pages.
export function queryPageCoverage(entries: readonly Prisma.InputJsonObject[]): Prisma.InputJsonObject[] {
  const scopes = new Map<string, Prisma.InputJsonObject[]>();
  for (const entry of entries) {
    if (!entry.query || typeof entry.query !== "object" || Array.isArray(entry.query) ||
        typeof entry.page !== "number" || typeof entry.totalCount !== "number" ||
        typeof entry.pageSize !== "number" || !Array.isArray(entry.rowKeys)) continue;
    const scope = Object.fromEntries(Object.entries(entry.query).filter(([key]) => key !== "page"));
    const key = JSON.stringify([scope, entry.totalCount, entry.pageSize]);
    const sameScope = scopes.get(key);
    if (sameScope) sameScope.push(entry);
    else scopes.set(key, [entry]);
  }
  return [...scopes.values()].flatMap((scope) => {
    const pages = [...scope].sort((a, b) => Number(a.page) - Number(b.page));
    if (pages.length < 2 || pages.at(-1)?.hasMore !== false ||
        pages.some(({ page, hasMore }, index) => page !== index + 1 || hasMore !== (index < pages.length - 1))) return [];
    const keys = pages.flatMap(({ rowKeys }) => Array.isArray(rowKeys) ? [...rowKeys] : []);
    if (keys.length !== new Set(keys).size) return [];
    return [{
      coverage: { observedPages: pages.map(({ page }) => Number(page)), finalPageReached: true, snapshot: "independent reads" },
      query: pages[0].query,
      totalCount: pages[0].totalCount,
    }];
  });
}
