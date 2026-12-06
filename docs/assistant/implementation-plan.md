# Assistant redesign implementation plan

## Scope and progress

The local implementation branch is `feature/assistant-v2`. The [redesign spec](REDESIGN_SPECS.md) sets the phase order and acceptance criteria. The repository determines which modules and business rules the assistant can use.

Phases 0–2 are complete and verified offline on the development branch. Phase 2 adds structured retrieval for tasks, projects, and Calendar. Phase 3 awaits review and explicit authorization. Phases 3–9 are pending.

## Repository audit

- **Application and UI.** The Next.js App Router serves `/assistant`, the Knowledge drafting workflow, and `/settings/assistant`. Existing assistant components cover history, editable proposal cards, inline sources, task-file cards, diagnostics, and usage. Live Chat negotiates an NDJSON stream for progress, provisional text, and the authoritative result. Existing callers can still request JSON.
- **Authority.** Live assistant routes require the owner. Account capabilities, active sessions, the current access stamp, the assistant gate, and per-tool ownership and scope checks control what can be exposed or executed. Prior turns are scoped to the current access stamp, gate version, and enabled source set. Extend within this authority model and test each new data source and relationship.
- **Requests and storage.** `AssistantRequest` records request identity, lifecycle status, and an optional outcome used for status replay. `AssistantAttempt` tracks individual provider rounds, reservations, usage, and outcomes. `AssistantLiveTurn` holds successful retained exchanges, including explicitly partial results. `AssistantProposal` stores versioned proposals and previews, and `AssistantPolicy` holds activation, pause, and budget settings. First-class conversations, search chunks, and grouped execution plans belong to later phases.
- **Proposals.** Existing code validates typed drafts, records previews and target revisions, and rechecks them during approval. Operation-specific handlers reuse domain services, with work receipts and locks protecting execution where applicable. Keep approvals independent of provider calls and reuse these services for grouped operations.
- **Metering and activation.** The request reserves the chosen profile's maximum cost under a locked policy check. Unused holds are released and uncertain dispatched attempts remain reserved. The Prisma Decimal defaults are USD 5 global monthly, USD 1 per user monthly, and USD 0.10 per request. The current gates also cap personal/global monthly attempts at 300/3,000 and concurrent requests at 1/3. Live activation requires enabled sources and a matching reviewed evaluation fingerprint.
- **Privacy.** The provider uses `store: false`. It receives the system instructions, current message, selected recent turns and references, tool schemas and results, and any explicitly attached Knowledge excerpt for the drafting workflow. Task-file uploads and previews are handled by the dashboard. The opt-in owner debug capture can store raw request and response payloads in `AssistantRequest.debugRounds`. The turn history has an expiration policy and can be cleared. Debug captures have a manual clear path and need a dedicated retention and redaction review.
- **Deployment.** Development, isolated tests, and production use PostgreSQL 15 with separate volumes. Production uses a GHCR image and the image publishing workflow is gated to `main`. The production Dockerfile copies the sources used to verify the assistant evaluation fingerprint. New files that influence evaluated behavior must participate in fingerprinting and be present in the deployed image.

### Current limiting behaviors

| Finding from the code | Observable constraint |
| --- | --- |
| The live tool loop accepts up to three calls per round and batches independent lookups | Dependent lookups and proposal or file operations use additional rounds |
| Execution profiles have four or seven rounds and reserve the final round for a reply. Up to two separately approved proposals can be prepared per message. | Grouped and dependent proposals remain Phase 3 work. |
| Input admission uses a local token estimate with a separate worst-case billing ceiling. The request preserves instructions, the current prompt, and exchanges by trimming whole old turns first. | Particularly large exchanges can still reach the context ceiling. The assistant surfaces the limit and provides verified partial results when available. |
| Legacy task and project lookups cap results at five. The structured engine returns exact totals and bounded result pages | Use structured queries for exact counts and paged summaries, and the exact lookup tools for proposal targets |
| Only recent saved Calendar links are carried as structured references between turns | Other follow-ups may require a fresh lookup |

