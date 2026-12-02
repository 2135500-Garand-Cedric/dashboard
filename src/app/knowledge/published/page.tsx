import { requirePagePermission } from "@/lib/accounts/page-access";
import PublishedKnowledge from "@/components/knowledge/PublishedKnowledge";
export default async function Page() {
  await requirePagePermission("knowledge.published.read");
  return <PublishedKnowledge />;
}
