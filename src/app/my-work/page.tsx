import { requirePagePermission } from "@/lib/accounts/page-access";
import { Suspense } from "react";
import MyWork from "@/components/work/MyWork";
export default async function MyWorkPage() {
  await requirePagePermission("work.read");
  return (
    <Suspense fallback={<p role="status">Loading My Work…</p>}>
      <MyWork />
    </Suspense>
  );
}
