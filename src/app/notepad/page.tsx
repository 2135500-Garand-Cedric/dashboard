import { getActor, hasPermission } from "@/lib/accounts/access";
import { redirect } from "next/navigation";
import Notepad from "@/components/notepad/Notepad";

export default async function Page({ searchParams }: { searchParams: Promise<{ note?: string }> }) {
  const actor = await getActor();
  if (!actor) redirect("/signin");
  if (!hasPermission(actor, "notepad.read"))
    redirect("/settings/account?denied=1");
  const { note } = await searchParams;
  const pinnedNoteId = typeof note === "string" && /^[1-9]\d{0,9}$/.test(note) && Number(note) <= 2_147_483_647
    ? Number(note) : undefined;
  return <Notepad pinnedNoteId={pinnedNoteId} />;
}
