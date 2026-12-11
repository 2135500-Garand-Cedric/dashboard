import "server-only";
import type { ProviderToolExchange } from "@/lib/ai/provider";
import { dateSortInstant } from "@/lib/work-management/dates";
import { taskQueryEvidence, resolvedProjectEvidence } from "./task-query-evidence";
import type { AssistantSourceLink } from "./contracts";

type ListIntent = NonNullable<ReturnType<typeof taskListIntent>>;
type TaskRow = { id: number; title: string; reference: string; fields: Record<string, string | number | null>; deadline?: { deadlineState: string }; clippedFields?: string[] };
type ListPage = { clipped?: boolean; page: number; pageSize: number; hasMore: boolean; totalCount: number; records: TaskRow[]; source?: string };
type Series = { ids: number[]; pages: Map<number, ListPage> };
const listQualifiers = new Set("including completed tasks include their priority status deadline and project stage sort them by with without deadlines at the end make sure you retrieve all matching records not just first page every pages do any changes".split(" "));

export function taskListIntent(message: string) {
  const request = message.trim().replace(/^(?:(?:please|(?:can|could|would) you)\s+)*/i, "");
  const match = /^(?:list|find|show(?: me)?) (?:all|every) (?:(incomplete|open|unarchived) )?tasks? in ([\p{L}\p{N}][\p{L}\p{N} '&-]{0,159})(?=[.,!?]|$)/iu.exec(request);
  if (!match) return;
  const names = match[2].split(/\s+and\s+/i).map((name) => name.trim());
  if (names.length > 10 || new Set(names.map((name) => name.toLowerCase())).size !== names.length) return;
  const fields = [
    ...(/\b(?:priority|priorities)\b/i.test(message) ? ["priorityLevel"] : []),
    ...(/\bstatus(?:es)?\b/i.test(message) ? ["status"] : []),
    ...(/\bdeadlines?\b/i.test(message) ? ["deadlineDate", "deadlineAt"] : []),
    ...(/\bstages?\b/i.test(message) ? ["stageId"] : []),
  ];
  // The application can prove list coverage, but it cannot fulfill arbitrary
  // instructions following the list request by rendering rows alone.
  const qualifiers: readonly string[] = request.slice(match[0].length).toLowerCase().match(/[a-z]+/g) ?? [];
  const supplemental = request.slice(match[0].length).split(/[.!?]+/).map((clause) => clause.trim()).filter(Boolean);
  const taskOnlyAnalysis = supplemental.every((clause) =>
    /^(?:describe|summarize|compare|explain) their (?:priorities|(?:upcoming )?deadlines|statuses)(?:(?:, | and )(?:priorities|(?:upcoming )?deadlines|statuses))*(?:,? then recommend which \w+ tasks i should work on first)?$/i.test(clause) ||
    /^recommend which \w+ tasks i should work on first$/i.test(clause) ||
    /^(?:do not|don't) make (?:any )?changes$/i.test(clause),
  );
  const deadlineOrder = /sort (?:them )?by deadline/i.test(message);
  return { names, fields, recommendations: /\brecommend\b/i.test(message), incomplete: /^(?:incomplete|open)$/i.test(match[1] ?? ""),
    deadlineOrder,
    // These follow-up instructions are answerable from the requested rows.
    // Unrecognized qualifiers may ask for additional workspace evidence.
    rowsSuffice: qualifiers.every((word) => listQualifiers.has(word)) || taskOnlyAnalysis,
    needsAnalysis: qualifiers.some((word) => !listQualifiers.has(word)) || (qualifiers.includes("sort") && !deadlineOrder),
  };
}

export function verifyTaskList(intent: ListIntent, exchanges: readonly ProviderToolExchange[], sources: readonly AssistantSourceLink[], zone: string) {
  const authorized = new Map(sources.map((source) => [source.reference, source]));
  const names = resolvedProjectEvidence(intent.names, exchanges, authorized);
  const requested = new Set([...names.values()].map(({ id }) => id));
  const series = new Map<string, Series>();
  const observed = new Map<number, TaskRow>();
  for (const { name, argumentsJson, outputJson } of exchanges) {
    if (name !== "query_records" && name !== "get_related_records") continue;
    const data = JSON.parse(outputJson);
    if (data.status !== "ok" || !Array.isArray(data.records) || data.entity !== "tasks" || data.archive !== "active") continue;
    const scope = taskQueryEvidence(name, JSON.parse(argumentsJson), zone, intent.incomplete);
    if (!scope || scope.parsed.operation !== "list" || data.page !== scope.parsed.page) continue;
    const { ids, parsed } = scope;
    for (const row of data.records as TaskRow[]) {
      if (authorized.get(row.reference)?.href !== `/todos/${row.id}`) continue;
      const projectId = ids.length === 1 ? ids[0] : row.fields.projectId;
      if (typeof projectId !== "number" || !ids.includes(projectId) || !requested.has(projectId) ||
          (!scope.subset && !scope.expected.includes(String(row.fields.status)))) continue;
      observed.set(row.id, { ...row, fields: { ...row.fields, projectId } });
    }
    if (!scope.exact) continue;
    const key = JSON.stringify([ids, parsed.order, data.pageSize]);
    const entry = series.get(key) ?? { ids, pages: new Map<number, ListPage>() };
    entry.pages.set(data.page, data);
    series.set(key, entry);
  }

  const projects = [...names.values()];
  const covered = new Set<number>();
  const completeByProject = new Map<number, TaskRow[]>();
  const citations = new Map<string, AssistantSourceLink>();
  for (const { ids, pages } of series.values()) {
    if (!ids.every((id) => requested.has(id))) continue;
    // A combined result needs its grouping field to render a usable breakdown.
    const rows = new Map<number, TaskRow>();
    let pageNumber = 1;
    let terminal = false;
    let unambiguous = true;
    const total = pages.get(1)?.totalCount;
    while (pages.has(pageNumber)) {
      const page = pages.get(pageNumber)!;
      if (page.totalCount !== total || (page.clipped && !page.records.some(({ clippedFields }) => clippedFields?.length))) unambiguous = false;
      for (const row of page.records) {
        if (rows.has(row.id) || row.clippedFields?.includes("title") ||
            (ids.length > 1 && (typeof row.fields.projectId !== "number" || !ids.includes(row.fields.projectId)))) unambiguous = false;
        if (authorized.get(row.reference)?.href !== `/todos/${row.id}`) {
          unambiguous = false;
          continue;
        }
        const fields = ids.length === 1 ? { ...row.fields, projectId: ids[0] } : row.fields;
        rows.set(row.id, { ...row, fields });
      }
      if (!page.hasMore) {
        terminal = true;
        if (page.source && authorized.has(page.source)) citations.set(page.source, authorized.get(page.source)!);
        break;
      }
      pageNumber++;
    }
    if (terminal && unambiguous && rows.size === total) {
      for (const id of ids) {
        covered.add(id);
        completeByProject.set(id, [...rows.values()].filter(({ fields }) => fields.projectId === id));
      }
    }

  }
  const missing = intent.names.filter((name) => !covered.has(names.get(name)?.id ?? 0));
  const recordsComplete = !missing.length;
  const rows = [...observed.values()].filter(({ fields }) => typeof fields.projectId !== "number" || !covered.has(fields.projectId));
  for (const records of completeByProject.values()) rows.push(...records);
  const missingFields = intent.fields.filter((field) => rows.some((row) =>
    !Object.hasOwn(row.fields, field) || row.clippedFields?.includes(field) ||
    (field === "stageId" && typeof row.fields.stageId === "number" &&
      !projects.find(({ id }) => id === row.fields.projectId)?.stages?.some(({ id }) => id === row.fields.stageId)),
  ));
  const complete = recordsComplete && !missingFields.length;
  if (intent.deadlineOrder) {
    const key = ({ fields }: TaskRow) => dateSortInstant({
      date: typeof fields.deadlineDate === "string" ? fields.deadlineDate : null,
      at: typeof fields.deadlineAt === "string" ? new Date(fields.deadlineAt) : null, timeZone: zone,
    }, "deadline", zone);
    rows.sort((a, b) => key(a) - key(b) || a.id - b.id);
  }
  const rendered = rows.map(({ title, reference, fields }) => {
    citations.set(reference, authorized.get(reference)!);
    const project = projects.find(({ id }) => id === fields.projectId);
    const details = intent.fields.filter((field) => field !== "deadlineAt").map((field) =>
      field === "deadlineDate" ? fields.deadlineAt ?? fields.deadlineDate ??
          (Object.hasOwn(fields, "deadlineAt") && Object.hasOwn(fields, "deadlineDate") ? "no deadline" : undefined)
        : field === "stageId" ? project?.stages?.find(({ id }) => id === fields.stageId)?.name ?? fields.stageId
        : fields[field],
    ).filter((value) => value != null).map((value) => String(value).replace(/[\[\]\r\n]/g, " "));
    return `- ${title.replace(/[\[\]\r\n]/g, " ")}${details.length ? ` · ${details.join(" · ")}` : ""} [${reference}]`;
  });
  const projectCounts = projects.map(({ id, title }) => ({ title, count: completeByProject.get(id)?.length,
    sources: [...citations.values()].filter(({ href }) => href === `/projects/${id}` || completeByProject.get(id)?.some((row) => authorized.get(row.reference)?.href === href)) }));
  const priorityCounts: Record<string, number> = {};
  const deadlineCounts: Record<string, number> = {};
  for (const { fields, deadline } of rows) {
    const priority = fields.priorityLevel ?? "unspecified";
    priorityCounts[priority] = (priorityCounts[priority] ?? 0) + 1;
    if (deadline) deadlineCounts[deadline.deadlineState] = (deadlineCounts[deadline.deadlineState] ?? 0) + 1;
  }
  const factText = [
    recordsComplete ? `Verified ${rows.length} matching ${rows.length === 1 ? "task" : "tasks"}.` :
      `Verified ${rows.length} tasks so far. Retrieval remains incomplete for ${missing.join(", ")}.`,
    ...(recordsComplete ? projectCounts.map(({ title, count }) => `${title.replace(/[\[\]\r\n]/g, " ")} — ${count}`) : []),
    ...(recordsComplete && intent.fields.includes("priorityLevel") && !missingFields.includes("priorityLevel") && rows.length
      ? [`Priorities · ${Object.entries(priorityCounts).map(([key, count]) => `${key} ${count}`).join(", ")}`] : []),
    ...(recordsComplete && intent.fields.includes("deadlineDate") && rows.length && rows.every(({ deadline }) => !!deadline)
      ? [`Deadlines · ${Object.entries(deadlineCounts).map(([key, count]) => `${key === "none" ? "undated" : key} ${count}`).join(", ")}`] : []),
    ...rendered,
    ...(missingFields.length ? [`Some task fields remain unverified (${missingFields.join(", ")}).`] : []),
    ...(!rendered.length ? [...citations.keys()].map((reference) => `[${reference}]`) : []),
  ].join("\n");
  return {
    complete, recordsComplete, missing, missingFields, observed: rows.length, projects: projectCounts, factText,
    items: rows.map(({ title, reference }) => ({ title, reference })),
    reply: rendered.length || citations.size ? {
      text: intent.needsAnalysis ? `${factText}\nThe verified list is available. Some requested details or analysis remain incomplete.` : factText,
      sources: [...citations.values()], partial: !complete || intent.needsAnalysis,
    } : undefined,
  };
}
