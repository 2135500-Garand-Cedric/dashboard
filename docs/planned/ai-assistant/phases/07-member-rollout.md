# Phase 7 — Invited-member rollout

Status: planned. Implement only when this phase is assigned.
Read [the main AI assistant plan](../../AI_ASSISTANT_PLAN.md) first; its security,
approval, cost, privacy, and testing rules apply throughout.

## Prerequisites

Phases 1–3. Enable phases 4–6 for members only if those phases are complete.

## Independently useful result

Invite selected members to use implemented assistant features with explicit role
grants, private conversations, and individual spending allowances.

## Implementation scope

- Expose the existing assistant capability definitions in role administration;
  verify all registration/prerequisite/route-policy paths, not just the sidebar.
- Require an owner-set allowance and explicit AI grant. No AI grant is added to
  all existing or newly created roles by default.
- Intersect assistant tool rights with each user's current source-module rights.
- Display each member's own Usage, remaining allowance, enabled data sources,
  and proposed actions. Make external processing clear before first use.
- Owner administration can view aggregate spending and turn features off without
  granting access to private member chat bodies.
- Clear pending private UI on account/logout/access changes. Keep cached context,
  history, request IDs, action receipts, and exports user-scoped.
- Verify global allowance accounting includes all members and concurrent requests.

## Credentials and paid-test policy

Isolation and role tests are offline and mandatory. Use two or more synthetic
users against disposable PostgreSQL. A small manual live pilot can check the
user experience; sharing the feature does not require each member to bring a
provider key. Costs are billed to the dashboard's configured provider project.

## Acceptance checks

- Member A cannot read/apply/cache/export member B's history, usage, or records.
- A Finance grant never reveals the owner's finances.
- Role edits, suspension, revoked invitations/sessions, and changed permissions
  block future reads/applications while accounting for in-flight provider spend.
- Owner and per-user budgets cannot be bypassed by concurrency or forged fields.
- Phone navigation and permission-based visibility match the rest of the dashboard.
- Demonstrate security with scripted integration tests, not only model refusals.

## Boundaries and stopping point

No shared cross-user assistant workspace or owner-chat visibility for members.
No new provider accounts are needed for invited members.

Report the actual changed files, migrations, offline tests, any paid evaluation
and its cost, and checks not executed. Do not claim a live model or device test
passed based on the fake provider. Do not continue to later phases automatically.
