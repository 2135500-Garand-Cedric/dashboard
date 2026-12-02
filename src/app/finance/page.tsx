import { requirePagePermission } from "@/lib/accounts/page-access";
import { withUserTimeZone } from "@/lib/user-settings";
import FinanceOverview from "@/components/finance/FinanceOverview";
import { reportingToday } from "@/lib/finance/reporting";

export default async function FinancePage() {
  await requirePagePermission("finance.read");
  return withUserTimeZone(async () => (
    <FinanceOverview today={reportingToday()} />
  ));
}
