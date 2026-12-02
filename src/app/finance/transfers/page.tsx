import { requirePagePermission } from "@/lib/accounts/page-access";
import TransactionHistory from "@/components/finance/TransactionHistory";
export default async function ActivityPage() {
  await requirePagePermission("finance.read");
  return <TransactionHistory view="transfers" />;
}
