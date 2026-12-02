import { getActor } from "@/lib/accounts/access";
import { redirect } from "next/navigation";
import Dashboard from "@/components/Dashboard";
import ProtectedLayout from "@/components/ProtectedLayout";
import { firstMemberPage } from "@/lib/accounts/capabilities";

export default async function HomePage() {
  const actor = await getActor();
  if (
    actor &&
    actor.role !== "OWNER" &&
    !actor.permissions.includes("dashboard.read")
  )
    redirect(firstMemberPage(actor.permissions, actor.initialized));
  return (
    <ProtectedLayout capability="dashboard.read">
      <Dashboard />
    </ProtectedLayout>
  );
}
