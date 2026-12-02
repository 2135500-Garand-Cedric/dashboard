import { requirePagePermission } from "@/lib/accounts/page-access";
import SettingsSection from "@/components/settings/SettingsSection";
import ActivityTypesPage from "@/components/settings/ActivityTypesPage";
export default async function Page() {
  await requirePagePermission("activity.manage");
  return (
    <SettingsSection title="Activity types">
      <ActivityTypesPage />
    </SettingsSection>
  );
}
