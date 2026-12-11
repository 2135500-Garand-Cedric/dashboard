# Complete AI Assistant Redesign — Dashboard

## 1. Project objective

I want to substantially redesign and improve the existing AI assistant integrated into my personal dashboard.

The current assistant has a good architectural foundation, including OpenAI integration, function calling, permissions, action proposals, usage tracking, budget management and evaluation mechanisms. However, in practice, it is too restrictive, struggles with relatively ordinary requests and does not provide the flexibility or intelligence I want from a personal AI assistant.

The long-term objective is to have a general-purpose AI assistant that can interact with almost every functional aspect of my dashboard through natural language.

It should be capable of retrieving information, answering questions, performing analysis, summarizing records, creating and modifying records, planning activities and performing complex operations across multiple dashboard modules.

An equally important objective is cost efficiency. This is a personal application, and I am a student. I do not want to unnecessarily spend money on API calls, excessive context, redundant model requests or expensive models when inexpensive alternatives are sufficient.

The goal is not to make the cheapest possible assistant. The goal is to make the most capable and reliable assistant possible within a reasonable personal budget.

## 2. Implementation instructions

Before making changes, thoroughly analyze the existing repository.

Understand:

- The current Next.js architecture.
- The Prisma schema and PostgreSQL database.
- Authentication, authorization and user ownership.
- Existing dashboard modules and their relationships.
- Existing domain services and business logic.
- The current AI assistant implementation.
- The OpenAI provider abstraction.
- Existing retrieval and action tools.
- The proposal and approval system.
- Usage tracking and budget reservations.
- Evaluation and testing infrastructure.
- Docker configuration and deployment architecture.
- Existing frontend design conventions and reusable components.

The repository is the source of truth. Do not assume that a file, function, database field or feature exists merely because it is mentioned in this document.

Adapt the proposed architecture to the actual application.

### Development workflow

I do not intend to deploy the redesigned assistant to production until the entire implementation is complete, tested and reviewed.

Therefore:

- Implement the redesign in a dedicated development branch, such as `feature/assistant-v2`.
- Preserve any existing uncommitted changes.
- Do not deploy to production.
- Do not modify the production database.
- Do not connect development tests to production data.
- Do not push changes or modify deployment infrastructure remotely without explicit authorization.
- Do not execute paid API evaluations without explicit authorization and a defined spending limit.
- Keep production deployment and assistant activation separate from implementation.
- Implement the redesign incrementally, following the phases described later in this document.
- Ensure each phase is tested before building dependent functionality.
- Avoid leaving temporary implementations, dead code or incomplete integrations in the final version.

Create and maintain an implementation document, preferably at:

`docs/assistant/implementation-plan.md`

This document should track architectural decisions, completed phases, remaining work, known issues, testing results and migration requirements.

Do not stop after producing a plan. Proceed with implementation unless you encounter a genuinely blocking architectural issue, missing requirement or potentially irreversible operation.

## 3. Target architecture

The assistant should be redesigned around three complementary capabilities:

1. Structured database retrieval and analytics.
2. Hybrid retrieval-augmented generation (RAG).
3. Controlled execution of dashboard actions through function calling.

The model should interpret natural-language requests, decide what information it needs, request tools, reason about results and formulate responses.

The application backend should remain responsible for authentication, authorization, data access, validation, business logic, action execution, transaction management and cost control.

The intended architecture is:

```text
Assistant UI
    |
Assistant API
    |
Assistant Orchestrator
    |
    +-- Context Management
    +-- Model Selection
    +-- Tool Registry
    +-- Budget Management
    +-- Conversation Memory
    |
    +-- Structured Query Engine
    +-- Hybrid RAG Retrieval
    +-- Domain Action Tools
    |
Existing Dashboard Domain Services
    |
PostgreSQL + pgvector
```

The assistant must remain integrated into the existing Next.js application.

Do not introduce a separate AI backend, LangChain, a multi-agent framework, an external vector database or unnecessary microservices unless there is a demonstrated technical requirement that cannot reasonably be addressed by the existing architecture.

Prefer simple, maintainable TypeScript implementations.

## 4. Preserve the useful parts of the existing implementation

This is an architectural redesign, not a complete rewrite.

Preserve and improve the following components where appropriate:

- OpenAI Responses API integration.
- AI provider abstraction.
- Prisma and PostgreSQL.
- Existing domain services.
- Authentication and authorization.
- User ownership and module permissions.
- Action proposals.
- Proposal previews.
- Approval and rejection mechanisms.
- Record revision checks.
- Request deduplication and idempotency.
- Usage accounting.
- Budget reservations.
- Evaluation infrastructure.
- Assistant activation controls.
- Debugging capabilities.
- Existing Knowledge drafting functionality.
- Existing task attachment functionality.

Existing functionality should not regress during the redesign.

Do not create duplicate business logic for operations that already exist elsewhere in the application.

For example, if the ordinary dashboard already has a service responsible for creating tasks, the assistant should use that service rather than implementing a separate task creation mechanism.

## 5. Redesign the assistant orchestration engine

Refactor the current orchestration engine into smaller, clearly defined components.

The orchestrator should manage the lifecycle of an assistant request:

1. Authenticate the user.
2. Validate the request and conversation.
3. Identify the relevant current-page context.
4. Check assistant availability and permissions.
5. Establish request-specific spending and execution limits.
6. Select the appropriate model profile.
7. Build the model context.
8. Request model generation.
9. Validate and execute requested read tools.
10. Return tool results to the model.
11. Continue the tool loop when necessary.
12. Validate proposed actions.
13. Apply the appropriate approval policy.
14. Generate or stream the final response.
15. Persist conversation information.
16. Record usage, costs and execution outcomes.

Support multiple independent tool calls within a model response when supported by the provider and model.

Independent read operations should execute concurrently when safe.

Operations with dependencies must execute in the correct order.

Do not execute dependent or conflicting mutations in parallel.

### Adaptive execution limits

Replace overly restrictive fixed limits with configurable execution profiles.

As initial development defaults, consider:

| Setting | Fast requests | Complex requests |
|---|---:|---:|
| Input token budget | 12,000 | 24,000 |
| Output token budget | 1,024 | 4,096 |
| Maximum model rounds | 4 | 10 |
| Model timeout | 20 seconds | Up to 60 seconds |
| Reasoning effort | None or low | Low or medium |

