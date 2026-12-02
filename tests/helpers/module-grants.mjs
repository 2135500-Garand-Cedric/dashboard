import { randomUUID } from "node:crypto";
import { accountModules } from "./accounts.mjs";

// Legacy module regression fixtures must explicitly opt into authority. New
// application users deliberately receive No access unless invited into a role.
export async function grantFixtureModules(db, userId) {
  const name = `Regression ${randomUUID()}`;
  const { CAPABILITIES } = accountModules(db).load(
    "src/lib/accounts/capabilities.ts",
  );
  const role = await db.accessRole.create({
    data: {
      name,
      normalizedName: name.toLowerCase(),
      capabilities: {
        create: CAPABILITIES.map((capability) => ({ capability })),
      },
    },
  });
  await db.user.update({
    where: { id: userId },
    data: { accessRoleId: role.id },
  });
  return role.id;
}