These are code-level findings. The model success rate and operating cost still need measurement.

## Capability matrix

| Module and relevant models | Current assistant capability | Dashboard code to evaluate for expansion |
| --- | --- | --- |
| Tasks and work management — `Todo`, `Subtask`, `WorkNote`, `WorkContact`, `WorkAttachment`, work dates and links | Filtered and paged records, exact counts, grouped task totals, project and task relationships, and overdue and upcoming deadlines. Legacy detail lookup, approved drafts and attachments remain available. | `work-management/task-foundation.ts`, `server.ts`, `date-server.ts`, `relationships.ts`, `files.ts` |
| Projects — `WorkProject`, `WorkProjectStage` | Filtered records, exact counts, grouped project status, related tasks, and project progress using dashboard rules. Legacy lookup and approved drafts remain available. | `work-management/project-server.ts` and `project-core.ts` |
| Calendar — `Event`, `RecurrenceSeries`, work sessions, follow-ups, holidays and birthdays | Filtered saved events, exact counts and aggregates, linked tasks, a paged dashboard agenda, and bounded availability. Legacy lookup and approved drafts remain available. | `work-management/calendar-server.ts`, `event-core.ts`, `date-server.ts`, `recurrence-server.ts` |
| Knowledge — `KnowledgeArticle`, revisions, drafts, folders, templates, tags, links and publications | Title lookup in drafting, explicit excerpt attachment, and reviewable article drafts and edits | `knowledge/server.ts`, `draft-core.ts`, `folders.ts`, `publications.ts` |
| Notepad — `NotepadNote` | Approved new-note draft | `notepad/server.ts` |
| Finance — accounts, transactions, receipts, income, reimbursements and imports | No assistant tools | `finance/reporting-server.ts`, `transaction-server.ts`, `income-server.ts` and existing finance validation |
| Japanese — `Vocabulary`, `Practice`, `ActivityVocab`, `JapaneseProgressSnapshot` | No assistant tools | `japanese/statistics.ts`, `practice-sessions.ts`, `vocabulary-progress.ts` |
| Cross-module search, weekly reports, notifications, email, settings, audit and administration | No broad assistant tools | Existing `search`, `weekly-report`, `notifications`, `email`, `accounts`, and `audit` services. Review each workflow for a concrete use case and access boundary. |

There is no dedicated portfolio module in the app routes. General record deletion is outside the current assistant tool set. Finance mutations, destructive operations, external communications, publication, and other high-impact operations require explicit confirmation when supported. Authentication data and system configuration stay outside tool access.

## Phase order and verification

| Phase | Implementation and verification |
| --- | --- |
| 0 · Audit and baseline | Complete. Repository audit, capability matrix, offline unit baseline, and six PostgreSQL integration cases verified against the pre-change commit. The Assistant HTTP case passed against the current branch. |
| 1 · Core | Complete offline. Token-aware context selection, budgeted execution profiles, deadlines and cancellation, concurrent lookups, bounded retries, durable failure and partial outcomes, and streaming are implemented and tested. |
| 2 · Structured retrieval | Complete offline. Entity registry and bounded query engine for tasks, projects, and saved events. Read-only relationship traversal, scoped analytics and context tools, and source citations. |
| 3 · Actions | Extend proposal storage for grouped and dependent operations. Reuse domain services and verify revisions, approval rules, rollback, retries, and idempotency. |
| 4 · Conversations and model profiles | Migrate existing turns into manageable conversations. Add authorized page context and record references. Verify provider model IDs, parameters, and rates before enabling new profiles and test reservation behavior for each. |
| 5 · Hybrid retrieval | Stage PostgreSQL 15 pgvector compatibility in development. Add authorized keyword and vector retrieval, index status, and incremental source changes. Verify deletion, revoked access, and opt-in embedding. |
| 6 · Broader module coverage | Extend the matrix with supported operations and regression tests, starting with finance, Japanese practice, Notepad, and existing document workflows. |
| 7 · Interface | Complete conversations, progress, structured results, source navigation, cancellation, and grouped proposal review in the existing desktop and mobile layouts. |
| 8 · Validation | Run unit, database, HTTP, and browser suites. Compare offline fixtures and prepare synthetic paid evaluations that require explicit approval and a spending cap. |
| 9 · Production readiness | Document and rehearse migration, compatibility, backup, restoration, rollback, indexing, configuration, and fingerprint activation. Production execution requires separate authorization. |

