import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { accountModules } from "./helpers/accounts.mjs";

test(
  "notepad persistence, retry safety, conflicts, privacy, and ownership",
  {
    skip: process.env.RUN_NOTEPAD_DB_TEST !== "1",
    timeout: 120000,
  },
  async (t) => {
    assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
    assert.equal(new URL(process.env.DATABASE_URL).hostname, "work-db");
    const { PrismaClient } = await import("../src/generated/prisma/index.js");
    const db = new PrismaClient({ log: [] });
    const modules = accountModules(db);
    const raw = modules.load("src/lib/notepad/server.ts");
    const actors = new Map();
    const service = Object.fromEntries(
      Object.entries(raw).map(([key, action]) => [
        key,
        (userId, ...args) =>
          modules.context.runAsActor(actors.get(userId), () =>
            action(userId, ...args),
          ),
      ]),
    );
    const prefix = `notepad-${randomUUID()}`;
    const role = await db.accessRole.create({
      data: {
        name: prefix,
        normalizedName: prefix,
        capabilities: {
          create: [
            "notepad.read",
            "notepad.create",
            "notepad.update",
            "notepad.delete",
          ].map((capability) => ({ capability })),
        },
      },
    });
    const one = await db.user.create({
      data: { name: prefix, accessRoleId: role.id },
    });
    const two = await db.user.create({
      data: { name: `${prefix}-other`, accessRoleId: role.id },
    });
    for (const user of [one, two]) {
      const session = await db.authSession.create({
        data: {
          userId: user.id,
          tokenHash: randomUUID(),
          expires: new Date(Date.now() + 3600000),
        },
      });
      actors.set(user.id, {
        id: user.id,
        role: "MEMBER",
        sessionId: session.id,
      });
    }
    const body = `${prefix} A private thought\nwith another line.`;
    const key = randomUUID();
    let first;
    try {
      await t.test(
        "simultaneous creates with one key produce one note and one metadata-only audit",
        async () => {
          const results = await Promise.all(
            Array.from({ length: 4 }, () =>
              service.createNote(one.id, { body, creationKey: key }),
            ),
          );
          first = results[0];
          assert.ok(results.every((note) => note.id === first.id));
          assert.equal(
            await db.notepadNote.count({ where: { userId: one.id } }),
            1,
          );
          const logs = await db.auditEvent.findMany({
            where: { userId: one.id },
          });
          assert.equal(logs.length, 1);
          assert.equal(JSON.stringify(logs).includes(body), false);
          await assert.rejects(
            () =>
              service.createNote(one.id, {
                body: "changed retry",
                creationKey: key,
              }),
            /already used/,
          );
        },
      );
      await t.test(
        "ownership applies to search, reads, edits, deletion and creation-key scope",
        async () => {
          assert.equal(
            (
              await service.listNotes(
                two.id,
                new URLSearchParams({ q: prefix }),
              )
            ).total,
            0,
          );
          await assert.rejects(
            () => service.getNote(two.id, first.id),
            /no longer available/,
          );
          await assert.rejects(
            () =>
              service.editNote(two.id, first.id, { body: "steal", version: 1 }),
            /no longer available/,
          );
          await assert.rejects(
            () => service.deleteNote(two.id, first.id, { version: 1 }),
            /no longer available/,
          );
          const own = await service.createNote(two.id, {
            body: "Other user's note",
            creationKey: key,
          });
          assert.notEqual(own.id, first.id);
          await assert.rejects(() =>
            db.notepadNote.create({
              data: { userId: one.id, body: "", creationKey: randomUUID() },
            }),
          );
        },
      );
      await t.test(
        "search finds text beyond collapsed previews and returns stable bounded pages",
        async () => {
          await Promise.all(
            Array.from({ length: 20 }, (_, index) =>
              service.createNote(one.id, {
                body: `${prefix} ${index} ${"long ".repeat(100)} buried-${index}`,
                creationKey: randomUUID(),
              }),
            ),
          );
          const list = await service.listNotes(
            one.id,
            new URLSearchParams({ q: prefix }),
          );
          assert.equal(list.total, 21);
          assert.equal(list.items.length, 18);
          const next = await service.listNotes(
            one.id,
            new URLSearchParams({ q: prefix, page: "2" }),
          );
          assert.equal(next.items.length, 3);
          assert.equal(
            new Set([...list.items, ...next.items].map((note) => note.id)).size,
            21,
          );
          assert.equal(
            (
              await service.listNotes(
                one.id,
                new URLSearchParams({ q: "BURIED-19" }),
              )
            ).total,
            1,
          );
        },
      );
      await t.test(
        "concurrent edits preserve a winner and successful retries are safe",
        async () => {
          const results = await Promise.allSettled([
            service.editNote(one.id, first.id, {
              body: `${prefix} left`,
              version: 1,
            }),
            service.editNote(one.id, first.id, {
              body: `${prefix} right`,
              version: 1,
            }),
          ]);
          assert.equal(
            results.filter((result) => result.status === "fulfilled").length,
            1,
          );
          const failure = results.find(
            (result) => result.status === "rejected",
          );
          assert.equal(failure.reason.status, 409);
          const current = await service.getNote(one.id, first.id);
          assert.equal(current.version, 2);
          assert.equal(
            (
              await service.editNote(one.id, first.id, {
                body: current.body,
                version: 1,
              })
            ).version,
            2,
          );
          await assert.rejects(
            () => service.deleteNote(one.id, first.id, { version: 1 }),
            /changed/,
          );
        },
      );
      await t.test(
        "deletion removes text and cannot be undone by an old creation retry",
        async () => {
          await service.deleteNote(one.id, first.id, { version: 2 });
          assert.deepEqual(
            await service.deleteNote(one.id, first.id, { version: 2 }),
            { deleted: true },
          );
          await assert.rejects(
            () => service.getNote(one.id, first.id),
            /no longer available/,
          );
          const tombstone = await db.notepadNote.findUnique({
            where: { id: first.id },
          });
          assert.equal(tombstone.body, "");
          await assert.rejects(
            () => service.createNote(one.id, { body, creationKey: key }),
            /already used/,
          );
          assert.equal(
            (
              await service.listNotes(
                one.id,
                new URLSearchParams({ q: prefix }),
              )
            ).total,
            20,
          );
        },
      );
    } finally {
      await db.auditEvent.deleteMany({
        where: { userId: { in: [one.id, two.id] } },
      });
      await db.notepadNote.deleteMany({
        where: { userId: { in: [one.id, two.id] } },
      });
      await db.user.deleteMany({ where: { id: { in: [one.id, two.id] } } });
      await db.accessRole.delete({ where: { id: role.id } });
      await db.$disconnect();
    }
  },
);