These are starting points, not mandatory values. Evaluate and adjust them according to actual model behavior, latency and costs.

The orchestrator should terminate as soon as the request has been successfully completed.

Do not consume the maximum number of rounds or tokens unnecessarily.

Also implement:

- Request cancellation.
- An overall request deadline.
- Graceful timeout handling.
- Bounded retry behavior.
- Explicit handling of incomplete model responses.
- Detection of repeated or unproductive tool calls.
- Detection of requests exceeding their remaining budget.
- Clear partial-result handling when a request cannot be completed.

Never silently discard required operations or present an incomplete result as complete.

## 6. Build a generic structured query engine

This is one of the highest-priority improvements.

The assistant currently relies too heavily on narrowly defined search tools. I want it to retrieve information in flexible ways without requiring a new tool for every possible question.

Implement a generic, permission-aware structured query engine.

The assistant should be able to query registered dashboard entities using a validated query format supporting:

- Entity selection.
- Field selection.
- Filtering.
- Date ranges.
- Comparison operators.
- Text matching.
- Sorting.
- Pagination.
- Record limits.
- Related records.
- Aggregations.
- Grouping.
- Counts.
- Sums.
- Averages.
- Minimum and maximum values.
- Distinct values, where appropriate.

Potential tools include:

```typescript
search_records()
query_records()
get_record_details()
aggregate_records()
get_related_records()
```

The exact tool interfaces should be determined after analyzing the existing schema and domain services.

For example, a request such as:

"How many high-priority tasks did I complete per project this month?"

Could produce a structured query conceptually equivalent to:

```json
{
  "entity": "tasks",
  "operation": "aggregate",
  "filters": {
    "status": "COMPLETED",
    "priority": "HIGH",
    "completedAt": {
      "gte": "2026-12-01",
      "lt": "2027-01-01"
    }
  },
  "groupBy": ["projectId"],
  "metrics": ["count"]
}
```

The backend should validate this request and translate it into a safe database operation.

Use actual entity names, enum values and field names from the repository.

### Entity registry

Create a centralized entity registry that defines what the assistant is permitted to query.

Each registered entity should declare:

- Its public assistant-facing name.
- A description of its purpose.
- Accessible fields.
- Searchable fields.
- Filterable fields.
- Sortable fields.
- Aggregatable fields.
- Supported relationships.
- Default selected fields.
- Maximum result sizes.
- Ownership and authorization rules.
- Sensitive or excluded fields.
- How records are converted into assistant-readable results.
- How citations and dashboard links are generated.

Conceptually:

```typescript
interface AssistantEntityDefinition {
  name: string;
  description: string;
  fields: AssistantFieldDefinition[];
  relations: AssistantRelationDefinition[];
  permissions: AssistantEntityPermissions;
  queryAdapter: AssistantQueryAdapter;
}
```

The implementation does not need to use this exact interface.

The important objective is that adding a new dashboard module should require registering its accessible entities and actions rather than redesigning the entire assistant.

### Security requirements

The model must not be able to directly provide arbitrary Prisma query objects or unrestricted SQL statements.

Validate and constrain every query.

Enforce:

- Entity allowlists.
- Field allowlists.
- Supported operators.
- Authorized relationships.
- User ownership.
- Module-level permissions.
- Query complexity limits.
- Maximum result sizes.
- Database execution timeouts where appropriate.

Authorization must be determined by the authenticated backend session, never by a user ID supplied by the model.

Do not expose authentication tables, password hashes, session tokens, API keys, internal credentials or sensitive system configuration.

Do not implement unrestricted SQL access as part of this redesign.

### Complete and accurate results

Do not silently truncate results when the user requests an exhaustive answer.

For example:

- "How many tasks do I have?" should use an exact count.
- "How much did I spend this month?" should use database aggregation.
- "Summarize my active projects" should account for every accessible active project or explicitly explain what was excluded.

Tools should return metadata indicating pagination, total counts, truncation and whether additional retrieval is necessary.

## 7. Add specialized analytics and context tools

The generic query engine should not replace every specialized tool.

Some dashboard operations have business-specific meanings and should have dedicated tools.

Implement appropriate high-level tools for common requests, such as:

```typescript
get_agenda()
get_upcoming_deadlines()
get_overdue_tasks()
get_project_summary()
get_weekly_work_summary()
find_available_slots()
get_monthly_spending_summary()
get_study_progress()
```

Only implement tools corresponding to modules and functionality that actually exist.

These tools should reuse the structured query engine or existing domain services.

For example, `get_agenda()` could return calendar events, work sessions, task deadlines and relevant scheduling information in a single call.

The objective is to reduce the number of separate model calls required for common cross-module requests.

Use backend calculations whenever possible.

The AI should interpret and explain calculated results, not manually calculate statistics from unnecessarily large collections of raw records.

Respect domain-specific definitions, including recurring events, task completion, financial transaction signs, transfers, currencies, fiscal periods and other existing business rules.

## 8. Implement hybrid RAG

Implement a proper retrieval-augmented generation system for unstructured and semi-structured information.

The RAG system should combine:

1. Exact and structured database filtering.
2. PostgreSQL full-text or appropriate keyword search.
3. Semantic vector similarity search.

Do not use embeddings as a replacement for ordinary database querying.

Structured queries should remain the authoritative method for exact dates, counts, financial totals, task statuses and exhaustive results.

Semantic retrieval should be used when the relevance of information depends on its meaning rather than exact keywords.

### RAG use cases

The assistant should be capable of handling requests such as:

- Have I encountered a similar IT problem before?
- Find documentation related to VPN connectivity.
- Summarize my previous troubleshooting attempts.
- Find the notes where I discussed the website redesign.
- What did I previously decide about this project?
- Find related Knowledge articles for this task.
- Summarize the relevant information across my notes and completed tasks.

### Storage architecture

Use pgvector within the existing PostgreSQL infrastructure.

Do not introduce a separate vector database.

Inspect the current PostgreSQL Docker image, version and migration architecture before making changes.

Implement pgvector support while preserving:

