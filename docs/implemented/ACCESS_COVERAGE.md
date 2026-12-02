# Access coverage ledger

All current modules can be granted through Settings → User management → Roles.
Grants authorize **own records**, never the owner's workspace or another member's
records. Administration and publication are the exceptions described below.
The [completed plan](ROLES_AND_PERMISSIONS_PLAN.md) and
[maintenance guide](ROLES_AND_PERMISSIONS_MAINTENANCE.md) explain the design.

| Area                      | Authority and data scope                                                                                                                   | Verification                                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| Users, roles, invitations | Permanent owner only; recent authentication, versioned edits, server-selected invitation role                                              | Role DB/browser tests, invalid fields, stale writes, no self-promotion                             |
| Account/profile/linking   | Active current account; strict input fields, recent login for linking/unlinking                                                            | Multi-user/session and HTTP denial tests                                                           |
| Japanese                  | Own vocabulary, categories, activity ratings, sessions, rewards and statistics; five existing grants                                       | Multi-user DB tests, practice/unit regressions, role revocation                                    |
| Notepad                   | Own notes; Read/Create/Edit/Delete                                                                                                         | DB/browser isolation, retries and session checks                                                   |
| Dashboard                 | dashboard.read; each tile also needs its underlying module grants                                                                          | Narrow-role browser and HTTP checks                                                                |
| Work                      | Own tasks, subtasks, relationships, notes and focus; separate CRUD, scheduling and files                                                   | Two-member HTTP, foreign IDs, DB relationship/ownership triggers, read-only browser                |
| Projects                  | Own projects/stages/milestones/notes; separate CRUD; Work read prerequisite                                                                | Cross-member HTTP, project/task membership ownership, read-only controls                           |
| Calendar                  | Own events/recurrence/occasions; separate CRUD/settings; work/project markers require their grants                                         | Narrow Calendar role without Work or Japanese, cross-member event/occasion checks                  |
| Knowledge private         | Own folders/templates/articles/revisions/links; CRUD, file and export actions                                                              | Two-member HTTP; related task/project projections require corresponding reads                      |
| Knowledge publications    | Protected owner publishes an explicit text snapshot; members need Published read                                                           | Snapshot/unpublish HTTP tests; no private article, image, revision or attachment exposure          |
| Finance                   | Own accounts/categories/sources/deductions/movements/statements/refunds/reimbursements/balances; CRUD, settings, import, export, originals | Two-member HTTP workflows, private files/CSV, statement-match foreign IDs and duplicate prevention |
| People / activity types   | Own catalogs with separate Read/Manage; foreign relationships rejected                                                                     | HTTP creation/foreign IDs; database ownership constraints                                          |
| Reports                   | Own data, authorized sections only; Read/Export                                                                                            | Narrow/full member HTTP; source modules omitted without access                                     |
| Search / Quick add        | Authorized source modules/actions only, own records                                                                                        | Two-member and narrow-role HTTP, filtered shortcuts/actions                                        |
| Notifications / push      | Own inbox/devices/preferences; read/manage; source module permission required at delivery                                                  | Worker/inbox DB regressions and revocation test                                                    |
| Email                     | Own consent/recipient; Manage/Send; source report rights; worker rechecks before sending                                                   | Queue/settings/server DB regressions, disable/send serialization                                   |
| Logs                      | logs.read, own metadata, filtered by underlying module access                                                                              | Scoped query policy, HTTP denial, audit unit regressions                                           |
| Music                     | music.read; no private cross-user data                                                                                                     | API inventory/denial sweep and provider gating                                                     |

`src/lib/accounts/route-policies.json` records every declared API method as
capability-protected, owner-only, self-account, worker-secret or public-auth.
`node scripts/access-route-inventory.mjs --write` updates it intentionally; review
the diff. The unit check fails on an unreviewed route or guard change. Implicit
HEAD uses the guarded GET handler; unsupported methods remain method-not-allowed.

An inventory is not proof that every possible input has been tested. Behavioral
coverage exercises representative workflows, foreign IDs, uploads, downloads,
reports, narrow roles, revocation and UI restrictions. Real OAuth provider
consent, external delivery, physical iPhone behavior and remote CI/deployment are
separate operational checks. Future AI/portfolio features require new explicit
policies; existing roles receive no wildcard future grants.
