import "server-only";

type CoverageResult = {
  hasMore?: boolean;
  nextPage?: number;
  records?: readonly {
    id?: number;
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
  const { page, descriptionOffset, ...filters } = JSON.parse(argsJson) ?? {};
  const query = `${name}:${JSON.stringify(filters)}`;
  const currentPage = Number.isInteger(page) ? page : 1;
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
    if (record.projectTextTruncated || record.checklistHasMore)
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
