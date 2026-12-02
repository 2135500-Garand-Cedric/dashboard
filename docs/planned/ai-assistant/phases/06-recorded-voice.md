# Phase 6 — Short recorded voice messages

Status: planned. Implement only when this phase is assigned.
Read [the main AI assistant plan](../../AI_ASSISTANT_PLAN.md) first; its security,
approval, cost, privacy, and testing rules apply throughout.

## Prerequisites

Phase 2 AI core; phase 3 and later actions only when already implemented.

## Independently useful result

Record a short message, transcribe it, edit the text, then explicitly send it to
the same assistant. Native keyboard dictation remains a free alternative.

## Implementation scope

- Add server-side transcription through the shared AI service, not a chat-only
  special case, so later journal features can reuse it.
- Record only on explicit tap; show recording state, duration, stop/cancel, and
  permission errors. Start with a 60-second maximum and strict size/type checks.
- Validate the actual audio container/format and duration server-side; handle
  iPhone-generated formats deliberately. Use HTTPS in production.
- Reserve/settle transcription budget and record duration/cost separately from
  the subsequent text request. Transcription alone cannot apply a domain action.
- Show an editable transcript and Send button. Do not automatically submit,
  resend on refresh, or retain original audio indefinitely.
- Discard temporary recordings after processing and redact transcription failures.
- Preserve all normal action previews and confirmation requirements.

## Credentials and paid-test policy

Fake transcripts cover normal CI with no key. Real transcription credentials
are required for a few short, synthetic English/French audio acceptance fixtures.
Test recording/microphone permission/format behavior on an actual iPhone PWA;
that browser test alone can use the fake transcription endpoint.

## Acceptance checks

- Cancel stops recording and further generation; already processed usage remains
  visible. Retries cannot submit the same message twice.
- Silence, excessive duration/size, invalid formats, denied microphone access,
  network failure, and exhausted budget have usable errors.
- A dictated incorrect name/date can be corrected before model submission.
- Transcription usage and text usage appear under distinct features in Usage.
- State explicitly which real-device and live-provider tests were executed.

## Boundaries and stopping point

No live conversation, always-on microphone, generated speech, or automatic
journal creation. Those are separate proposals/extensions.

Report the actual changed files, migrations, offline tests, any paid evaluation
and its cost, and checks not executed. Do not claim a live model or device test
passed based on the fake provider. Do not continue to later phases automatically.
