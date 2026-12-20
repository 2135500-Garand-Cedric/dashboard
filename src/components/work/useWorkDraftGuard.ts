"use client";
import { useCallback, useEffect, useRef } from "react";

import { useSnackbar } from "@/context/SnackbarContext";

const guards = new Set<{ isDirty: () => boolean; discard: () => void }>();
let replaying = false;

// Browser Back is not reliably cancellable in the App Router. TaskDetails keeps
// an in-memory draft for that path; explicit exits and reloads are guarded here.
export function useWorkDraftGuard(dirty: boolean | (() => boolean), onDiscard?: () => void) {
  const dirtyRef = useRef(dirty),
    discardRef = useRef(onDiscard);
  dirtyRef.current = dirty;
  discardRef.current = onDiscard;
  const { confirmAction } = useSnackbar();
  const isDirty = useCallback(() =>
    typeof dirtyRef.current === "function" ? dirtyRef.current() : dirtyRef.current, []);
  const discard = useCallback(() => discardRef.current?.(), []);
  const confirmLeave = useCallback(async () => {
    if (!isDirty()) return true;
    if (!(await confirmAction("Discard", "Discard your unsaved changes?"))) return false;
    discard();
    return true;
  }, [confirmAction, discard, isDirty]);
  useEffect(() => {
    const guard = { isDirty, discard };
    guards.add(guard);
    const unload = (event: BeforeUnloadEvent) => {
      if (isDirty()) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    const click = async (event: MouseEvent) => {
      if (replaying || !isDirty()) return;
      const anchor = (event.target as Element)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (
        !anchor ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.altKey ||
        anchor.target === "_blank" ||
        anchor.hasAttribute("download") ||
        anchor.href === window.location.href
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      // Multiple editors can be open. Ask once before discarding any of them.
      const drafts = [...guards].filter((entry) => entry.isDirty());
      if (!(await confirmAction("Discard", "Discard your unsaved changes?"))) return;
      if (!anchor.isConnected) return;
      for (const entry of drafts) {
        if (guards.has(entry)) entry.discard();
      }
      // Preserve Next links and the dashboard's custom Back history.
      replaying = true;
      try {
        anchor.click();
      } finally {
        replaying = false;
      }
    };
    window.addEventListener("beforeunload", unload);
    document.addEventListener("click", click, true);
    return () => {
      guards.delete(guard);
      window.removeEventListener("beforeunload", unload);
      document.removeEventListener("click", click, true);
    };
  }, [confirmAction, discard, isDirty]);
  return confirmLeave;
}
