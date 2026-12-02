import { requirePagePermission } from "@/lib/accounts/page-access";
import PublishedKnowledge from "@/components/knowledge/PublishedKnowledge";
import { notFound } from "next/navigation";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requirePagePermission("knowledge.published.read");
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id < 1) notFound();
  return <PublishedKnowledge id={id} />;
}