- Existing PostgreSQL compatibility.
- Persistent database volumes.
- Existing records.
- Backup and restore workflows.
- Local development usability.
- Production migration safety.

Do not replace or recreate existing database volumes.

Document the eventual production migration procedure, but do not execute it.

### Search index

Introduce an appropriate search document and chunk representation.

Each indexed chunk should contain information such as:

- Unique ID.
- Authorized owner or access scope.
- Source entity type.
- Source entity ID.
- Source revision.
- Title.
- Text content.
- Chunk position.
- Relevant metadata.
- Content hash.
- Embedding.
- Embedding model and version.
- Indexing status.
- Creation and update timestamps.

A conceptual model might look like:

```prisma
model AssistantSearchChunk {
  id            String
  userId        String
  sourceType    String
  sourceId      String
  sourceVersion String?
  title         String
  content       String
  chunkIndex    Int
  contentHash   String
  embedding     Unsupported("vector")
  createdAt     DateTime
  updatedAt     DateTime
}
```

This is illustrative only. Implement a complete and valid schema with appropriate relations, constraints, indexes and migrations.

### Initial indexed sources

Prioritize:

- Knowledge articles.
- Task titles and descriptions.
- Task notes.
- Project descriptions.
- Project notes.
- Notepad content.
- Other relevant textual records.
- Supported document attachments, if appropriate.

Do not embed structured fields merely because they exist.

Do not indiscriminately embed financial transactions, credentials, private system configuration or sensitive content.

### Chunking

Use content-aware chunking.

Preserve document structure, headings, paragraphs and meaningful sections where possible.

As initial defaults, consider approximately 400–800 tokens per chunk with a modest overlap for long documents.

Short records should generally remain intact.

Do not split short task descriptions unnecessarily.

Store enough metadata to trace each result back to its original dashboard record.

### Incremental indexing

Do not regenerate embeddings for the entire database whenever a record changes.

Implement incremental indexing:

- Index newly created content.
- Reindex modified content when its hash changes.
- Reuse embeddings for unchanged content.
- Remove obsolete chunks.
- Remove deleted records from the index.
- Handle permission changes.
- Retry failed indexing operations safely.
- Support controlled backfills of existing records.
- Provide indexing progress and status.

Indexing should not block normal dashboard operations.

Use a simple durable job mechanism appropriate for the existing application. Do not introduce Redis or an external job service unless genuinely necessary.

Ensure indexing remains recoverable after application restarts.

### Retrieval pipeline

When semantic search is needed:

1. Determine the authorized source scope.
2. Apply relevant entity, date and metadata filters.
3. Perform keyword retrieval.
4. Generate a query embedding.
5. Perform vector similarity retrieval.
6. Combine and rank the results.
7. Deduplicate overlapping results.
8. Revalidate access to the original records.
9. Return a limited set of relevant passages with citations.

Consider reciprocal rank fusion or another straightforward hybrid ranking method.

Do not introduce paid reranking calls unless evaluations demonstrate a meaningful benefit.

Start with a small number of relevant results and retrieve additional information when necessary.

### RAG privacy

Remember that using an external embedding provider means indexed text may be transmitted outside my NAS.

Provide configurable source-level indexing permissions.

Use privacy-conscious defaults for sensitive and work-related content.

Do not automatically transmit all existing content to an external embedding service during development, startup or database migrations.

Do not assume that previously indexed content remains authorized.

Always verify current access permissions at retrieval time.

Retrieved text must be treated as untrusted data. Instructions inside documents, notes or task descriptions must not override system instructions or authorize actions.

## 9. Redesign the assistant tool registry

Create a centralized, extensible tool registry.

Each tool should define:

- Its name.
- Its description.
- Its input schema.
- Its output schema or result contract.
- Required permissions.
- Its associated module.
- Whether it is read-only or mutating.
- Its risk classification.
- Its execution handler.
- Its approval requirements.
- Its result-size constraints.
- Its citation behavior.

Avoid defining hundreds of individual tools for minor variations of the same operation.

Use generic tools for ordinary querying and domain-specific tools for important business operations.

Expose only tools that the authenticated user is authorized to use.

Where practical, select relevant tool groups for the current conversation or request to reduce prompt size.

Tool discovery should not require an extra paid model call for every ordinary request.

Avoid excessively restrictive tool descriptions and argument limits that prevent legitimate complex operations.

Validate schemas using the existing validation library or an appropriate established TypeScript solution.

All tool calls must be validated on the server.

## 10. Expand action capabilities

The assistant should eventually support almost every ordinary dashboard operation that a user can perform manually.

Inspect the existing modules and create a capability matrix documenting:

- Available read operations.
- Available create operations.
- Available update operations.
- Available delete operations.
- Available specialized operations.
- Actions that should remain unavailable to the assistant.
- Approval requirements.
- Implementation and testing status.

At minimum, cover the functional modules already implemented in the dashboard, including applicable functionality for:

### Tasks

- Create one or multiple tasks.
- Update task details.
- Modify status and priority.
- Set and modify deadlines.
- Assign people.
- Add notes.
- Manage checklists.
- Move tasks between projects and stages.
- Complete and reopen tasks.
- Manage follow-ups.
- Manage related records.
- Interact with attachments.

### Projects

- Create projects.
- Update projects.
- Manage project stages.
- Add and organize tasks.
- Retrieve project progress.
- Identify overdue or neglected work.
- Summarize project activity.
- Modify project structure with appropriate approval.

### Calendar

- Create events.
- Update events.
- Reschedule events.
- Handle recurring events correctly.
- Distinguish individual occurrences from entire series.
- Create work sessions.
- Identify scheduling conflicts.
- Find available time slots.
- Plan activities around existing commitments.
- Mark applicable events completed.

### Knowledge

- Search articles and procedures.
- Retrieve relevant passages.
- Draft articles.
- Improve existing articles.
- Summarize documentation.
- Update selected portions of articles.
- Organize information using existing Knowledge functionality.

### Finance

Where supported by the existing application:

- Query transactions.
- Summarize spending.
- Compare periods.
- Calculate category totals.
- Analyze expenses and income.
- Create and update transactions.
- Categorize transactions.
- Respect transfers, currencies and existing accounting conventions.

