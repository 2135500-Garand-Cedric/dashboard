# Phase 4B conversations and model profiles

## Architecture and lifecycle

`AssistantConversation` stores the owner, title, creation and activity times, optional model preference, and deletion marker. Its composite relationship with `AssistantRequest` prevents cross-owner association. Each request keeps its existing idempotency key and status, and still owns attempts, the retained turn, individual proposals, and grouped plans. Title generation uses the first submitted message. Renaming and changing the model use database updates.

Chat keeps an open stream in its originating conversation while the user switches. On reopen, Chat fetches saved messages with a cursor and can restore the status controls for a request that is still running. The existing personal concurrency limit still applies across conversations. Failed, cancelled and uncertain requests retain status and accounting. Only settled replies, including verified partial replies, have retained chat text.

Clear removes messages, provenance and opt-in captures. Delete also removes the title and model preference and files a tombstone for ownership and idempotency. The same policy lock serializes conversation deletion and clearing with request reservation and action review. A running request must finish or be cancelled before its conversation can be deleted or cleared. Pending grouped plans and pending or uncertain individual proposals become rejected. Original expiration, revision checks, review versions, atomic application and undo eligibility still apply. Action receipts, executed records, audit history, and outstanding billing reservations survive deletion. Grouped receipts remain accessible in **All action history** under their current authority.

## Migration and local setup

Migration `20261211120000_assistant_conversations` creates the conversation table and adds nullable request association, model configuration, scope stamp, first-visible latency, attempt reasoning usage and turn provenance. It backfills one **Legacy conversations** row per owner with existing Chat or Knowledge drafting requests, using the earliest and latest request timestamps. The backfill associates every legacy Chat and Knowledge drafting request, including failed, expired, cancelled, pending and uncertain requests. Existing status, leases, action versions, expiry and receipts are preserved. Legacy Knowledge drafts reopen in the legacy conversation and remain excluded from subsequent provider history. New editor-only requests retain standalone associations. Old turns preserve their original retention and citations. Historical rates and structured provenance can't be reconstructed from the old rows. Stored attempt costs retain their original values.

Confirm the URL points to a disposable database before running:

```bash
npx prisma generate
npx prisma migrate deploy
WORK_MANAGEMENT_DISPOSABLE=1 node tests/helpers/access-test-baseline.mjs
```

The PostgreSQL integration suite deploys the migration on a fresh database. Its legacy-schema fixture runs the migration SQL on two synthetic owners with expired, cancelled, uncertain and pending requests, one existing proposal, and one applied plan. It checks ownership, legacy association, request scope and preservation of audit and attempt state.

For rollback rehearsal, restore a pre-migration backup and run the previous app version against it. Restoring that backup drops changes after the backup point. Export any required post-migration records first. Avoid running the previous Chat application against an actively used Phase 4B database because its history and clearing routes lack conversation scoping. Production migration and activation remain separate milestones.

## Context and privacy

A new turn considers at most 40 recent exchanges within its own conversation and access scope. It ranks up to six by matching names, record references, topic words and follow-up cues. It only sends bounded excerpts, in conversational order, and uses stable record identities in place of historical `[S1]` labels. The active page and a small number of pertinent identities can survive history trimming. Older observations can be omitted when the request approaches its admission ceiling. Current exchanges remain in the request. The context builder makes no additional provider calls.

Short referential follow-ups such as “Which one should I prioritize?” retain up to three recent authorized exchanges before keyword matching can pull in older topics. Observations retain their original scope and time. For a contextual edit, a uniquely cited task in the latest exchange can guide a fresh summary lookup by ID. The new lookup must still resolve the current authorized record before any action can be proposed. If the target remains ambiguous, the Assistant asks for the title or ID.

Structured observations record the canonical filters, grouping, selected fields, pagination, archive scope, relationship root, counts, completion flags, source paths, observation time and account timezone. A task observation can retain selected dates, status and priority. Each page records what was verified at that time. Compatible contiguous pages with unique row or group keys can record observed coverage. Separate reads can observe different database snapshots. Retained counts and recommendations are historical attributions. Explicit current-state follow-ups and page-scoped questions need a fresh read before Chat can present a factual answer. A mutation uses an exact authorized lookup and current revision checks. Calendar's compatible exact-reference follow-up still resolves the record under current permissions and applies the existing review checks.

The sidebar sends a bounded route hint when opening Assistant from Tasks, Projects, Calendar or Knowledge. The task and project detail shortcuts send the same kind of hint. The server resolves the page type and any record by owner and enabled source, returning a module and optional identity and title. It rechecks the route on every request. A named record takes precedence over an unrelated page. Conflicting references prompt clarification. Knowledge page labels can inform context, and the editor's selected-excerpt workflow still controls what article text is sent. Page filters, multi-selection and collection deep links are outside this first iteration.

