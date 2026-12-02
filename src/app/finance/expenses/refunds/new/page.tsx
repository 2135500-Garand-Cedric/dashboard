import { requirePagePermission } from "@/lib/accounts/page-access";
import NewActivity from "@/components/finance/NewActivity";
import { CURRENCIES } from "@/lib/finance/validation";
export default async function RefundPage() {
  await requirePagePermission("finance.create");
  return <NewActivity kind="refunds" currencies={CURRENCIES} />;
}