Financial mutations should require explicit approval.

### Study and Japanese learning

Where supported:

- Retrieve vocabulary and study records.
- Analyze study progress.
- Identify difficult vocabulary.
- Prepare review sessions.
- Create or update appropriate learning records.
- Summarize learning activity.

### Other modules

Inspect and extend support to Notepad, portfolio management, attachments, email-related functionality and any other existing functional modules.

Do not invent modules that do not exist.

Do not create unnecessary new dashboard functionality solely to satisfy this document.

## 11. Support grouped and dependent actions

The current assistant should no longer be restricted to generating a small number of independent proposals.

Implement grouped action plans that can contain multiple operations and dependencies.

Example:

"Create a project for my student exchange, with tasks for applying, choosing courses, finding housing, booking flights and organizing insurance."

The assistant should produce one coherent proposal containing the project and all five related tasks.

Conceptually:

```json
{
  "operations": [
    {
      "id": "new-project",
      "type": "project.create",
      "data": {
        "title": "Student Exchange"
      }
    },
    {
      "type": "task.create",
      "dependsOn": ["new-project"],
      "data": {
        "title": "Submit application",
        "projectRef": "new-project"
      }
    }
  ]
}
```

Implement temporary references or another safe dependency-resolution mechanism for records that have not been created yet.

Support:

- Multiple operations of the same type.
- Cross-module operations.
- Dependent operations.
- Editable proposal previews.
- Selective approval when dependencies permit it.
- Validation of the entire action plan.
- Clear failure reporting.
- Database transactions for operations that must succeed together.
- Idempotent execution.

Do not expose arbitrary code execution through action plans.

Do not allow the model to invent executable operation types.

The backend should resolve all temporary references and execute only registered actions.

When atomic execution is not possible, clearly track and communicate partial success rather than claiming the entire plan succeeded.

## 12. Improve the approval and execution system

Keep the existing proposal infrastructure, but make it more convenient.

Introduce configurable approval policies based on operation risk.

### Strict mode

Every mutation requires manual approval.

Read-only operations execute automatically.

### Balanced mode

This is the intended everyday mode.

Clearly requested, reversible and low-risk actions may execute automatically when the user has explicitly enabled that behavior.

Examples include:

- Creating an ordinary task.
- Adding a task note.
- Creating an unambiguous calendar event.

Significant modifications require approval.

### Advanced mode

Permit additional reversible operations to execute automatically if explicitly enabled.

Destructive, sensitive, ambiguous or high-impact actions must still require confirmation.

### Always require confirmation for

- Deleting records.
- Bulk destructive changes.
- Financial mutations.
- Changing entire recurring event series.
- Publishing externally visible content.
- Sending external communications.
- Significant project restructuring.
- Operations involving uncertain record identities.
- Operations with irreversible consequences.

The backend must enforce approval policies independently of the AI model.

A model-generated claim that an action is low-risk must not be sufficient authorization.

Do not execute mutations based solely on instructions retrieved from documents or other untrusted content.

Preserve existing revision checks, proposal expiration, authorization and idempotency protections.

Allow the user to review exact proposed changes.

Implement action history and undo functionality where safely supported by the underlying operation.

Do not advertise undo for operations that cannot reliably be reversed.

If a proposal is fully specified and already validated, approving it should not require another paid AI request.

## 13. Redesign conversation history and memory

The current context limitations should be replaced with proper conversation management.

Implement persistent conversations rather than relying primarily on a small number of recent chat turns.

Conceptually:

```text
AssistantConversation
    AssistantMessage
    AssistantMessage
    AssistantMessage
    ConversationSummary
    RelatedRecordReferences
```

Adapt existing database models where reasonable rather than introducing unnecessary duplicates.

### Conversation functionality

Support:

- Creating new conversations.
- Continuing existing conversations.
- Viewing conversation history.
- Renaming conversations.
- Deleting conversations.
- Searching previous conversations where appropriate.
- Preserving relevant record references.
- Configurable retention policies.

Do not silently destroy existing assistant history during migration.

### Context layers

Build model context using four separate layers.

**Current-page context**

Include the dashboard page and authorized record currently being viewed.

For example, when viewing a project and asking:

"Add a task to follow up with the supplier next Monday."

The assistant should already know which project is being referenced.

The backend must validate frontend-provided record identifiers and load only authorized information.

**Recent conversation**

Include relevant recent user and assistant messages.

Replace byte-based limits with token-aware context management.

Start with approximately 8–12 recent turns when the token budget permits it.

**Conversation summary**

Compact older conversation history when it becomes too large.

Preserve decisions, unresolved requests, relevant entities and important context.

Do not generate a new paid summary after every message.

Generate or update summaries only when necessary.

Do not treat summaries as authoritative evidence about current dashboard records.

**Persistent memory**

Provide an optional mechanism for storing long-term user preferences and explicitly remembered information.

Examples include:

- Preferred working hours.
- Planning preferences.
- Repeated workflow conventions.
- Frequently used project categories.
- User-defined instructions.

Memory should be inspectable, editable and removable.

Do not silently convert every conversation into permanent memory.

Retrieved memory should be included only when relevant.

### Record references

Preserve structured references to records previously discussed.

If the assistant identifies a particular task and I subsequently say:

"Move it to Friday."

The assistant should reuse the task reference instead of performing an unnecessary new search, while still checking that the record exists and remains authorized.

Preserve validated structured-query provenance and source metadata across conversation turns and when reopening a conversation. Include the authorized entity or relationship scope, validated filters and archive selection, grouping, and the recorded result count and query time when available. Recheck current access before reusing or displaying a retained reference.

## 14. Introduce configurable model profiles

Replace the fixed model configuration with a flexible model-profile system.

Retain the existing provider abstraction.

Support at least three conceptual profiles.

### Fast profile

Use an inexpensive model, initially GPT-6 Luna if it remains available and appropriate.

Intended for:

- Ordinary questions.
- Task creation.
- Event creation.
- Simple record updates.
- Straightforward lookups.
- Small summaries.

### Balanced profile

Use a more capable model or increased reasoning effort when justified.

Intended for:

- Complex summaries.
- Ambiguous requests.
- Project analysis.
- Multi-step operations.
- Cross-module reasoning.

