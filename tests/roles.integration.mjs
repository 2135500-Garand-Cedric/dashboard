import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { accountModules } from "./helpers/accounts.mjs";

test(
  "role administration, invite authority, live revocation, transaction ordering, and own-data isolation",
  {
    skip: process.env.RUN_ROLES_DB_TEST !== "1",
    timeout: 120000,
  },
  async (t) => {
    assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
    assert.equal(new URL(process.env.DATABASE_URL).hostname, "work-db");
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient({ log: [] });
    let claims = null;
    const loader = accountModules(db, {
      "@/lib/auth": { authOptions: {} },
      "next-auth/next": { getServerSession: async () => claims },
    });
    const service = loader.load("src/lib/accounts/roles.ts");
    const access = loader.load("src/lib/accounts/access.ts");
    const policy = loader.load("src/lib/accounts/policy.ts");
    const notes = loader.load("src/lib/notepad/server.ts");
    const identity = loader.load("src/lib/accounts/identity.ts");
    const prefix = `Roles ${randomUUID()}`;
    const members = [],
      roleIds = [];
    const sessionIds = [];
    const base = "http://localhost:3004";
    const owner = await db.user.upsert({
      where: { id: 1 },
      create: { id: 1, role: "OWNER", name: "Role test owner" },
      update: { role: "OWNER", active: true },
    });
    await db.$executeRaw`SELECT setval(pg_get_serial_sequence('"User"', 'id'), GREATEST((SELECT max(id) FROM "User"), 1), true)`;
    await db.japaneseInitialization.upsert({
      where: { userId: 1 },
      create: { userId: 1, choice: "EMPTY" },
      update: {},
    });
    async function session(user) {
      const row = await db.authSession.create({
        data: {
          userId: user.id,
          tokenHash: createHash("sha256").update(randomBytes(32)).digest("hex"),
          expires: new Date(Date.now() + 3600000),
        },
      });
      sessionIds.push(row.id);
      return {
        id: user.id,
        sessionId: row.id,
        role: user.role,
        initialized: true,
        permissions: [],
      };
    }
    const admin = await session(owner);
    const manage = (body) => service.administer(admin, body, base);
    let writer, reader, a, b, aa, ba;
    try {
      await t.test(
        "owner creates retry-safe roles and only supported explicit grants are accepted",
        async () => {
          const payload = {
            action: "create-role",
            name: prefix + " writer",
            description: "Own notes",
            creationKey: randomUUID(),
            capabilities: [
              "notepad.read",
              "notepad.create",
              "notepad.update",
              "notepad.delete",
            ],
          };
          writer = (await manage(payload)).role;
          roleIds.push(writer.id);
          assert.equal((await manage(payload)).role.id, writer.id);
          reader = (
            await manage({
              ...payload,
              name: prefix + " reader",
              creationKey: randomUUID(),
              capabilities: ["notepad.read"],
            })
          ).role;
          roleIds.push(reader.id);
          for (const change of [
            { capabilities: ["finance.unknown"] },
            { capabilities: ["notepad.update"] },
            { name: "Owner" },
            { builtIn: true },
          ])
            await assert.rejects(() =>
              manage({
                ...payload,
                name: prefix + " invalid",
                creationKey: randomUUID(),
                ...change,
              }),
            );
          await assert.rejects(
            () =>
              manage({
                action: "update-role",
                id: writer.id,
                revision: 99,
                name: writer.name,
                description: "",
                capabilities: ["notepad.read"],
              }),
            /changed/,
          );
        },
      );
      await t.test(
        "member access comes from its assigned role, not legacy rows or client claims",
        async () => {
          a = await db.user.create({
            data: { name: prefix + " a", accessRoleId: writer.id },
          });
          members.push(a.id);
          b = await db.user.create({
            data: { name: prefix + " b", accessRoleId: reader.id },
          });
          members.push(b.id);
          aa = await session(a);
          ba = await session(b);
          await db.userPermission.create({
            data: { userId: b.id, capability: "japanese.practice" },
          });
          claims = {
            authUserId: b.id,
            sessionId: ba.sessionId,
            role: "OWNER",
            permissions: ["japanese.practice"],
          };
          const actor = await access.getActor();
          assert.equal(actor.role, "MEMBER");
          assert.deepEqual(actor.permissions, ["notepad.read"]);
          assert.equal(
            (await access.requirePermission("notepad.create")).status,
            403,
          );
          assert.equal(
            await access.requirePermission("notepad.read"),
            null,
            "Notepad does not require Japanese initialization",
          );
          claims = { authUserId: a.id, sessionId: aa.sessionId };
          const actual = await access.getActor();
          assert.ok(actual.permissions.includes("notepad.create"));
          const note = await loader.context.runAsActor(aa, () =>
            notes.createNote(a.id, {
              body: "Private A",
              creationKey: randomUUID(),
            }),
          );
          await assert.rejects(
            () => notes.getNote(b.id, note.id),
            /no longer available/,
          );
          assert.equal(
            (await notes.listNotes(b.id, new URLSearchParams())).total,
            0,
          );
          await assert.rejects(
            () =>
              loader.context.runAsActor(ba, () =>
                notes.createNote(b.id, {
                  body: "Denied",
                  creationKey: randomUUID(),
                }),
              ),
            /access changed/,
          );
          await assert.rejects(
            () =>
              service.administer(
                aa,
                { action: "delete-role", id: reader.id, revision: 1 },
                base,
              ),
            /Owner access/,
          );
        },
      );
      await t.test(
        "role assignment needs fresh owner authentication, revisions, and cannot target owner",
        async () => {
          await assert.rejects(
            () => manage({ action: "delete-role", id: reader.id, revision: 1 }),
            /Reassign/,
          );
          await assert.rejects(
            () =>
              manage({
                action: "update",
                userId: 1,
                accessVersion: 1,
                accessRoleId: reader.id,
                roleRevision: 1,
                active: true,
              }),
            /protected/,
          );
          await db.authSession.update({
            where: { id: admin.sessionId },
            data: { authenticatedAt: new Date(Date.now() - 11 * 60000) },
          });
          await assert.rejects(
            () =>
              manage({
                action: "update",
                userId: a.id,
                accessVersion: 1,
                accessRoleId: reader.id,
                roleRevision: 1,
                active: true,
              }),
            (error) => error.status === 428,
          );
          await db.authSession.update({
            where: { id: admin.sessionId },
            data: { authenticatedAt: new Date() },
          });
          await manage({
            action: "update",
            userId: a.id,
            accessVersion: 1,
            accessRoleId: reader.id,
            roleRevision: 1,
            active: true,
          });
          claims = { authUserId: a.id, sessionId: aa.sessionId };
          assert.deepEqual((await access.getActor()).permissions, [
            "notepad.read",
          ]);
          await assert.rejects(
            () =>
              loader.context.runAsActor(aa, () =>
                notes.createNote(a.id, {
                  body: "Old actor must not work",
                  creationKey: randomUUID(),
                }),
              ),
            (error) => error.status === 403,
          );
          await assert.rejects(
            () =>
              manage({
                action: "update",
                userId: a.id,
                accessVersion: 1,
                accessRoleId: writer.id,
                roleRevision: 1,
                active: true,
              }),
            /changed/,
          );
          await manage({
            action: "update",
            userId: a.id,
            accessVersion: 2,
            accessRoleId: writer.id,
            roleRevision: 1,
            active: true,
          });
        },
      );
      await t.test(
        "serializable writers cannot use a snapshot from before permission revocation",
        async () => {
          let ready, proceed, held, release;
          const started = new Promise((resolve) => (ready = resolve)),
            continueWrite = new Promise((resolve) => (proceed = resolve));
          const adminHeld = new Promise((resolve) => (held = resolve)),
            releaseAdmin = new Promise((resolve) => (release = resolve));
          const pending = db.$transaction(
            async (tx) => {
              await tx.$queryRaw`SELECT "accessVersion" FROM "User" WHERE id = ${a.id}`;
              ready();
              await continueWrite;
              await policy.assertWriteAccess(tx, "notepad.create", aa);
              await tx.notepadNote.create({
                data: {
                  userId: a.id,
                  body: "STALE WRITE",
                  creationKey: randomUUID(),
                },
              });
            },
            { isolationLevel: "Serializable", timeout: 15000 },
          );
          const rejected = assert.rejects(
            pending,
            (error) =>
              error.code === "P2034" ||
              error.code === "P2010" ||
              [403, 409].includes(error.status),
          );
          await started;
          const revoke = db.$transaction(
            async (tx) => {
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(94740, 1)`;
              await tx.accessRoleCapability.deleteMany({
                where: { roleId: writer.id, capability: "notepad.create" },
              });
              await tx.accessRole.update({
                where: { id: writer.id },
                data: { revision: { increment: 1 } },
              });
              await tx.user.updateMany({
                where: { accessRoleId: writer.id },
                data: { accessVersion: { increment: 1 } },
              });
              held();
              await releaseAdmin;
            },
            { timeout: 15000 },
          );
          await adminHeld;
          proceed();
          await new Promise((resolve) => setTimeout(resolve, 75));
          release();
          await revoke;
          await rejected;
          assert.equal(
            await db.notepadNote.count({ where: { body: "STALE WRITE" } }),
            0,
          );
          writer = await db.accessRole.findUnique({ where: { id: writer.id } });
        },
      );
      await t.test(
        "invitation role is chosen by the server and replay cannot reassign accounts",
        async () => {
          const result = await manage({
            action: "invite",
            label: prefix,
            accessRoleId: reader.id,
            roleRevision: reader.revision,
          });
          const token = new URL(result.url).hash.slice("#token=".length);
          const subject = "fixture-" + randomUUID();
          const input = {
            provider: "github",
            subject,
            email: null,
            name: prefix,
            verified: false,
            invite: token,
            role: "OWNER",
            permissions: ["admin"],
          };
          assert.equal(await identity.authorizeIdentity(input), true);
          const identityRow = await db.authAccount.findUnique({
            where: {
              provider_providerAccountId: {
                provider: "github",
                providerAccountId: subject,
              },
            },
            include: { user: true },
          });
          members.push(identityRow.userId);
          assert.equal(identityRow.user.role, "MEMBER");
          assert.equal(identityRow.user.accessRoleId, reader.id);
          assert.equal(
            await identity.authorizeIdentity({
              ...input,
              subject: subject + "-replay",
            }),
            false,
          );
          const fresh = await db.user.findUnique({
            where: { id: identityRow.userId },
          });
          assert.equal(fresh.accessRoleId, reader.id);
          await assert.rejects(
            () =>
              loader
                .load("src/lib/accounts/onboarding.ts")
                .initializeJapanese(fresh.id, {
                  name: "bad",
                  timeZone: "UTC",
                  choice: "EMPTY",
                  role: "OWNER",
                }),
            /unsupported/,
          );
        },
      );
      await t.test(
        "suspension and session expiry fail closed and access audit omits tokens",
        async () => {
          const current = await db.user.findUnique({ where: { id: b.id } });
          await manage({
            action: "update",
            userId: b.id,
            accessVersion: current.accessVersion,
            accessRoleId: reader.id,
            roleRevision: reader.revision,
            active: false,
          });
          claims = { authUserId: b.id, sessionId: ba.sessionId };
          assert.equal(await access.getActor(), null);
          const logs = await db.auditEvent.findMany({
            where: { action: { startsWith: "role." } },
          });
          assert.ok(logs.length > 0);
          assert.ok(!JSON.stringify(logs).includes("tokenHash"));
          assert.ok(logs.some((row) => row.changes.type));
        },
      );
      await t.test(
        "description-only role edits still leave an audit event without storing the description",
        async () => {
          const before = await db.auditEvent.count({
            where: { action: "role.updated", entityId: String(reader.id) },
          });
          await manage({
            action: "update-role",
            id: reader.id,
            revision: reader.revision,
            name: reader.name,
            description: "private description text",
            capabilities: ["notepad.read"],
          });
          const logs = await db.auditEvent.findMany({
            where: { action: "role.updated", entityId: String(reader.id) },
          });
          assert.equal(logs.length, before + 1);
          assert.equal(
            JSON.stringify(logs).includes("private description text"),
            false,
          );
        },
      );
    } finally {
      await db.auditEvent.deleteMany({ where: { userId: { in: members } } });
      await db.userInvitation.deleteMany({ where: { label: prefix } });
      await db.notepadNote.deleteMany({ where: { userId: { in: members } } });
      await db.user.deleteMany({ where: { id: { in: members } } });
      await db.accessRole.deleteMany({ where: { id: { in: roleIds } } });
      await db.authSession.deleteMany({ where: { id: { in: sessionIds } } });
      await db.$disconnect();
    }
  },
);
