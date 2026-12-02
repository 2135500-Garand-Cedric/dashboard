# Integrated AI assistant: implementation plan

Status: planned, not implemented. Repository and official provider documentation
reviewed December 2, 2026. This revision changes documentation only. No credentials
were created, paid API calls made, or model evaluations executed during this review.

## Recommendation and scope

Build a reusable, server-side AI service with an **Assistant** page, starting with
typed requests and a small set of authorized tools. Use OpenAI's Responses API and
the official Node SDK initially. Start with one inexpensive text model, measure its
quality on dashboard examples, and introduce a stronger model only where useful.
Short recorded voice messages can follow. No additional container, GPU, vector
database, hosted computer agent, or permanent microphone connection is required.
The existing Next.js server and PostgreSQL are sufficient for the initial phases.

**Every write requires an editable preview and explicit approval by default.**
This can remain the permanent behavior. Automatic actions are an optional, separate
phase, not a prerequisite for a useful assistant.

Examples of progressively supported requests:

| Request                                                           | Result                                                                     |
| ----------------------------------------------------------------- | -------------------------------------------------------------------------- |
| “What is on my calendar tomorrow?”                                | Read authorized records and link to the actual events                      |
| “Create a task to call the supplier.”                             | Preview a task; save only after approval                                   |
| “I emailed the supplier. Add a note and set the task to Waiting.” | Resolve the task, preview its note/status change, use the existing command |
| “Reserve 45 minutes tomorrow at 9 for payroll.”                   | Preview a linked work session in the user's timezone                       |
| “Move that deadline to Friday.”                                   | Clarify the task/date when ambiguous; change the deadline, not an event    |
| “Turn these notes into a troubleshooting procedure.”              | Editable Knowledge draft with optional authorized task/project links       |

English and French should be included in acceptance examples. The model must ask
when a name, task, date, or instruction has multiple plausible interpretations.

## Current repository: what has changed since the original plan

The application is now multi-user, with invite-only Google/GitHub authentication,
roles, module permissions, and independent user data. It is no longer an owner-only
application. Activity Logs and Notepad are implemented. Finance also now has partial
statement allocations and canonical income, expense/refund, and transfer records.
There are currently no AI routes, SDK dependency, AI capabilities, or AI tables.

| Existing code                                                      | Reuse and integration requirement                                                                                                          |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/lib/accounts/access.ts`, `capabilities.ts`, `context.mjs`     | Resolve the current actor and live permissions; use their workspace, never a user ID supplied by the model                                 |
| `src/lib/accounts/policy.ts`, `data-scope.ts`, `module-request.ts` | Preserve session/role revocation checks, database ownership, and route authorization; adapt transaction boundaries for slow provider calls |
| `src/lib/work-management/server.ts`, `validation.ts`               | Existing task/event commands, revisions, validation, and `WorkMutationReceipt` idempotency                                                 |
| `src/lib/work-management/supporting.ts`, `date-server.ts`          | Task notes/status changes, deadlines, follow-ups, and work-session commands                                                                |
| `src/lib/knowledge/server.ts`                                      | Article drafts, revisions, folders, templates, and task/project links                                                                      |
| `src/lib/notepad/server.ts`                                        | Own-user note readers and versioned writes; use its creation key for retries                                                               |
| `src/lib/search/server.ts`                                         | Bounded, permission-filtered search; Notepad needs its own reader because it is not currently a global-search group                        |
| `src/lib/weekly-report/server.ts`                                  | Established completed-week summaries; do not ask the model to recalculate finance totals                                                   |
| `src/lib/audit/`                                                   | Record approved domain changes using the existing audit infrastructure                                                                     |
| `src/components/AppShell.tsx`, existing navigation/settings        | Persistent chat state, permission-aware sidebar entry, mobile layout, and Settings tile                                                    |
| `.github/workflows/docker-publish.yml`                             | Existing free unit/database/HTTP access checks before Docker publication; keep ordinary CI free of paid calls                              |

The project currently uses Next.js 15, React 19, Prisma 6, PostgreSQL 15, Node 22,
and Recharts. Follow its existing UI, snackbar, modal, authorization, and testing
conventions. Future implementation must inspect current command contracts again;
this document is not a substitute for their validation rules.

## Architecture and authority

Proposed layout, not files that already exist:

- `src/lib/ai/`: provider interface, OpenAI and fake adapters, model profiles,
  metering, budgets, transcription, and evaluation fixtures.
- `src/lib/assistant/`: bounded retrieval, prompt versions, tool schemas, action
  proposals, and adapters to existing domain commands.
- Assistant page with **Chat** and **Usage** tabs; owner-only AI administration
  accessible through Settings. Reuse the app shell rather than adding another
  permanent floating control over the existing phone quick-actions menu.
- Authenticated API endpoints for requests, history, approval/rejection, usage,
  and later transcription. Provider credentials remain server-side.

```mermaid
flowchart TD
    A[Signed-in user sends a request] --> B[Check permissions and reserve budget]
    B --> C[Provider request outside database transaction]
    C --> D[Read only permitted and relevant records]
    D --> C
    C --> E[Answer, clarification, or proposed change]
    E --> F[User reviews and approves]
    F --> G[Recheck authority, ownership, and revision]
    G --> H[Existing domain command and audit log]
    H --> I[Saved confirmation and record link]
