"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

export type Note = {
  id: number;
  body: string;
  version: number;
  createdAt: string;
  updatedAt: string;
};
type Draft = { body: string; creationKey: string };
type Edit = { note: Note; body: string };
type NotepadState = {
  draft: Draft;
  setDraft: (draft: Draft) => void;
  edit: Edit | null;
  setEdit: (edit: Edit | null) => void;
  busy: boolean;
  perform: (action: () => Promise<void>) => Promise<void>;
};

const Context = createContext<NotepadState | null>(null);

// The authenticated owner shell is keyed by account/session. Drafts remain only
// in that shell's memory and are dropped on sign-out or session/account changes.
export function NotepadProvider({ children }: { children: ReactNode }) {
  const [draft, setDraft] = useState<Draft>({ body: "", creationKey: "" });
  const [edit, setEdit] = useState<Edit | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const dirty = !!draft.body || !!(edit && edit.body !== edit.note.body);

  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  const perform = useCallback(async (action: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await action();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }, []);

  return (
    <Context.Provider value={{ draft, setDraft, edit, setEdit, busy, perform }}>
      {children}
    </Context.Provider>
  );
}

export function useNotepad() {
  const value = useContext(Context);
  if (!value) throw new Error("NotepadProvider is required.");
  return value;
}
