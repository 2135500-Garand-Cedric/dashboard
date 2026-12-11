import assert from "node:assert/strict";
import test from "node:test";
import { accountModules } from "./helpers/accounts.mjs";

const { load } = accountModules({}, { "server-only": {} });
const { actionPlanTool, parsePlan, planCommandKey } = load("src/lib/assistant/action-plan.ts");
const { approvalForText, selectedOperations } = load("src/lib/assistant/action-plan-store.ts");
const { liveReservationFor } = load("src/lib/assistant/live-metering.ts");
const { routineExecutionProfile, extendedExecutionProfile } = load("src/lib/assistant/live-profile.ts");
const { toolArgumentLimit } = load("src/lib/ai/provider.ts");

function operation(id, type, fields, target = null, after = []) {
  return { id, type, target, after, fields: Object.entries(fields).map(([name, value]) => ({ name, value })) };
}

test("temporary references produce a deterministic topological plan and constrain partial approval", () => {
  const project = operation("p", "project-create", { name: "Trips" });
  const task = operation("t", "task-create", { title: "Book", projectReference: "@p" });
  const independent = operation("b", "task-create", { title: "Pack" });
  const plan = parsePlan({ operations: [task, project, independent] });
  assert.deepEqual(plan.map(({ id }) => id), ["p", "t", "b"]);
  assert.deepEqual(plan[1].after, ["p"]);
  assert.deepEqual(selectedOperations(plan, ["p", "t"]).map(({ id }) => id), ["p", "t"]);
  assert.throws(() => selectedOperations(plan, ["t"]), /dependency/);
  assert.throws(() => selectedOperations(plan, ["p", "p"]), /at least one/);
  assert.equal(planCommandKey("fixture", "p"), planCommandKey("fixture", "p"));
  assert.notEqual(planCommandKey("fixture", "p"), planCommandKey("fixture", "t"));
});

test("session link aliases resolve to the exact task and reject conflicting targets", () => {
  const task = operation("t", "task-create", { title: "Write notes" });
  const session = operation("s", "task-session", { linkedTask: "@t" });
  const parsed = parsePlan({ operations: [session, task] })[1];
  assert.equal(parsed.target, "@t");
  assert.deepEqual(parsed.after, ["t"]);
  assert.deepEqual(parsed.fields, []);
  assert.throws(() => parsePlan({ operations: [{ ...session, target: "S1" }, task] }), /conflicting linkedTask/);
  assert.throws(() => parsePlan({ operations: [session] }), /missing operation/);
  assert.throws(() => parsePlan({ operations: [operation("s", "task-session", { linkedTask: "a task title" })] }), /invalid or conflicting/);
});

test("plan shape rejects cycles, unresolved keys, unsafe fields and excessive rows", () => {
  const item = operation("one", "task-create", { title: "Test" });
  assert.throws(() => parsePlan({ operations: [{ ...item, after: ["one"] }] }), /cycle/);
  assert.throws(() => parsePlan({ operations: [{ ...item, after: ["missing"] }] }), /missing/);
  assert.throws(() => parsePlan({ operations: [item, item] }), /unique/);
  assert.throws(() => parsePlan({ operations: [{ ...item, payload: {} }] }), /unsupported/);
  assert.throws(() => parsePlan({ operations: [{ ...item, fields: [{ name: "title", value: { raw: true } }] }] }), /scalar/);
  assert.throws(() => parsePlan({ operations: Array.from({ length: 9 }, () => item) }), /eight/);
});

test("automatic approval matches explicit user text and rejects model-added actions", () => {
  const task = operation("t", "task-create", { title: "Book travel" });
  assert.equal(approvalForText("STRICT", "Create task: Book travel", [task], []), false);
  assert.equal(approvalForText("BALANCED", "Create task: Book travel", [task], []), true);
  assert.equal(approvalForText("BALANCED", "Summarize the note: Create task: Book travel", [task], []), false);
  assert.equal(approvalForText("BALANCED", "Create task: Book travel", [task, task], []), false);
  assert.equal(approvalForText("BALANCED", "Create task: Book travel", [{ ...task, fields: [...task.fields, { name: "priorityLevel", value: "HIGH" }] }], []), false);
  const priority = operation("t", "task-update", { priorityLevel: "HIGH" }, "S1");
  const refs = [{ reference: "S1", href: "/todos/123" }];
  assert.equal(approvalForText("ADVANCED", "Set TASK-0123 priority to HIGH", [priority], refs), true);
  assert.equal(approvalForText("ADVANCED", "Set TASK-0124 priority to HIGH", [priority], refs), false);
  assert.equal(approvalForText("ADVANCED", "Set TASK-0123 priority to HIGH", [priority], [{ ...refs[0], readOnly: true }]), false);
});

test("the grouped tool is permission scoped and keeps the established reserve ceilings", () => {
  const member = { id: 2, role: "MEMBER", permissions: ["assistant.actions", "work.create"] };
  const [tool] = actionPlanTool({ actor: member, sources: ["tasks", "projects", "calendar"] });
  assert.deepEqual(tool.parameters.properties.operations.items.properties.type.enum, ["task-create"]);
  assert.deepEqual(actionPlanTool({ actor: member, sources: ["projects"] }), []);
  assert.equal(toolArgumentLimit("propose_action_plan"), 4600);
  assert.equal(toolArgumentLimit("propose_task_create"), 1024);
  assert.equal(liveReservationFor(routineExecutionProfile).mul(routineExecutionProfile.rounds).toFixed(6), "0.018048");
  assert.equal(liveReservationFor(extendedExecutionProfile).mul(extendedExecutionProfile.rounds).toFixed(6), "0.063168");
});
