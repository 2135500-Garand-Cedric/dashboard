"use client";

import { useCallback, useEffect, useState } from "react";
import {
  UserPlusIcon,
  ShieldCheckIcon,
  KeyIcon,
  ArrowPathIcon,
  ClipboardDocumentIcon,
  PencilSquareIcon,
  TrashIcon,
  EyeIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";
import {
  CAPABILITY_GROUPS,
  MEMBER_PAGES,
  OWNER_ONLY_MODULES,
  prerequisites,
  type Capability,
} from "@/lib/accounts/capabilities";
import TaskModal from "@/components/shared/TaskModal";
import { useSnackbar } from "@/context/SnackbarContext";
import { useDateTime } from "@/context/SettingsContext";

type Role = {
  id: number;
  name: string;
  description: string;
  revision: number;
  builtIn: boolean;
  normalizedName: string;
  capabilities: { capability: string }[];
  _count: { users: number; invitations: number };
};
type Member = {
  id: number;
  name: string | null;
  email: string | null;
  role: string;
  active: boolean;
  accessVersion: number;
  accessRoleId: number | null;
  accessRole: { name: string; capabilities: { capability: string }[] } | null;
  createdAt: string;
  lastSignedInAt: string | null;
  initialization: { choice: string } | null;
  authAccounts: { provider: string }[];
};
type Invite = {
  id: string;
  label: string;
  expires: string;
  usedAt: string | null;
  revokedAt: string | null;
  accessRole: { name: string };
};
type Data = {
  users: Member[];
  invitations: Invite[];
  roles: Role[];
  pack: { id: number; wordCount: number } | null;
};
type RoleDraft = {
  id?: number;
  revision?: number;
  name: string;
  description: string;
  capabilities: Capability[];
  creationKey?: string;
};
const button =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-card-border px-3 py-2 text-sm font-medium hover:bg-white/5 disabled:opacity-40";
const field =
  "mt-1 block min-h-11 w-full rounded-lg border border-card-border bg-card-bg p-3";

export default function UserManagement() {
  const { showMessage } = useSnackbar();
  const { formatInstant } = useDateTime();
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"Users" | "Roles" | "Invitations">("Users");
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Member | null>(null);
  const [assignment, setAssignment] = useState<Role | null>(null);
  const [active, setActive] = useState(true);
  const [roleDraft, setRoleDraft] = useState<RoleDraft | null>(null);
  const [preview, setPreview] = useState<Role | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [label, setLabel] = useState("");
  const [inviteRole, setInviteRole] = useState<Role | null>(null);
  const [url, setUrl] = useState("");
  const [confirm, setConfirm] = useState<{
    message: string;
    command: Record<string, unknown>;
    after?: () => void;
  } | null>(null);

  const reload = useCallback(async () => {
    try {
      const response = await fetch("/api/admin/users", { cache: "no-store" });
      const value = await response.json();
      if (!response.ok)
        throw new Error(value.error || "Unable to load accounts.");
      setData(value);
      setError("");
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Unable to load accounts.",
      );
    }
  }, []);
  useEffect(() => {
    void reload();
  }, [reload]);

  async function command(body: Record<string, unknown>) {
    if (busy) return null;
    setBusy(true);
    try {
      const response = await fetch("/api/admin/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const value = await response.json();
      if (!response.ok)
        throw new Error(value.error || "Unable to save access.");
      await reload();
      showMessage("Change saved.");
      return value;
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Unable to save.");
      return null;
    } finally {
      setBusy(false);
    }
  }
  function toggle(capability: Capability, checked: boolean) {
    if (!roleDraft) return;
    let grants = new Set(roleDraft.capabilities);
    if (checked) {
      const add = (key: Capability) => {
        if (grants.has(key)) return;
        grants.add(key);
        for (const required of prerequisites[key] || []) add(required);
      };
      add(capability);
    } else {
      grants.delete(capability);
      let changed = true;
      while (changed) {
        changed = false;
        for (const key of grants) {
          if (
            (prerequisites[key] || []).some((required) => !grants.has(required))
          ) {
            grants.delete(key);
            changed = true;
          }
        }
      }
    }
    setRoleDraft({ ...roleDraft, capabilities: [...grants] });
  }
  const showInvite = () => {
    setInviteOpen(true);
    setLabel("");
    setUrl("");
    setInviteRole(null);
  };
  const roleSelect = (
    value: Role | null,
    change: (role: Role | null) => void,
    title: string,
  ) => (
    <label className="block">
      {title}
      <select
        aria-label={title}
        required
        className={field}
        value={value?.id || ""}
        onChange={(event) =>
          change(
            data?.roles.find(
              (role) => role.id === Number(event.target.value),
            ) || null,
          )
        }
      >
        <option value="">Choose a role</option>
        {data?.roles.map((role) => (
          <option key={role.id} value={role.id}>
            {role.name}
          </option>
        ))}
      </select>
    </label>
  );
  const grantList = (role: { capabilities: { capability: string }[] }) => (
    <ul className="space-y-1 text-sm">
      {CAPABILITY_GROUPS.flatMap((group) =>
        group.capabilities
          .filter((capability) =>
            role.capabilities.some((row) => row.capability === capability.key),
          )
          .map((capability) => (
            <li key={capability.key}>
              {group.name} · {capability.label}
            </li>
          )),
      )}
      {!role.capabilities.length && <li>Account settings only</li>}
    </ul>
  );

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-2 text-2xl font-bold">
          <ShieldCheckIcon className="h-7 w-7 text-blue-400" />
          User management
        </h1>
        <div className="flex flex-wrap gap-2">
          <button
            className={`${button} border-blue-500/40`}
            disabled={busy}
            onClick={showInvite}
          >
            <UserPlusIcon className="h-5 w-5" />
            Invite someone
          </button>
          <button
            className={button}
            disabled={busy}
            onClick={() => void reload()}
          >
            <ArrowPathIcon className="h-4 w-4" />
            Refresh
          </button>
        </div>
      </header>
      <nav
        className="flex flex-wrap gap-2"
        aria-label="User management sections"
      >
        {(["Users", "Roles", "Invitations"] as const).map((name) => (
          <button
            key={name}
            className={`${button} ${tab === name ? "border-blue-400 bg-blue-500/10 text-blue-400" : ""}`}
            aria-pressed={tab === name}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </nav>
      {error && (
        <p role="alert" className="text-rose-400">
          {error}{" "}
          <button className={button} onClick={() => void reload()}>
            Retry
          </button>
        </p>
      )}
      {!data && !error && <p role="status">Loading accounts…</p>}
      {data && tab === "Users" && (
        <>
          <section className="card flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="font-semibold">Starter vocabulary</h2>
              <p>
                {data.pack?.wordCount ?? 0} words · Version{" "}
                {data.pack?.id ?? "—"}
              </p>
            </div>
            <button
              className={`${button} border-emerald-500/40`}
              disabled={busy}
              onClick={() =>
                setConfirm({
                  message:
                    "Publish your current vocabulary for future starter setups? Existing copies stay independent.",
                  command: { action: "publish" },
                })
              }
            >
              Publish current vocabulary
            </button>
          </section>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {data.users.map((user) => (
              <article key={user.id} className="card min-w-0 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <h2 className="break-words text-lg font-semibold">
                    {user.name || `Account #${user.id}`}
                  </h2>
                  <span
                    className={`rounded-full border px-2 py-1 text-xs ${user.active ? "border-emerald-500/40" : "border-rose-500/40"}`}
                  >
                    {user.role === "OWNER"
                      ? "Owner"
                      : user.active
                        ? "Active"
                        : "Suspended"}
                  </span>
                </div>
                <p className="break-words text-sm text-foreground/60">
                  {user.email || "No verified contact email"}
                </p>
                <p className="font-medium text-blue-400">
                  {user.role === "OWNER"
                    ? "Protected owner · all modules"
                    : user.accessRole?.name || "No module access"}
                </p>
                <p className="text-sm">
                  {user.authAccounts
                    .map((account) =>
                      account.provider === "github" ? "GitHub" : "Google",
                    )
                    .join(" · ") || "No sign-in method"}
                </p>
                <p className="text-xs text-foreground/60">
                  Last sign-in:{" "}
                  {user.lastSignedInAt
                    ? formatInstant(user.lastSignedInAt)
                    : "Not recorded"}
                </p>
                {user.role !== "OWNER" && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      className={`${button} border-blue-500/40`}
                      disabled={busy}
                      onClick={() => {
                        setSelected(user);
                        setActive(user.active);
                        setAssignment(
                          data.roles.find(
                            (role) => role.id === user.accessRoleId,
                          ) || null,
                        );
                      }}
                    >
                      <PencilSquareIcon className="h-4 w-4" />
                      Edit access
                    </button>
                    <button
                      className={`${button} border-amber-500/40`}
                      disabled={busy}
                      onClick={() =>
                        setConfirm({
                          message: `Sign ${user.name || "this member"} out on all devices?`,
                          command: {
                            action: "revoke-sessions",
                            userId: user.id,
                            accessVersion: user.accessVersion,
                          },
                        })
                      }
                    >
                      <KeyIcon className="h-4 w-4" />
                      Revoke sessions
                    </button>
                  </div>
                )}
              </article>
            ))}
          </div>
        </>
      )}
      {data && tab === "Roles" && (
        <>
          <button
            className={`${button} border-blue-500/40`}
            onClick={() =>
              setRoleDraft({
                name: "",
                description: "",
                capabilities: [],
                creationKey: crypto.randomUUID(),
              })
            }
          >
            <PlusIcon className="h-4 w-4" />
            Create role
          </button>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {data.roles.map((role) => (
              <article key={role.id} className="card space-y-3">
                <h2 className="text-lg font-semibold">{role.name}</h2>
                <p className="text-sm text-foreground/60">{role.description}</p>
                <p className="text-sm">
                  {role._count.users} members · {role._count.invitations}{" "}
                  pending invitations
                </p>
                {grantList(role)}
                <div className="flex flex-wrap gap-2">
                  <button className={button} onClick={() => setPreview(role)}>
                    <EyeIcon className="h-4 w-4" />
                    Access preview
                  </button>
                  {role.normalizedName !== "no access" && (
                    <button
                      className={`${button} border-blue-500/40`}
                      onClick={() =>
                        setRoleDraft({
                          id: role.id,
                          revision: role.revision,
                          name: role.name,
                          description: role.description,
                          capabilities: role.capabilities.map(
                            (row) => row.capability as Capability,
                          ),
                        })
                      }
                    >
                      <PencilSquareIcon className="h-4 w-4" />
                      Edit role
                    </button>
                  )}
                  {!role.builtIn && (
                    <button
                      className={`${button} border-rose-500/40`}
                      disabled={
                        !!role._count.users || !!role._count.invitations || busy
                      }
                      onClick={() =>
                        setConfirm({
                          message: `Delete the unused role “${role.name}”?`,
                          command: {
                            action: "delete-role",
                            id: role.id,
                            revision: role.revision,
                          },
                        })
                      }
                    >
                      <TrashIcon className="h-4 w-4" />
                      Delete role
                    </button>
                  )}
                </div>
              </article>
            ))}
          </div>
          <section className="card space-y-2">
            <h2 className="font-semibold">Owner administration</h2>
            <p className="text-sm text-foreground/60">
              Administration stays reserved to the protected owner. Module
              grants always apply to each member’s own data.
            </p>
            <p className="text-sm">{OWNER_ONLY_MODULES.join(" · ")}</p>
          </section>
        </>
      )}
      {data && tab === "Invitations" && (
        <section className="space-y-3">
          {!data.invitations.length && (
            <div className="card">No invitations yet.</div>
          )}
          {data.invitations.map((invite) => {
            const state = invite.usedAt
              ? "Used"
              : invite.revokedAt
                ? "Revoked"
                : new Date(invite.expires) < new Date()
                  ? "Expired"
                  : "Available";
            return (
              <article
                key={invite.id}
                className="card flex flex-wrap items-center justify-between gap-3"
              >
                <div>
                  <h2 className="font-semibold">{invite.label}</h2>
                  <p className="text-sm">
                    {invite.accessRole.name} · {state}
                  </p>
                  <p className="text-xs text-foreground/60">
                    Expires {formatInstant(invite.expires)}
                  </p>
                </div>
                {state === "Available" && (
                  <button
                    className={`${button} border-rose-500/40`}
                    disabled={busy}
                    onClick={() =>
                      setConfirm({
                        message: `Revoke the invitation for ${invite.label}?`,
                        command: { action: "revoke-invite", id: invite.id },
                      })
                    }
                  >
                    Revoke
                  </button>
                )}
              </article>
            );
          })}
        </section>
      )}

      <TaskModal
        open={!!selected}
        title={`Access for ${selected?.name || "member"}`}
        busy={busy}
        onClose={() => setSelected(null)}
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!selected || !assignment) return;
            setConfirm({
              message: `Assign ${assignment.name} to ${selected.name || "this member"}${active ? "" : " and suspend their account"}?`,
              command: {
                action: "update",
                userId: selected.id,
                accessRoleId: assignment.id,
                roleRevision: assignment.revision,
                accessVersion: selected.accessVersion,
                active,
              },
              after: () => setSelected(null),
            });
          }}
        >
          {roleSelect(assignment, setAssignment, "Access role")}
          {assignment && (
            <div className="rounded-lg border border-card-border p-3">
              {grantList(assignment)}
            </div>
          )}
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={active}
              onChange={(event) => setActive(event.target.checked)}
            />
            Account active
          </label>
          <button
            className={`${button} border-blue-500/40`}
            disabled={busy || !assignment}
          >
            Review access change
          </button>
        </form>
      </TaskModal>
      <TaskModal
        open={!!roleDraft}
        title={roleDraft?.id ? "Edit role" : "Create role"}
        busy={busy}
        onClose={() => setRoleDraft(null)}
      >
        {roleDraft && (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              const { id, revision, ...create } = roleDraft;
              const payload = id
                ? {
                    action: "update-role",
                    id,
                    revision,
                    name: roleDraft.name,
                    description: roleDraft.description,
                    capabilities: roleDraft.capabilities,
                  }
                : { action: "create-role", ...create };
              const current = data?.roles.find((role) => role.id === id);
              setConfirm({
                message: `Save ${roleDraft.name} with ${roleDraft.capabilities.length} permissions? This affects ${current?._count.users || 0} members and ${current?._count.invitations || 0} pending invitations.${
                  id
                    ? " Members: " +
                      (data?.users
                        .filter((user) => user.accessRoleId === id)
                        .map((user) => user.name || `Account #${user.id}`)
                        .join(", ") || "none") +
                      "."
                    : ""
                }`,
                command: payload,
                after: () => setRoleDraft(null),
              });
            }}
          >
            <label className="block">
              Role name
              <input
                required
                maxLength={80}
                className={field}
                value={roleDraft.name}
                onChange={(event) =>
                  setRoleDraft({ ...roleDraft, name: event.target.value })
                }
              />
            </label>
            <label className="block">
              Description
              <textarea
                maxLength={500}
                className={field}
                value={roleDraft.description}
                onChange={(event) =>
                  setRoleDraft({
                    ...roleDraft,
                    description: event.target.value,
                  })
                }
              />
            </label>
            {CAPABILITY_GROUPS.map((group) => (
              <fieldset
                key={group.name}
                className="space-y-3 rounded-lg border border-card-border p-3"
              >
                <legend className="px-1 font-semibold">{group.name}</legend>
                <p className="text-xs text-foreground/60">{group.scope}</p>
                {group.capabilities.map((capability) => (
                  <label
                    key={capability.key}
                    className="flex items-start gap-2"
                  >
                    <input
                      className="mt-1"
                      type="checkbox"
                      checked={roleDraft.capabilities.includes(capability.key)}
                      onChange={(event) =>
                        toggle(capability.key, event.target.checked)
                      }
                    />
                    {capability.label}
                  </label>
                ))}
              </fieldset>
            ))}
            <p className="text-xs text-foreground/60">
              Write permissions include the required View permission. Removing
              View also removes dependent actions.
            </p>
            <button className={`${button} border-blue-500/40`} disabled={busy}>
              Review role
            </button>
          </form>
        )}
      </TaskModal>
      <TaskModal
        open={!!preview}
        title={`Access preview · ${preview?.name || ""}`}
        onClose={() => setPreview(null)}
      >
        {preview && (
          <div className="space-y-4">
            <h3 className="font-semibold">Visible navigation</h3>
            <ul className="list-inside list-disc">
              {MEMBER_PAGES.filter((page) =>
                preview.capabilities.some(
                  (row) => row.capability === page.capability,
                ),
              ).map((page) => (
                <li key={page.href}>{page.name}</li>
              ))}
              <li>Settings · My account</li>
            </ul>
            <h3 className="font-semibold">Allowed actions</h3>
            {grantList(preview)}
            <p className="text-sm text-foreground/60">
              Own records only. This preview does not sign in as a member or
              load their data.
            </p>
          </div>
        )}
      </TaskModal>
      <TaskModal
        open={inviteOpen}
        title="Invite someone"
        busy={busy}
        onClose={() => setInviteOpen(false)}
      >
        {url ? (
          <div className="space-y-4">
            <p>
              This single-use link expires in seven days. Copy it now; it cannot
              be retrieved later.
            </p>
            <input
              aria-label="Invitation link"
              readOnly
              value={url}
              className={field}
            />
            <button
              className={button}
              onClick={() =>
                void navigator.clipboard
                  .writeText(url)
                  .then(() => showMessage("Invitation copied."))
                  .catch(() =>
                    showMessage("Select the link and copy it manually."),
                  )
              }
            >
              <ClipboardDocumentIcon className="h-4 w-4" />
              Copy link
            </button>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!inviteRole) return;
              const result = await command({
                action: "invite",
                label,
                accessRoleId: inviteRole.id,
                roleRevision: inviteRole.revision,
              });
              if (result) setUrl(result.url);
            }}
          >
            <label className="block">
              Invitation label
              <input
                required
                maxLength={100}
                className={field}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
            </label>
            {roleSelect(inviteRole, setInviteRole, "Invitation role")}
            {inviteRole && grantList(inviteRole)}
            <p className="text-xs text-foreground/60">
              The role's current permissions apply when this invitation is
              accepted.
            </p>
            <button
              className={`${button} border-blue-500/40`}
              disabled={busy || !inviteRole}
            >
              Create invitation link
            </button>
          </form>
        )}
      </TaskModal>
      <TaskModal
        open={!!confirm}
        title="Confirm access change"
        busy={busy}
        onClose={() => setConfirm(null)}
      >
        <p>{confirm?.message}</p>
        <div className="mt-5 flex flex-wrap gap-3">
          <button
            className={`${button} border-amber-500/50`}
            disabled={busy}
            onClick={async () => {
              if (!confirm) return;
              if (await command(confirm.command)) {
                confirm.after?.();
                setConfirm(null);
              }
            }}
          >
            Confirm
          </button>
          <button
            className={button}
            disabled={busy}
            onClick={() => setConfirm(null)}
          >
            Cancel
          </button>
        </div>
      </TaskModal>
    </div>
  );
}
