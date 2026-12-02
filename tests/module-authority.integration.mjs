import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { accountModules } from "./helpers/accounts.mjs";
import {
  jobActor,
  actorCan,
  withJobAuthority,
} from "../src/lib/accounts/module-access.mjs";

test(
  "scoped queries, database relationships and in-flight writes preserve user authority",
  { skip: process.env.RUN_ROLES_DB_TEST !== "1", timeout: 60000 },
  async () => {
    assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
    assert.equal(new URL(process.env.DATABASE_URL).hostname, "work-db");
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient({ log: [] });
    const modules = accountModules(db);
    const { CAPABILITIES } = modules.load("src/lib/accounts/capabilities.ts");
    const role = await db.accessRole.create({
      data: {
        name: randomUUID(),
        normalizedName: randomUUID(),
        capabilities: {
          create: CAPABILITIES.map((capability) => ({ capability })),
        },
      },
    });
    const users = [];
    try {
      for (const label of ["A", "B"])
        users.push(
          await db.user.create({
            data: {
              name: "Authority fixture " + label,
              accessRoleId: role.id,
              timeZone: "UTC",
            },
          }),
        );
      const [a, b] = users;
      const session = await db.authSession.create({
        data: {
          userId: a.id,
          tokenHash: createHash("sha256").update(randomBytes(32)).digest("hex"),
          expires: new Date(Date.now() + 600000),
        },
      });
      const actor = {
        id: a.id,
        role: "MEMBER",
        permissions: [...CAPABILITIES],
        initialized: true,
        sessionId: session.id,
        timeZone: "UTC",
      };
      const accounts = [];
      for (const user of users)
        accounts.push(
          await db.financialAccount.create({
            data: {
              userId: user.id,
              name: "Private",
              normalizedName: "private",
              type: "CASH",
              currency: "CAD",
            },
          }),
        );
      const scoped = db.$extends(
        modules.load("src/lib/accounts/data-scope.ts").dataScope,
      );
      await modules.context.runAsActor(actor, async () => {
        assert.deepEqual(
          (await scoped.financialAccount.findMany()).map((row) => row.id),
          [accounts[0].id],
        );
        assert.deepEqual(
          await scoped.financialAccount.findMany({ where: { userId: b.id } }),
          [],
        );
        assert.equal(
          await scoped.financialAccount.findUnique({
            where: { id: accounts[1].id },
          }),
          null,
        );
        await assert.rejects(
          scoped.financialAccount.create({
            data: {
              userId: b.id,
              name: "Foreign",
              normalizedName: "foreign",
              type: "CASH",
              currency: "CAD",
            },
          }),
          /Cross-account/,
        );
      });
      await assert.rejects(
        db.financialTransaction.create({
          data: {
            userId: a.id,
            accountId: accounts[1].id,
            occurredOn: new Date(),
            description: "Foreign account",
            type: "INCOME",
            amount: "1",
            currency: "CAD",
          },
        }),
        /ownership mismatch/,
      );
      await assert.rejects(
        db.financialAccount.update({
          where: { id: accounts[0].id },
          data: { userId: b.id },
        }),
        /ownership is immutable/,
      );
      const tasks = [];
      for (const user of users)
        tasks.push(
          await db.todo.create({
            data: { title: "Private task", userId: user.id },
          }),
        );
      await assert.rejects(
        db.todoDependency.create({
          data: { dependentId: tasks[0].id, prerequisiteId: tasks[1].id },
        }),
        /ownership mismatch/,
      );
      await assert.rejects(
        db.todo.update({
          where: { id: tasks[0].id },
          data: { parentId: tasks[1].id },
        }),
        /ownership mismatch/,
      );
      const { moduleRequest } = accountModules(db, {
        "./access": { getActor: async () => actor, hasPermission: () => true },
      }).load("src/lib/accounts/module-request.ts");
      let entered, finish;
      const started = new Promise((resolve) => {
        entered = resolve;
      });
      const gate = new Promise((resolve) => {
        finish = resolve;
      });
      const request = new Request("http://localhost/api/finance/accounts", {
        method: "POST",
      });
      const write = moduleRequest(request, "finance.settings", async () => {
        entered();
        await gate;
        await db.financialAccount.create({
          data: {
            userId: a.id,
            name: "Before revocation",
            normalizedName: "before",
            type: "CASH",
            currency: "CAD",
          },
        });
        return Response.json({ ok: true });
      });
      await started;
      let acknowledged = false;
      const revoke = db
        .$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(94740, 1)`;
          await tx.accessRole.update({
            where: { id: role.id },
            data: { active: false, revision: { increment: 1 } },
          });
        })
        .then(() => {
          acknowledged = true;
        });
      await new Promise((resolve) => setTimeout(resolve, 60));
      assert.equal(
        acknowledged,
        false,
        "Revocation must wait for an already authorized operation",
      );
      finish();
      assert.equal((await write).status, 200);
      await revoke;
      let executed = false;
      assert.equal(
        (
          await moduleRequest(request, "finance.settings", async () => {
            executed = true;
            return Response.json({});
          })
        ).status,
        403,
      );
      assert.equal(executed, false);
      assert.equal(
        actorCan("notifications.read", await jobActor(db, a.id)),
        false,
      );
      assert.equal(
        await withJobAuthority(db, a.id, "notifications.read", async () => {
          executed = true;
        }),
        false,
      );
      assert.equal(executed, false);
      await db.authSession.delete({ where: { id: session.id } });
      assert.equal(
        (
          await moduleRequest(request, "finance.settings", async () =>
            Response.json({}),
          )
        ).status,
        401,
      );
    } finally {
      const ids = users.map((user) => user.id);
      await db.todo.deleteMany({ where: { userId: { in: ids } } });
      await db.financialAccount.deleteMany({ where: { userId: { in: ids } } });
      await db.user.deleteMany({ where: { id: { in: ids } } });
      await db.accessRole.delete({ where: { id: role.id } });
      await db.$disconnect();
    }
  },
);
