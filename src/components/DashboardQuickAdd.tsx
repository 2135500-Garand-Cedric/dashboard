"use client";

import { usePermissions } from "@/context/AccessContext";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  PlusIcon,
  ClipboardDocumentCheckIcon,
  CalendarDaysIcon,
  BanknotesIcon,
  BookOpenIcon,
  LanguageIcon,
} from "@heroicons/react/24/outline";
import TaskModal from "@/components/shared/TaskModal";
import { useSettings } from "@/context/SettingsContext";
import { useSnackbar } from "@/context/SnackbarContext";

const EventForm = dynamic(() => import("@/components/calendar/EventForm"), {
  ssr: false,
  loading: () => <p role="status">Loading event editor…</p>,
});
const actions = [
  {
    label: "New task",
    capability: "work.create",
    href: "/todos/new?returnTo=%2F",
    icon: ClipboardDocumentCheckIcon,
    color: "border-blue-400/40 text-blue-300",
  },
  {
    label: "New event",
    capability: "calendar.create",
    href: null,
    icon: CalendarDaysIcon,
    color: "border-violet-400/40 text-violet-300",
  },
  {
    label: "New expense",
    capability: "finance.create",
    href: "/finance/expenses/new?returnTo=%2F",
    icon: BanknotesIcon,
    color: "border-emerald-400/40 text-emerald-300",
  },
  {
    label: "New Knowledge article",
    capability: "knowledge.create",
    href: "/knowledge/new?returnTo=%2F",
    icon: BookOpenIcon,
    color: "border-amber-400/40 text-amber-300",
  },
  {
    label: "New vocabulary",
    capability: "japanese.vocabulary.manage",
    href: "/japanese/add-vocabulary?returnTo=%2F",
    icon: LanguageIcon,
    color: "border-rose-400/40 text-rose-300",
  },
];

export default function DashboardQuickAdd({
  compact = false,
  onOpen,
  onClosed,
}: {
  compact?: boolean;
  onOpen?: () => void;
  onClosed?: () => void;
}) {
  const permissions = usePermissions();
  const available = actions.filter((action) =>
    permissions.includes(action.capability),
  );
  const [screen, setScreen] = useState<"menu" | "event" | null>(null);
  const [busy, setBusy] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const { timeZone } = useSettings();
  const { showMessage } = useSnackbar();

  useEffect(() => {
    const check = () => setBlocked(!!document.querySelector("dialog[open]"));
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["open"],
    });
    check();
    return () => observer.disconnect();
  }, []);

  function close() {
    setBusy(false);
    setScreen(null);
    requestAnimationFrame(() => {
      if (onClosed) onClosed();
      else trigger.current?.focus();
    });
  }
  function cancelEvent() {
    if (busy) return;
    const cancel = editor.current?.querySelector<HTMLButtonElement>(
      "[data-event-cancel]",
    );
    if (cancel) cancel.click();
    else close();
  }

  if (!available.length) return null;
  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-label="Quick add"
        aria-haspopup="dialog"
        aria-expanded={screen !== null}
        disabled={blocked || busy || screen !== null}
        onClick={() => {
          setScreen("menu");
          onOpen?.();
        }}
        className={`inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 border text-sm font-medium disabled:opacity-50 ${compact ? "rounded-xl border-emerald-400/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20" : "rounded-lg border-blue-400/50 px-2.5 text-blue-300 hover:bg-blue-500/10 sm:px-3"}`}
      >
        <PlusIcon className="h-5 w-5" />
        <span className={compact ? "sr-only" : "hidden sm:inline"}>
          Quick add
        </span>
      </button>
      {screen !== null &&
        createPortal(
          <>
            <TaskModal
              open={screen === "menu"}
              title="Quick add"
              onClose={close}
            >
              <div className="grid gap-3">
                {available.map(({ label, href, icon: Icon, color }) => {
                  const content = (
                    <>
                      <Icon className="h-6 w-6 shrink-0" />
                      <span>{label}</span>
                    </>
                  );
                  const className = `flex min-h-12 items-center gap-3 rounded-xl border px-4 py-3 text-left font-medium hover:bg-white/5 ${color}`;
                  return href ? (
                    <Link
                      key={label}
                      href={href}
                      className={className}
                      onClick={close}
                    >
                      {content}
                    </Link>
                  ) : (
                    <button
                      key={label}
                      type="button"
                      className={className}
                      onClick={() => setScreen("event")}
                    >
                      {content}
                    </button>
                  );
                })}
              </div>
            </TaskModal>
            <TaskModal
              open={screen === "event"}
              title="New event or work session"
              busy={busy}
              onClose={cancelEvent}
            >
              <div ref={editor}>
                {screen === "event" && (
                  <EventForm
                    embedded
                    timeZone={timeZone}
                    onBusyChange={setBusy}
                    onCancel={close}
                    onSaved={() => {
                      showMessage("Event created successfully.");
                      window.dispatchEvent(
                        new Event("dashboard:event-created"),
                      );
                      close();
                    }}
                  />
                )}
              </div>
            </TaskModal>
          </>,
          document.body,
        )}
    </>
  );
}
