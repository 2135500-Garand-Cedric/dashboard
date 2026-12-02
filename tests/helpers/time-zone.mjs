import { accountModules } from "./accounts.mjs";
import * as money from "../../src/lib/finance/money.mjs";
import * as practiceCategories from "./practice-categories.mjs";
import { categoryKind } from "./category-kind.mjs";
import { auditTestDependency } from "./audit.mjs";
// Existing domain fixtures use the configured baseline zone and do not read user
// preferences. Settings/request-context tests load the actual modules separately.
export function timeZoneTestDependency(name, dependencies = {}) {
  if (name === "./money.mjs") return money;
  if (name === "./statement-allocation")
    return accountModules(
      {},
      dependencies["./validation"]
        ? { "./validation": dependencies["./validation"] }
        : {},
    ).load("src/lib/finance/statement-allocation.ts");
  if (name.endsWith("/accounts/module-access.mjs"))
    return { actorCan: () => true, assertCapability: () => {} };
  if (name === "@/lib/accounts/module-request")
    return { moduleRequest: (_request, _capability, action) => action() };
  if (name === "@/lib/accounts/access")
    return {
      requirePermission: (...args) =>
        dependencies["@/lib/require-owner"]?.requireOwner(...args) ?? null,
    };
  // Pure domain fixtures intentionally model an already-authorized caller.
  // Live permission/transaction checks are exercised by roles.integration.mjs.
  if (name === "@/lib/accounts/policy")
    return {
      assertWriteAccess: async () => {},
      AccessError: class extends Error {
        status = 403;
      },
    };
  if (
    ["./practice-categories", "@/lib/japanese/practice-categories"].includes(
      name,
    )
  )
    return practiceCategories;
  if (["./category-kind", "@/lib/japanese/category-kind"].includes(name))
    return { categoryKind };
  if (name.endsWith("/accounts/context.mjs"))
    return {
      currentUserId: () => 1,
      currentActor: () => ({
        id: 1,
        role: "OWNER",
        permissions: [],
        initialized: true,
      }),
      runAsActor: (_actor, action) => action(),
    };
  const audit = auditTestDependency(name, dependencies);
  if (audit) return audit;
  if (name === "@/lib/user-settings")
    return {
      withUserTimeZone: async (action) => action(),
      readUserSettings: async () => ({ timeZone: "America/Toronto" }),
    };
  if (name === "@/lib/time-zone-context")
    return {
      getAppTimeZone: () => process.env.APP_TIME_ZONE || "America/Toronto",
    };
  return undefined;
}
