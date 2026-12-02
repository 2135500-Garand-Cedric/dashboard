# Phase 9 — Optional selective automation

Status: planned. Implement only when this phase is assigned.
Read [the main AI assistant plan](../../AI_ASSISTANT_PLAN.md) first; its security,
approval, cost, privacy, and testing rules apply throughout.

## Prerequisites

Phase 3 and any domain-specific phase whose actions would be automated.

## Independently useful result

Only if later requested: opt in to a narrowly defined low-risk action without
approving every individual occurrence. Manual approval remains the default.

## Implementation scope

- Choose an explicit allowlist, initially something like create a private Notepad
  draft. Exclude deletion, bulk edits, finance, publication, roles, and messages
  to other people. Do not turn on all tools together.
- Add a separate permission and per-user, versioned opt-in policy describing the
  action, data scope, frequency, expiry, spending limit, and revocation control.
- Keep higher-risk/unrecognized requests in the normal approval flow.
- Validate every automated command through the same domain service, live rights,
  ownership, revisions, idempotency, and audit conventions as manual actions.
- If scheduled work is explicitly chosen, store actor identity/policy references,
  recheck eligibility at execution, reserve budget, and deduplicate jobs. Do not
  reuse a long-expired session as standing authority.
- Expose outcomes and stop controls clearly; failed or ambiguous operations never
  loop indefinitely or silently expand permissions.
- Provide reusable policy hooks for separately approved future briefing/listening
  features; do not implement those whole features as part of this phase.

## Credentials and paid-test policy

Most policy, schedule, and retry verification is offline. Evaluate only the
newly enabled AI behavior manually with a finite budget. Automated live runs
consume ordinary usage and require explicit feature/budget opt-in.

## Acceptance checks

- No automation without the exact active permission and user consent.
- Changing roles, budgets, consent, or the kill switch prevents subsequent runs.
- Repeated worker delivery does not duplicate records or paid jobs.
- Failures, timeouts, and partially completed requests remain visible.
- Uncertainty returns to manual approval instead of guessing.
- Ordinary deployments do not generate background provider traffic.

## Boundaries and stopping point

This phase is optional indefinitely. Do not implement broad autonomous control,
external messaging, financial decisions, or automatic permission changes.

Report the actual changed files, migrations, offline tests, any paid evaluation
and its cost, and checks not executed. Do not claim a live model or device test
passed based on the fake provider. Do not continue to later phases automatically.
