# Assistant redesign implementation plan

## Scope and progress

The local implementation branch is `feature/assistant-v2`. The [redesign spec](REDESIGN_SPECS.md) sets the phase order and acceptance criteria. The repository determines which modules and business rules the assistant can use.

Phase 0 has a repository audit and an offline unit baseline. The disposable database and HTTP baseline are pending. Phase 1 has an isolated provider and diagnostics change. Later phases are pending.

## Repository audit

- **Application and UI.** The Next.js App Router serves `/assistant`, the Knowledge drafting workflow, and `/settings/assistant`. Existing assistant components cover history, editable proposal cards, inline sources, task-file cards, diagnostics, and usage. The live chat route returns a single JSON response. The provider exposes a text delta callback in its interface, while the current Responses adapter requests non-streaming output.
- **Authority.** Live assistant routes require the owner. Account capabilities, active sessions, the current access stamp, the assistant gate, and per-tool ownership and scope checks control what can be exposed or executed. Prior turns are scoped to the current access stamp, gate version, and enabled source set. Extend within this authority model and test each new data source and relationship.
- **Requests and storage.** `AssistantRequest` records request identity and lifecycle status. `AssistantAttempt` tracks individual provider rounds, reservations, usage, and outcomes. `AssistantLiveTurn` holds successful retained exchanges. `AssistantProposal` stores versioned proposals and previews, and `AssistantPolicy` holds activation, pause, and budget settings. There is no first-class conversation, search chunk, or grouped execution plan model today.
- **Proposals.** Existing code validates typed drafts, records previews and target revisions, and rechecks them during approval. Operation-specific handlers reuse domain services, with work receipts and locks protecting execution where applicable. Keep approvals independent of provider calls and reuse these services for grouped operations.
- **Metering and activation.** The request reserves four rounds under a locked policy check. Unused holds are released and uncertain dispatched attempts remain reserved. The Prisma Decimal defaults are USD 5 global monthly, USD 1 per user monthly, and USD 0.10 per request. The current gates also cap personal/global monthly attempts at 300/3,000 and concurrent requests at 1/3. Live activation requires enabled sources and a matching reviewed evaluation fingerprint.
- **Privacy.** The provider uses `store: false`. It receives the system instructions, current message, selected recent turns and references, tool schemas and results, and any explicitly attached Knowledge excerpt for the drafting workflow. Task-file uploads and previews are handled by the dashboard. The opt-in owner debug capture can store raw request and response payloads in `AssistantRequest.debugRounds`. The turn history has an expiration policy and can be cleared. Debug captures have a manual clear path and need a dedicated retention and redaction review.
- **Deployment.** Development, isolated tests, and production use PostgreSQL 15 with separate volumes. Production uses a GHCR image and the image publishing workflow is gated to `main`. The production Dockerfile copies the sources used to verify the assistant evaluation fingerprint. New files that influence evaluated behavior must participate in fingerprinting and be present in the deployed image.

### Current limiting behaviors

| Finding from the code | Observable constraint |
| --- | --- |
| Responses adapter requests one tool call and the orchestration loop handles the first call | Independent lookups spend separate model rounds |
| Four rounds, with tools disabled in the last round, and two proposals per message | Multi-step requests have little room for lookup, correction, and drafting |
| 512 maximum output tokens, eight-second provider timeout, and 42-second orchestration deadline after reservation | A longer answer or slower provider response can end the request |
| UTF-8 bytes plus a fixed allowance bound the serialized request. History is also capped separately at 2,200 bytes and three recent turns | Long tool definitions and results leave less room for useful context |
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
| 0 · Audit and baseline | Record current behavior above. Run the existing mocked baseline and establish the database and HTTP baseline in an isolated PostgreSQL environment. |
| 1 · Core | In progress. Distinguish incomplete provider replies from ordinary provider failures and surface output-limit errors consistently on send and request replay. Next extract round/tool execution responsibilities and test token budgets, deadlines, independent reads, repeated calls, partial results, and streaming without a paid provider. |
| 2 · Structured retrieval | Register tasks, projects, and Calendar with explicit field, operation, and relationship guards. Verify exact totals, stable pagination, citations, bounded execution, and cross-user isolation against a test database. |
| 3 · Actions | Extend proposal storage for grouped and dependent operations. Reuse domain services and verify revisions, approval rules, rollback, retries, and idempotency. |
| 4 · Conversations and model profiles | Migrate existing turns into manageable conversations. Add authorized page context and record references. Verify provider model IDs, parameters, and rates before enabling new profiles and test reservation behavior for each. |
| 5 · Hybrid retrieval | Stage PostgreSQL 15 pgvector compatibility in development. Add authorized keyword and vector retrieval, index status, and incremental source changes. Verify deletion, revoked access, and opt-in embedding. |
| 6 · Broader module coverage | Extend the matrix with supported operations and regression tests, starting with finance, Japanese practice, Notepad, and existing document workflows. |
| 7 · Interface | Complete conversations, progress, structured results, source navigation, cancellation, and grouped proposal review in the existing desktop and mobile layouts. |
| 8 · Validation | Run unit, database, HTTP, and browser suites. Compare offline fixtures and prepare synthetic paid evaluations that require explicit approval and a spending cap. |
| 9 · Production readiness | Document and rehearse migration, compatibility, backup, restoration, rollback, indexing, configuration, and fingerprint activation. Production execution requires separate authorization. |

## Baseline commands and results

```bash
node --import ./tests/helpers/offline-network.mjs --test --test-isolation=none \
  tests/assistant.test.mjs tests/assistant-openai.test.mjs \
  tests/assistant-eval-report.test.mjs tests/assistant*.integration.mjs \
  tests/assistant.http.mjs
```

The original three unit files passed before implementation. The updated run passed 12 tests and skipped seven gated database or HTTP cases, including the database assertions for the new failure handling. The Docker Desktop client reports that Docker is unavailable in this WSL distribution. The isolated database baseline can use `docker-compose.work-test.yml` or the disposable `work-db` environment in `.github/workflows/docker-publish.yml`. The offline network preload blocks external connections.

All 61 unit test files passed with the offline network preload. The TypeScript check and ESLint on the changed code and tests also passed.

The existing paid evaluation is manually dispatched via `.github/workflows/ai-live-eval.yml`. It requires isolated synthetic fixtures, a dedicated evaluation credential, and a bounded run. No real-model evaluation has been run for this branch.

## Migration and activation

The initial change uses the existing attempt outcome field and needs no schema migration. It changes the evaluated provider and orchestration sources, so a previously reviewed fingerprint will no longer match this branch. Future conversation, grouped-action, and search migrations must be rehearsed on disposable PostgreSQL. Verify history preservation, PostgreSQL 15 volume compatibility, and backup and restoration before drafting the production procedure.
