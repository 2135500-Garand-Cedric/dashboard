# Phase 5 — Knowledge drafting

Phase 5 is implemented for live Chat. Add `knowledge` to the selected sources
and follow the [reviewed evaluation setup](02-readonly-and-usage.md#prepare-the-owner-live-test).
Read [the main AI assistant plan](../../AI_ASSISTANT_PLAN.md) first; its security,
approval, cost, privacy, and testing rules apply throughout.

## Prerequisites

Phase 3 proposals/approval; existing Knowledge permissions and editor.

## Independently useful result

Generate an editable troubleshooting/procedure/article draft and optionally link
it to authorized tasks/projects, preserving Knowledge's existing structure.

Turn on **Knowledge draft mode** in Chat. Supply notes in the message or attach
an excerpt you select from an article. To revise an existing article, attach the
exact section from **My articles** and ask to edit it. You can attach published
snapshots as reference material. Previous Knowledge replies are excluded from
new model requests, so attach the source again when it is needed.

Open the proposal in the Knowledge editor. Use its Write, Preview or Split
views, folders, templates and related work controls. For an existing article,
the editor shows the saved and proposed Markdown and requires the saved
revision to match. Review edits before clicking **Approve and save**. Proposals
expire after 24 hours. If an optional link fails, the article remains saved and
the editor links to it with a warning.

## Implementation scope

- Add bounded own-article readers and explicit selection of source text.
  Published-only access must expose snapshots rather than private originals.
- Offer existing folders/templates where permitted, with a generated draft in the
  current editor. Preview Markdown safely; preserve split-mode editing behavior.
- Save through saveArticle and its revision rules only after explicit approval.
- Resolve and validate optional task/project links through existing link commands.
  A link failure must not masquerade as a failed or duplicated article save.
- For editing an existing article, show a diff and require its expected revision.
- Route through the routine profile first; offer a stronger profile only after its
  evaluation and explicit enablement, not as an automatic fallback.
- Preserve per-feature usage and safe audit references without logging article text.

## Credentials and paid-test policy

Offline tests cover editor handoff, revision conflicts, links, permissions, and
unsafe Markdown. Manually evaluate a bounded set of actual model drafts for
factual fidelity and useful structure; no need to retest unrelated editor CSS
with paid requests.

## Acceptance checks

- Generated procedures do not invent commands, facts, or completed work absent
  from the user's source; uncertain details are marked for review.
- Saving and retrying cannot duplicate articles or links.
- User cannot select another workspace's folder/template/article/task/project.
- Owner-published text can be read only with its rights; draft history/private
  attachments never leak through that reader.
- Draft editing and approval work on a phone without repeated generation.

## Boundaries and stopping point

No automatic publication, image/document extraction, arbitrary web retrieval,
or automatic conversion of all existing notes. This completes the core typed
assistant; it remains useful without any following phase.

Report the actual changed files, migrations, offline tests, any paid evaluation
and its cost, and checks not executed. Do not claim a live model or device test
passed based on the fake provider. Do not continue to later phases automatically.
