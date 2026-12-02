# Roles and permissions maintenance

The full rollout is implemented. Every existing module is grantable for an
invited member's **own records**. Finance access does not expose the owner's
accounts or transactions, and Work access does not share another user's tasks.
See the [completed design](ROLES_AND_PERMISSIONS_PLAN.md) and
[coverage ledger](ACCESS_COVERAGE.md).

## Administration

Open Settings → User management. Users, Roles and Invitations share this page.
Create a role, select supported capabilities and assign it to a member or an
invitation. Each member has one role; there is no inheritance or per-user override.
The editor selects prerequisite permissions and shows affected accounts before
saving. Separate Read/Create/Edit/Delete grants support read-only roles; files,
exports, imports, settings and scheduling have additional meaningful controls.
Finance CRUD applies to the personal Finance module as a whole, not separate
income-versus-expense grants. Task/project notes and relationships use Edit.

The permanent system owner retains every permission. Configurable roles cannot
create another OWNER, demote the owner or administer users. Shared Knowledge
publication is also owner-only. Reserved names, browser payloads, OAuth profiles,
and invitation/onboarding fields cannot confer authority. Role edits, member
access changes and invitations require a sign-in within the last ten minutes.
A stale edit is rejected rather than silently overwriting a newer change.

Built-in No access cannot acquire grants or be removed. Other built-ins cannot
be deleted. Custom roles cannot be deleted while assigned to a user or an
available invitation; retirement preserves historical invitation references.
Invitation tokens remain hashed, expiring and single-use. Acceptance resolves
the stored role again, so it follows a role's current grants, not a stale client
copy. Public signup remains closed.

## Authority and ownership

`User.role` is the protected OWNER/MEMBER identity distinction. Members obtain
module authority exclusively through `accessRoleId` and `AccessRoleCapability`.
`UserPermission` is retained as an **inactive migration/rollback record**. Nothing
in application authorization reads or unions its rows with role grants. Do not
edit that table to administer current access. Removing the archival table is a
separate destructive cleanup and is not needed to use the completed rollout.

Every request resolves a current active session/user/role from the database.
Client capability arrays, hidden controls, role names and cookie claims do not
authorize data access. Account/profile/linking inputs use strict allowlists.
Japanese initialization is required only for Japanese operations: Finance-only
and Calendar-only users do not need to initialize vocabulary.

`moduleRequest` establishes request-local actor and timezone context. Work and
Finance services derive their user ID from that context and throw when it is
missing. A Prisma extension scopes user-owned queries, while raw SQL binds the
actor ID explicitly. Foreign IDs and relationship writes are checked again;
composite keys, ownership triggers and immutable-owner triggers provide database
defense. Derived relationships such as child notes and task dependencies follow
their canonical parent. Owner ID 1 remains intentional only for the protected
owner identity, historical backfills, development seeds and starter-vocabulary
publication, not as a fallback for member domain requests.

Summary tiles, search, reports, related Knowledge/project/calendar sections and
logs require the underlying module permission. Lack of access omits a section;
it does not calculate owner totals or load protected data then hide it. Private
file/preview/original/export endpoints authorize again on every request. Private
responses use no-store; the service worker does not cache authenticated records.

Writes coordinate with role/suspension/session changes through PostgreSQL policy
locks. Converted module handlers hold a shared authority lock for the operation
and recheck the live session and grant. Japanese/Notepad writes also recheck in
their domain transaction. Administrative changes take the exclusive lock. An
access change waits for already authorized work; after it commits, later writes
are denied. This may briefly delay an administrative change during an upload.
It cannot retract information already delivered to a browser/provider.

Background recurrence/reminder/email work receives an explicit user ID and
resolves active grants. Delivery checks the source module, consent/recipient,
and current authority immediately before sending. Worker secret protection is
separate from member permissions; do not expose worker endpoints publicly without
that guard. Production image copies the JavaScript account context/policy helpers
required by those standalone jobs.

The unified shell uses the same menu and phone navigation for all users, filtered
by grants. Providers, Quick add, search shortcuts and editable controls follow
current rights. Access stamps are checked on foreground return and every thirty
seconds while visible; changes reload the shell and discard protected drafts.
This refresh interval is not a server authorization cache. Sign-out/account or
session changes reset the shell's local state.

## Knowledge publication boundary

The owner can publish an explicit **text snapshot** for members with Published
read. Later edits remain private until republished; unpublishing removes access.
Snapshots exclude private images/internal URLs, attachments, revision history and
work links. They do not grant access to the original owner article or documents.
A richer shared-asset publication feature remains a separate planned feature.

## Migrations and recovery

