import { requirePagePermission } from "@/lib/accounts/page-access";
import SettingsSection from "@/components/settings/SettingsSection";
import BirthdaySettings from "@/components/calendar/BirthdaySettings";
export default async function Page() {
  await requirePagePermission("calendar.settings");
  return (
    <SettingsSection title="Birthdays">
      <BirthdaySettings />
    </SettingsSection>
  );
}
