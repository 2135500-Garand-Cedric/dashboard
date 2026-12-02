import { requireOwnerPage } from "@/lib/accounts/owner-page";
import { fakeProviderConfigured } from "@/lib/ai/fake";
import AssistantSettingsPanel from "@/components/assistant/AssistantSettingsPanel";

export default async function AssistantSettingsPage() {
  await requireOwnerPage();
  return <AssistantSettingsPanel providerReady={fakeProviderConfigured()} />;
}
