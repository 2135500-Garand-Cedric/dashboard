# Phase 10 — Optional live voice conversation

Status: planned. Implement only when this phase is assigned.
Read [the main AI assistant plan](../../AI_ASSISTANT_PLAN.md) first; its security,
approval, cost, privacy, and testing rules apply throughout.

## Prerequisites

Phase 6 and a stable implemented action/approval flow.

## Independently useful result

A separately budgeted live conversation experience, only if short recordings
have proved insufficient. Text and recorded voice continue to work independently.

## Implementation scope

- Reassess current realtime provider models, SDKs, mobile support, and prices;
  the text and file-transcription profiles are not automatically realtime models.
- Keep permanent secrets on the server; use short-lived, session-scoped browser
  credentials only if the chosen realtime protocol requires them.
- Meter session duration/tokens, reserve funds, cap connection length/idle time,
  and disconnect on budget exhaustion, logout, revocation, or user stop.
- Add explicit microphone state, interruption handling, reconnect limits, and
  clear indication of when paid streaming is active.
- Preserve structured proposals and visible approval for domain writes; spoken
  ambiguity must not become an accidental save.
- Never promise background microphone/audio behavior that iOS/PWA policies do
  not support; test the actual deployed phone workflow.

## Credentials and paid-test policy

Real realtime credentials and separately bounded paid evaluations are required.
Default CI uses a scripted session transport. No live sessions on startup,
page opening, ordinary deployment, or a scheduled test by default.

## Acceptance checks

- Test actual iPhone PWA microphone permissions, interruptions, navigation,
  network loss, session expiry, and stop behavior.
- Cost/reservations include canceled and interrupted sessions appropriately.
- Short-lived browser credentials cannot access other users, tools, or sessions.
- A spoken request still cannot bypass proposal approval and live permissions.
- Reconnects cannot create unlimited spend or replay approved actions.

## Boundaries and stopping point

No always-on household assistant or background recording. A new long-running
service/container is considered only if measured implementation needs justify it.

Report the actual changed files, migrations, offline tests, any paid evaluation
and its cost, and checks not executed. Do not claim a live model or device test
passed based on the fake provider. Do not continue to later phases automatically.
