# Phase 5 hybrid retrieval

## PostgreSQL setup and migration

Development, test and production Compose currently use PostgreSQL 15. The Phase 5 migration runs on that image with ordinary PostgreSQL full-text search. Semantic ranking uses the optional pgvector extension in the same database. The search schema stores each 512-dimensional embedding in a constrained `real[]` column. Semantic queries use a parameterized cast to `public.vector(512)` and exact cosine distance over the already scoped candidates. This keeps Prisma generation, database restore of the derived index, and keyword search compatible with plain PostgreSQL. An approximate index has a separate memory and build cost and is unnecessary for this initial use. [pgvector documentation](https://github.com/pgvector/pgvector)

Ordinary disposable keyword setup:

```bash
npx prisma generate
npx prisma migrate deploy
WORK_MANAGEMENT_DISPOSABLE=1 node tests/helpers/access-test-baseline.mjs
```

To rehearse semantic behavior, create a **new** disposable Compose project using a PostgreSQL 15 image with pgvector. Set `WORK_TEST_POSTGRES_IMAGE=pgvector/pgvector:0.8.7-pg15-bookworm` for the isolated `docker-compose.work-test.yml` project or use an equivalent PostgreSQL 15 installation with the 0.8.7 extension package. Verify the current image tag and your architecture when pulling it. Set the database URL to the fresh test database and run the migration as above. In that disposable database, a database administrator can run:

```sql
CREATE EXTENSION vector WITH SCHEMA public;
SELECT current_setting('server_version'), extversion
FROM pg_extension WHERE extname = 'vector';
```

The implementation was checked against PostgreSQL 15.20 and pgvector 0.8.7 from the official PostgreSQL repository. The extension can be enabled before or after the ordinary migration. Keep the major version, architecture, libc/locale needs, PostgreSQL extensions, mount paths, ownership and recovery configuration compatible when rehearsing an image change. Test on a backup restored into a fresh volume and verify the application before considering an authorized production change. An image with the same major version alone is insufficient to certify a volume swap. [PostgreSQL APT pgvector packages](https://apt.postgresql.org/pub/repos/apt/pool/main/p/pgvector/) · [pgvector image tags](https://hub.docker.com/r/pgvector/pgvector/tags)

Migration `20261212120000_assistant_search` adds the local derived index, a false-by-default semantic setting, and database triggers. It queues source identities for existing active records. It neither extracts text nor contacts a provider during migration. For an application rollback, use the previous app with the existing schema or restore a pre-migration backup in an approved environment. Restore verification should cover action audit and billing tables separately from the disposable index. Index-only rollback can drop the search triggers, their functions, chunks, document table, and optional policy column after the old application is active. Only remove pgvector if the database has no other dependents. All supported source content remains in the original tables. Production Compose and NAS setup are separate from this phase.

## Sources, authorization and lifecycle

The registry maps owned private Knowledge articles, Notepad text, task descriptions, project objectives and summaries, and separately owned work notes to their existing read capabilities and trusted routes. Task notes link to the parent task, project notes to the parent project, and Notepad links open the original note. Private Knowledge folders inherit archive status. Search excludes archived tasks, projects and articles, removed work notes, deleted Notepad records, attachments, published snapshots, revision history, credentials tables, debug captures, and conversations. The existing explicit Knowledge excerpt and published-article workflows remain available. Finance and Japanese remain Phase 6 work.

Source writes enqueue or increment a persistent generation in their transaction. The same database mechanism covers creates, updates, source moves, archive changes, folder-subtree changes and deletes from services, scripts, or approved Assistant actions. A local run selects at most 12 documents using row locks with skip-locked behavior. Each completed job publishes chunks and the new generation atomically. A failed job rolls back partial replacement, waits with bounded backoff and stops automatic selection after four failures. Retry resets the selected failures. Rebuild invalidates one selected document and processes its next version. Interrupted transactions release their lock, leaving the pending generation eligible for another run. Normal dashboard writes perform no embedding work.

Chunking groups Markdown headings, paragraphs, lists, tables and fenced content into sections, splits long blocks, and caps each source at 32 chunks of about 1,700 characters. It records truncation and retains per-chunk heading and position. Common credential patterns are redacted from indexed text. This is a limited pattern check, so an opted-in source can still contain sensitive content. A hash of the text sent for embedding allows an unchanged chunk to keep its vector across local rebuilds.

SQL restricts candidates by owner, source type, optional exact source, task or project IDs, and indexed generation before ranking. The server authorizes those scopes, reloads the selected source through the registry, and verifies generation proofs before provider dispatch and reply settlement. Edits and archive changes make old chunks immediately ineligible, and physical deletion removes derived rows through cascades. Local processing removes obsolete chunks. Conversation responses store observation time, source identity, heading, section and indexed generation. Reopening or replaying a response conceals it if a search source has changed or is no longer accessible. Embeddings, search excerpts and search citations carry no mutation authority. The existing action path still requires an exact lookup, current revision and valid approval.

## Search behavior

The FTS index uses PostgreSQL’s `simple` configuration with accent-folded term text to support mixed English and French documents and technical identifiers. Searches combine token matching, an exact or partial title boost, and phrase rank. This configuration keeps recognizable identifiers and does not stem English or French words. Explicit task and project filters use current authorized records. A relevant page adds a ranking preference without excluding other requested sources. Inscriptions such as an exact error code can match across punctuation.

Hybrid search uses Reciprocal Rank Fusion over at most 24 keyword candidates and 24 semantic candidates. It boosts exact titles, suppresses repeated excerpts, and caps each source at two results in a maximum five-excerpt answer. A second call can retrieve a bounded section by its source type, record ID and position. Identical query embeddings share an in-request cache. The tool sends citations and bounded excerpts to the chat model and omits vectors and similarity scores. It uses keyword results if pgvector, the opt-in, compatible vectors, budget or the embedding provider is unavailable. A bounded search with no useful evidence produces an incomplete result. Structured counts, exact record lookups, and the Calendar availability calculator retain their separate authority and execution paths.

## Operating the index and embedding budget

Open Assistant Settings and expand **Assistant search index**. Select all enabled types or a single type and record ID. **Index pending** processes a bounded keyword batch. **Retry failed** requeues failures. **Rebuild source** needs an explicit record selection and confirmation. The panel reports ready, pending and failed counts, indexed chunks, last indexing time and embedding usage. Indexing and retry are manual, so new or edited content appears after the corresponding batch. Pending and stale content stays unavailable until then.

Keyword-only operation is the default. To offer semantic search, set `ASSISTANT_SEMANTIC_ENABLED=true`, choose explicit source types in `ASSISTANT_EMBEDDING_SOURCES` such as `knowledge`, and supply the already reviewed Assistant provider configuration. Turn on **Enable semantic search** in Settings. Paid vector indexing also requires selecting **Estimate next embedding batch** and approving its maximum USD amount for that batch. Turning semantic search off stops new paid use. **Purge vectors** disables semantic search and removes stored vectors. Keyword indexing and ranked searches remain available. Use `ASSISTANT_SEARCH_ENABLED=false` to disable the search capability. Restart the local launcher to refresh the reviewed fingerprint when the enabled settings change.

The separate embedding configuration is OpenAI `text-embedding-3-small`, reduced to 512 dimensions with the supported `dimensions` parameter. Standard price is **USD 0.02 per million input tokens**, with up to 8,192 input tokens per text. The app uses a smaller conservative byte-based admission limit and validates reported usage and vector shape. The configured vector footprint is roughly 2 KiB of scalar payload per chunk before row, array and index overhead. A new model or preprocessing configuration requires a new configuration identifier and a paid rebuild of the opted-in vectors. A dimension change also needs a migration to change the stored array constraint and pgvector cast together. [OpenAI model and price](https://developers.openai.com/api/docs/models/text-embedding-3-small) · [OpenAI dimensions and input limits](https://developers.openai.com/api/docs/guides/embeddings)

Each charged request reserves capacity in the existing ledger under the Assistant policy lock. Personal, global, per-request, concurrency, and attempt limits apply. The embedding subset has a USD 0.10 monthly cap. An indexing batch contains up to eight chunks. Chat can reserve up to two distinct query embeddings within its own request limit. Settled usage is billed from provider-reported input tokens. Unknown outcomes retain outstanding holds for review. A keyword-only index uses no embedding provider. The opted-in embedding provider receives bounded title, heading and text for an approved indexing batch or a bounded query for semantic search. Debug wire captures redact search tool outputs, and replay and export recheck the retained search evidence. Local search stores sensitive derived text and vectors until the source is deleted or reindexed, vectors are purged, or the index is removed.

## Verification and evaluation

The automated fixture tests a fresh and an upgraded schema, concurrent processing, stale edits, archive and deletion, forged scope, keyword and phrase matching, mixed English and French content, exact titles, exact error codes, duplicate suppression, trusted citations, persistent history, and model-facing read-only search. The same suite can run with deterministic mocked embeddings and a real pgvector extension.

```bash
node --test tests/*.test.mjs
RUN_ASSISTANT_DB_TEST=1 WORK_MANAGEMENT_DISPOSABLE=1 \
  node --import ./tests/helpers/offline-network.mjs --test --test-concurrency=1 tests/assistant*.integration.mjs
```

Set `RUN_ASSISTANT_VECTOR_TEST=1` only for the disposable database with the extension. Use the loopback provider setup in the [prior runbook](phase-3-manual-testing.md#disposable-development-setup) and execute `RUN_ASSISTANT_STREAM_HTTP_TEST=1 node --test tests/assistant.http.mjs` with Tasks enabled. This covers indexing via the owner API, unauthorized HTTP requests, streamed retrieval, and replay after archival. Also run Prisma validation, TypeScript, changed-file lint and a production-mode build with local font fixtures.

Final offline verification passed 70 unit-test files, 13 plain PostgreSQL integration cases, the focused pgvector cases, and four loopback HTTP cases. Prisma validation, TypeScript, ESLint on changed code and a production-mode Next.js build with local fonts passed. The broader lint scan still reports the established nine errors and 29 warnings. All provider responses in verification were mocked.

The small lexical fixture recorded Recall@3 and MRR of **1.00** over five labeled lookups. On disposable PostgreSQL it averaged about **6 ms** and **87 characters** of excerpt content per query. The small fixture used **80 KiB** for documents and **56 KiB** for chunks including indexes and allocated pages. These sizes reflect PostgreSQL page allocation for the fixture. The deterministic vector fixture verifies that a synthetic alternate wording can reach the intended article with both semantic and hybrid ranking and that the identical query is embedded once. These results measure test mechanics and a small local fixture. They do not establish retrieval quality or index capacity on the NAS.

For a paid comparison, use a separately approved budget and provider project. Store the dedicated credential locally in `ASSISTANT_EVAL_OPENAI_API_KEY` and point `DATABASE_URL` to a newly migrated disposable `work_test` database with pgvector. The command refuses any existing indexed sources or prior usage. It populates synthetic records and prints recall, MRR, latency, excerpt size and ledger cost for the same queries across all three modes. It does not use a paid chat model.

```bash
RUN_ASSISTANT_PAID_EMBEDDING_EVAL=1 WORK_MANAGEMENT_DISPOSABLE=1 \
  ASSISTANT_EVAL_MAX_USD=0.01 node tests/assistant-search.eval.mjs
```

The fixture has four stored inputs and four unique query inputs. Even at the full 8,192-token bound for all eight inputs, the verified rate caps this fixture at USD 0.00131072. The runner calculates a lower conservative envelope from the actual inputs before sending them. For a paid smoke of at most two routine Luna chat requests, one eight-chunk batch and two query embeddings, the chat holds are at most USD 0.036096 and the embedding envelope at the per-input ceiling is USD 0.0016384. Adjust the request budget if both operations share a request. Paid evaluation remains pending.

## Focused smoke tests

Start the existing disposable owner fixture with the mock provider and keyword search. Enable the source types used in each case.

| Mode | Prompt or step | Expected result |
| --- | --- | --- |
| Local keyword | Create a private article titled `VPN certificate renewal` containing `The intermediate certificate expired. Error TLS-9124.` Open Settings and index pending Knowledge rows. | The document moves from pending to ready. Keyword-only work creates no embedding usage. |
| Mock Chat or approved chat smoke | Ask `Find my procedure for error TLS-9124.` Add a Notepad note with a different troubleshooting detail and ask `Compare my procedure and notes on TLS-9124.` | The reply cites the original records with relevant excerpts. A bounded miss is reported as incomplete evidence. |
| Local edit and revocation | Edit the article to use `TLS-9177`. Check the old query before indexing, then index pending changes and check the new query. Archive the article or disable Knowledge and reopen the earlier conversation. | Stale text is unavailable immediately. The new version appears after indexing. A revoked result is hidden through history, replay and search. |
| Mock Chat or approved chat smoke | Ask `How many incomplete tasks are in AI Test Alpha?`. Reopen a separate conversation and ask `Which article was that, and what does its current recovery section say?` | The count uses scoped database retrieval. The follow-up cites the correct document and retrieves an updated section. |
| Mock semantic integration or approved paid smoke | Enable the configured semantic sources, preview and approve one embedding batch, then look for `secure tunnel authentication after expired trust credentials`. Repeat with semantic search disabled. | Semantic ranking can match alternate wording when enabled. Usage shows the indexing and query charges. Disabling semantic search leaves keyword retrieval available. |

Comprehensive real-model acceptance for Phases 3 and 4A, including the targeted pagination, workload, grouped-plan and five-turn Test 13 sequence, remains pending. Carry those, the Phase 4B acceptance cases, and these retrieval cases into the combined Phases 1–6 review. Use separately authorized paid tests for live language-model and embedding quality.

Suggested commit message `feat(assistant): add authorized hybrid workspace search`.
