"use client";

import { createContext, useContext, useState, ReactNode, useEffect, useRef, useCallback } from "react";

interface Choice {
  label: string;
  question: string;
  initial?: string;
  resolve: (answer: string | null) => void;
}

interface SnackbarContextType {
  confirmAction: (label: string, question: string) => Promise<boolean>;
  promptAction: (question: string, initial: string) => Promise<string | null>;
  showMessage: (message: string, duration?: number) => void;
}

const SnackbarContext = createContext<SnackbarContextType | undefined>(undefined);

export const SnackbarProvider = ({ children }: { children: ReactNode }) => {
  const [message, setMessage] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);

  const [choice, setChoice] = useState<Choice | null>(null);
  const pending = useRef<Choice | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const ask = useCallback((label: string, question: string, initial?: string) =>
    new Promise<string | null>((resolve) => {
      if (pending.current) return resolve(null);
      const request = { label, question, initial, resolve };
      pending.current = request;
      setChoice(request);
    }), []);
  const confirmAction = useCallback(async (label: string, question: string) =>
    (await ask(label, question)) !== null, [ask]);
  const promptAction = useCallback((question: string, initial: string) =>
    ask("Insert link", question, initial), [ask]);
  const finish = useCallback((answer: string | null) => {
    const request = pending.current;
    if (!request) return;
    pending.current = null;
    dialog.current?.close();
    setChoice(null);
    request.resolve(answer);
  }, []);

  useEffect(() => {
    if (!choice) return;
    dialog.current?.showModal();
    const cancel = () => finish(null);
    window.addEventListener("popstate", cancel);
    return () => {
      window.removeEventListener("popstate", cancel);
      if (pending.current === choice) cancel();
    };
  }, [choice, finish]);

  const dismissTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const showMessage = useCallback((msg: string, duration = 10000) => {
    clearTimeout(dismissTimer.current);
    setMessage(msg);
    setVisible(true);
    dismissTimer.current = setTimeout(() => setVisible(false), duration);
  }, []);

  useEffect(() => () => clearTimeout(dismissTimer.current), []);

  // Remove message from DOM after fade-out
  useEffect(() => {
    if (!visible && message) {
      const timer = setTimeout(() => setMessage(null), 300); // match transition duration
      return () => clearTimeout(timer);
    }
  }, [visible, message]);

  return (
    <SnackbarContext.Provider value={{ showMessage, confirmAction, promptAction }}>
      {children}
      {choice && (
        <dialog
          ref={dialog}
          aria-labelledby="snackbar-question"
          className="fixed inset-x-0 top-5 bottom-auto mx-auto my-0 w-[min(30rem,92vw)] rounded-lg border border-gray-600 bg-gray-800 px-5 py-4 text-white shadow-lg backdrop:bg-black/25"
          onCancel={(event) => {
            event.preventDefault();
            finish(null);
          }}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <form onSubmit={(event) => {
            event.preventDefault();
            finish(String(new FormData(event.currentTarget).get("answer") ?? ""));
          }}>
            <p id="snackbar-question" className="break-words font-medium">{choice.question}</p>
            {choice.initial !== undefined && (
              <input
                name="answer"
                aria-labelledby="snackbar-question"
                defaultValue={choice.initial}
                className="mt-3 w-full rounded bg-white px-3 py-2 text-gray-900"
              />
            )}
            <div className="mt-4 flex justify-end gap-3">
              <button type="button" className="rounded border border-gray-400 px-3 py-2"
                onClick={() => finish(null)}>Cancel</button>
              <button type="submit" className="rounded bg-blue-600 px-4 py-2 font-semibold hover:bg-blue-700">
                {choice.label}
              </button>
            </div>
          </form>
        </dialog>
      )}
      {message && !choice && (
        <div
          role="status"
          className={`
            fixed top-5 left-1/2 transform -translate-x-1/2
            bg-gray-800 text-white px-6 py-3 rounded-lg shadow-lg font-medium text-base
            transition-all duration-300 ease-in-out z-50
            ${visible ? "opacity-100 translate-y-0" : "opacity-0"}
          `}
          style={{ border: "1px solid var(--color-card-border)" }}
        >
          {message}
        </div>
      )}
    </SnackbarContext.Provider>
  );
};

export const useSnackbar = () => {
  const context = useContext(SnackbarContext);
  if (!context) throw new Error("useSnackbar must be used within a SnackbarProvider");
  return context;
};