Deploy role-aware code and migrations together:

- `20261202120000_access_roles`: roles, assignments, invitation role binding,
  access versions, deny-by-default SQL function and compatibility backfill.
- `20261203120000_all_module_ownership`: personal activity-type catalogs,
  composite ownership and relationship validation. Existing activity IDs remain
  for their owner; members referencing a formerly shared type get a private copy.
- `20261203130000_knowledge_member_publications`: explicit published snapshots.
- `20261203140000_immutable_record_ownership`: prevent ownership reassignment and
  cross-account parent/dependency links.

Legacy effective Japanese permission combinations map to equivalent roles;
unsupported legacy grants stop migration for review. The No access default-role
SQL function must be included in backups. Existing task, calendar, vocabulary and
finance records are retained. Ownership migration preflight rejects inconsistent
cross-account relationships rather than silently repairing uncertain records.

Back up the complete database **and private document volumes** before deployment.
Use `prisma migrate deploy` through the existing deployment workflow. Do not use
`db push`, reset the database, or mark a failed migration applied without checking
its actual state. Existing finance/work/Knowledge storage paths and persistent
volumes remain in use; this rollout adds no new external service or container.

Do not roll back to an image that still authorizes from direct UserPermission
rows after editing roles. Use a compatible role-aware image, or restore a
coordinated pre-cutover backup and invalidate sessions/review access before
reopening. Restores can bring back old grants, sessions and pending deliveries.

The current development database already had all 67 migrations at verification.
A fresh disposable database successfully applied all 67. A full development dump
was restored into an isolated database, backed up again and restored into a
second empty database: all **85 tables** retained identical counts/content
checksums and activity-type ownership checks passed. `migrate deploy` on that
restored database was also retried. This verifies current-schema recovery; it is
not a claim that production was migrated or that uploaded binary volumes were
restored during this authorization check. Rehearse outstanding migrations against a fresh production backup before
production cutover if its schema/data differs.

## Code and verification

Key files:

- `src/lib/accounts/capabilities.ts`: catalog, prerequisites, navigation/landing.
- `access.ts`, `policy.ts`, `roles.ts`: live grants, write locks, owner administration.
- `context.mjs`, `data-scope.ts`, `module-request.ts`: trusted own-data execution.
- `module-access.mjs`: standalone worker authority and source capability checks.
- `src/components/accounts/UserManagement.tsx`: role editor and access preview.
- `AuthBoundary.tsx`, `AccessContext.tsx`, `AppShell.tsx`, `SideMenu.tsx`: client UI.
- `src/lib/accounts/route-policies.json`: reviewed API-method policy inventory.

Update the inventory intentionally and inspect the diff:

```sh
node scripts/access-route-inventory.mjs --write
```

CI gates image publication on unit/policy checks, disposable-database role and
isolation tests, and a live API sweep plus representative multi-module workflows.
New or changed API handlers fail inventory checks until classified. Browser tests
are separately opt-in and require Playwright; they do not run against production.
Fixture helpers create real synthetic sessions and assert a disposable database.
Remove their `/tmp` token files after testing.

Executed locally for this completion:

- TypeScript checking and the full unit suite: 228 tests passed.
- The exact CI security/database command: 53 tests passed, including concurrent revocation,
  invitation escalation, own-data queries and immutable foreign relationships.
- Live authorization sweep of 231 API handlers across anonymous, forged/expired, no-grant,
  member and protected-owner cases.
- Multi-module HTTP creation/isolation: accounts, sources, expenses, income,
  transfers, tasks, projects, calendar, Knowledge, search, reports, uploads,
  originals, exports, statement matching and publication snapshots.
- All 9 multi-module HTTP tests passed. Finance-only and Calendar-only roles work without Japanese setup; read-only role
  mutation denial; desktop/phone browser navigation and controls.
- Notification/inbox and email queue/settings/server regressions with fake
  senders; no real email/push delivered.
- Existing Finance/Work regressions: 15 tests passed. The 3,400-word/500-verb regression saved a 1,000-word practice successfully.
- Local production Docker image build, worker module imports and production-mode own-data/denial smoke checks.
- Initial task-detail loading and opt-in development showcase seed/retry/archive checks, using explicit maintenance actors.
- Isolated database backup/restore comparison described above.

Limits: remote GitHub Actions, production migration/deployment, real provider
OAuth consent, actual email/push delivery, physical iPhone behavior and an
independent penetration test were not performed. This is an implemented and
locally tested authorization rollout, not a claim that unknown vulnerabilities
cannot exist. Future modules/actions must receive explicit policies and tests;
roles do not implicitly inherit new features.
