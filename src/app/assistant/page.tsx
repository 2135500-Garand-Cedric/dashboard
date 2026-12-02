import { redirect } from "next/navigation";
import { hasPermission } from "@/lib/accounts/access";
import { requirePagePermission } from "@/lib/accounts/page-access";
import { findAssistantPolicy } from "@/lib/assistant/ledger";
import { fakeProviderConfigured } from "@/lib/ai/fake";
import AssistantWorkspace from "@/components/assistant/AssistantWorkspace";

export default async function AssistantPage() {
  const actor = await requirePagePermission("assistant.use");
  const policy = await findAssistantPolicy();
  if (!policy?.pilotEnabled) redirect("/settings/account?denied=1");
  return (
    <AssistantWorkspace
      canReadUsage={hasPermission(actor, "assistant.usage.read")}
      unavailable={
        policy.paused
          ? "The owner paused Assistant generation."
          : !fakeProviderConfigured()
            ? "The offline provider is unavailable. Check the Assistant settings."
            : null
      }
    />
  );
}
