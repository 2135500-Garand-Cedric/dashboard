import { requirePagePermission } from "@/lib/accounts/page-access";
import StatementHistory from "@/components/finance/StatementHistory";
export default async function ImportsPage() {
  await requirePagePermission("finance.import");
  return <StatementHistory />;
}
