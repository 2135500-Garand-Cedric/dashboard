# Phase 8 — Optional model routing and billing comparison

Status: planned. Implement only when this phase is assigned.
Read [the main AI assistant plan](../../AI_ASSISTANT_PLAN.md) first; its security,
approval, cost, privacy, and testing rules apply throughout.

## Prerequisites

Phase 2 metering and live evaluation; relevant action phases for tool comparisons.

## Independently useful result

Allow justified model choices per feature and optionally compare local usage
with provider billing. The initial Usage page must already work without this.

## Implementation scope

- Add server-owned routine/stronger/transcription profiles with model-specific
  parameters and versioned rates. Do not trust arbitrary browser model IDs.
- Compare the routine and stronger text profiles on the same fixed cases before
  changing defaults. Review quality, latency, and cost together.
- Use deterministic feature routing or an explicit stronger Retry choice;
  avoid an additional paid routing model for every message.
- Reauthorize and reserve budget before a stronger retry. Keep the previous
  attempt's cost visible and disallow silent unlimited escalation.
- Optimize bounded context and appropriately scoped caches using measured usage.
- If billing comparison is desired, implement either manual import/comparison or
  isolated administrative synchronization. The ordinary chat server should not
  receive an organization Admin key. Reconcile project/date aggregates without
  attributing unrelated provider usage to an individual member arbitrarily.
- Keep estimated versus provider-reported charges distinct, including credits,
  unknown costs, timing differences, and pricing-version changes.

## Credentials and paid-test policy

Paid comparison is a deliberately triggered, finite evaluation. Keep model and
billing credentials separate. Provider billing access is optional; it is not a
requirement for the local Usage dashboard. Check current API permissions/pricing
before implementing a billing sync.

## Acceptance checks

- An unapproved model, unknown rate, or invalid parameter fails before spending.
- Model changes invalidate the relevant evaluation fingerprint, not every commit.
- Cost accounting includes all attempts and never counts reasoning tokens twice.
- Routing cannot select a more expensive profile behind the user's back.
- Billing aggregation does not leak private member conversations or require
  provider Admin credentials in browser code or normal CI.

## Boundaries and stopping point

No automatic price scraping, fine-tuning, vector database, or multi-provider
failover unless separately justified. It is fine to continue using one text model.

Report the actual changed files, migrations, offline tests, any paid evaluation
and its cost, and checks not executed. Do not claim a live model or device test
passed based on the fake provider. Do not continue to later phases automatically.
