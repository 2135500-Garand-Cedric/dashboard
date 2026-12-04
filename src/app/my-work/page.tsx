import { requirePagePermission } from "@/lib/accounts/page-access";
import TasksHeader from "@/components/work/TasksHeader";
import { Suspense } from "react";
import MyWork from "@/components/work/MyWork";
export default async function MyWorkPage() {
  await requirePagePermission("work.read");
  return (
    <Suspense fallback={<p role="status">Loading My Work…</p>}>
      <div className="mx-auto min-w-0 max-w-[1180px] rounded-xl border border-card-border bg-card-bg p-3.5 sm:p-5">
        <TasksHeader view="today" />
        <MyWork />
      </div>
    </Suspense>
  );
}
