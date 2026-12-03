# Phase 3 — Approved task and Notepad actions

Implemented for the owner live pilot. The updated English/French evaluation
covers the approval tools and uses synthetic data on a disposable database.
Review a passing evaluation before enabling Chat.

Set `OPENAI_API_KEY` on the server, then follow the [live test setup](02-readonly-and-usage.md#prepare-the-owner-live-test).
Without a key, Chat shows its setup status and Send is disabled. Usage reports
OpenAI attempts only, including reservations and estimated API costs.

Proposals expire after 15 minutes. Editing creates a new version for review.
Approve or reject each proposal separately. An approval commits the domain
command, its receipt, and the proposal result together. Clearing chat removes
saved previews while retaining the usage ledger and audit history.
Read [the main AI assistant plan](../../AI_ASSISTANT_PLAN.md) first; its security,
approval, cost, privacy, and testing rules apply throughout.

## Prerequisites

Phase 2 and its initial quality evaluation.

## Independently useful result

The assistant can propose creating/updating a task, adding a task note with an
optional status change, or capturing a Notepad note. Nothing saves until approved.

## Implementation scope

- Add versioned, expiring action proposals with immutable validated arguments,
  target revisions, ownership, and stable command keys.
- Add preview cards with record links, before/after fields, local editing,
  Approve, and Reject. Approval uses proposal ID/version, not arbitrary tool JSON.
- Limit task edits to explicitly supported title/description/status/priority and
  valid project/stage selection. Resolve ambiguous records before proposing edits.
- Reuse work commands, WorkMutationReceipt, note/status operations, and Notepad's
  creation key/version rules. Add Notepad's own bounded reader when needed;
  do not assume it is already included in global search.
- Recheck live session, assistant and domain permissions, ownership, and revisions
  at apply time. Inspect each service's transaction/lock behavior before adapting
  it; test concurrent role changes without nested policy-lock deadlocks.
- Persist pending/applying/applied/rejected/expired/error/unknown outcomes. Verify
  domain receipts after lost responses before deciding to retry.
- Audit successful changes with the real actor and safe assistant-origin metadata.
  Reuse existing Logs infrastructure rather than inventing a parallel audit log.
- Generate success messages/links locally; applying a proposal needs no model call.

## Credentials and paid-test policy

Most verification uses scripted tool proposals and actual domain writes in a
disposable database, with no credentials. Run a bounded manual live evaluation
for these new tool schemas and English/French action examples before release.
Do not rerun it for unrelated changes or every deployment.

## Acceptance checks

- No writes before approval; Reject changes nothing in domain records.
- Preview edits revalidate; stale proposals and revoked permissions cannot apply.
- Concurrent approvals, browser refreshes, lost responses, and request replay do
  not create duplicate tasks/notes.
- Members' IDs cannot be substituted to read or write another workspace.
- A note/status change follows the existing atomic domain behavior and history.
- Partial success across separate actions is explicit; no false all-or-nothing
  guarantee. UI remains usable on a phone.

## Boundaries and stopping point

No deletes, bulk actions, calendar writes, finance writes, account/role changes,
email, or automatic application. The typed capture assistant is useful here.

Report the actual changed files, migrations, offline tests, any paid evaluation
and its cost, and checks not executed. Do not claim a live model or device test
passed based on the fake provider. Do not continue to later phases automatically.
