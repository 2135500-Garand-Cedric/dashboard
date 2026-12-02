import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { accountModules } from "./helpers/accounts.mjs";
import { accessInventory } from "../scripts/access-route-inventory.mjs";
const modules = accountModules({});
const caps = modules.load("src/lib/accounts/capabilities.ts");

test("role grants are explicit, reject unsupported modules, and validate prerequisites", () => {
  assert.deepEqual(caps.validPermissions(["notepad.read", "notepad.read"]), [
    "notepad.read",
  ]);
  for (const grants of [
    ["*"],
    ["finance.unknown"],
    ["admin"],
    ["notepad.update"],
    ["japanese.practice"],
  ])
    assert.throws(() => caps.validPermissions(grants));
  assert.deepEqual(
    caps.effectivePermissions({
      active: false,
      capabilities: [{ capability: "notepad.read" }],
    }),
    [],
  );
  assert.deepEqual(
    caps.effectivePermissions({
      active: true,
      capabilities: [{ capability: "finance.unknown" }],
    }),
    [],
  );
});

test("onboarding and navigation follow granted modules rather than forcing Japanese", () => {
  assert.equal(caps.firstMemberPage(["notepad.read"], false), "/notepad");
  assert.equal(caps.firstMemberPage([], false), "/settings/account");
  assert.equal(
    caps.firstMemberPage(
      ["japanese.practice", "japanese.vocabulary.read"],
      false,
    ),
    "/onboarding",
  );
  assert.equal(caps.memberCanVisit("/finance", ["notepad.read"]), false);
  assert.equal(caps.memberCanVisit("/notepad", ["notepad.read"]), true);
});

test("input allowlists reject role escalation fields and nested permissions", () => {
  const { allowedFields } = modules.load("src/lib/accounts/policy.ts");
  for (const body of [
    { role: "OWNER" },
    { accessRoleId: 1 },
    { userId: 1 },
    { permissions: ["admin"] },
    { profile: { role: "OWNER" } },
  ])
    assert.throws(() => allowedFields(body, ["name", "timeZone"]));
  assert.deepEqual(allowedFields({ name: "Member" }, ["name"]), {
    name: "Member",
  });
});

test("every API method has a reviewed route policy and newly added routes fail coverage", () => {
  const expected = JSON.parse(
    fs.readFileSync(
      new URL("../src/lib/accounts/route-policies.json", import.meta.url),
      "utf8",
    ),
  );
  const actual = accessInventory();
  assert.deepEqual(
    actual,
    expected,
    "Review changes, then run node scripts/access-route-inventory.mjs --write",
  );
  assert.ok(Object.keys(actual).length > 100);
});
