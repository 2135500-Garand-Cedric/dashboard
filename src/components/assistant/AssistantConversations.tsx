"use client";

import { useCallback, useEffect, useState } from "react";
import { fieldClass, secondaryButton } from "@/components/finance/shared";
import { useViewState } from "@/context/ViewStateContext";
import AssistantActionPlans from "./AssistantActionPlans";
import AssistantLiveChat from "./AssistantLiveChat";
import { assistantFetch } from "./client";

type Conversation = { id: string; title: string; modelProfile: string | null; legacy: boolean };
type Listing = { conversations: Conversation[]; models: { id: string; label: string }[]; next?: string };

export default function AssistantConversations({
  pagePath, unavailable, knowledge, canAttachTaskFiles, debugEnabled, onDebug,
}: {
  pagePath?: string; unavailable: string | null; knowledge: boolean; canAttachTaskFiles: boolean; debugEnabled: boolean; onDebug: () => void;
}) {
  const [selected, setSelected] = useViewState<string | null>("assistant-conversation", null);
  const [listing, setListing] = useState<Listing>();
  const [mounted, setMounted] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const [page, setPage] = useState<{ href: string; module: string; title?: string }>();
  const [audit, setAudit] = useState(false);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  const active = listing?.conversations.find(({ id }) => id === selected)
    ?? listing?.conversations.find(({ legacy }) => legacy) ?? listing?.conversations[0];
  const activeKey = active?.id ?? "legacy";

  useEffect(() => {
    setPage(undefined);
    if (!pagePath) return;
    const controller = new AbortController();
    void assistantFetch<{ page: typeof page }>(`/live?pageContext=${encodeURIComponent(pagePath)}`, { signal: controller.signal })
      .then(({ page }) => { if (!controller.signal.aborted) setPage(page ?? undefined); }, () => {});
    return () => controller.abort();
  }, [pagePath]);

  useEffect(() => {
    const controller = new AbortController();
    void assistantFetch<Listing>(selected ? `/conversations?selected=${encodeURIComponent(selected)}` : "/conversations", { signal: controller.signal }).then((result) => {
      setListing((previous) => {
        const firstPage = new Set(result.conversations.map(({ id }) => id));
        return previous && result.next ? { ...result, conversations: [...result.conversations,
          ...previous.conversations.filter(({ id }) => !firstPage.has(id))], next: previous.next ?? result.next } : result;
      });
    }, (failure: Error) => { if (!controller.signal.aborted) setError(failure.message); });
    return () => controller.abort();
  }, [revision, selected]);

  // Keeping opened chats mounted lets each response settle in its originating conversation.
  const opened = new Set([...mounted, activeKey]);

  function select(id: string | null) {
    setMounted((current) => [...new Set([...current, activeKey, id ?? "legacy"])]);
    setSelected(id);
  }

  async function manage(action: "create" | "rename" | "delete" | "model", value?: string) {
    if (action !== "create" && !active) return;
    if (action === "delete" && !window.confirm(`Delete “${active?.title}” and its messages? This also rejects any pending proposals.`)) return;
    const title = action === "rename" ? window.prompt("Conversation title", active?.title)?.trim() : undefined;
    if (action === "rename" && !title) return;
    setError(undefined);
    setBusy(true);
    try {
      if (action === "create") {
        const row = await assistantFetch<Conversation>("/conversations", { method: "POST" });
        setListing((current) => ({ conversations: [row, ...current?.conversations ?? []], models: current?.models ?? [], next: current?.next }));
        select(row.id);
      } else if (active) {
        if (action === "delete") {
          await assistantFetch(`/conversations/${active.id}`, { method: "DELETE" });
          setListing((current) => current && { ...current, conversations: current.conversations.filter(({ id }) => id !== active.id) });
          setMounted((current) => current.filter((id) => id !== active.id));
          setSelected(null);
        } else {
          const row = await assistantFetch<Conversation>(`/conversations/${active.id}`, {
            method: "PATCH", body: JSON.stringify(action === "rename" ? { title } : { modelProfile: value }),
          });
          setListing((current) => current && { ...current, conversations: current.conversations.map((item) => item.id === row.id ? row : item) });
        }
      }
      refresh();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not update the conversation.");
    } finally {
      setBusy(false);
    }
  }

  async function loadMore() {
    if (!listing?.next) return;
    try {
      const more = await assistantFetch<Listing>(`/conversations?before=${listing.next}`);
      setListing((current) => current && { ...more, conversations: [...current.conversations,
        ...more.conversations.filter(({ id }) => !current.conversations.some((item) => item.id === id))] });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not load conversations.");
    }
  }

  return (
    <div className="space-y-4">
      <section aria-label="Conversations" className="card space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-40 flex-1 text-sm">
            Conversation
            <select className={fieldClass} value={active?.id ?? ""} onChange={(event) => select(event.target.value || null)}>
              {!active && <option value="">New conversation</option>}
              {listing?.conversations.map(({ id, title }) => <option key={id} value={id}>{title}</option>)}
            </select>
          </label>
          {listing?.next && <button className={secondaryButton} type="button" onClick={() => void loadMore()}>More conversations</button>}
          <button className={secondaryButton} disabled={busy} type="button" onClick={() => void manage("create")}>New conversation</button>
          {active && (
            <>
              <button className={secondaryButton} disabled={busy} type="button" onClick={() => void manage("rename")}>Rename</button>
              <button className={secondaryButton} disabled={busy} type="button" onClick={() => void manage("delete")}>Delete</button>
            </>
          )}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-sm">
            Model
            <select className={fieldClass} disabled={!active || busy} value={active?.modelProfile ?? "luna"} onChange={(event) => void manage("model", event.target.value)}>
              {!listing?.models.length && <option value="luna">GPT-6 Luna</option>}
              {active?.modelProfile && !listing?.models.some(({ id }) => id === active.modelProfile) &&
                <option value={active.modelProfile}>Saved model (disabled)</option>}
              {listing?.models.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          {page && <p className="text-sm text-foreground/70">Dashboard context · {page.title ?? page.module}</p>}
          <button type="button" className={secondaryButton} aria-expanded={audit} onClick={() => setAudit((value) => !value)}>All action history</button>
        </div>
        {error && <p role="alert" className="text-sm">{error}</p>}
      </section>
      {audit && <AssistantActionPlans audit revision={revision} />}
      {[...opened].map((id) => (
        <div key={id} hidden={id !== activeKey}>
          <AssistantLiveChat conversationId={id === "legacy" ? undefined : id} visible={id === activeKey}
            pagePath={page?.href} unavailable={unavailable ?? (!listing ? "Loading conversations…" : null)} knowledge={knowledge} canAttachTaskFiles={canAttachTaskFiles}
            debugEnabled={debugEnabled} onDebug={onDebug} onActivity={refresh} />
        </div>
      ))}
    </div>
  );
}
