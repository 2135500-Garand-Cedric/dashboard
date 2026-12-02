# Phase 2 — Read-only assistant and Usage

Status: planned. Implement only when this phase is assigned.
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
manual evaluation. Offline development and CI still use the fake adapter.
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