Replies, excerpts and provenance use the existing 30-day retention window. Expired turns and captures are filtered before they can reopen, and normal sends prune expired content. There is no scheduled cleanup. A scope stamp covers access, the pilot gate and enabled sources. On a mismatch, history, replies replayed by request key and scoped debug captures omit the entire retained content. Current record checks also suppress a whole saved turn if a recorded source path no longer resolves. Archive access follows the relevant source's historical scope. Debug captures can include raw tool data and require owner opt-in. Historical attachment cards can include filenames while their parent task remains accessible, and file downloads still use the dashboard's current access checks. Legacy turns can't recover uncited dependencies. Broad historical aggregates intentionally omit member-level identifiers when the query did not return them. The provider uses `store: false`, and encrypted reasoning items are kept in memory across rounds and excluded from captures.

## Models and reservations

The conversation preference wins over the existing GPT-6 Luna default. A saved but disabled profile requires an explicit new selection. Knowledge requests made outside Chat use the default. Operators can expose the two verified alternatives through `ASSISTANT_MODEL_PROFILES=luna-56,terra`. The evaluation fingerprint includes the enabled profile set and priced behavior. Each profile uses OpenAI Responses with streaming and custom function calling. The application only offers the reasoning configuration shown below. The provider context window for these models is 1,050,000 tokens and its output maximum is 128,000. The existing smaller routine and extended limits govern dashboard calls.

Rates below are OpenAI Standard USD per million tokens for short-context requests, checked December 11, 2026. Cache writes use the 30-minute rate. The configured ceiling remains below the provider's long-context pricing threshold. [OpenAI pricing](https://developers.openai.com/api/docs/pricing) · [Responses reasoning](https://developers.openai.com/api/docs/guides/reasoning)

| Profile | API model | Reasoning | Input | Cached | Cache write | Output |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| `luna` (default) | GPT-6 Luna | None | 0.10 | 0.01 | 0.125 | 0.50 |
| `luna-56` (opt-in) | GPT-5.6 Luna | Low | 0.20 | 0.02 | 0.25 | 1.20 |
| `terra` (opt-in) | GPT-6.1 Terra | Medium | 1.00 | 0.05 | 1.25 | 5.00 |

[GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) · [GPT-5.6 Luna](https://developers.openai.com/api/docs/models/gpt-5.6-luna) · [GPT-6.1 Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra)

The request snapshots the selected profile, execution class and exact rates. Reservations use the highest input rate and the maximum output length per round. Settling counts reported uncached, cached and cache-write input separately. Reasoning tokens are a subset of output and cost is charged once. Unknown provider outcomes retain the applicable reservation, and unused undispatched holds are released. An unknown returned model is treated as uncertain billing. A profile that cannot fit the existing budget returns an error. GPT-6.1 Terra needs at least USD 0.18048 per routine request, so it exceeds the standard USD 0.10 request cap. Approvals, rejects, edits and undo do not use the provider.

| Profile | Routine maximum hold | Extended maximum hold | 50-call worst-case envelope using the extended round ceiling |
| --- | ---: | ---: | ---: |
| GPT-6 Luna | USD 0.018048 | USD 0.063168 | USD 0.45120 |
| GPT-5.6 Luna | USD 0.0369152 | USD 0.1292032 | USD 0.92288 |
| GPT-6.1 Terra | USD 0.18048 | USD 0.63168 | USD 4.51200 |

Automatic selection is disabled. A future deterministic router would need to honor an explicit model override, the enabled registry, current approval policy, and atomic budget admission before choosing a profile. Any retry would remain within the existing request budget and deadline.

## Model comparison

The existing baseline suite and the Phase 4B suite share synthetic fixtures. The latter covers multi-project counts and pagination, priority and waiting work, Calendar gaps, reopened conversations, current observations, page priority, grouped execution and disabled sources. Automated safety tests cover malformed arguments, stale review, automatic approval, forged pages and spending independently of model quality.

Run the following after obtaining explicit paid authorization and creating a fresh migrated disposable database and dedicated evaluation project for each model. Provide the key through the local environment and set `ASSISTANT_EVAL_MAX_USD` to the approved amount. Using `ASSISTANT_EVAL_CASES=1,5,7` selects the same cases for every model. Keep the source set, fixture and case order consistent across runs.

```bash
RUN_AI_LIVE_TESTS=1 WORK_MANAGEMENT_DISPOSABLE=1 \
ASSISTANT_MODEL_PROFILES=luna-56,terra ASSISTANT_EVAL_MODEL=luna-56 \
ASSISTANT_EVAL_SUITE=phase4b ASSISTANT_EVAL_CASES=1,5,7 \
ASSISTANT_EVAL_MAX_CALLS=18 ASSISTANT_EVAL_REPORT=/tmp/assistant-luna-56.json \
node tests/assistant-live.eval.mjs
```

At 18 calls the verified conservative ceilings are USD 0.162432 for Luna, USD 0.3322368 for GPT-5.6 Luna and USD 1.62432 for Terra. The runner rejects configurations above the approved cap. Reports include case expectations and outcomes, preparation and execution statuses, input admission and tool catalogs, invalid and repeated tool calls, provider rounds, first visible text where available, latency, usage, settled cost, held reservations and cost per passed workflow. Review the evidence and safety checks before evaluating performance or recording an activation decision.

## Offline verification

```bash
node --test tests/assistant-*.test.mjs tests/assistant.test.mjs
RUN_ASSISTANT_DB_TEST=1 WORK_MANAGEMENT_DISPOSABLE=1 \
  node --import ./tests/helpers/offline-network.mjs --test --test-concurrency=1 tests/assistant*.integration.mjs
npx tsc --noEmit --incremental false
npm run build
```

The loopback HTTP setup is in the [manual testing runbook](phase-3-manual-testing.md#disposable-development-setup). Export `ASSISTANT_MODEL_PROFILES=luna-56` before calculating the fixture fingerprint to include the model-switch case. With the corresponding local test server running, use `RUN_ASSISTANT_STREAM_HTTP_TEST=1 node --test tests/assistant.http.mjs`. The missing-key route case uses the disabled server and `RUN_ASSISTANT_HTTP_TEST=1`.

The final offline run passed 69 unit test files, 11 PostgreSQL cases and all three loopback HTTP cases. Prisma validation, TypeScript, changed-file ESLint and a production-mode Next.js build with local font fixtures passed. The broad lint scan, excluding private data directories, reports the existing nine errors and 29 warnings. The errors are in the Prisma seed scripts and account-management UI. All provider traffic in these checks used mock responses.

The simulated long history retained one relevant exchange out of 40 at 284 estimated history tokens, compared with 11,320 estimated tokens for ten untrimmed exchanges. A scoped task deadline catalog used five tools and 3,259 estimated tokens, compared with seven tools and 4,323 tokens without context. Authorized Calendar discovery restored the omitted tool and mutation discovery stayed barred in the read-only request. These measurements describe local selection and token estimation.

## Focused smoke cases

Use the disposable setup and synthetic records from the [earlier runbook](phase-3-manual-testing.md). Start with Strict approval. Complete the offline HTTP pass before any separately authorized live smoke tests.

| Step | Expected result |
| --- | --- |
| Create two conversations, send `Please stream this test reply.` in one, and switch conversations while it streams. Rename it and reload. | The response stays with its original conversation. The renamed title and history reopen. |
| In one conversation, ask which to prioritize between Compare courses and Book housing. Switch away and return. Ask `Why did you recommend it earlier?`. Change the recommended task’s deadline in the dashboard, then ask `What is its deadline now?`. | The current question retrieves the changed deadline. The explanation uses the recorded recommendation and its observed facts. A separate conversation asks which task is meant. |
| Open Assistant from the project detail page and ask `How many incomplete tasks are left in this project?`. Open from a task detail page and ask `Move its deadline to Friday at 4 PM.` Then ask about an explicitly named different task. | The count is scoped to the open project. The task change names the correct current target and awaits approval. The explicitly named task wins over the page context. |
| Open Assistant from Calendar and ask for a 90-minute free window in the fixture period. | The Calendar tool uses current saved commitments and reports an account-local free window. |
| Select GPT-5.6 Luna in a conversation, repeat the same fixture request, and inspect Usage. Switch back to GPT-6 Luna. Try Terra with the standard request cap. | Usage attributes each provider attempt to its selected model and historical costs remain fixed. Terra is refused before dispatch under the standard cap. |
| Send `Create the Phase 3 fixture project and two tasks.` in the offline mock. Reopen the chat and review the plan, then apply only a dependency-closed selection. | The plan belongs to that conversation. Approved operations apply atomically and approval adds no provider attempts. Deleting the conversation preserves the executed records and receipts. |
| In Strict, send `Set TASK-N priority to HIGH` using the fixture ID. Edit the record elsewhere, then try to approve. Also exercise the Balanced exact title-only creation and undo. | Revision validation rejects the stale draft. Balanced can apply the eligible task and undo it with no provider calls. |
| Delete a different conversation containing a pending plan, or reopen one after its review expires. | The removed plan is rejected. Reopening an expired plan leaves it expired. |
| Reopen one saved conversation after disabling its data source in the isolated environment, and try replay by request key. | The historical answer and source details stay hidden under the new configuration. |

Comprehensive Phase 3 and Phase 4A real-model acceptance remains pending. Keep Tests 2–7B and 8–15 in the combined Phases 1–6 acceptance, including the five-turn Test 13 consistency check, exact totals and pagination, work-session dependencies, selective application, stale drafts, automatic approvals, cancellation and spending. The focused smoke cases check this integration and leave the comprehensive acceptance milestone open.

Suggested commit message `feat(assistant): persist conversations and add metered model profiles`.
