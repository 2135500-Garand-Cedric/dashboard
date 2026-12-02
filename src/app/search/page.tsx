import { requirePagePermission } from "@/lib/accounts/page-access";
import { Suspense } from "react";
import ProtectedLayout from "@/components/ProtectedLayout";
import SearchPage from "@/components/search/SearchPage";
export const metadata = { title: "Search dashboard" };
export default async function Page() {
  await requirePagePermission("search.read");
  return (
    <ProtectedLayout capability="search.read">
      <Suspense fallback={<p role="status">Loading search…</p>}>
        <SearchPage />
      </Suspense>
    </ProtectedLayout>
  );
}