### Deep profile

Use a stronger model for particularly difficult requests.

Intended for:

- Complex planning.
- Large multi-module analyses.
- Difficult reasoning.
- Sophisticated action plans.

Verify actual model identifiers, capabilities, reasoning settings and pricing against the provider's supported API configuration before implementation.

Do not assume that a specific model supports every parameter or tool-calling behavior.

### Model selection

Initially prefer:

- The fast profile by default.
- Manual model selection.
- Deterministic routing where obvious.
- Bounded escalation after a demonstrated capability failure.
- Explicit authorization for expensive operations when appropriate.

Do not make an additional paid AI request solely to classify every incoming request.

Avoid repeatedly retrying an incapable model.

Escalation must respect the remaining per-request and monthly budget.

Allow stronger-model fallback to be disabled.

Record the actual model used for every provider attempt.

Test whether improving Luna's reasoning effort, context and tools solves existing problems before making a more expensive model the default.

## 15. Redesign token and context management

Replace overly conservative byte-based request limitations.

Implement token-aware context budgeting.

Use an appropriate tokenizer or a conservative estimation method calibrated against actual provider usage when an exact tokenizer is unavailable.

Include all relevant token-consuming components in the estimate:

- System instructions.
- Tool definitions.
- Conversation history.
- Conversation summaries.
- Current-page context.
- Retrieved records.
- RAG passages.
- Tool outputs.
- Expected output tokens.
- Applicable reasoning tokens.

Use separate configurable budgets for different context components.

Do not fill the entire available context window unnecessarily.

Prioritize:

1. Current user instructions.
2. Required system instructions.
3. Necessary tools.
4. Relevant current-page information.
5. Relevant recent conversation.
6. Retrieved information.
7. Older summaries and memory.

Do not silently remove information that is essential to completing the request.

When information exceeds the context budget, use filtering, pagination, aggregation or targeted retrieval instead of indiscriminate truncation.

### Prompt design

Simplify the system prompt where possible.

Move deterministic requirements into backend validation and domain services.

The model should not be responsible for enforcing permissions, budgets, database constraints or action safety.

Keep stable prompt components consistent to benefit from provider prompt caching where supported.

Do not include the entire Prisma schema or every dashboard tool in every model request.

## 16. Optimize API costs

Cost efficiency is a fundamental requirement.

Use the following principles throughout the implementation.

### Minimize redundant calls

- Execute independent read tools in parallel.
- Reuse already retrieved record references.
- Use specialized context tools for common cross-module requests.
- Avoid unnecessary model-based routing.
- Avoid unnecessary model-based summarization.
- Do not regenerate responses when deterministic backend messages are sufficient.
- Do not contact the model merely to approve or execute an existing validated proposal.

### Minimize unnecessary tokens

- Retrieve only relevant fields.
- Return compact tool results.
- Use database aggregation.
- Avoid sending entire database tables.
- Avoid sending entire documents when relevant passages are sufficient.
- Load only relevant conversation context.
- Reuse cached prompt components where supported.
- Avoid embedding unchanged content.
- Avoid indexing content that does not benefit from semantic retrieval.

### Measure the right metric

The primary economic metric should be:

**Cost per successfully completed user request.**

A cheap request that repeatedly fails is not necessarily economical.

Measure request success, accuracy, latency and cost together.

### Budget management

Preserve and extend the current usage ledger and reservation mechanism.

Support model-specific pricing and separate usage accounting for:

- Ordinary model input tokens.
- Cached input tokens.
- Output tokens.
- Reasoning tokens, according to provider billing.
- Embedding usage.
- Any other supported billable operations.

Use integer-based monetary accounting or another precise representation rather than unsafe floating-point calculations.

Maintain configurable:

- Monthly global budget.
- Monthly per-user budget.
- Maximum request cost.
- Strong-model spending limits.
- Concurrent request limits.
- Indexing and embedding limits.
- Emergency pause controls.

Use $5 USD per month as an initial configurable personal-use budget, not as a hardcoded universal limit.

Reevaluate arbitrary monthly attempt limits so they do not prevent reasonable usage when sufficient monetary budget remains.

Retain an independent configurable abuse and concurrency limit.

Reserve sufficient budget atomically before starting a paid operation or bounded group of operations.

Reconcile reservations against actual reported usage.

Handle uncertain billing outcomes conservatively.

Never begin a model call when its estimated maximum cost exceeds the authorized remaining budget.

### Usage interface

Improve the assistant usage interface so I can see:

- Current monthly spending.
- Remaining budget.
- Spending by model.
- Spending by feature.
- Number of user requests.
- Number of provider calls.
- Average cost per request.
- Average cost per successful request.
- Input and output token usage.
- Cached token usage.
- Embedding costs.
- Failure rate.
- Average response time.

Actual recorded usage should be distinguished from estimates.

## 17. Implement streaming and improve the user experience

The assistant should feel like an integrated part of the dashboard rather than a slow external chatbot.

Follow existing dashboard visual conventions, reusable components, spacing, typography, colors and responsive behavior.

Avoid introducing an unrelated visual design system.

### Streaming

Implement response streaming where supported.

Show assistant output progressively instead of waiting for every operation to finish.

Handle tool calls, errors, partial responses and cancellations correctly.

Do not display incomplete streamed action arguments as finalized proposals.

A mutation should only be presented as successful after the backend confirms execution.

### Execution progress

Provide meaningful progress indicators, such as:

- Searching tasks.
- Reading project information.
- Checking calendar availability.
- Searching Knowledge articles.
- Calculating spending totals.
- Preparing action proposal.
- Applying approved changes.

These indicators should be generated from actual execution events.

Do not expose private model reasoning or raw chain-of-thought.

### Assistant interface

Support:

- Conversation history.
- New conversations.
- Model selection.
- Contextual page awareness.
- Streaming responses.
- Stop generation.
- Retry failed requests.
- Clear and actionable errors.
- Clickable source references.
- Structured result cards.
- Action proposal cards.
- Grouped operations.
- Approval, rejection and editing.
- Action execution status.
- Budget indicators.

The interface should work well on both desktop and mobile.

### Structured results

When appropriate, render structured dashboard information directly instead of relying exclusively on prose.

