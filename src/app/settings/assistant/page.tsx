import { requireOwnerPage } from "@/lib/accounts/owner-page";
import { fakeProviderConfigured } from "@/lib/ai/fake";
import { liveChatConfiguration } from "@/lib/assistant/live-config";
import { routineOpenAIProfile } from "@/lib/ai/openai";
import AssistantSettingsPanel from "@/components/assistant/AssistantSettingsPanel";

export default async function AssistantSettingsPage() {
  await requireOwnerPage();
  const live = liveChatConfiguration();
  return (
    <AssistantSettingsPanel
      providerReady={fakeProviderConfigured()}
      liveModel={routineOpenAIProfile.model}
      liveRequested={live.requested}
      liveReady={live.ready}
    />
  );
}
