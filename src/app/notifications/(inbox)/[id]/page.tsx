import { requirePagePermission } from "@/lib/accounts/page-access";
import NotificationInbox from "@/components/notifications/NotificationInbox";
export default async function ReminderPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requirePagePermission("notifications.read");
  return <NotificationInbox id={(await params).id} />;
}
