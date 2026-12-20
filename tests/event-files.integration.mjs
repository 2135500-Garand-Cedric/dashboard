import test from "node:test";
import assert from "node:assert/strict";
import { accountModules } from "./helpers/accounts.mjs";
import { samplePng } from "./helpers/work-support.mjs";

test("event files are private, deduplicated and removed with their event", {
  skip: process.env.RUN_WORK_MANAGEMENT_DB_TEST !== "1",
}, async () => {
  assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
  assert.equal(new URL(process.env.DATABASE_URL).hostname, "work-db");
  const { PrismaClient } = await import("../src/generated/prisma/index.js");
  const db = new PrismaClient();
  const { load, context } = accountModules(db, {
    "@/lib/accounts/access": { requirePermission: async () => null },
    "@/lib/accounts/module-request": { moduleRequest: (_, __, run) => run() },
    "@/lib/user-settings": { withUserTimeZone: (run) => run() },
  });
  const route = load("src/app/api/events/[id]/attachments/route.ts");
  const owner = await db.user.create({ data: {} });
  const event = await db.event.create({ data: { title: "File test", userId: owner.id } });
  const call = (method, query = "", body, id = owner.id) => context.runAsActor({ id }, () =>
    route[method](new Request("http://localhost/files" + query, { method, body }),
      { params: Promise.resolve({ id: String(event.id) }) }));
  const form = new FormData();
  form.set("file", new Blob([samplePng], { type: "image/png" }), "photo.png");
  try {
    const saved = await call("POST", "", form);
    assert.equal(saved.status, 201);
    const { id } = await saved.json();
    const file = "?file=" + id;
    assert.equal((await call("POST", "", form)).status, 201);
    assert.equal((await (await call("GET")).json()).length, 1);
    assert.deepEqual(Buffer.from(await (await call("GET", file)).arrayBuffer()), samplePng);
    for (const method of ["GET", "DELETE", "POST"]) {
      assert.equal((await call(method, file, method === "POST" ? form : undefined, owner.id + 1)).status, 404);
    }
    assert.equal((await call("DELETE", file)).status, 200);
    assert.equal((await call("GET", file)).status, 404);
    assert.equal((await call("POST", "", form)).status, 201);
    await db.event.delete({ where: { id: event.id } });
    assert.equal(await db.eventFile.count({ where: { eventId: event.id } }), 0);
  } finally {
    await db.event.deleteMany({ where: { id: event.id } });
    await db.user.delete({ where: { id: owner.id } });
    await db.$disconnect();
  }
});
