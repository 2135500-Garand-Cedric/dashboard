import { redirect } from "next/navigation";
import { getActor, hasPermission } from "./access";
import type { Capability } from "./capabilities";
export async function requirePagePermission(capability: Capability) {
  const actor = await getActor();
  if (!actor) redirect("/signin");
  if (!hasPermission(actor, capability)) redirect("/settings/account?denied=1");
  return actor;
}
