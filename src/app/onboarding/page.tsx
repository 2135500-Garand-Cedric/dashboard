import { getActor } from "@/lib/accounts/access";
import { redirect } from "next/navigation";
import AccountForm from "@/components/accounts/AccountForm";
import { firstMemberPage } from "@/lib/accounts/capabilities";
export default async function Page() {
  const actor = await getActor();
  if (!actor) redirect("/signin");
  if (
    actor.initialized ||
    !actor.permissions.some((permission) => permission.startsWith("japanese."))
  )
    redirect(firstMemberPage(actor.permissions, actor.initialized));
  return <AccountForm setup />;
}
