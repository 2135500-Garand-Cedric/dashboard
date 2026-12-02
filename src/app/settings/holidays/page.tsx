import { requirePagePermission } from "@/lib/accounts/page-access";
import SettingsSection from "@/components/settings/SettingsSection";
import HolidaySettings from "@/components/calendar/HolidaySettings";
export default async function Page() {
  await requirePagePermission("calendar.settings");
  return (
    <SettingsSection title="Calendar holidays">
      <HolidaySettings />
    </SettingsSection>
  );
}
