import { requirePagePermission } from "@/lib/accounts/page-access";
import IncomeSettings from "@/components/finance/IncomeSettings";
export default async function Page() {
  await requirePagePermission("finance.settings");
  return <IncomeSettings source={false} sourceType />;
}
