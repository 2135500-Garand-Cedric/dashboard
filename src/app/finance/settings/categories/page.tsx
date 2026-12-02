import { requirePagePermission } from "@/lib/accounts/page-access";
import CategoriesManager from "@/components/finance/CategoriesManager";

export default async function CategoriesPage() {
  await requirePagePermission("finance.settings");
  return <CategoriesManager />;
}
