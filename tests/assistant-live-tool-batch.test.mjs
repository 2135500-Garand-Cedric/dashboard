import assert from "node:assert/strict";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";

const { validateLiveToolBatch, executeLiveToolBatch } = accountModules(
  {},
  { "server-only": {} },
).load("src/lib/assistant/live-tool-batch.ts");
const names = new Set(["find_tasks", "find_projects", "propose_task_note"]);
const isRead = (name) => name.startsWith("find_");

function call(id, name, args = {}) {
  return { id, name, arguments: args };
}

test("a batch validates every call before any can execute", () => {
  const first = call("a", "find_tasks");
  for (const invalid of [
    call("a", "find_projects"),
    call("bad id", "find_projects"),
  ]) assert.equal(validateLiveToolBatch([first, invalid], names, []), null);
  assert.equal(validateLiveToolBatch([first], names, [{ id: "a" }]), null);
  assert.equal(validateLiveToolBatch([first], new Set(), [])[0].offered, false);
});

test("overflow and unoffered calls receive ordered outcomes without increasing parallel execution", async () => {
  const batch = validateLiveToolBatch([
    ...Array.from({ length: 4 }, (_, i) => call(`read_${i}`, "find_tasks", { id: i })),
    call("bad", "unoffered"), call("write", "propose_task_note"),
  ], names, []);
  const seen = new Set();
  const started = [];
  const read = async ({ id }) => started.push(id);
  const results = await executeLiveToolBatch(batch, seen, isRead, read);
  assert.deepEqual(started, ["read_0", "read_1", "read_2"]);
  assert.deepEqual(results.map(({ kind }) => kind), ["read", "read", "read", "deferred", "rejected", "deferred"]);
  const retry = validateLiveToolBatch([call("retry", "find_tasks", { id: 3 })], names, batch);
  assert.equal((await executeLiveToolBatch(retry, seen, isRead, read))[0].kind, "read");
});

test("independent reads start together and preserve request order around a deferred proposal", async () => {
  const batch = validateLiveToolBatch([
    call("a", "find_tasks"),
    call("b", "propose_task_note", { target: "S1" }),
    call("c", "find_projects"),
  ], names, []);
  const started = [];
  const taskRead = Promise.withResolvers();
  const gathered = executeLiveToolBatch(batch, new Set(), isRead, async ({ id }) => {
    started.push(id);
    if (id === "a") await taskRead.promise;
    return id;
  });
  assert.deepEqual(started, ["a", "c"]);
  taskRead.resolve();
  const result = await gathered;
  assert.deepEqual(result.map(({ call: { id }, kind }) => [id, kind]), [
    ["a", "read"],
    ["b", "deferred"],
    ["c", "read"],
  ]);
});

test("reordered arguments do not cause another lookup or consume a deferred proposal", async () => {
  const seen = new Set();
  const args = { query: "Task", selector: { from: null, through: null } };
  const read = call("a", "find_tasks", args);
  const proposal = call("b", "propose_task_note", { target: "S1" });
  const first = validateLiveToolBatch([read, proposal], names, []);
  const second = validateLiveToolBatch([
    call("c", "find_tasks", { selector: { through: null, from: null }, query: "Task" }),
  ], names, []);
  const third = validateLiveToolBatch([{ ...proposal, id: "d" }], names, []);
  await executeLiveToolBatch(first, seen, isRead, async () => "result");
  const assertNoRead = () => assert.fail("Unexpected lookup");
  assert.equal((await executeLiveToolBatch(second, seen, isRead, assertNoRead))[0].kind, "repeated");
  assert.equal((await executeLiveToolBatch(third, seen, isRead, assertNoRead))[0].kind, "single");
});
