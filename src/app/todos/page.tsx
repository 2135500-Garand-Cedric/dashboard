import { requirePagePermission } from "@/lib/accounts/page-access";
import TasksHeader from "@/components/work/TasksHeader";
import { Suspense } from "react";
import AllWork from "@/components/work/AllWork";
export default async function TodosPage() {
  await requirePagePermission("work.read");
  return (
    <Suspense fallback={<p role="status">Loading work…</p>}>
      <div className="mx-auto min-w-0 max-w-[1180px] rounded-xl border border-card-border bg-card-bg p-3.5 sm:p-5">
        <TasksHeader view="all" />
        <AllWork />
      </div>
    </Suspense>
  );
}
