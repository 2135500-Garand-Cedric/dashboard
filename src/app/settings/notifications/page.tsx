import { requirePagePermission } from "@/lib/accounts/page-access";
import SettingsSection from "@/components/settings/SettingsSection";
import NotificationSettings from "@/components/notifications/NotificationSettings";
export default async function Page() {
  await requirePagePermission("notifications.manage");
  return (
    <SettingsSection title="Notifications">
      <NotificationSettings />
    </SettingsSection>
  );
}
