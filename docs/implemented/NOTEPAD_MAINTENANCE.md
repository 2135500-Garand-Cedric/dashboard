# Notepad maintenance

The permission-controlled **Notepad** page at `/notepad` stores quick private plain-text
notes independently of tasks and Knowledge articles. No additional dependency,
service, container, or file volume is needed.

## Usage

Write in **Something to remember…** and press **Save note**. Titles are not
required. Notes show most recently updated first, in one column on a phone,
two on a laptop, and three on a wide screen. Longer previews expand in place.
The Notepad page has no local search field. Its existing bounded full-body API query remains available for programmatic callers.

Edit opens the note's editor in its card with Save changes and Cancel. Delete
opens a centered confirmation dialog; clicking outside or pressing Escape closes
it. Discarding a changed draft also requires confirmation. Errors and mutation
successes use the existing snackbar. List failures show Retry rather than an
empty collection.

Creation and edit drafts remain in memory while navigating within the signed-in
account shell. They are not saved in local storage and do not survive refresh,
browser termination, or sign-out. A before-unload handler requests a browser
warning while text is unsaved or a write is pending; phone OS termination cannot
guarantee such a warning. Save explicitly before closing the app. The shell is
keyed by account/session, keeping drafts out of another signed-in user's state.

## Persistence and security

Migration: `20261201120000_notepad`. It adds `NotepadNote` with a user foreign
key, owner/update ordering index, unique owner/creation key, version, UTC
timestamps, and validation constraints. Existing application tables and records
are not rewritten. Run the normal `prisma migrate deploy` through the existing
deployment process before using the page with the new application version.

The page and all five API methods enforce the relevant role capability (Read,
Create, Edit, or Delete). The owner retains access; members need an explicit role
grant and can only access their own notes. The API derives `userId` from the actor,
rejects supplied ownership fields, and scopes every operation to that user.
Writes recheck current role/session rights inside their transaction. See
[roles maintenance](ROLES_AND_PERMISSIONS_MAINTENANCE.md) for revocation behavior.
Mutation origin protection follows the existing same-origin policy. Responses
are private/no-store; the service worker does not cache notes. Note text is
escaped by React, with no HTML rendering or Markdown execution.

Bodies must be nonblank and at most 10,000 UTF-16 code units; requests are bounded
to 64 KiB. Search is limited to 200 characters; pages contain at most 18 notes,
with bounded page numbers. Listing uses a repeatable-read snapshot for its rows
and count. Separate page requests can reflect intervening edits.

Writes serialize per user using a transaction advisory lock. Creation retries
reuse the client UUID and return the first saved note without another audit row.
Reusing a key with different text or after subsequent modification produces a
conflict, preserving the local text. The explicit **Prepare as a separate note**
action selects a new key; inspect saved notes first after an ambiguous failure.
Do not automatically regenerate creation keys on each retry.

Edits/deletes require the expected version. Conflicting changes do not overwrite
the saved note, and the editor offers Reload saved version with discard
confirmation. An unchanged edit retry immediately after its successful first
write is accepted without incrementing the version again.

Deletion clears the body and keeps a minimal tombstone (ID, owner, save key,
version, timestamps). This prevents a delayed creation retry from resurrecting
deleted text and makes a successful delete retry safe. Tombstones never appear
in search or normal reads. Do not purge them without defining a bounded retry
lifetime first. Earlier database backups can still contain deleted text.

Audit events use the NOTEPAD category and store note IDs, action, and version
metadata only. They never copy note bodies or search terms. Development request
logging excludes notepad paths/query strings. Audit source links return to
Notepad; deleted notes are marked deleted rather than linked as live records.

## Code map

- `src/app/notepad/page.tsx`: owner-protected entry point.
- `src/components/notepad/Notepad.tsx`: capture, cards, editors and dialogs.
- `src/context/NotepadContext.tsx`: owner-shell memory drafts and pending writes.
- `src/lib/notepad/input.ts`: validation and bounds.
- `src/lib/notepad/server.ts`: scoped persistence, concurrency, retry protection, audit.
- `src/lib/notepad/http.ts`: bounded JSON, safe errors, no-store responses.
- `src/app/api/notepad/route.ts`: list and create.
- `src/app/api/notepad/[id]/route.ts`: read, update, and delete.

The sidebar entry follows the Notepad Read capability. No Quick add, global search adapter, task
conversion, attachments, reminders, sharing, archive, or formatting tools were
added in this initial version.

## Verification and recovery

Executed during implementation:

- All migrations, including the additive notepad migration, applied successfully
  to a separate disposable PostgreSQL database.
- Notepad unit/integration and authorization tests: 13 passed, none skipped.
  They include concurrent duplicate creation, cross-user isolation, deep-text
  search/pagination, concurrent edits, version conflicts, deletion/retry safety,
  and metadata-only audits.
- Audit-log unit regressions: 4 passed, none skipped. TypeScript check passed.
- Browser workflow passed at desktop 1920 × 1080 and phone 390 × 844: actual
  anonymous/member API denial, foreign note denial, cross-origin write denial,
  retained drafts, lost-response creation retry, conflict recovery, escaped
  text, grid responsiveness, modal dismissal, the absence of local search, and unload warning.
- Production Docker image build passed, including Prisma generation and Next.js
  compilation/type checking. This was a local verification image, not deployment.
- The development database was backed up in full before applying the single
  pending notepad migration and regenerating its Prisma client. Production was
  not changed.
- A full disposable database snapshot restored successfully into a separate
  empty database. The Notepad table matched exactly by row checksum, including
  both active notes and blank deletion tombstones (11 rows: 2 active, 9 deleted).

For database tests, use the existing standalone disposable Compose setup with
`WORK_MANAGEMENT_DISPOSABLE=1` and `RUN_NOTEPAD_DB_TEST=1`; run
`node --test tests/notepad.test.mjs tests/notepad.integration.mjs tests/auth-security.test.mjs`.
Never run `tests/helpers/notepad-fixture.mjs` against real databases: it creates
temporary sign-in sessions for browser checks and asserts the disposable database
hostname. The browser test uses localhost port 3003 and an owner/member fixture
under `/tmp`, not real OAuth credentials.

The normal whole-database backup includes notes and tombstones. No document-file
backup is required for Notepad. Continue checking active notes, versions, creation
keys, and tombstones in routine isolated restore rehearsals. Physical iPhone/PWA
termination behavior remains a device-specific check beyond the executed
desktop/emulated-phone browser tests. The restore above used disposable data;
no production database was restored or modified.
