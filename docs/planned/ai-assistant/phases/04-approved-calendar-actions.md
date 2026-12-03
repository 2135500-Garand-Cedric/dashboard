# Phase 4 — Approved calendar actions

Phase 4 adds editable Calendar proposals to live Chat. Enable `calendar` for
event tools and both `calendar` and `tasks` for task lookups and scheduling.
Review a passing evaluation before enabling the updated tools. The
[live test setup](02-readonly-and-usage.md#prepare-the-owner-live-test) applies.
Read [the main AI assistant plan](../../AI_ASSISTANT_PLAN.md) first; its security,
approval, cost, privacy, and testing rules apply throughout.

## Prerequisites

Phase 3 approval/idempotency infrastructure; phase 2 calendar readers.

## Independently useful result

Reviewed creation/editing of events and scheduling of task deadlines, follow-ups,
and work sessions through the existing calendar/work commands.

The proposal preview shows the local date and time zone before approval. It
identifies the earlier or later occurrence when clocks repeat. When moving a
timed entry, omitting a new end preserves its existing duration. Recurring
edits display the selected occurrence or series scope. Approved events open
in Calendar, and task deadlines and follow-ups open in the task’s dates section.

## Implementation scope

- Add narrowly typed tools for the relevant existing date/event commands.
- Preview dates in readable form with the user's timezone; distinguish date-only
  deadlines from timed events and follow-ups from deadlines.
- Preserve optional event end times and the existing linked-task/activity-type
  behavior. Use task work-session scheduling rather than inventing event copies.
- Clarify missing times and daylight-saving gaps/repeats. Reuse explicit
  earlier/later occurrence resolution for ambiguous times.
- Support recurrence only through existing series commands with explicit current
  occurrence versus series scope, normal display/generation limits, and revisions.
- Keep holiday/birthday occurrences informational as the current app requires;
  they are not ordinary editable events.
- Reuse action approval, receipts, audit, permissions, and budget controls.

## Credentials and paid-test policy

Run offline deterministic date, recurrence, and authorization cases first.
A small manual paid evaluation is appropriate for the new date/tool meanings,
including French/English requests. Deployments without these changes do not
trigger paid tests.

## Acceptance checks

- Midnight, date-only, timezone differences, DST gaps/repeats, and missing end
  times produce correct previews and saved values.
- “Change the deadline” does not create an event; follow-up does not become due date.
- Recurrence scope is confirmed and retries cannot duplicate an occurrence.
- Scheduling requires the actual existing domain permissions and target ownership.
- Stale approvals, concurrent edits, and protected holiday/birthday entries are
  handled consistently with the regular forms.

## Boundaries and stopping point

No provider-driven background scheduling, notifications sent directly by the AI,
or automated recurring AI jobs. Existing reminder workers handle saved records.

Report the actual changed files, migrations, offline tests, any paid evaluation
and its cost, and checks not executed. Do not claim a live model or device test
passed based on the fake provider. Do not continue to later phases automatically.
