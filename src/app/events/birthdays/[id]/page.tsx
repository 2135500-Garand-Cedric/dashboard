import { requirePagePermission } from "@/lib/accounts/page-access";
import { Suspense } from "react";
import CalendarDateDetails from "@/components/calendar/CalendarDateDetails";
export default async function Page() {
  await requirePagePermission("calendar.read");
  return (
    <Suspense fallback={<p role="status">Loading calendar date…</p>}>
      <CalendarDateDetails kind="birthday" />
    </Suspense>
  );
}
