# Assistant redesign implementation plan

## Scope and progress

The local implementation branch is `feature/assistant-v2`. The [redesign spec](REDESIGN_SPECS.md) sets the phase order and acceptance criteria. The repository determines which modules and business rules the assistant can use.

Phases 0 and 1 are complete on the development branch and verified offline. Phase 2 awaits review and explicit authorization. Phases 2–9 are pending.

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
| Task and project lookups cap results at five. Calendar uses bounded date ranges and pagination | Exact counts, grouped statistics, and exhaustive summaries need database-side operations |
| Only recent saved Calendar links are carried as structured references between turns | Other follow-ups may require a fresh lookup |

These are code-level findings. The model success rate and operating cost still need measurement.

## Capability matrix

| Module and relevant models | Current assistant capability | Dashboard code to evaluate for expansion |
| --- | --- | --- |
| Tasks and work management — `Todo`, `Subtask`, `WorkNote`, `WorkContact`, `WorkAttachment`, work dates and links | Bounded lookup with summary, description, people, or checklist detail. Approved task creation, update, notes, people, checklists, dates, and file upload handoff. Saved file cards. | `work-management/task-foundation.ts`, `server.ts`, `date-server.ts`, `relationships.ts`, `files.ts` |
| Projects — `WorkProject`, `WorkProjectStage` | Bounded project lookup and approved creation and edits | `work-management/project-server.ts` and `project-core.ts` |
| Calendar — `Event`, `RecurrenceSeries`, work sessions, follow-ups, holidays and birthdays | Paged lookup and approved event, session, deadline and follow-up drafts. The domain services resolve timing and recurrence scope. | `work-management/calendar-server.ts`, `event-core.ts`, `date-server.ts`, `recurrence-server.ts` |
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
| 2 · Structured retrieval | Register tasks, projects, and Calendar with explicit field, operation, and relationship guards. Verify exact totals, stable pagination, citations, bounded execution, and cross-user isolation against a test database. |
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
- Routine requests use 12,000 estimated input tokens, 1,024 output tokens, four rounds, a 20-second provider timeout and a 45-second overall deadline. Longer prompts and Knowledge drafting can use 24,000 estimated input tokens, 2,048 output tokens, seven rounds, a 30-second provider timeout and a 75-second overall deadline. Both profiles use GPT-6 Luna with reasoning effort `none`. If the extended reservation cannot fit, the server checks the routine reservation before dispatch. Set `ASSISTANT_EXTENDED_EXECUTION=false` to use the routine profile exclusively.
- The local estimator includes instructions, tool schemas, history, attachment excerpts and exchanges. History keeps up to ten scope-matched turns within its own token budget. Complete oldest pairs can be dropped again at provider admission. A separate serialized upper bound and response usage validation protect reservations when the estimator undercounts. At current ledger rates, the worst-case initial holds are USD 0.018048 for routine and USD 0.063168 for extended. Usage reports actual settled amounts and outstanding reservations. Debug captures include estimated and reported input tokens for later calibration with authorized model evaluations. [GPT-6 Luna pricing](https://developers.openai.com/api/docs/models/gpt-6-luna)
- The request deadline starts before budget reservation. The provider runner closes a timed-out or disconnected round even if an adapter stalls. The status endpoint persists cancellation, and the active request checks authority and cancellation during generation and at settlement. A known provider rate-limit rejection may get one bounded retry within the existing reservation. Ambiguous calls keep their reservation for reconciliation. Existing transaction limits govern database operations already in flight.
- Known failures can leave a partial reply backed by verified sources or a validated draft. The response distinguishes partial results, missing pages, unavailable tools, and deferred operations. A failed provider attempt is still recorded as failed when a safe partial result is saved. Cancellation and revocation discard the provisional response. An ambiguous billable attempt keeps its hold and returns an uncertain result.
- The Responses adapter sends all calls from a round before their matching outputs. Chat streams transient text and real execution progress, then replaces the preview with the validated result. Knowledge drafting streams progress and the final confirmation. The stateless Responses integration uses `store: false`, and only completed tool arguments enter the tool loop. The evaluation fingerprint covers the provider, prompt, orchestration and streaming code shipped in the Docker image. [OpenAI function calling guide](https://developers.openai.com/api/docs/guides/function-calling) · [OpenAI Responses streaming guide](https://developers.openai.com/api/docs/guides/streaming-responses)

## Baseline commands and results

```bash
node --import ./tests/helpers/offline-network.mjs --test --test-isolation=none \
  tests/assistant.test.mjs tests/assistant-openai.test.mjs \
  tests/assistant-eval-report.test.mjs tests/assistant*.integration.mjs \
  tests/assistant.http.mjs
```

All 63 unit test files passed with the offline network preload. The focused Assistant run passed 27 cases. All six database integrations and both HTTP cases passed on disposable PostgreSQL 15 and loopback-only Next.js servers. The streaming HTTP test used a local provider fixture and checked authorization, streaming, metering, and request replay. TypeScript, lint on Phase 1 files, and the production-mode build passed. The build used the installed local Geist fonts through Next's offline font fixture. Repository-wide ESLint still reports baseline errors in the Prisma seed scripts and account management, and an unrestricted workspace scan cannot traverse the local private data directory.

The existing paid evaluation is manually dispatched via `.github/workflows/ai-live-eval.yml`. It requires isolated synthetic fixtures, a dedicated evaluation credential, and a bounded run. No real-model evaluation has been run for this branch.

## Migration and activation

Migration `20261207190000_assistant_live_outcomes` adds one nullable request-level outcome field. Existing rows use the previous attempt-based diagnostic when needed. The migration was applied in the disposable database. Regenerate Prisma and apply this migration in any approved environment before running the new assistant code there. The evaluated behavior changed, so a previously reviewed fingerprint will no longer match this branch. Real-model reliability and token calibration remain unverified until a paid evaluation is explicitly authorized. Future conversation, grouped-action, and search migrations still require their own rehearsal.
