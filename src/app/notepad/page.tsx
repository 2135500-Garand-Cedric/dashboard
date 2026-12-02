import { getActor, hasPermission } from "@/lib/accounts/access";
import { redirect } from "next/navigation";
import Notepad from "@/components/notepad/Notepad";

export default async function Page() {
  const actor = await getActor();
  if (!actor) redirect("/signin");
  if (!hasPermission(actor, "notepad.read"))
    redirect("/settings/account?denied=1");
  return <Notepad />;
}
