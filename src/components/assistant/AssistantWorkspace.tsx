"use client";
import { useEffect, useState } from "react";
import {
  fieldClass,
  primaryButton,
  secondaryButton,
} from "@/components/finance/shared";
import { useViewState } from "@/context/ViewStateContext";
import type { AssistantUsage } from "@/lib/assistant/contracts";
import AssistantUsageSummary from "./AssistantUsageSummary";
import AssistantLiveChat from "./AssistantLiveChat";
import { assistantFetch } from "./client";

export default function AssistantWorkspace({
  canReadUsage,
  owner,
  unavailable,
  knowledge,
  canAttachTaskFiles,
}: {
  canReadUsage: boolean;
  owner: boolean;
  unavailable: string | null;
  knowledge: boolean;
  canAttachTaskFiles: boolean;
}) {
  const [tab, setTab] = useViewState<"chat" | "usage">("assistant-tab", "chat");
  const viewingUsage = canReadUsage && tab === "usage";
  return (
    <div className="mx-auto w-full max-w-4xl space-y-5 pb-12 pt-8 md:pt-2">
      <h1 className="text-2xl font-bold">Assistant</h1>
      {canReadUsage && (
        <nav aria-label="Assistant views" className="flex gap-2">
          <button
            type="button"
            aria-pressed={!viewingUsage}
            onClick={() => setTab("chat")}
            className={viewingUsage ? secondaryButton : primaryButton}
          >
            Chat
          </button>
          <button
            type="button"
            aria-pressed={viewingUsage}
            onClick={() => setTab("usage")}
            className={viewingUsage ? primaryButton : secondaryButton}
          >
            Usage
          </button>
        </nav>
      )}
      {viewingUsage ? (
        <UsagePanel />
      ) : owner ? (
        <AssistantLiveChat unavailable={unavailable} knowledge={knowledge} canAttachTaskFiles={canAttachTaskFiles} />
      ) : (
        <p role="status">{unavailable}</p>
      )}
    </div>
  );
}

function UsagePanel() {
  const [month, setMonth] = useState("");
  const [usage, setUsage] = useState<AssistantUsage>();
  const [error, setError] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    const query = new URLSearchParams();
    if (month) query.set("month", month);
    assistantFetch<AssistantUsage>(`/usage?${query}`).then(
      (result) => {
        if (active) {
          setUsage(result);
          setError(undefined);
        }
      },
      (failure: Error) => {
        if (active) setError(failure.message);
      },
    );
    return () => {
      active = false;
    };
  }, [month, refresh]);
  return (
    <div className="space-y-3">
      <label className="flex max-w-xs items-center gap-3 text-sm">
        <span>Month (UTC)</span>
        <input
          type="month"
          max={new Date().toISOString().slice(0, 7)}
          value={month}
          onChange={(event) => setMonth(event.target.value)}
          className={fieldClass}
        />
      </label>
      {error ? (
        <p role="alert">{error}</p>
      ) : usage ? (
        <AssistantUsageSummary usage={usage} />
      ) : (
        <p role="status">Loading API usage…</p>
      )}
      <button
        className={secondaryButton}
        type="button"
        onClick={() => setRefresh((value) => value + 1)}
      >
        Refresh usage
      </button>
    </div>
  );
}
