import { requirePagePermission } from "@/lib/accounts/page-access";
import IncomeSettings from "@/components/finance/IncomeSettings";

export default async function IncomeSettingsPage() {
  await requirePagePermission("finance.settings");
  return <IncomeSettings source={false} />;
}
