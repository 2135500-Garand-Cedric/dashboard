import assert from "node:assert/strict";
import test from "node:test";
import { loadTaskFoundation } from "./helpers/task-foundation.mjs";
import { loadWorkModule } from "./helpers/work-support.mjs";
const validation = loadWorkModule("src/lib/work-management/validation.ts", { "next/server": {} });
const graph = loadTaskFoundation(validation)["./graph"];
test("dependency graph handles deep paths, diamonds and cycles without recursion", () => {
  const edges = Array.from({ length: 12000 }, (_, i) => ({
    dependentId: i + 1,
    prerequisiteId: i + 2,
  }));
  assert.doesNotThrow(() => graph.assertDependencyAddition(0, 1, edges));
  assert.throws(() => graph.assertDependencyAddition(12001, 1, edges), /cycle/);
  const diamond = [
    { dependentId: 1, prerequisiteId: 2 },
    { dependentId: 1, prerequisiteId: 3 },
    { dependentId: 2, prerequisiteId: 4 },
    { dependentId: 3, prerequisiteId: 4 },
  ];
  assert.doesNotThrow(() => graph.assertDependencyAddition(0, 1, diamond));
  assert.throws(() => graph.assertDependencyAddition(4, 1, diamond), /cycle/);
  assert.throws(() => graph.assertDependencyAddition(1, 1, []), /itself/);
  assert.throws(
    () =>
      graph.assertDependencyAddition(0, 1, [
        { dependentId: 1, prerequisiteId: 2, legacyReviewReason: "CYCLE_PATH" },
      ]),
    /legacy/,
  );
});
test("hierarchy traverses deep chains and rejects self, missing parents and deep cycles", () => {
  const rows = Array.from({ length: 12000 }, (_, i) => ({
    id: i + 1,
    parentId: i ? i : null,
    userId: 1,
  }));
  assert.equal(graph.descendants(1, rows).length, 11999);
  assert.equal(graph.assertParentChange(12001, 12000, rows).length, 12000);
  assert.throws(() => graph.assertParentChange(1, 12000, rows), /cycle/);
  assert.throws(() => graph.assertParentChange(1, 1, rows), /cycle/);
  assert.throws(() => graph.assertParentChange(1, 13000, rows), /owner/);
});

test("cancellation requires a current review to unlink dependent tasks", async () => {
  const task = { id: 1, title: "Newsletter", userId: 1, revision: 1, status: "TODO", parentId: null, archivedAt: null };
  let dependentLinks = [{ dependent: { ...task, id: 2, title: "Dashboard" }, legacyReviewReason: null }];
  const db = {
    todo: {
      findFirst: async () => task,
      findMany: async () => [task],
      findUniqueOrThrow: async () => ({ workaround: null }),
    },
    todoDependency: {
      findMany: async ({ where }) => {
        if (where.prerequisiteId === undefined) return [];
        assert.deepEqual(where, { prerequisiteId: task.id, dependent: { userId: 1 } });
        return dependentLinks;
      },
    },
    event: { findMany: async () => [] },
  };
  const snapshot = await graph.transitionSnapshot(db, task.id, "CANCELLED");
  assert.deepEqual(snapshot.dependents.map(({ id }) => id), [2]);
  const decision = { unlinkDependents: true, transitionToken: snapshot.token };
  await assert.rejects(graph.validateTransition(db, task.id, "CANCELLED", { unlinkDependents: true }), graph.TaskTransitionReviewError);
  await graph.validateTransition(db, task.id, "CANCELLED", decision);
  dependentLinks = [...dependentLinks, { dependent: { ...task, id: 3 }, legacyReviewReason: null }];
  await assert.rejects(graph.validateTransition(db, task.id, "CANCELLED", decision), graph.TaskTransitionReviewError);
  const refreshed = await graph.validateTransition(db, task.id, "CANCELLED", {});
  assert.deepEqual(refreshed.dependents.map(({ id }) => id), [2, 3]);
});