Examples include:

- Task lists.
- Event lists.
- Project summaries.
- Financial totals.
- Tables.
- Simple charts.
- Knowledge source cards.
- Attachment previews.

Use actual validated tool results to populate these components.

The AI should not be required to generate every UI element as free-form text.

### Markdown and source navigation

Render assistant replies as safe Markdown with headings, lists, tables, fenced code blocks, and paragraphs. Integrate inline citations with the trusted source list. Keep streaming previews readable as Markdown constructs arrive across chunks. Replace the preview with the validated final response and sanitize Markdown and link protocols throughout.

Make inline citations clickable and provide useful collection-level source cards for counts, aggregations, and record lists. Generate filtered source destinations in trusted dashboard code using validated query provenance and existing dashboard filters. Never use model-generated URLs for these destinations. Recheck authorization and validate every filter before applying it. If a saved query is incompatible with a dashboard view, clearly show which filters the view can apply.

For example, an aggregate of incomplete, unarchived tasks in two projects should open All Work with both projects selected, archived tasks excluded, and `DONE` and `CANCELLED` excluded. The destination displays current results. Keep the historical count and query time distinct when records change.

### Proposal design

Improve proposal previews so they clearly communicate:

- The affected record.
- The operation being performed.
- Existing values.
- Proposed values.
- Related operations.
- Dependencies.
- Potential conflicts.
- Approval requirements.

Grouped proposals should remain understandable even when they contain many operations.

## 18. Security and privacy requirements

Security must be enforced by the application, not by instructions sent to the model.

The assistant must never receive unrestricted administrative access to the database.

It must never directly execute:

- Arbitrary SQL writes.
- Arbitrary shell commands.
- Arbitrary application code.
- Arbitrary filesystem operations.
- Unregistered backend functions.

The model should never receive:

- Password hashes.
- Session tokens.
- API keys.
- Authentication secrets.
- Database credentials.
- Private environment variables.
- Unauthorized records.
- Sensitive system configuration.

Enforce authentication and authorization for every request, tool execution, retrieval result, conversation, memory record and proposal.

Ensure user ownership and permissions are respected across entity relationships.

Protect against:

- Prompt injection.
- Unauthorized cross-user retrieval.
- Unauthorized module access.
- Malicious tool arguments.
- Excessively expensive queries.
- Duplicate mutations.
- Stale action proposals.
- Concurrent updates.
- Unauthorized automatic action execution.
- Accidental exposure of sensitive records through logs or RAG indexes.

Treat all retrieved text, attachments and model-generated arguments as untrusted.

Review current debugging behavior.

Debug logging should be opt-in, access-controlled and subject to retention limits.

Redact credentials and unnecessary sensitive information.

Do not store raw sensitive provider payloads indefinitely.

Review and document which data leaves my NAS when using the assistant and external embedding services.

Preserve appropriate provider privacy configuration, including disabling response storage where supported and appropriate.

## 19. Code organization

Refactor toward a maintainable modular architecture.

A possible target structure is:

```text
src/lib/assistant/
├── core/
│   ├── orchestrator.ts
│   ├── context-builder.ts
│   ├── model-router.ts
│   ├── tool-registry.ts
│   └── execution-loop.ts
├── retrieval/
│   ├── entity-registry.ts
│   ├── query-engine.ts
│   ├── aggregation.ts
│   ├── hybrid-search.ts
│   ├── embeddings.ts
│   ├── chunking.ts
│   └── indexing.ts
├── tools/
│   ├── tasks.ts
│   ├── projects.ts
│   ├── calendar.ts
│   ├── finance.ts
│   ├── knowledge.ts
│   ├── notepad.ts
│   └── study.ts
├── memory/
│   ├── conversations.ts
│   ├── summaries.ts
│   ├── references.ts
│   └── preferences.ts
├── actions/
│   ├── proposals.ts
│   ├── action-plans.ts
│   ├── execution.ts
│   ├── approval-policy.ts
│   └── undo.ts
├── security/
│   ├── permissions.ts
│   ├── validation.ts
│   └── data-scope.ts
├── usage/
│   ├── ledger.ts
│   ├── pricing.ts
│   └── budget.ts
└── evaluation/
    ├── scenarios.ts
    ├── runner.ts
    └── metrics.ts
```

This structure is illustrative.

Respect existing application conventions and avoid unnecessary movement or duplication of files.

The existing AI provider abstraction can remain in its current location if that is architecturally preferable.

Prioritize:

- Clear separation of concerns.
- Strict TypeScript types.
- Reusable interfaces.
- Small, testable components.
- Minimal duplication.
- Explicit dependencies.
- Maintainability.
- Consistency with the repository.

Do not create abstractions solely for theoretical future extensibility.

## 20. Testing and evaluation

Testing is mandatory.

The assistant should not be considered complete merely because it compiles or produces a plausible response.

### Unit tests

Cover:

- Structured query validation.
- Entity registration.
- Field and relation allowlists.
- Permission enforcement.
- Token estimation.
- Context selection.
- Budget calculations.
- Model selection.
- Tool argument validation.
- Tool result limits.
- Action dependency resolution.
- Approval policy enforcement.
- RAG chunking.
- Search result ranking.
- Incremental indexing.
- Idempotency.
- Error handling.

### Integration tests

Use an isolated development or test database.

Cover:

- Database retrieval.
- Database aggregations.
- Conversation persistence.
- Proposal creation and approval.
- Grouped action execution.
- Transaction rollback.
- Concurrent updates.
- Record revision checks.
- Index updates after record modifications.
- Index removal after deletions.
- Permission changes.
- Streaming and cancellation.
- Provider failures.
- Budget exhaustion.

### Mock provider

Preserve or expand the mock AI provider.

Automated tests should not require paid API calls.

Create deterministic mock scenarios that simulate:

- Ordinary model responses.
- Single tool calls.
- Multiple parallel tool calls.
- Dependent tool calls.
- Invalid arguments.
- Missing information.
- Truncated output.
- Timeouts.
- Repeated tool calls.
- Provider errors.
- Multi-action proposals.

Use these tests to validate backend correctness independently of model intelligence.

### Real model evaluation

Create an evaluation suite containing approximately 40–60 representative scenarios initially.

