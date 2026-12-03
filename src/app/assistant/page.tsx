import { redirect } from "next/navigation";
import { hasPermission } from "@/lib/accounts/access";
import { requirePagePermission } from "@/lib/accounts/page-access";
import { findAssistantPolicy, isAssistantOwner } from "@/lib/assistant/ledger";
import { liveChatConfiguration } from "@/lib/assistant/live-config";
import { fakeProviderConfigured } from "@/lib/ai/fake";
import AssistantWorkspace from "@/components/assistant/AssistantWorkspace";

export default async function AssistantPage() {
  const actor = await requirePagePermission("assistant.use");
  const policy = await findAssistantPolicy();
  if (!policy?.pilotEnabled) redirect("/settings/account?denied=1");
  const liveConfig = liveChatConfiguration();
  const live = liveConfig.requested && isAssistantOwner(actor);
  return (
    <AssistantWorkspace
      canReadUsage={hasPermission(actor, "assistant.usage.read")}
      canPreview={isAssistantOwner(actor)}
      live={live}
      unavailable={
        policy.paused
          ? "The owner paused Assistant generation."
          : live
            ? liveConfig.ready
              ? null
              : "Live Chat needs setup and a matching reviewed evaluation."
            : !fakeProviderConfigured()
              ? "The offline provider is unavailable. Check the Assistant settings."
              : null
      }
    />
  );
}
