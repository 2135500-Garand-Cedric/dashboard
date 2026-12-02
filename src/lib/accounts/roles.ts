import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma";
import type { Actor } from "./context.mjs";
import {
  AccessError,
  allowedFields,
  assertOwnerAdministration,
} from "./policy";
import {
  validPermissions,
  CAPABILITY_GROUPS,
  OWNER_ONLY_MODULES,
} from "./capabilities";
import { appendAudit } from "@/lib/audit/writer.mjs";
import { OWNER_DATABASE_USER_ID, OWNER_GITHUB_ID } from "@/lib/owner-policy";
import { newToken, hashToken } from "./security";
import { publishStarter } from "./onboarding";

function id(value: unknown) {
  if (
    typeof value !== "number" ||
    !Number.isInteger(value) ||
    value < 1 ||
    value > 2147483647
  )
    throw new AccessError("Choose a valid record.", 400);
  return value;
}
function revision(value: unknown) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1)
    throw new AccessError("Reload this record before changing it.", 428);
  return value;
}
function text(value: unknown, label: string, maximum: number, required = true) {
  if (
    typeof value !== "string" ||
    value.length > maximum ||
    /[\u0000-\u001f\u007f]/.test(value) ||
    (required && !value.trim())
  )
    throw new AccessError(
      `Enter ${label} using ${maximum} characters or fewer.`,
      400,
    );
  return value.trim();
}
function permissions(value: unknown) {
  try {
    return validPermissions(value);
  } catch (error) {
    throw new AccessError((error as Error).message, 400);
  }
}
async function activeRole(
  db: Prisma.TransactionClient,
  roleId: unknown,
  expected?: unknown,
) {
  const role = await db.accessRole.findFirst({
    where: { id: id(roleId), active: true },
    include: { capabilities: true },
  });
  if (!role) throw new AccessError("This role is no longer available.", 404);
  if (expected !== undefined && role.revision !== revision(expected))
    throw new AccessError(
      "This role changed. Reload and review its permissions.",
      409,
    );
  return role;
}
function history(
  db: Prisma.TransactionClient,
  type: string,
  key: number | string,
  action: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
) {
  return appendAudit(db, {
    userId: OWNER_DATABASE_USER_ID,
    actorUserId: OWNER_DATABASE_USER_ID,
    actorKind: "OWNER",
    actorGithubId: OWNER_GITHUB_ID,
    category: "AUTH",
    entityType: type,
    entityId: key,
    entityReference: `${type} #${key}`,
    action,
    summary: "Access administration changed",
    force: true,
    before,
    after,
  });
}

export async function listAdministration() {
  const [users, invitations, roles, pack] = await Promise.all([
    prisma.user.findMany({
      take: 100,
      orderBy: { id: "asc" },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        active: true,
        accessVersion: true,
        accessRoleId: true,
        createdAt: true,
        lastSignedInAt: true,
        initialization: { select: { choice: true } },
        authAccounts: { select: { provider: true } },
        accessRole: {
          select: { id: true, name: true, revision: true, capabilities: true },
        },
      },
    }),
    prisma.userInvitation.findMany({
      take: 100,
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        label: true,
        expires: true,
        usedAt: true,
        revokedAt: true,
        accessRoleId: true,
        accessRole: { select: { name: true } },
      },
    }),
    prisma.accessRole.findMany({
      where: { active: true },
      orderBy: { normalizedName: "asc" },
      include: {
        capabilities: { orderBy: { capability: "asc" } },
        _count: {
          select: {
            users: true,
            invitations: {
              where: {
                usedAt: null,
                revokedAt: null,
                expires: { gt: new Date() },
              },
            },
          },
        },
      },
    }),
    prisma.vocabularyPackVersion.findFirst({
      orderBy: { id: "desc" },
      select: { id: true, wordCount: true },
    }),
  ]);
  return {
    users,
    invitations,
    roles,
    pack,
    groups: CAPABILITY_GROUPS,
    ownerOnlyModules: OWNER_ONLY_MODULES,
  };
}

