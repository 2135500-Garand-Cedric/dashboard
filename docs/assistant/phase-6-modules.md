# Phase 6 dashboard modules

Finance, Japanese learning, Notepad, Knowledge and attachments use the same live policy, provider admission, request metering, conversation and proposal mechanisms as Tasks, Projects and Calendar. The owner pilot remains gated by the evaluation fingerprint.

## Capability matrix

| Module | Existing dashboard services and data | Assistant reads | Reviewed writes | Deferred operations |
| --- | --- | --- | --- | --- |
| Finance | Ledger, accounts, categories, Finance reports, income sources, receipts, imports, match decisions and reimbursement allocations | Exact manual or imported ledger rows, paged counts, scoped reports and comparisons, labels, tracked reimbursements | Manual expenses, description and category edits on eligible manual expense or income rows | Imports, balance edits, payments, transfers, reconciliation, destructive changes, linked pay and receipt entry |
| Japanese | Vocabulary, categories, shared activities, vocabulary and verb-form progress, practice history and daily progress snapshots | Kanji and kana lookups, saved meanings, existing forms and applicable grades, current learning progress, date-scoped practice grade counts and recorded duration | New non-verb vocabulary in an existing category, saved meaning edits | Verb conjugation authoring, review schedules, unsupported proficiency levels and practice history writes |
| Notepad | Owner-only note body, derived title, version, creation and update times, deletion tombstones | Exact current note, text search, offsets, bounded snippets and metadata | Existing note creation, append and explicit full replacement on reviewed version | Separate title and organization fields, destructive changes |
| Knowledge | Private current articles, active member publications, folders, tags, templates and existing editor reviews | Title or ID, bounded current sections, metadata and Phase 5 retrieval | Private drafts from current authorized excerpts, exact article section append, existing selection-based editor revisions | Automatic publication, deletion, arbitrary revision retrieval, generated folder or tag changes |
| Attachments | Task, project and private Knowledge attachment storage and authenticated previews | Bounded filename, type, size, revision and preview links scoped to one exact parent | Existing task upload confirmation | Automatic extraction, OCR, conversion, uploads to the model and attachment embeddings |

## Finance and learning semantics

- Finance aggregates call the same report calculation and owner-scoped snapshot loader as the dashboard. Each report chooses one currency, date range, account, category and dataset. Calendar dates are local to the account. Statements used only for the overview are omitted from the read. Decimal strings preserve four fractional digits.
- Ledger movement filters operate on stored amounts. Largest expense ranking uses duplicate-adjusted expense movement. Finance reports preserve the dashboard’s treatment of transfers and credit card payments, refunds, opening adjustments, linked or imported rows, confirmed duplicate exclusions and reimbursement category attribution. A reimbursement plan records an expectation. Completed allocations account for receipts. Pending amounts are separate from cash flow.
- The dashboard statistics service supplies the Japanese 30-day and 12-month progress summaries. Exact practice periods use the same account-local day boundaries. Saved attempts and grades are separate. Distinct reviewed vocabulary counts use saved result IDs and are complete only when every session in scope retained the relevant IDs. Duration totals report how many sessions supplied a duration. Weakest applicable grades include default weak states for vocabulary with little or no activity history. No review due-date or binary correctness field is inferred.
- Report and practice figures carry dates, source references and exact totals. Larger lists return bounded pages with exact counts. Exact article and note reads return an offset to continue a bounded excerpt. Finance report top groups and Japanese category summaries report bounded subsets for display.

## Access, review and provenance

