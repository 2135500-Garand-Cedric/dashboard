import { requirePagePermission } from "@/lib/accounts/page-access";
import NewsletterLibrary from "@/components/finance/NewsletterLibrary";

export default async function NewslettersPage() {
  await requirePagePermission("finance.documents");
  return <NewsletterLibrary />;
}
