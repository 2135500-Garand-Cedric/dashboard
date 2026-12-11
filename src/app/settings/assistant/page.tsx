import { requireOwnerPage } from "@/lib/accounts/owner-page";
import { liveChatConfiguration } from "@/lib/assistant/live-config";
import { defaultModelProfile } from "@/lib/assistant/model-profiles";
import AssistantSettingsPanel from "@/components/assistant/AssistantSettingsPanel";

export default async function AssistantSettingsPage() {
  await requireOwnerPage();
  const live = liveChatConfiguration();
  return (
    <AssistantSettingsPanel
      liveModel={defaultModelProfile.model}
      setupMessage={live.message}
    />
  );
}
