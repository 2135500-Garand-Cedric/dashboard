import { requirePagePermission } from "@/lib/accounts/page-access";
import StatementUpload from "@/components/finance/StatementUpload";
export default async function NewImportPage() {
  await requirePagePermission("finance.import");
  return <StatementUpload />;
}
