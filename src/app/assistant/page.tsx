import { hasPermission } from "@/lib/accounts/access";
import { requirePagePermission } from "@/lib/accounts/page-access";
import { findAssistantPolicy, isAssistantOwner } from "@/lib/assistant/ledger";
import { assistantProviderMode, liveChatConfiguration } from "@/lib/assistant/live-config";
import AssistantWorkspace from "@/components/assistant/AssistantWorkspace";

export default async function AssistantPage({ searchParams }: {
  searchParams: Promise<{ page?: string; task?: string; project?: string }>;
}) {
  const { page, task, project } = await searchParams;
  const pagePath = typeof page === "string" ? page : typeof task === "string" ? `/todos/${task}`
    : typeof project === "string" ? `/projects/${project}` : undefined;
  const actor = await requirePagePermission("assistant.use");
  const policy = await findAssistantPolicy();
  const config = liveChatConfiguration();
  const owner = isAssistantOwner(actor);
  const unavailable =
    config.message ??
    (!owner
      ? "Live Chat is available to the owner."
      : !policy
        ? "The Assistant database migration is pending."
        : !policy.pilotEnabled
          ? "Enable live Chat in Assistant settings."
          : policy.paused
            ? "Assistant replies are paused."
            : null);
  return (
    <AssistantWorkspace
      providerMode={process.env.NODE_ENV === "development" ? assistantProviderMode(config.ready) : undefined}
      pagePath={pagePath}
      canReadUsage={hasPermission(actor, "assistant.usage.read")}
      owner={owner}
      unavailable={unavailable}
      knowledge={config.ready && config.sources.includes("knowledge")}
      canAttachTaskFiles={
        config.ready && config.sources.includes("tasks") &&
        hasPermission(actor, "assistant.actions") && hasPermission(actor, "work.files.manage")
      }
    />
  );
}
