import { requirePagePermission } from "@/lib/accounts/page-access";
import { redirect } from "next/navigation";

export default async function WorkDirectoryPage() {
  await requirePagePermission("people.manage");
  redirect("/settings/people");
}
