"use client";
import { useParams, useSearchParams } from "next/navigation";
import { useDashboardBack } from "@/components/DashboardBack";
import TaskDetails from "@/components/work/TaskDetails";
import { taskReturn } from "@/lib/dashboard-quick-add";

export default function TodoPage() {
  const params = useParams();
  const query = useSearchParams();
  const back = useDashboardBack(taskReturn(query.get("returnTo")));
  return (
    <div className="mx-auto pt-12 md:pt-6 min-w-0 max-w-[1600px] rounded-xl border border-card-border bg-card-bg">
      <TaskDetails
        key={String(params.id)}
        todoId={Number(params.id)}
        onClose={back}
      />
    </div>
  );
}
