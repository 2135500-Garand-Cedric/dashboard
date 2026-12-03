"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { fieldClass, primaryButton } from "@/components/finance/shared";
import type { AssistantReadResult } from "@/lib/assistant/read-tools";
import { assistantFetch } from "./client";

type PreviewTool = "find_tasks" | "find_projects" | "find_calendar_events";

export default function AssistantReadPreview() {
  const [tool, setTool] = useState<PreviewTool>("find_tasks");
  const [query, setQuery] = useState("");
  const [date, setDate] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [result, setResult] =
    useState<Extract<AssistantReadResult, { status: "ok" }>>();
  const calendar = tool === "find_calendar_events";

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError(undefined);
    setResult(undefined);
    const args = calendar
      ? { id: null, from: date, through: date }
      : { id: null, query };
    try {
      setResult(
        await assistantFetch("/read-preview", {
          method: "POST",
          body: JSON.stringify({ tool, arguments: args }),
        }),
      );
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Could not load the read preview.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="card space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Read-only preview</h2>
        <p className="text-sm text-foreground/65">
          Look up your own records directly in the dashboard. This preview runs
          locally.
        </p>
      </div>
      <form onSubmit={submit}>
        <fieldset
          disabled={loading}
          className="grid gap-3 sm:grid-cols-[1fr_2fr_auto] sm:items-end"
        >
          <label className="text-sm">
            <span className="mb-1 block font-medium">Source</span>
            <select
              className={fieldClass}
              value={tool}
              onChange={(event) => {
                setTool(event.target.value as PreviewTool);
                setResult(undefined);
                setError(undefined);
              }}
            >
              <option value="find_tasks">Tasks</option>
              <option value="find_projects">Projects</option>
              <option value="find_calendar_events">Calendar events</option>
            </select>
          </label>
          <label className="text-sm">
            <span className="mb-1 block font-medium">
              {calendar ? "Calendar date" : "Search title"}
            </span>
            {calendar ? (
              <input
                className={fieldClass}
                type="date"
                value={date}
                required
                onChange={(event) => setDate(event.target.value)}
              />
            ) : (
              <input
                className={fieldClass}
                type="search"
                value={query}
                minLength={2}
                maxLength={120}
                required
                onChange={(event) => setQuery(event.target.value)}
              />
            )}
          </label>
          <button className={primaryButton} type="submit">
            {loading ? "Looking up…" : "Look up records"}
          </button>
        </fieldset>
      </form>
      {error && <p role="alert">{error}</p>}
      {result && (
        <div className="space-y-2" aria-live="polite">
          {result.records.length ? (
            <ul className="divide-y divide-card-border">
              {result.records.map((record) => (
                <li key={record.href} className="py-3">
                  <Link
                    className="font-medium text-accent underline-offset-4 hover:underline"
                    href={record.href}
                  >
                    {record.title}
                  </Link>
                  <p className="text-sm text-foreground/65 capitalize">
                    {record.status.toLowerCase().replaceAll("_", " ")}
                    {record.startLocal &&
                      ` · ${record.startLocal.replace("T", " ")}`}
                    {record.allDayStart && ` · All day ${record.allDayStart}`}
                  </p>
                </li>
              ))}
            </ul>
          ) : (
            <p>No matching records.</p>
          )}
          {result.hasMore && (
            <p className="text-sm text-foreground/65">
              Showing five matches. Narrow your lookup to see other records.
            </p>
          )}
          {calendar && (
            <p className="text-sm text-foreground/65">
              Calendar dates use {result.timeZone}.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
