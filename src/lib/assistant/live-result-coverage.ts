import "server-only";

type CoverageResult = {
  hasMore?: boolean;
  nextPage?: number;
  records?: readonly {
    id?: number;
    clippedFields?: readonly string[];
    nextDescriptionOffset?: number;
    checklistHasMore?: boolean;
    projectTextTruncated?: boolean;
  }[];
};

export function updateLookupCoverage(
  pending: Map<string, number | null>,
  name: string,
  argsJson: string,
  result: CoverageResult,
) {
  const { page, descriptionOffset, query: nested, ...remaining } = JSON.parse(argsJson) ?? {};
  const structured = name === "get_related_records" || name === "query_records" || name === "get_work_context";
  let filters = { ...remaining, ...(nested !== undefined && { query: nested }) };
  if (structured) {
    filters = Object.fromEntries(Object.entries(remaining).filter(([, value]) => value != null));
    if (name === "get_related_records")
      filters.query = Object.fromEntries(Object.entries(nested ?? {}).filter(([key, value]) => key !== "page" && value != null));
  }
  const query = `${name}:${JSON.stringify(filters)}`;
  const requestedPage = name === "get_related_records" ? nested?.page : page;
  const currentPage = Number.isInteger(requestedPage) ? requestedPage : 1;
  if (result.hasMore || pending.has(query)) {
    const expected = pending.get(query);
    if (expected === undefined || expected === currentPage) {
      if (result.hasMore) pending.set(query, result.nextPage ?? null);
      else pending.delete(query);
    }
  }
  for (const record of result.records ?? []) {
    if (!record.id) continue;
    const recordKey = `${name}:${record.id}`;
    if (record.projectTextTruncated || record.checklistHasMore || record.clippedFields?.length)
      pending.set(recordKey, null);
    if (name === "find_tasks" && filters.detail === "description") {
      const description = `${recordKey}:description`;
      const offset = Number.isInteger(descriptionOffset) ? descriptionOffset : 0;
      const expected = pending.get(description);
      if (expected === undefined || expected === offset) {
        if (record.nextDescriptionOffset !== undefined)
          pending.set(description, record.nextDescriptionOffset);
        else pending.delete(description);
      }
    }
  }
}
