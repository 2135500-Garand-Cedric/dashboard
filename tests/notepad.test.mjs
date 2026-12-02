import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { accountModules } from "./helpers/accounts.mjs";

const input = accountModules({}).load("src/lib/notepad/input.ts");

test("notepad validates bounded plain text, versions, IDs, and creation keys", () => {
  assert.equal(
    input.noteText("  Keep this\nfor later.  "),
    "Keep this\nfor later.",
  );
  assert.equal(
    input.noteText("<script>alert('text')</script>"),
    "<script>alert('text')</script>",
  );
  for (const value of [null, [], 12, " ", "a".repeat(10001), "a\0b"])
    assert.throws(() => input.noteText(value));
  assert.equal(input.noteVersion(1), 1);
  for (const value of ["1", 0, -1, 1.1, null])
    assert.throws(() => input.noteVersion(value));
  for (const value of ["0", "1 OR true", "9007199254740992", "1.1", null])
    assert.throws(() => input.noteId(value));
  const key = randomUUID();
  assert.equal(input.creationKey(key.toUpperCase()), key);
  assert.throws(() => input.creationKey("not-a-key"));
  assert.throws(() => input.noteInput({ body: "note", userId: 1 }, ["body"]));
});

test("notepad search and pagination remain bounded", () => {
  assert.deepEqual(input.noteQuery(new URLSearchParams()), { q: "", page: 1 });
  assert.deepEqual(
    input.noteQuery(new URLSearchParams({ q: "  thought ", page: "2" })),
    { q: "thought", page: 2 },
  );
  for (const params of [
    { q: "x".repeat(201) },
    { page: "10001" },
    { userId: "1" },
  ])
    assert.throws(() => input.noteQuery(new URLSearchParams(params)));
});

test("every notepad API method checks permission before parsing or domain access", async () => {
  for (const status of [401, 403]) {
    const guard = {
      requirePermission: async () =>
        Response.json({ error: "denied" }, { status }),
    };
    const loader = accountModules({}, { "@/lib/accounts/access": guard });
    for (const file of [
      "src/app/api/notepad/route.ts",
      "src/app/api/notepad/[id]/route.ts",
    ]) {
      const routes = loader.load(file);
      for (const method of Object.keys(routes).filter(
        (name) => name !== "runtime",
      )) {
        const response = await routes[method](
          new Request("http://localhost/api/notepad", { method }),
          {
            params: Promise.resolve({ id: "invalid" }),
          },
        );
        assert.equal(response.status, status);
      }
    }
  }
});
