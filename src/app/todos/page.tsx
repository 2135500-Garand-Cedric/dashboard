import { requirePagePermission } from "@/lib/accounts/page-access";
import { Suspense } from "react";
import AllWork from "@/components/work/AllWork";
export default async function TodosPage() {
  await requirePagePermission("work.read");
  return (
    <Suspense fallback={<p role="status">Loading work…</p>}>
      <AllWork />
    </Suspense>
  );
}
