"use client";

import { useRef, useState } from "react";
import { fieldClass, secondaryButton } from "@/components/finance/shared";
import {
  MAX_KNOWLEDGE_EXCERPT_LENGTH,
  type KnowledgeScope,
  type KnowledgeSelection,
  type KnowledgeSourceView,
} from "@/lib/assistant/contracts";
import { assistantFetch } from "./client";

export default function AssistantKnowledgeSource({
  disabled,
  selection,
  onSelect,
}: {
  disabled: boolean;
  selection?: KnowledgeSelection;
  onSelect: (selection?: KnowledgeSelection) => void;
}) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<KnowledgeScope>("own");
  const [query, setQuery] = useState("");
  const [records, setRecords] = useState<KnowledgeSourceView[]>([]);
  const [result, setResult] = useState<
    KnowledgeSourceView & { body: string }
  >();
  const [count, setCount] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);

  async function load(id?: number) {
    setBusy(true);
    setError("");
    try {
      const params = new URLSearchParams({
        scope,
        ...(id ? { id: String(id) } : { q: query }),
      });
      const path = `/knowledge-sources?${params}`;
      if (id) {
        setResult(
          await assistantFetch<KnowledgeSourceView & { body: string }>(path),
        );
        setCount(0);
      } else {
        const found = await assistantFetch<{ records: KnowledgeSourceView[] }>(
          path,
        );
        setRecords(found.records);
        setResult(undefined);
        if (!found.records.length) setError("No matching articles.");
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load the article.",
      );
    } finally {
      setBusy(false);
    }
  }

  function attach() {
    if (!text.current || !result) return;
    const { selectionStart: start, selectionEnd: end } = text.current;
    const excerpt = result.body.slice(start, end);
    if (!excerpt.trim()) {
      setError("Select the text to attach in the article above.");
      return;
    }
    if (
      end - start > MAX_KNOWLEDGE_EXCERPT_LENGTH ||
      new TextEncoder().encode(excerpt).length > 2000
    ) {
      setError("Select a shorter excerpt.");
      return;
    }
    onSelect({
      scope: result.scope,
      id: result.id,
      revision: result.revision,
      start,
      end,
    });
    setOpen(false);
  }

  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={secondaryButton}
          disabled={disabled}
          onClick={() => setOpen(!open)}
        >
          {open
            ? "Close source picker"
            : selection
              ? "Change source excerpt"
              : "Attach article excerpt"}
        </button>
        {selection && (
          <>
            <span role="status">
              Excerpt attached ({selection.end - selection.start} characters)
            </span>
            <button
              type="button"
              className={secondaryButton}
              disabled={disabled}
              onClick={() => onSelect()}
            >
              Remove excerpt
            </button>
          </>
        )}
      </div>
      {open && (
        <fieldset
          className="space-y-2 rounded-lg border border-card-border p-3"
          disabled={disabled || busy}
        >
          <div className="grid items-end gap-2 sm:grid-cols-[auto_1fr_auto]">
            <label>
              Source
              <select
                className={fieldClass}
                value={scope}
                onChange={(event) => {
                  setScope(event.target.value as KnowledgeScope);
                  setRecords([]);
                  setResult(undefined);
                  setError("");
                }}
              >
                <option value="own">My articles</option>
                <option value="published">Published articles</option>
              </select>
            </label>
            <label>
              Article title
              <input
                className={fieldClass}
                value={query}
                maxLength={120}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void load();
                  }
                }}
              />
            </label>
            <button
              type="button"
              className={secondaryButton}
              onClick={() => void load()}
            >
              Find articles
            </button>
          </div>
          {!!records.length && (
            <ul className="flex flex-wrap gap-2">
              {records.map((row) => (
                <li key={row.id}>
                  <button
                    type="button"
                    className={secondaryButton}
                    onClick={() => void load(row.id)}
                  >
                    {row.title}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {result && (
            <>
              <label className="block space-y-1">
                <span>
                  Select the text from {result.title} to send to OpenAI
                </span>
                <textarea
                  ref={text}
                  className={fieldClass}
                  rows={6}
                  value={result.body}
                  readOnly
                  onSelect={(event) =>
                    setCount(
                      event.currentTarget.selectionEnd -
                        event.currentTarget.selectionStart,
                    )
                  }
                />
              </label>
              <button
                type="button"
                className={secondaryButton}
                onClick={attach}
              >
                Use selected text
              </button>
              {!!count && (
                <span className="ml-2">
                  {count}/{MAX_KNOWLEDGE_EXCERPT_LENGTH} characters selected
                </span>
              )}
            </>
          )}
          {error && <p role="alert">{error}</p>}
        </fieldset>
      )}
    </div>
  );
}