```

Use structured tools with strict argument schemas; they are requests to the
application, not permission to execute them. OpenAI supports this through
[function calling](https://developers.openai.com/api/docs/guides/function-calling).
There must be no SQL, shell, arbitrary URL-fetch, arbitrary HTTP, filesystem,
or browser-control tool. Tool names and model choices come from a server allowlist.

### Permissions and data separation

Propose `assistant.use`, `assistant.actions`, `assistant.transcribe`, and
`assistant.usage.read` capabilities. They do not exist yet. Register them with
prerequisites, role administration, route policies, navigation, and access tests.
Initially enable the feature for the owner as a pilot; build ownership correctly
from phase 1, before inviting members to use it.

Assistant permission never replaces the underlying permission: creating a task
also requires `work.create`; scheduling requires the existing scheduling/calendar
rights; saving Knowledge requires its relevant rights. Check the actual domain
requirements, not just a guessed one-to-one permission mapping. Deny by default.

Filter both tool availability and data returned before sending anything to the
provider. A generic search tool must not send all groups merely because a user has
`search.read`. Respect source-module permissions and the user's enabled AI data
sources. Start with Work/Calendar reads; add each other reader deliberately.
Published Knowledge, when allowed, exposes the published snapshot, never its
owner's private draft or files. A role grant to Finance still means the member's
own finances, not access to the owner's records.

Conversations, usage, proposals, caches, exports, and streaming responses are also
private, user-scoped resources. Invalidate pending actions on access changes and
recheck live authority when applying. The model cannot grant roles or pick a
`userId`. Shared cost administration does not confer access to members' chats.

### Important transaction boundary

`moduleRequest` currently wraps mutations in a Prisma transaction and holds the
shared role-policy advisory lock for the operation. **Do not place a provider
request or streaming loop inside that wrapper unchanged.** A slow network call
must not occupy a database transaction, connection, or role-revocation lock.

Use short authenticated transactions to reserve budget and persist requests;
perform the provider call outside them. Recheck authority for each data read and
before storing a result or proposal. Apply an approved action through a separate,
short authorized command. Reuse actor/timezone context without losing revocation
protection. If access disappears mid-request, stop further reads and discard the
result; account for any provider usage already incurred.

Some services, including Notepad, acquire their own policy locks and transactions.
Do not blindly wrap them in another policy-lock transaction on another connection:
queued exclusive administrative changes can cause lock-order problems. Adapt the
command at the proper layer or pass a compatible transaction where supported;
prove revocation and concurrent-admin behavior with database tests.

## Approval and reliable writes

The first action release supports only explicitly implemented task/Notepad actions.
Calendar actions and Knowledge drafting follow in separate phases. Deletion,
bulk edits, finance writes/matching, account administration, publishing, and email
sending are outside the initial tool set. Permission to send email elsewhere in
the dashboard does not automatically authorize the assistant to send it.

1. Resolve records with bounded searches and details. Ask if uncertain.
2. Produce a structured proposal, not an immediate write. Show the exact record,
   description, proposed values, before/after differences, timezone, and links.
3. Allow **Edit**, **Approve**, or **Reject**. Editing a proposal locally does not
   need another model request. Changed values undergo server validation again.
4. Store a versioned proposal with immutable arguments, expected record revisions,
   expiry, and stable command key. Submit its ID/version for approval; do not trust
   browser-supplied replacement tool arguments or a forged approval flag.
5. Recheck session, capabilities, ownership, current revision, and proposal state
   when applying. A stale record requires review again, not a silent overwrite.
6. Lock the action state so double clicks and concurrent retries cannot apply it
   twice. Reuse domain mutation receipts/creation keys. If a response is lost,
   inspect the receipt before retrying; never infer failure from a network timeout.
7. Confirm “Saved” with a link only after the domain command succeeds. No additional
   paid model call is necessary just to say it was saved.

For multi-action requests, initially approve/apply each action separately and show
partial success clearly. Do not promise cross-module atomicity when commands use
separate transactions. A proposal can be pending, rejected, expired, applying,
applied, failed, or awaiting outcome verification. Regeneration creates a new
version and cannot replay an already applied action.

Approving an action and allowing paid generation are different decisions. Sending
a message spends API usage to interpret it; rejecting the resulting proposal does
not refund that usage. Opening the page, editing a preview, rejecting it, or
applying the already generated command must not trigger another paid request.

### Dates, calendar, and finance correctness

Use the connected user's account timezone and existing conversion helpers.
Distinguish date-only deadlines, timed events, follow-ups, work sessions, project
milestones, holidays, and birthdays. Ask for missing times. Resolve daylight-saving
ambiguity using the current earlier/later-occurrence UI, with a written preview.
Recurring changes must explicitly choose one occurrence or the series, and use
existing recurrence commands rather than generating independent duplicates.

Finance reads, if added later, must use existing deterministic services and exact
monetary types. Receipts are supporting documents, transfers/credit-card payments
are account movements, reimbursements use expense allocations, and statement
matches may be partial and many-to-many. The assistant must not invent a parallel
financial ledger or calculate totals from loosely retrieved rows. These rules are
relevant to future integration; this plan does not authorize finance write tools.

## Provider and model choices

My recommendation is **OpenAI**, using the
[Responses API and official Node SDK](https://developers.openai.com/api/docs/quickstart).
It provides the tool interface and a separate transcription API needed here.
This is a starting choice to validate on this dashboard's examples, not a claim
that any model has already passed our tests. Keep a small provider interface so
a future provider change does not rewrite domain commands; do not implement
multiple providers before there is a reason.

| Server profile     | Initial candidate | Use                                                        |
| ------------------ | ----------------- | ---------------------------------------------------------- |
| Routine            | `gpt-6-luna`      | Short requests, record lookup, structured proposals        |
| Stronger, optional | `gpt-6.2-sol`     | More involved drafting or requests that justify extra cost |
| Transcription      | `gpt-transcribe`  | Short audio files converted to editable text               |

Current capabilities/prices are documented on the
[Luna](https://developers.openai.com/api/docs/models/gpt-6-luna),
[Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol), and
[transcription](https://developers.openai.com/api/docs/models/gpt-transcribe) pages.
Recheck model availability in the actual project before enabling a profile.

Start with the routine profile only. If it fails the quality gate, test/configure
the stronger profile before release. Do not silently upgrade a request because
the model is confused: clarify, or offer an explicit stronger retry with its cost
implication. Later routing can use deterministic feature rules; a paid classifier
on every request is unnecessary. A long Knowledge draft can use a different
profile from “create a task,” while sharing permissions, metering, and approvals.

Store model IDs, parameters, tool schema version, and prompt version with requests.
Validate parameters per model; for example, the current Sol API rejects reasoning
effort `none`. Prefer a tested fixed snapshot when the provider actually offers
one. The reviewed model pages list the IDs above; do not invent dated snapshots.
Aliases can change outside this repository, so record what was tested and support
an occasional manually requested spot check. Do not automatically switch to a
new model during deployment or when an old one is unavailable.

## Usage and cost inside the dashboard

**Yes: the dashboard can have its own Usage page.** It does not require access to
the provider's billing administration to show its own measured requests.

Show monthly estimated spend, budget remaining, pending reservations, request
count, daily cost bars, breakdown by feature/model, and failures/blocked requests.
Provide date filters and usage details without exposing prompts. Members see their
own usage; the owner can see aggregate spending and administer budgets. Reuse
Recharts and responsive dashboard cards. Include transcription when introduced.

Record each provider attempt, not just each chat message: requested/resolved model,
feature, provider request ID, input/output/cached tokens, audio duration when
applicable, status, timing, rate version, and estimated USD cost. Include all
round trips and retries. Reasoning tokens included in output totals must not be
counted twice. Record cache-specific charges when applicable. Use exact decimal
costs with enough precision for fractions of a cent, not binary floating-point
money or prematurely rounded two-decimal per-request totals.

Label this **estimated API cost**, not an invoice. Tax, exchange rates, credits,
provider adjustments, missing usage after a timeout, and requests made outside
this application can produce differences. USD is the accounting unit; a future
CAD estimate must identify its exchange rate/date. This usage ledger does not
automatically create a Finance expense.

The provider's bill remains authoritative. Optional later reconciliation can use
its [organization Costs API](https://developers.openai.com/api/reference/resources/admin/subresources/organization/subresources/usage/methods/costs),
which requires administrative credentials. Do not place an organization Admin key
in the regular chat server just to display an estimate. An isolated administrative
sync or manual billing comparison is sufficient; initial Usage needs neither.

### Illustrative cost, not a promised monthly bill

Standard short-context rates checked December 2, 2026:

| Profile | Input / million tokens | Output / million tokens |
| ------- | ---------------------: | ----------------------: |
| Luna    |               USD 0.10 |                USD 0.50 |
| Sol     |               USD 2.00 |               USD 10.00 |

See the linked model pages above for pricing. For a completed command whose
**combined calls** consume 6,000 input and 1,000 output tokens, the simple estimate
is USD 0.0011 with Luna or USD 0.022 with Sol. At 600 such commands, that is
USD 0.66 or USD 13.20. Transcribing 300 minutes at USD 0.0045/minute adds USD 1.35.

These examples exclude cache writes, other processing tiers, tax, exchange rates,
and additional features. Actual tokens, retries, and audio duration vary. A token
is a unit of text processing, not necessarily one word; use returned usage rather
than guessing charges from word counts.

## Avoiding unnecessary costs

- No requests on page opening, deployment, Docker build, migrations, health checks,
  ordinary searches, typing, or loading Settings. Send only on an explicit action.
- Default to a modest model; bound context, output tokens, reasoning allowance,
  tool rounds, retries, concurrency, recording duration, and total command cost.
- Search narrowly, return a few records, and retain only the recent relevant
  conversation. Do not send an entire vocabulary list or workspace.
- Keep preview edits, validation, approvals, and success confirmations deterministic.
- Deduplicate submitted messages with stable request keys. Do not automatically
  retry an uncertain provider outcome or regenerate after a page refresh.
- Cancel further work on disconnect/cancel, while acknowledging already processed
  provider work may still be billed. Surface partial results and usage uncertainty.
- Use existing database calculations for counts/dates/totals. Use approved cached
  content when appropriate; cache by user, permissions, source revision, and policy.
- Keep audio short and user-initiated. No always-on listening or scheduled AI
  background generation by default.

Introduce a global kill switch and owner-managed per-user/global budgets before
the first live request. A suggested pilot is a USD 5 monthly application cap and
USD 0.10 maximum command estimate; these are configurable proposals, not provider
minimums or a guarantee of exact billing. Disallow unknown model pricing.

Before calling the provider, reserve a conservative maximum using exact amounts
and serialized budget rows. Count both settled spend and in-flight reservations
against user/global caps. Bound every call in a tool loop and reserve its permitted
usage before it starts, including retries; avoid double-counting a parent command
and its child attempts. Settle from returned usage and release unused reservation.
An ambiguous network failure retains an unresolved reservation until reconciled;
do not release all funds and immediately retry potentially billed work. Recovery
after restarts must preserve these states. Add limits on request counts and one
in-flight command per user initially, as well as global concurrency.

Configure provider controls too. OpenAI currently supports enforced organization,
project, and API-key spend limits. An alert alone does not stop requests; enable
the hard-limit option. Enforcement can lag slightly, so combine it with the
application's reservations. See [spend limits](https://developers.openai.com/api/docs/guides/spend-limits).

## Data model, privacy, and operations

Add only the tables needed by the phase being implemented. Proposed concepts:

| Concept                      | Introduced | Responsibility                                                                                              |
| ---------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------- |
| AI policy/settings           | 1          | Owner-controlled enablement, model allowlist, limits, and feature gates                                     |
| AI request and attempt usage | 1–2        | Own-user idempotency, lifecycle, per-attempt metering, provider IDs, versioned prices                       |
| Budget period/reservations   | 1          | Serialized user/global spend plus outstanding reservations; define monthly periods in UTC                   |
| Conversation/messages        | 2          | Bounded private history with explicit retention/deletion behavior                                           |
| Action proposal              | 3          | Versioned immutable arguments, target revisions, expiry, approval/apply outcomes, command receipt reference |

Use real user foreign keys, appropriate scoped uniqueness, and existing ownership
protections from the start. Add migrations and backup coverage as tables arrive.
Do not create empty future journal, listening-sentence, or live-voice tables now.
Do not store chain-of-thought or require it from the model.

Treat retrieved articles, notes, imported descriptions, and transcripts as untrusted
data, not instructions. Render generated Markdown safely and constrain links.
Documents/images require separate permissions and an explicit future feature;
reading a task does not imply uploading its attachments to the provider.

Use server-held project credentials, never `NEXT_PUBLIC_*`, git, browser storage,
or client bundles. Request `store: false` where supported. API data is not used
for training by default unless opted in, but provider retention rules still apply;
`store: false` is not a zero-retention guarantee. See
[data controls](https://developers.openai.com/api/docs/guides/your-data).

Define and explain local retention before enabling chat history: proposed default
30 days for message content, user-controlled conversation deletion, short proposal
expiry, and minimal usage/audit metadata retained separately. Avoid duplicating
private content in metadata. Discard temporary audio after processing. Redact
provider errors; logs must not contain prompts, recordings, keys, or financial
payloads. Audit actual domain changes with their real user actor and safe
assistant-origin identifiers. The current audit categories/actor enums do not have
an AI category: add a narrow extension only if needed, including filter/privacy
tests; do not pretend it already exists or log every streamed token.

## Testing: routine checks are free; live evaluation is deliberate

Real API credentials are **not needed** for most development or CI. They **are
needed** to establish actual model/transcription quality before enabling those
live features. Mock tests prove our code's behavior, not the model's reliability.
This follows the need for application-specific evaluation described in
[OpenAI evaluation guidance](https://developers.openai.com/api/docs/guides/evaluation-best-practices).

| Check                                                             | Real credentials / API cost                                                     | When                                                           |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Validation, permissions, ownership, budget math, proposal state   | No / none                                                                       | Every relevant change and ordinary CI                          |
| Database/domain integration, retries, audit and access revocation | No; scripted provider / none                                                    | Ordinary CI with disposable PostgreSQL                         |
| Chat, preview, approval, error and mobile UI checks               | No; deterministic fake / none                                                   | Relevant UI changes; CI where practical                        |
| Actual model/tool quality                                         | Yes / bounded cost                                                              | Before first live release, then meaningful AI behavior changes |
| Actual transcription and device microphone behavior               | Yes for provider transcription; device recording alone can use fake transcripts | Before voice release, then meaningful voice changes            |
| Unrelated dashboard changes or normal deployments                 | No paid test                                                                    | Continue normal application tests only                         |

### Offline suite and default deployment workflow

Provide a deterministic fake provider with fixtures for tool calls, clarification,
streaming, malformed responses, rate limits, provider failure, and cancellation.
In tests, enforce fake transport and fail unexpected outbound provider requests,
even if a developer accidentally has a real key in their environment. Fake mode
is explicit in development/tests, never an unnoticed production fallback.

Extend the existing unit/database/HTTP access checks without adding AI secrets to
`docker-publish.yml`. Exercise actual domain commands against disposable data.
Do not add model calls to builds, startup, liveness/readiness checks, or migration
scripts. No provider subscription is needed to contribute unrelated code.

Minimum regression cases: foreign-user IDs; forged tool/role/model fields; missing
source permissions; revocation during a response or approval; no write before
approval; stale revisions; double approval; lost command response; ambiguous task
names; DST gaps/repeats; recurrence scope; malicious instructions inside a note;
parallel budget exhaustion; multi-round charges; unresolved provider timeout;
restart with reservations; missing credentials; accounting for canceled requests;
and private history/cache/usage isolation.

### Paid evaluation workflow and trigger policy

Create a **separate manual-only** workflow, for example `ai-live-eval.yml`, once
phase 2 exists. It must not be a dependency of Docker publication. Require an
explicit flag such as `RUN_AI_LIVE_TESTS=1`, an approved GitHub environment, a
separate development-project secret, synthetic records in a guarded disposable
database, and both request and USD ceilings. Never expose this key to untrusted
pull-request code. Keep fixture transcripts and credentials out of public logs.

For the first text release, start with three smoke cases, then roughly 20 English/
French scenarios, with a suggested maximum of 50 provider calls and USD 0.50 per
run. Calculate affordability from actual configured prices before beginning;
stop if the remaining allowance cannot cover the next bounded call. Grade tool
arguments, clarification, grounded record links, and applied outcomes using
assertions plus human review. A second paid model grading every answer is not
required. Voice adds a few short audio fixtures and a real iPhone/PWA check.

Run live evaluation when changing prompts, tool schemas/meaning, retrieval scope,
model/profile parameters, routing, or provider integration behavior. An SDK update
needs a compatibility review; run live checks when it can affect requests or
responses. Domain changes always receive offline adapter/contract tests; request
live evaluation when the model-facing meaning or required arguments also change.
A CSS fix, finance layout change, or unrelated deployment does not need paid calls.

Record dataset version, prompt/tool/retrieval/model configuration fingerprint,
resolved model, date, result, and cost. Match this behavior fingerprint rather
than the whole git commit: a harmless unrelated commit must not invalidate the
last evaluation. A changed-path advisory can recommend evaluation, but **must not
start it automatically**. Record failures and “not run: no credentials” honestly.
A provider alias change or deprecation may justify a manual spot check even with
no repository change; no paid nightly schedule is enabled by default.

## Independently implementable phases

Each file contains its own deliverable, boundaries, prerequisites, credential
requirements, and acceptance checks. Read this main plan before each phase and
stop after the assigned phase. The app must remain usable at every stopping point.

| Phase                                                                                                   | Deliverable                                                    | Paid credentials needed?                                 |
| ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | -------------------------------------------------------- |
| [1. Offline foundation](ai-assistant/phases/01-offline-foundation.md)                                   | Fake chat, authorization, settings, metering/budget foundation | No                                                       |
| [2. Read-only assistant and Usage](ai-assistant/phases/02-readonly-and-usage.md)                        | Live answers from own Work/Calendar records; usage/cost screen | Yes, only for live use/evaluation                        |
| [3. Approved task and Notepad actions](ai-assistant/phases/03-approved-task-and-notepad-actions.md)     | Reviewed task creation/edits/notes and quick note capture      | Only for targeted live acceptance                        |
| [4. Approved calendar actions](ai-assistant/phases/04-approved-calendar-actions.md)                     | Events, deadlines, follow-ups, and work sessions               | Only for targeted live acceptance                        |
| [5. Knowledge drafting](ai-assistant/phases/05-knowledge-drafting.md)                                   | Editable articles linked to permitted tasks/projects           | Only for targeted live acceptance                        |
| [6. Recorded voice](ai-assistant/phases/06-recorded-voice.md)                                           | Short recordings, editable transcripts, then explicit Send     | Yes for transcription acceptance                         |
| [7. Invited-member rollout](ai-assistant/phases/07-member-rollout.md)                                   | Role grants, individual allowances, member-facing controls     | No extra provider requirement; bounded pilot smoke check |
| [8. Optional model routing and billing comparison](ai-assistant/phases/08-model-routing-and-billing.md) | Different profiles by feature; optional bill comparison        | Yes for model comparison; billing API only if chosen     |
| [9. Optional selective automation](ai-assistant/phases/09-selective-automation.md)                      | Explicit opt-in for a very small set of low-risk actions       | Only for enabled AI behavior acceptance                  |
| [10. Optional live voice](ai-assistant/phases/10-live-voice.md)                                         | Live conversation after recorded voice/actions are reliable    | Yes; separately budgeted                                 |

Phases 1–5 deliver the main typed assistant. Voice and member rollout are separate
extensions; phases 8–10 are optional. Their numbers do not authorize implementing
all phases in one coding request. Member rollout requires correct ownership from
phase 1, not a later migration away from owner-only storage.

The shared AI service can subsequently support the
[evening briefing](EVENING_BRIEFING_PLAN.md),
[Japanese listening sentences](JAPANESE_LISTENING_CONTEXT_PLAN.md), and
[daily journal](DAILY_JOURNAL_PLAN.md). These are separate features with their own
permissions and budgets. In particular, accepted listening examples should be
reused rather than regenerated on every practice; scheduled briefings must be
opt-in and deduplicated. This plan does not implement those proposals.

## Account setup and first use

Nothing needs to be purchased for phase 1. Before phase 2's live evaluation:

1. Sign in or create an account on the [OpenAI API platform](https://platform.openai.com/).
   Create/select your API organization and enable multifactor authentication.
2. Create separate projects such as `dashboard-dev` and `dashboard-prod`.
   Do not share the production key with tests or GitHub's ordinary publish job.
3. Check whether the account offers eligible
   [ChatGPT API credits](https://developers.openai.com/api/docs/guides/chatgpt-api-credits).
   A ChatGPT subscription must not be assumed to include unlimited API usage;
   eligible credits require activation/linking as described by the provider.
4. If needed, add payment details and prepaid credit. The current minimum purchase
   is USD 5; auto-reload is enabled by default during setup, so explicitly disable
   it for the initial trial. See [prepaid billing](https://help.openai.com/en/articles/8264644-setting-up-and-managing-prepaid-api-billing).
5. In project Limits, set a small monthly amount and enable **Enforce a hard limit**;
   add an alert below it. Set a key limit too where available. Confirm these are
   enforcing limits rather than notifications. Keep application budgets enabled.
6. Create a restricted development project key. For the deployed server, use a
   project service account with only the required API permissions. See
   [API key guidance](https://developers.openai.com/api/docs/guides/api-keys).
   A normal model key is sufficient; an organization Admin key is unnecessary.
7. When phase 2 has implemented configuration, set `OPENAI_API_KEY` in the server's
   uncommitted runtime environment and explicitly enable the feature. Proposed
   configuration also includes `AI_ENABLED` and `AI_PROVIDER`; these are future
   settings, not currently recognized by the application. Model profiles and
   budgets must be server-controlled. Never use a `NEXT_PUBLIC_` key variable.
8. Run the guarded smoke/evaluation command on synthetic development data, inspect
   Usage, and approve the owner pilot only after the checks pass. Then configure
   the production project's runtime secret and small budget for normal use.

No real key was required to update this plan. The OpenAI Developers plugin can
help consult official documentation during implementation, but it is optional
and does not replace the application's own server-side API integration.
