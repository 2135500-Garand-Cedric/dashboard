import { hasPermission } from "@/lib/accounts/access";
import PublishedKnowledge from "@/components/knowledge/PublishedKnowledge";
import { requirePagePermission } from "@/lib/accounts/page-access";
import { Suspense } from "react";
import KnowledgeHome from "@/components/knowledge/KnowledgeHome";
export default async function Page() {
  const actor = await requirePagePermission("knowledge.access");
  if (!hasPermission(actor, "knowledge.read")) return <PublishedKnowledge />;
  return (
    <Suspense fallback={<p>Loading Knowledge…</p>}>
      <KnowledgeHome />
    </Suspense>
  );
}
