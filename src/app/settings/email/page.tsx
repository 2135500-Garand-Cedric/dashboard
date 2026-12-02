import { requirePagePermission } from "@/lib/accounts/page-access";
import SettingsSection from "@/components/settings/SettingsSection";
import EmailSettings from "@/components/settings/EmailSettings";
export default async function Page() {
  await requirePagePermission("email.manage");
  return (
    <SettingsSection title="Email">
      <EmailSettings />
    </SettingsSection>
  );
}
