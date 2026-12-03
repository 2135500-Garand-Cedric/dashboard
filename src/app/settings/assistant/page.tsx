import { requireOwnerPage } from "@/lib/accounts/owner-page";
import { liveChatConfiguration } from "@/lib/assistant/live-config";
import { routineOpenAIProfile } from "@/lib/ai/openai";
import AssistantSettingsPanel from "@/components/assistant/AssistantSettingsPanel";

export default async function AssistantSettingsPage() {
  await requireOwnerPage();
  const live = liveChatConfiguration();
  return (
    <AssistantSettingsPanel
      liveModel={routineOpenAIProfile.model}
      setupMessage={live.message}
    />
  );
}