export function administer(actor: Actor, value: unknown, baseUrl: string) {
  return prisma.$transaction(
    async (db) => {
      await assertOwnerAdministration(db, actor);
      const raw = allowedFields(value, [
        "action",
        "id",
        "name",
        "description",
        "capabilities",
        "revision",
        "creationKey",
        "userId",
        "accessRoleId",
        "roleRevision",
        "accessVersion",
        "active",
        "label",
      ]);
      if (raw.action === "create-role" || raw.action === "update-role") {
        const creating = raw.action === "create-role";
        allowedFields(
          raw,
          creating
            ? ["action", "name", "description", "capabilities", "creationKey"]
            : [
                "action",
                "id",
                "revision",
                "name",
                "description",
                "capabilities",
              ],
        );
        const name = text(raw.name, "a role name", 80),
          normalizedName = name.toLowerCase().normalize("NFKC");
        if (
          [
            "owner",
            "admin",
            "administrator",
            "superadmin",
            "system",
            "no access",
          ].includes(normalizedName)
        )
          throw new AccessError(
            "This name is reserved for system access.",
            400,
          );
        const description = text(
          raw.description ?? "",
          "a description",
          500,
          false,
        );
        const grants = permissions(raw.capabilities);
        if (creating) {
          if (
            typeof raw.creationKey !== "string" ||
            !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
              raw.creationKey,
            )
          )
            throw new AccessError("A save identifier is required.", 400);
          const existing = await db.accessRole.findUnique({
            where: { creationKey: raw.creationKey },
            include: { capabilities: true },
          });
          if (existing) {
            if (
              !existing.active ||
              existing.revision !== 1 ||
              existing.name !== name ||
              existing.description !== description ||
              JSON.stringify(
                permissions(existing.capabilities.map((row) => row.capability)),
              ) !== JSON.stringify(grants)
            )
              throw new AccessError(
                "This save identifier was already used. Reload before creating another role.",
                409,
              );
            return { role: existing };
          }
          if ((await db.accessRole.count({ where: { active: true } })) >= 100)
            throw new AccessError(
              "Retire unused roles before creating more (maximum 100).",
              400,
            );
          const role = await db.accessRole.create({
            data: {
              name,
              normalizedName,
              description,
              creationKey: raw.creationKey,
              capabilities: {
                create: grants.map((capability) => ({ capability })),
              },
            },
          });
          await history(db, "access-role", role.id, "role.created", null, {
            type: grants.join(","),
            revision: 1,
          });
          return { role };
        }
        const role = await activeRole(db, raw.id, raw.revision);
        if (role.builtIn && role.normalizedName === "no access")
          throw new AccessError("The No access role is protected.");
        await db.accessRoleCapability.deleteMany({
          where: { roleId: role.id },
        });
        const saved = await db.accessRole.update({
          where: { id: role.id },
          data: {
            name,
            normalizedName,
            description,
            revision: { increment: 1 },
            capabilities: {
              create: grants.map((capability) => ({ capability })),
            },
          },
        });
        await db.user.updateMany({
          where: { accessRoleId: role.id },
          data: { accessVersion: { increment: 1 } },
        });
        await history(
          db,
          "access-role",
          role.id,
          "role.updated",
          {
            type: role.capabilities
              .map((row) => row.capability)
              .sort()
              .join(","),
            revision: role.revision,
          },
          { type: grants.join(","), revision: saved.revision },
        );
        return { role: saved };
      }
      if (raw.action === "delete-role") {
        allowedFields(raw, ["action", "id", "revision"]);
        const role = await activeRole(db, raw.id, raw.revision);
        if (role.builtIn)
          throw new AccessError("Built-in roles cannot be deleted.");
        if (
          (await db.user.count({ where: { accessRoleId: role.id } })) ||
          (await db.userInvitation.count({
            where: {
              accessRoleId: role.id,
              usedAt: null,
              revokedAt: null,
              expires: { gt: new Date() },
            },
          }))
        )
          throw new AccessError(
            "Reassign members and revoke pending invitations before deleting this role.",
            409,
          );
        await db.accessRole.update({
          where: { id: role.id },
          data: { active: false, revision: { increment: 1 } },
        });
        await history(
          db,
          "access-role",
          role.id,
          "role.deleted",
          { active: true },
          { active: false },
        );
        return {};
      }
      if (raw.action === "invite") {
        allowedFields(raw, ["action", "label", "accessRoleId", "roleRevision"]);
        const label = text(raw.label, "an invitation label", 100);
        const role = await activeRole(db, raw.accessRoleId, raw.roleRevision);
        if (
          (await db.userInvitation.count({
            where: {
              usedAt: null,
              revokedAt: null,
              expires: { gt: new Date() },
            },
          })) >= 50
        )
          throw new AccessError(
            "Revoke unused invitations first (maximum 50 active invitations).",
            400,
          );
        const token = newToken();
        const invite = await db.userInvitation.create({
          data: {
            label,
            tokenHash: hashToken(token),
            accessRoleId: role.id,
            expires: new Date(Date.now() + 7 * 86400000),
          },
        });
        await history(db, "invitation", invite.id, "invitation.created", null, {
          type: String(role.id),
        });
        const url = new URL("/invite", baseUrl);
        url.hash = `token=${token}`;
        return { url: url.href };
      }
      if (raw.action === "revoke-invite") {
        allowedFields(raw, ["action", "id"]);
        if (typeof raw.id !== "string" || !/^[a-f0-9-]{36}$/.test(raw.id))
          throw new AccessError("Choose an invitation.", 400);
        await db.userInvitation.update({
          where: { id: raw.id },
          data: { revokedAt: new Date() },
        });
        await history(db, "invitation", raw.id, "invitation.revoked", null, {
          active: false,
        });
        return {};
      }
      if (raw.action === "publish") {
        allowedFields(raw, ["action"]);
        const pack = await publishStarter(db);
        await history(
          db,
          "settings",
          OWNER_DATABASE_USER_ID,
          "vocabulary.pack_published",
          null,
          { count: pack.wordCount },
        );
        return { pack: { id: pack.id, wordCount: pack.wordCount } };
      }
      if (!["update", "revoke-sessions"].includes(String(raw.action)))
        throw new AccessError("Choose a management action.", 400);
      allowedFields(
        raw,
        raw.action === "update"
          ? [
              "action",
              "userId",
              "accessRoleId",
              "roleRevision",
              "accessVersion",
              "active",
            ]
          : ["action", "userId", "accessVersion"],
      );
      const user = await db.user.findFirst({
        where: { id: id(raw.userId), role: "MEMBER" },
      });
      if (!user || user.id === OWNER_DATABASE_USER_ID)
        throw new AccessError(
          "Choose a member account. Owner access is protected.",
          403,
        );
      if (user.accessVersion !== revision(raw.accessVersion))
        throw new AccessError(
          "This member changed. Reload before saving.",
          409,
        );
      if (raw.action === "update") {
        if (typeof raw.active !== "boolean")
          throw new AccessError("Choose active or suspended.", 400);
        const role = await activeRole(db, raw.accessRoleId, raw.roleRevision);
        await db.user.update({
          where: { id: user.id },
          data: {
            accessRoleId: role.id,
            active: raw.active,
            accessVersion: { increment: 1 },
          },
        });
        await history(
          db,
          "member",
          user.id,
          "member.role_changed",
          { type: String(user.accessRoleId), active: user.active },
          { type: String(role.id), active: raw.active },
        );
      }
      if (raw.action === "revoke-sessions" || raw.active === false) {
        await db.pushSubscription.updateMany({
          where: { userId: user.id },
          data: { active: false },
        });
        await db.pushDelivery.updateMany({
          where: { subscription: { userId: user.id }, status: "PENDING" },
          data: { status: "SKIPPED", errorCode: "DISABLED", leaseUntil: null },
        });
        await db.authSession.deleteMany({ where: { userId: user.id } });
        await db.authLinkIntent.deleteMany({ where: { userId: user.id } });
        await history(db, "member", user.id, "member.sessions_revoked", null, {
          active: false,
        });
      }
      return {};
    },
    { timeout: 20000 },
  );
}
