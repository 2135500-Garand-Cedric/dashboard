import assert from "node:assert/strict";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import { accountModules } from "./helpers/accounts.mjs";

test("newsletter PDFs are private, ordered and deduplicated within each account", {
  skip: process.env.RUN_WORK_MANAGEMENT_DB_TEST !== "1",
}, async () => {
  assert.equal(process.env.WORK_MANAGEMENT_DISPOSABLE, "1");
  assert.equal(new URL(process.env.DATABASE_URL).hostname, "work-db");
  const { PrismaClient } = await import("../src/generated/prisma/index.js");
  const db = new PrismaClient();
  const { load, context } = accountModules(db, {
    "@/lib/accounts/access": { requirePermission: async () => null },
    "@/lib/accounts/module-request": { moduleRequest: (_, __, run) => run() },
  });
  const route = load("src/app/api/finance/newsletters/route.ts");
  const { newsletterDefaults } = load("src/lib/finance/newsletters.ts");
  const owner = await db.user.create({ data: {} });
  const other = await db.user.create({ data: {} });
  const filename = "Infolettre financière Ca$hMire - 13 décembre 2026.pdf".normalize("NFD");
  const fields = newsletterDefaults(filename);
  assert.deepEqual(fields, { title: "Infolettre financière Ca$hMire", issueDate: "2026-12-13" });
  const call = (actor, query = "", body) => context.runAsActor(actor, () => {
    const method = body ? "POST" : "GET";
    return route[method](new Request("http://localhost/api/finance/newsletters" + query, { method, body }));
  });
  const pdf = await PDFDocument.create();
  pdf.addPage();
  const bytes = await pdf.save();
  const form = new FormData();
  form.set("title", fields.title);
  form.set("issueDate", fields.issueDate);
  form.set("file", new Blob([bytes], { type: "application/pdf" }), filename);
  try {
    const saved = await call(owner, "", form);
    assert.equal(saved.status, 201);
    const { id } = await saved.json();
    assert.equal((await call(owner, "", form)).status, 200);
    const url = "?file=" + id;
    assert.equal((await call(other, url)).status, 404);
    assert.deepEqual(await (await call(other)).json(), []);
    assert.deepEqual(new Uint8Array(await (await call(owner, url)).arrayBuffer()), bytes);
    assert.match((await call(owner, url + "&download=1")).headers.get("Content-Disposition"), /^attachment/);
    assert.equal((await call(other, "", form)).status, 201);
    pdf.addPage();
    form.set("file", new Blob([await pdf.save()], { type: "application/pdf" }), "new.pdf");
    form.set("issueDate", "2026-12-20");
    assert.equal((await call(owner, "", form)).status, 201);
    const list = await (await call(owner)).json();
    assert.deepEqual(list.map(item => item.issueDate), ["2026-12-20", "2026-12-13"]);
    assert.equal(list[0].storageKey, undefined);
    form.set("issueDate", "2026-02-31");
    assert.equal((await call(owner, "", form)).status, 400);
    form.set("issueDate", "2026-12-20");
    form.set("file", new Blob(["invalid"], { type: "application/pdf" }), filename);
    assert.equal((await call(owner, "", form)).status, 400);
  } finally {
    const ids = [owner.id, other.id];
    const store = load("src/lib/documents/private-files.ts").privateDocumentStore(
      process.env.FINANCE_UPLOAD_DIR + "/newsletters", [],
    );
    for (const issue of await db.financeNewsletter.findMany({ where: { userId: { in: ids } } }))
      await store.remove(issue.storageKey);
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});
