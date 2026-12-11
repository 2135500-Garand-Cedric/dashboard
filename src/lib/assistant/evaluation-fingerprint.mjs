import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export function assistantEvaluationFingerprint(root = process.cwd()) {
  const paths = [
    "src/lib/ai/openai.ts",
    "src/lib/ai/provider.ts",
    "src/lib/ai/context-budget.ts",
    "src/lib/assistant/live.ts",
    "src/lib/assistant/search/chunks.ts",
    "src/lib/assistant/search/sources.ts",
    "src/lib/assistant/search/indexing.ts",
    "src/lib/assistant/search/retrieval.ts",
    "src/lib/assistant/search/embeddings.ts",
    "prisma/migrations/20261212120000_assistant_search/migration.sql",
    "src/lib/assistant/model-profiles.ts",
    "src/lib/assistant/conversations.ts",
    "src/lib/assistant/conversation-context.ts",
    "src/lib/assistant/live-tool-batch.ts",
    "src/lib/assistant/live-capabilities.ts",
    "src/lib/assistant/live-composition.ts",
    "src/lib/assistant/temporal.ts",
    "src/lib/assistant/workload-evidence.ts",
    "src/lib/assistant/live-profile.ts",
    "src/lib/assistant/live-prompt.ts",
    "src/lib/assistant/live-provider-round.ts",
    "src/lib/assistant/live-result-coverage.ts",
    "src/lib/assistant/live-reply.ts",
    "src/lib/assistant/structured-reply.ts",
    "src/lib/assistant/task-list-coverage.ts",
    "src/lib/assistant/task-query-evidence.ts",
    "src/lib/assistant/http.ts",
    "src/lib/assistant/contracts.ts",
    "src/lib/assistant/action-tools.ts",
    "src/lib/assistant/action-plan.ts",
    "src/lib/assistant/action-plan-store.ts",
    "src/lib/assistant/ledger.ts",
    "src/lib/work-management/relationships.ts",
    "src/lib/work-management/graph.ts",
    "src/lib/work-management/server.ts",
    "src/lib/assistant/calendar-proposals.ts",
    "src/lib/assistant/knowledge-proposals.ts",
    "src/lib/assistant/knowledge-sources.ts",
    "src/lib/knowledge/input.ts",
    "src/lib/knowledge/draft-core.ts",
    "src/lib/knowledge/folders.ts",
    "src/lib/knowledge/markdown.ts",
    "src/lib/knowledge/publications.ts",
    "src/lib/knowledge/server.ts",
    "src/lib/assistant/proposals.ts",
    "src/lib/assistant/project-proposals.ts",
    "src/lib/work-management/project-server.ts",
    "src/lib/assistant/task-proposals.ts",
    "src/lib/assistant/task-files.ts",
    "src/lib/work-management/task-foundation.ts",
    "src/lib/work-management/note-input.ts",
    "src/lib/notepad/input.ts",
    "src/lib/assistant/read-tools.ts",
    "src/lib/assistant/retrieval/entity-registry.ts",
    "src/lib/assistant/retrieval/structured-query.ts",
    "src/lib/assistant/retrieval/structured-tools.ts",
    "src/lib/assistant/retrieval/work-context.ts",
    "src/lib/assistant/retrieval/calendar-availability.ts",
    "src/lib/work-management/query.ts",
    "src/lib/work-management/planning-rules.ts",
    "src/lib/weekly-report/work.ts",
    "src/lib/weekly-report/period.ts",
    "src/lib/weekly-report/calendar.ts",
    "src/lib/work-management/calendar-server.ts",
    "src/lib/work-management/date-server.ts",
    "src/lib/work-management/event-core.ts",
    "src/lib/work-management/recurrence-core.ts",
    "src/lib/work-management/recurrence-server.ts",
    "src/lib/recurrence/engine.mjs",
    "src/lib/recurrence/rules.mjs",
    "src/lib/work-management/recurrence-visibility.ts",
    "src/lib/birthday-server.ts",
    "src/lib/calendar-annual.ts",
    "src/lib/holiday-server.ts",
    "src/lib/holidays.ts",
    "src/lib/assistant/live-metering.ts",
    "src/lib/work-management/dates.ts",
    "src/lib/work-management/date-format.ts",
    "tests/helpers/assistant-eval-fixtures.mjs",
  ];
  const hash = createHash("sha256");
  for (const path of paths) {
    hash
      .update(path)
      .update("\0")
      .update(readFileSync(resolve(root, path)))
      .update("\0");
  }
  const lock = JSON.parse(
    readFileSync(resolve(root, "package-lock.json"), "utf8"),
  );
  hash.update(lock.packages["node_modules/openai"].version);
  hash.update(lock.packages["node_modules/date-holidays"].version);
  hash.update(lock.packages["node_modules/markdown-it"].version);
  hash.update(JSON.stringify([...new Set((process.env.ASSISTANT_MODEL_PROFILES ?? "").split(",").map((id) => id.trim()).filter(Boolean))].sort()));
  hash.update(JSON.stringify({
    search: process.env.ASSISTANT_SEARCH_ENABLED !== "false",
    semantic: process.env.ASSISTANT_SEMANTIC_ENABLED === "true",
    embeddingSources: [...new Set((process.env.ASSISTANT_EMBEDDING_SOURCES ?? "").split(",").map((source) => source.trim()).filter(Boolean))].sort(),
  }));
  return hash.digest("hex");
}