- Enable finance, japanese and files independently in ASSISTANT_LIVE_SOURCES. Files additionally require the underlying source and domain file-read grant. Notepad and Knowledge use their existing source toggles. Production activation requires a matching evaluation fingerprint.
- Current exact lookups supply new mutation targets. Search hits, lists, dashboard context and conversation history are evidence. Pending proposals recheck authorization and the current record, validate the reviewed revision, and commit with the domain write. The grouped work planner keeps its eight-operation limit. Finance, Japanese and Notepad edits use individual review steps. Knowledge opens the editor to review and save.
- Finance changes use the existing transaction validator and service. Expense previews show date, amount, currency, account, category and type. Transaction edits also show reimbursement tracking information. Notes show the append or replace mode with a before excerpt. Vocabulary creation checks for existing spellings and meaning/reading combinations and initializes activity states through the vocabulary service. Vocabulary meaning edits preserve existing readings and grades.
- Historical reads store scoped observations and source paths. Page, replay and conversation selection recheck current records and module grants. Finance and Japanese are outside the search and embedding source registry. Notepad and Knowledge invalidate indexed text through the existing transactional triggers. Debug provider payloads omit inspected module results and search excerpt bodies.
- Migration 20261213120000_assistant_module_proposals extends the proposal kind check. The production runner copies source files used by fingerprint calculation.

## Verification

See the [manual acceptance runbook](manual-acceptance-phases-1-6.md) for fixture setup, prompts and approval checks. Intent selection and exact routing are evaluated separately from real-model judgment. The synthetic integration test reconciles Finance to the report service and checks the Finance and practice month boundary, ownership, source revocation, tracked reimbursements, reviewed writes and mixed-scope partial results.

### Catalog measurement

The same prompts were evaluated against the Phase 5 branch tip and Phase 6 with all sources enabled. The local adapter calculated serialized catalog bytes and estimated tokens without external calls. The mixed-module prompt was “Summarize my Finance spending, Japanese practice and Calendar commitments for January 2026.”

| Initial prompt | Phase 5 tools / bytes / estimated tokens | Phase 6 tools / bytes / estimated tokens |
| --- | ---: | ---: |
| Neutral conversation | 18 / 23,760 / 8,839 | 9 / 13,558 / 5,022 |
| Exact Finance spending | 18 / 23,760 / 8,839 | 5 / 5,233 / 1,915 |
| Japanese progress | 7 / 11,722 / 4,407 | 4 / 3,306 / 1,173 |
| Mixed Finance, Japanese and Calendar | 7 / 11,798 / 4,432 | 14 / 18,632 / 6,943 |
| Task creation with deadline | 8 / 15,426 / 5,824 | 8 / 16,121 / 6,045 |
| Calendar free window | 2 / 2,639 / 968 | 2 / 3,024 / 1,091 |

All measured initial catalogs admitted within the routine profile’s estimated and conservative ceilings. The Phase 6 mixed catalog used 23,429 tokens under the conservative byte-based admission calculation against a 32,000 limit. Discovering Finance from the Calendar-only catalog made four Finance tools available for the next round, for six tools, 7,212 bytes and 2,656 estimated catalog tokens. The mixed test also exercises partial results when one of the requested sources is missing from the evidence.

### Reviewed changes and known limits

- Knowledge section append reads the current private article by exact ID, stores the additive change through the existing editor proposal, and checks the current revision before save. The same editor handles original selection-based replacements.
- Document previews follow the existing per-parent authorization route. Files may be opened by the user. The assistant reads metadata and currently has no general document text extraction.
- Finance accounts and categories are flat. A label can resolve a filter for a report or a transaction. Currency conversion, payment and bank operations stay outside the Assistant.
- Dashboard list pagination and section offsets are bounded. Detailed Finance ledger and practice evidence must be retrieved again when a later question asks for current facts.

Suggested commit message

    feat(ai): add authorized dashboard module coverage (phase 6)

### Offline acceptance results

- All 70 unit test files and 14 Assistant PostgreSQL tests passed. The optional pgvector test passed with synthetic embeddings. Finance fixtures proved that the report and Assistant agree on purchases, refunds, income, net and cross-currency exclusions.
- Five localhost HTTP tests covered the unavailable-provider configuration, streamed workflow replay, conversation model switching, keyword indexing and revocation, and a reviewed Finance expense end to end. Provider calls used the local mock.
- Prisma schema validation, TypeScript, lint for changed code and the production-mode Next.js build passed. Repository-wide lint reports nine existing errors and 29 warnings. The errors are in the Prisma seed scripts and account management UI.
- Paid evaluation, comprehensive real-model acceptance and production activation remain pending. The consolidated runbook carries forward the open cases and records the model comparison envelopes.
