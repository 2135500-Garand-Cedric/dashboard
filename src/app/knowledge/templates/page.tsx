import { requirePagePermission } from "@/lib/accounts/page-access";
import { TemplatesPage } from "@/components/knowledge/Templates";
export default async function Page() {
  await requirePagePermission("knowledge.update");
  return <TemplatesPage />;
}
