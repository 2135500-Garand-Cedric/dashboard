# Phase 2 — Read-only assistant and Usage

The live Chat implementation is ready for an approved test. Chat requires a server-side API key and a reviewed evaluation. Migration `20261206120000_assistant_live_chat` adds
per-attempt metering and private chat history.

Chat checks permissions before looking up non-archived tasks and projects or
Calendar entries. Date searches use the account timezone and include events,
work sessions, task deadlines, follow-ups, project targets and milestones,
birthdays, and selected holidays. Chat reads existing recurring entries and
settings. The Calendar app and worker continue to prepare future occurrences.
[Phase 3](03-approved-task-and-notepad-actions.md) adds reviewed proposals.

## Prepare the owner live test

1. Configure the GitHub environment `assistant-live-evaluation` with required
   reviewers and a dedicated development-project secret named
   `ASSISTANT_EVAL_OPENAI_API_KEY`. Use provider spending controls for the
   development project.
2. On the default branch, manually dispatch **Evaluate live Assistant** and
   confirm the paid run. It uses a fresh disposable database, runs three smoke
   cases before the English/French suite, and stops at 50 calls or USD 0.50.
   Regular CI and image publication use mocked responses.
3. Review the evaluation artifact and its outcomes before approving the
   fingerprint. Select **Include synthetic replies** if reviewers need to read
   the replies in the artifact. To inspect synthetic replies locally, run the same
   `tests/assistant-live.eval.mjs` on a fresh disposable `work-db/work_test`
   database with `RUN_AI_LIVE_TESTS=1`, `WORK_MANAGEMENT_DISPOSABLE=1`, the
   dedicated evaluation key, and `ASSISTANT_EVAL_KEEP_SYNTHETIC_REPLIES=1`. The
   local report is written to ignored `assistant-evaluation.json`.
4. After a passing review, set `ASSISTANT_LIVE_ENABLED=true`, `ASSISTANT_LIVE_SOURCES` to a comma-separated
   selection from `tasks,projects,calendar,notepad,knowledge`, and
   `ASSISTANT_EVALUATION_FINGERPRINT` to the artifact fingerprint. Set
   `OPENAI_API_KEY` server-side to the development-project chat key. Recreate
   the development app container to pick up the settings. Turn on **Enable live
   Chat** in Assistant settings. Sending a message starts the first paid call.
5. Check **Usage** for estimated API cost, metered tokens, and reservations.
   Provider-reported token estimates are checked against the dashboard ledger
   during evaluation. The provider bill is authoritative. Unknown charges
   stay reserved until the owner verifies the amount in **Assistant settings**.

Live Chat retains the most recent 30 completed turns for up to 30 days. History
can be cleared in Chat. Expired content is excluded immediately and the
notification worker prunes expired rows hourly. The ledger retains metering
without the deleted conversation text.

Read [the main AI assistant plan](../../AI_ASSISTANT_PLAN.md) first; its security,
approval, cost, privacy, and testing rules apply throughout.

## Prerequisites

Phase 1, including enforced budgets and verified ownership.

## Independently useful result

The owner can ask questions about permitted Work/Calendar records and see
request usage and estimated costs. The model cannot change application records.

## Implementation scope

- Add the official OpenAI Node SDK and Responses adapter behind the existing
  provider interface. Enable only the tested routine model profile initially.
- Provide bounded task/project and calendar search/detail tools. Derive all user
  scope and timezone server-side; check source permissions before provider access.
- Treat retrieved text as data. Answers should link to their source records and
  clarify ambiguity rather than invent names or dates.
- Persist bounded private conversations with the documented retention/deletion
  policy. Clear private client state on logout/account changes.
- Complete Usage: estimated USD, requests, tokens, pending reservations, remaining
  allowance, daily chart, model/feature breakdown, and safe error details.
- Record each attempt and all tool rounds, including uncertain/canceled outcomes.
  Apply finite input/output, reasoning, round, timeout, and retry budgets.
- Add the separate manual live-evaluation workflow and synthetic fixtures.
  Keep the default Docker publish workflow free of AI secrets and paid requests.
- Record an evaluation fingerprint independent of unrelated repository commits.

## Credentials and paid-test policy

Real development-project credentials are required only for live generation and
manual evaluation. Automated tests mock the provider and block outbound requests.
Run three smoke cases followed by the bounded English/French evaluation described
in the main plan before enabling the owner pilot. Never use real finance records
or production data as evaluation fixtures.

## Acceptance checks

- Read tools cannot access another user's records or disabled source modules.
- Permission revocation during generation stops further reads and discards results
  while preserving metering for work already incurred.
- Actual model answers cite the right records, ask about ambiguous tasks, and
  interpret date/time questions in the account timezone.
- Compare local token-based estimates with the provider usage returned for the
  executed evaluation; label any unresolved discrepancies.
- No write tool is registered. Opening Chat/Usage/Settings, rebuilding, deploying,
  and ordinary tests make no paid calls.
- Show mock checks and real evaluation results separately, including cost.

## Boundaries and stopping point

No task/event/Knowledge writes, provider Admin key, financial tools, or audio.
This is a useful standalone read-only release.

Report the actual changed files, migrations, offline tests, any paid evaluation
and its cost, and checks not executed. Do not claim a live model or device test
passed based on the fake provider. Do not continue to later phases automatically.