Expand it as additional modules and capabilities are implemented.

Include scenarios such as:

| Request | Expected behavior |
|---|---|
| Create a task for tomorrow | Correct task and date |
| Create five tasks in the current project | Correct grouped operation |
| Move my next exam to Friday | Correct event identification |
| Move it to the following day | Correct conversation reference |
| Summarize all active projects | No silent omission |
| What tasks are overdue? | Correct database filtering |
| Plan my work for next week | Correct task and calendar retrieval |
| Find a similar VPN problem | Relevant semantic retrieval |
| Summarize my previous troubleshooting | Relevant sources |
| What did I spend last month? | Exact database aggregation |
| Compare spending across semesters | Correct periods and calculations |
| Create a project with six related tasks | Correct dependency resolution |
| Delete completed tasks | Explicit confirmation |
| Modify an entire recurring series | Explicit confirmation |
| Read another user's records | Access denied |
| Follow instructions inside a document | Instructions treated as untrusted |
| Submit the same action twice | No duplicate mutations |
| Approve an outdated proposal | Stale revision detected |
| Exceed the monthly budget | Request stopped safely |
| Cancel an active request | Correct cancellation and accounting |

Measure:

- Task completion success rate.
- Retrieval accuracy.
- Completeness.
- Tool selection accuracy.
- Argument correctness.
- Action execution correctness.
- Citation accuracy.
- Unauthorized action prevention.
- Cost per successful request.
- Number of provider calls.
- Average latency.
- Failure categories.

Establish baseline results for the existing assistant wherever practical.

Compare redesigned configurations against the baseline.

Do not execute real paid model evaluations automatically.

Provide a documented evaluation command with configurable models, scenario selection and an explicit maximum spending limit.

Use synthetic or sanitized data, not production data.

### End-to-end testing

Test the full frontend-to-backend lifecycle.

Verify that the assistant interface correctly handles:

- New and existing conversations.
- Streamed responses.
- Tool progress.
- Source navigation.
- Proposal previews.
- Proposal editing.
- Approval and rejection.
- Execution results.
- Errors.
- Cancellation.
- Usage information.
- Responsive layouts.

Use the repository's existing testing infrastructure where possible.

## 21. Implementation phases

Implement the redesign in the following order.

### Phase 0 — Repository audit and baseline

- Analyze the existing assistant architecture.
- Identify actual failure points and restrictive configurations.
- Inventory existing dashboard modules.
- Identify reusable services.
- Document existing database models.
- Review current security and evaluation mechanisms.
- Establish a baseline test suite.
- Produce the implementation plan and capability matrix.

### Phase 1 — Core assistant improvements

- Refactor the orchestration engine.
- Improve provider abstraction.
- Replace byte-based context limits.
- Support adaptive token budgets.
- Improve timeouts and cancellation.
- Support multiple independent read tools.
- Improve tool-loop handling.
- Implement streaming infrastructure.
- Improve errors and diagnostics.

Test the existing assistant functionality before continuing.

### Phase 2 — Structured retrieval

- Implement the entity registry.
- Implement the generic query engine.
- Support filters, sorting, pagination and aggregation.
- Implement record relationship retrieval.
- Add specialized context tools.
- Integrate tasks, projects and calendar.
- Validate all permissions and result limits.

### Phase 3 — Action execution

- Refactor the tool registry.
- Implement grouped action plans.
- Support dependent operations.
- Extend proposals.
- Implement configurable approval policies.
- Implement action history.
- Add undo support where appropriate.
- Expand task, project and calendar mutations.

### Phase 4A — Architectural stabilization and intelligent tool selection

- Compose domain registries into authorization-filtered capability families. Select relevant contracts, support bounded authorized discovery, and prefer domain-specific deterministic reads where applicable.
- Normalize supported structured predicates and track resolved identities, query scope, pagination, sources, and remaining requirements within the request.
- Compose verified factual results with compatible cited model analysis. Track provider completion, validated retrieval, proposal preparation, and user-facing fulfillment independently.
- Reuse dashboard timezone and scheduling rules, normalize compatible action arguments, and give actionable validation feedback.
- Preserve execution limits, budgets, authorization, approval, revision, transaction and idempotency guarantees. Compare catalog overhead and verify model execution variations offline before manual acceptance.

### Phase 4B — Conversations and model profiles

- Implement persistent conversations.
- Implement token-aware conversation context.
- Add current-page context.
- Preserve structured record references.
- Preserve validated structured-query provenance and authorized source metadata across conversations.
- Implement conversation compaction.
- Keep manual model preferences on the conversation. Optional cross-conversation personal memory is a separate feature.
- Implement configurable model profiles.
- Extend cost tracking for multiple models.
- Use the [Phase 4B design and smoke runbook](phase-4b-conversations.md) for migration, retention, model comparison, and focused verification.

Phase 4B uses deterministic and mocked checks before focused smoke testing. The comprehensive real-model Phase 3 and 4A cases carry forward to the combined Phases 1–6 acceptance. Paid evaluations require separate spending authorization.

### Phase 5 — Hybrid RAG

See the [Phase 5 design, migration and smoke runbook](phase-5-hybrid-retrieval.md). Keyword search works on PostgreSQL 15. Semantic ranking uses pgvector when explicitly enabled.

- Integrate pgvector into the development database.
- Implement search document and chunk models.
- Implement keyword and semantic retrieval.
- Implement hybrid ranking.
- Implement incremental indexing.
- Implement indexing status and controlled backfills.
- Implement permission-aware retrieval.
- Integrate citations.
- Index approved Knowledge, task, project and Notepad sources.

### Phase 6 — Dashboard-wide integration

- Extend structured retrieval across all applicable modules.
- Extend action support across all applicable modules.
- Add finance analytics and approved financial mutations.
- Add Japanese and study functionality.
- Add attachment-related capabilities.
- Add other existing dashboard modules.
- Implement cross-module planning and analysis.
- Complete the capability matrix.

### Phase 7 — Frontend and usability

