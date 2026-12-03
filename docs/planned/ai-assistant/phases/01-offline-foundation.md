# Phase 1 — Offline foundation

The offline foundation was implemented. Phase 3 retired the simulated dashboard pilot; ordinary tests use mocks.
Read [the main AI assistant plan](../../AI_ASSISTANT_PLAN.md) first; its security,
approval, cost, privacy, and testing rules apply throughout.

## Prerequisites

None. Read the main plan and inspect current authentication, roles, domain services, and CI.

## Independently useful result

A working Assistant page using a clearly labeled fake provider, with no external
API requests. Its settings, permission boundaries, request lifecycle, and budget
accounting can be tested before paying for anything.

Migration `20261205120000_assistant_offline` introduced the original pilot controls,
permission checks, request fingerprints, and metering. Phase 3 removed simulated
Chat and excludes historical simulated rows from Usage.

## Implementation scope

- Add the shared server-only provider interface and deterministic fake adapter.
- Register the proposed assistant capabilities, prerequisites, route policies, and
  navigation gates. Add an owner pilot switch; all member grants default off.
- Add only the policy, request/attempt, and budget/reservation schema required now,
  with user ownership, exact fractional-USD accounting, scoped uniqueness, and
  migrations. Track usage per attempt without charging a parent request twice.
- Implement atomic budget reservation/settlement, unknown-outcome handling, request
  idempotency, concurrency limits, and a runtime kill switch.
- Add a responsive Chat shell and Usage shell with synthetic/fake usage clearly
  identified. Opening pages never starts generation.
- Separate actor/permission checks from long-running provider work. Establish the
  transaction boundary and test role changes while the fake provider is delayed.
- Add safe errors/snackbars and redacted operational logging.
- Configure ordinary tests to reject unexpected provider network traffic even
  when a real key happens to exist in the environment.

## Credentials and paid-test policy

No real credentials or paid requests. Do not add an OpenAI secret to CI.
The fake implementation must work with a completely empty AI environment.

## Acceptance checks

- Anonymous, ungranted, suspended, and foreign-user requests are denied.
- A forged user/model/tool identifier cannot expand access.
- Parallel requests cannot exceed user/global reservations; restart recovery and
  fractional-cost arithmetic work with actual disposable-database tests.
- No provider wait holds a database transaction or policy lock.
- Missing configuration, fake failures, cancellation, and retries have clear UI.
- Existing unit/access checks pass; no application data is replaced or seeded in
  production. Do not claim model quality was tested.

## Boundaries and stopping point

No live SDK calls, domain writes, transcription, or automatic actions. Stop with
a usable offline prototype; phase 2 will add the first live requests.

Report the actual changed files, migrations, offline tests, any paid evaluation
and its cost, and checks not executed. Do not claim a live model or device test
passed based on the fake provider. Do not continue to later phases automatically.
