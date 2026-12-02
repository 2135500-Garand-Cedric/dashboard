import { requirePagePermission } from "@/lib/accounts/page-access";
import { Suspense } from "react";
import ProtectedLayout from "@/components/ProtectedLayout";
import WeeklyReportView from "@/components/weekly-report/WeeklyReportView";
export default async function WeeklyReportPage() {
  await requirePagePermission("reports.read");
  return (
    <ProtectedLayout capability="reports.read">
      <Suspense fallback={<p role="status">Loading weekly report…</p>}>
        <WeeklyReportView />
      </Suspense>
    </ProtectedLayout>
  );
}