### Phase 1 decisions

- The ledger reserves and settles one attempt per provider call. A round may contain up to three validated lookups. Calls must use distinct IDs and names exposed to the current request. Each lookup runs its existing authority checks. Results and citations follow provider call order even when database reads finish out of order.
- Proposal and file operations run individually. When the provider batches one with other calls, the tool result asks it to retry the operation separately after receiving any dependencies. The final reply includes a notice if a deferred operation was never completed. Proposals still require approval through the existing domain path.
- Within a request, the same tool and JSON arguments are recognized even when object keys are reordered. Repeats reuse the previous result as context. A repeat-only round gives the next available round to the final reply without tools.
- Phase 1 routine requests use 12,000 estimated input tokens, 1,024 output tokens, four rounds, a 20-second provider timeout and a 45-second overall deadline. Longer prompts and Knowledge drafting can use 24,000 estimated input tokens, 2,048 output tokens, seven rounds, a 30-second provider timeout and a 75-second overall deadline. Both profiles use GPT-6 Luna with reasoning effort `none`. If the extended reservation cannot fit, the server checks the routine reservation before dispatch. Set `ASSISTANT_EXTENDED_EXECUTION=false` to use the routine profile exclusively.
- The local estimator includes instructions, tool schemas, history, attachment excerpts and exchanges. History keeps up to ten scope-matched turns within its own token budget. Complete oldest pairs can be dropped again at provider admission. A separate serialized upper bound and response usage validation protect reservations when the estimator undercounts. At current ledger rates, the worst-case initial holds are USD 0.018048 for routine and USD 0.063168 for extended. Usage reports actual settled amounts and outstanding reservations. Debug captures include estimated and reported input tokens for later calibration with authorized model evaluations. [GPT-6 Luna pricing](https://developers.openai.com/api/docs/models/gpt-6-luna)
- The request deadline starts before budget reservation. The provider runner closes a timed-out or disconnected round even if an adapter stalls. The status endpoint persists cancellation, and the active request checks authority and cancellation during generation and at settlement. A known provider rate-limit rejection may get one bounded retry within the existing reservation. Ambiguous calls keep their reservation for reconciliation. Existing transaction limits govern database operations already in flight.
- Known failures can leave a partial reply backed by verified sources or a validated draft. The response distinguishes partial results, missing pages, unavailable tools, and deferred operations. A failed provider attempt is still recorded as failed when a safe partial result is saved. Cancellation and revocation discard the provisional response. An ambiguous billable attempt keeps its hold and returns an uncertain result.
- The Responses adapter sends all calls from a round before their matching outputs. Chat streams transient text and real execution progress, then replaces the preview with the validated result. Knowledge drafting streams progress and the final confirmation. The stateless Responses integration uses `store: false`, and only completed tool arguments enter the tool loop. The evaluation fingerprint covers the provider, prompt, orchestration and streaming code shipped in the Docker image. [OpenAI function calling guide](https://developers.openai.com/api/docs/guides/function-calling) · [OpenAI Responses streaming guide](https://developers.openai.com/api/docs/guides/streaming-responses)

### Phase 2 decisions

- `query_records` accepts a bounded set of selected fields, comparisons, literal text matches, sorting, and local-date or explicit instant filters. Task and project archive selection defaults to unarchived records. Task status remains an independent filter. `aggregate` computes exact matched counts and registered metrics in PostgreSQL. `distinct` returns registered group values. Numeric metrics operate on the saved event reminder setting, with negative inherited values available for explicit filtering.
- The entity registry contains selectable fields, filter types, defaults, groupable fields, scope rules, source links, and one-hop relationships. The model supplies values and registered names. Neither raw SQL nor an arbitrary Prisma predicate is accepted. Each tool rechecks the session, gate version, enabled source and capability. Relationship roots and targets each receive an ownership filter. Project and stage IDs are excluded from task queries when the Projects source is unavailable.
- Lists use a unique ID tie-breaker, return the exact matched row count, and expose the next page and any page or excerpt cap. Grouped results page by registered keys and report the matched row count across groups. Each database call uses a repeatable-read transaction and bounded statement and transaction deadlines. Different pages use separate snapshots, so concurrent edits can shift subsequent pages. Exact counts are scoped to the snapshot that produced them.
- `get_related_records` can apply the same query to the authorized target of a registered relationship. Query results use ordinary dashboard record links, and aggregates cite the underlying module or relationship root. Grouped tasks resolve permitted project labels in the same round. Structured citations cannot authorize proposals. The existing exact lookup and proposal workflow remains the route to mutations.
- `get_work_context` uses existing dashboard services for the Calendar agenda, deadline semantics, project progress, and completed-week work counts. Availability reuses Calendar overlap rules, limits the date range to seven days, and reports a gap when recurrence rows have not been generated through the requested range. Its default local hours are 09:00–17:00 with a 30-minute minimum. It checks visible saved commitments. External calendars and work sessions outside the enabled scope are excluded. The agenda follows dashboard layer and recurrence visibility. The generic Event query counts saved, visible database records and includes authorized materialized occurrences beyond the agenda's display cap.
- The full legacy and structured tool catalog fits the routine profile at a 16,000 estimated input-token ceiling. The conservative billing ceiling and reservation amounts are the same as Phase 1. Exact count and aggregate calls return summaries instead of packing records into model context.

## Baseline commands and results

```bash
node --import ./tests/helpers/offline-network.mjs --test --test-isolation=none \
  tests/assistant.test.mjs tests/assistant-openai.test.mjs \
  tests/assistant-eval-report.test.mjs tests/assistant-structured-query.test.mjs \
  tests/assistant*.integration.mjs \
  tests/assistant.http.mjs
```

All 63 unit test files passed with the offline network preload. The focused Assistant run passed 27 cases. All six database integrations and both HTTP cases passed on disposable PostgreSQL 15 and loopback-only Next.js servers. The streaming HTTP test used a local provider fixture and checked authorization, streaming, metering, and request replay. TypeScript, lint on Phase 1 files, and the production-mode build passed. The build used the installed local Geist fonts through Next's offline font fixture. Repository-wide ESLint still reports baseline errors in the Prisma seed scripts and account management, and an unrestricted workspace scan cannot traverse the local private data directory.

Phase 2 verification passed 64 unit test files, including 33 focused Assistant cases, seven disposable PostgreSQL integration tests, and both loopback HTTP cases. The streaming HTTP case exercised an exact structured aggregate through the real Responses adapter with an offline fixture. TypeScript, lint on the changed files, and the production-mode build with local font fixtures passed. Repository-wide lint still reports the same nine baseline errors. The structured integration test is included in the existing CI verification job. Comprehensive manual testing is deferred to the end of Phase 3.

The existing paid evaluation is manually dispatched via `.github/workflows/ai-live-eval.yml`. It requires isolated synthetic fixtures, a dedicated evaluation credential, and a bounded run. No real-model evaluation has been run for this branch.

## Migration and activation

Migration `20261207190000_assistant_live_outcomes` adds one nullable request-level outcome field. Existing rows use the previous attempt-based diagnostic when needed. The migration was applied in the disposable database. Regenerate Prisma and apply this migration in any approved environment before running the new assistant code there. The evaluated behavior changed, so a previously reviewed fingerprint will no longer match this branch. Real-model reliability and token calibration remain unverified until a paid evaluation is explicitly authorized. Phase 2 requires no schema migration. Its behavior and reused domain dependencies are covered by the evaluation fingerprint. Future conversation, grouped-action, and search migrations still require their own rehearsal.
