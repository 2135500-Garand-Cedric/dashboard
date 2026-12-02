import { requirePagePermission } from "@/lib/accounts/page-access";
import NotificationInbox from "@/components/notifications/NotificationInbox";
export default async function InboxPage() {
  await requirePagePermission("notifications.read");
  return <NotificationInbox />;
}
