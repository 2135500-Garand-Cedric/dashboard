import { getActor, hasPermission } from "@/lib/accounts/access";
import type { Capability } from "@/lib/accounts/capabilities";
import { redirect } from "next/navigation";
export default async function ProtectedLayout({
  children,
  capability,
}: {
  children: React.ReactNode;
  capability?: Capability;
}) {
  const actor = await getActor();
  if (!actor) redirect("/signin");
  if (
    capability
      ? !hasPermission(actor, capability)
      : actor.id !== 1 || actor.role !== "OWNER"
  )
    redirect("/settings/account?denied=1");
  return <>{children}</>;
}