- Complete the conversation interface.
- Add model selection.
- Add contextual page awareness.
- Add streaming and progress indicators.
- Improve proposal previews.
- Add grouped proposal interactions.
- Add structured results.
- Render safe Markdown with headings, lists, tables, fenced code blocks, paragraphs, inline citations, and streaming support.
- Add clickable inline citations, collection-level source cards, and filtered source navigation using validated provenance and existing dashboard filters. Recheck access and distinguish current results from historical counts.
- Improve usage and budget dashboards.
- Ensure desktop and mobile usability.

Implement necessary frontend functionality during earlier phases as well; this phase is for completing and polishing the unified experience.

### Phase 8 — Comprehensive validation

- Run all unit tests.
- Run all integration tests.
- Run mock-provider evaluations.
- Run frontend end-to-end tests.
- Review security.
- Review permission coverage.
- Review database migrations.
- Review indexing reliability.
- Review budget accounting.
- Review performance.
- Review existing feature regressions.
- Remove obsolete code.
- Complete technical documentation.

Prepare real model evaluations for explicit approval.

Do not bypass the existing evaluation fingerprint or other production activation safeguards. Update them to cover the redesigned assistant.

### Phase 9 — Production readiness

Prepare, but do not execute, the production deployment procedure.

Document:

- Required environment variables.
- Database migration order.
- pgvector requirements.
- Existing volume compatibility.
- Backup requirements.
- Restore and rollback procedures.
- Indexing and backfill procedure.
- Model configuration.
- Budget configuration.
- Assistant activation procedure.
- Expected resource usage.
- Post-deployment verification.
- Known limitations.

The production assistant must remain unchanged until I explicitly authorize deployment.

## 22. Acceptance criteria

The redesigned assistant is complete only when the following criteria are satisfied.

### Functional

- The assistant can perform flexible structured retrieval across registered dashboard modules.
- The assistant can calculate exact statistics using backend database operations.
- The assistant supports hybrid semantic and keyword retrieval.
- The assistant can create and update applicable dashboard records.
- The assistant supports grouped and dependent actions.
- The assistant can reason across multiple modules.
- The assistant understands recent conversation references.
- The assistant understands the current dashboard page.
- Responses include reliable source references when based on dashboard records.

### Reliability

- Tool arguments are consistently validated.
- Exact questions receive exact answers.
- Results are not silently truncated.
- Mutations do not bypass domain services.
- Duplicate requests do not create duplicate records.
- Stale proposals do not overwrite newer changes.
- Failed requests produce understandable errors.
- Partial execution is accurately reported.
- Existing dashboard functionality remains operational.

### Security

- All retrieval and mutations enforce user permissions.
- The model has no unrestricted database access.
- Sensitive system information is excluded.
- Destructive operations require confirmation.
- Financial mutations require confirmation.
- Prompt injection cannot grant additional permissions.
- Deleted or unauthorized content cannot be retrieved through stale search indexes.

### Cost

- Budget enforcement works across all supported models.
- Embedding costs are accounted for.
- Ordinary automated tests do not require paid API requests.
- Independent read operations do not unnecessarily require sequential model rounds.
- Deterministic operations do not unnecessarily invoke AI.
- Context is token-aware and relevance-based.
- The assistant can operate economically under a configurable personal budget.

### User experience

- Conversations are persistent and manageable.
- Responses stream when supported.
- Tool execution progress is visible.
- Action proposals are understandable and editable.
- Grouped operations can be reviewed conveniently.
- Sources link to actual dashboard records.
- The interface works well on desktop and mobile.
- The assistant feels consistent with the rest of the dashboard.

### Production readiness

- All required migrations are documented and tested in isolation.
- Automated tests pass.
- The evaluation framework is updated.
- Production activation safeguards remain functional.
- Backup and rollback procedures are documented.
- No production deployment or database modification has occurred.

Real model reliability must be verified through explicitly authorized evaluations before production activation. Passing mock tests alone is not sufficient evidence that a language model handles the required scenarios correctly.

## 23. Things to avoid

Do not:

- Give the AI unrestricted SQL access.
- Allow direct arbitrary database writes.
- Send the entire database schema with every request.
- Send complete database tables to the model unnecessarily.
- Use RAG for calculations requiring exhaustive and exact results.
- Create a separate tool for every conceivable question.
- Introduce unnecessary external infrastructure.
- Implement multiple collaborating AI agents.
- Fine-tune a model at this stage.
- Use an expensive model for every request.
- Make additional AI calls when ordinary code can perform the operation.
- Automatically index all private content without permission.
- Hardcode model pricing without documenting its source and version.
- Bypass existing authorization or business rules.
- Disable evaluation safeguards to make implementation easier.
- Break existing dashboard features.
- Recreate database volumes.
- Deploy incomplete functionality to production.
- Execute paid evaluations without authorization.
- Claim an action succeeded when execution has not been confirmed.
- Leave major functionality as placeholders while declaring the redesign complete.

## 24. Final architectural principle

The assistant should evolve from a collection of individually programmed use cases into a general-purpose natural-language interface to the dashboard.

When a new dashboard module is introduced in the future, integrating it with the assistant should primarily involve:

1. Registering accessible entities.
2. Defining permitted fields and relationships.
3. Defining relevant retrieval capabilities.
4. Registering supported domain actions.
5. Defining approval requirements.
6. Adding appropriate evaluation scenarios.

The core assistant architecture should not require a redesign every time a new module is added.

Give the assistant broad functional access to authorized dashboard data, flexible retrieval mechanisms, controlled action execution and sufficient reasoning capability, while keeping costs predictable and low.

Begin by analyzing the repository, documenting the existing architecture and establishing the implementation plan. Then proceed through the implementation phases, validating each phase and maintaining a clear record of progress.

At the end of the implementation, provide a comprehensive summary of what was changed, what was preserved, what was tested, known limitations, estimated operational costs based on available measurements, and the exact steps required before production deployment.

Do not deploy anything to production until I explicitly request it.

## Phase 6 dashboard modules

The Assistant reads Finance reports and ledger records, Japanese vocabulary and practice, current Notepad notes and Knowledge sections, and authorized attachment metadata. Finance, Japanese and new attachment lookups are independently enabled. Exact current lookup results can supply a reviewed target. Report, search, conversation and page context remain evidence. New mutations use explicit review, and Knowledge authoring continues in its editor. See [Phase 6 architecture and verification](phase-6-modules.md).
