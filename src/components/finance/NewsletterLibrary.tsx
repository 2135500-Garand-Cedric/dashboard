"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { DocumentArrowUpIcon, NewspaperIcon } from "@heroicons/react/24/outline";
import { useSnackbar } from "@/context/SnackbarContext";
import { useCapability } from "@/context/AccessContext";
import PrivatePdfPreview from "@/components/documents/PrivatePdfPreview";
import { newsletterDefaults, type Newsletter } from "@/lib/finance/newsletters";

const endpoint = "/api/finance/newsletters";
const button = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-card-border px-3 py-2 text-sm font-medium hover:bg-blue-500/10 disabled:opacity-50";
const primary = "inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50";
const input = "mt-1 block w-full min-w-0 rounded-lg border border-card-border bg-card-bg p-2.5 text-sm";
const dates = new Intl.DateTimeFormat("en-CA", { dateStyle: "long", timeZone: "UTC" });

function dateLabel(issue: Newsletter) {
  return dates.format(new Date(issue.issueDate + "T00:00:00Z"));
}

export default function NewsletterLibrary() {
  const canUpload = useCapability("finance.import");
  const [issues, setIssues] = useState<Newsletter[]>([]);
  const [current, setCurrent] = useState<Newsletter | null>(null);
  const [query, setQuery] = useState("");
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const { showMessage } = useSnackbar();
  const [fields, setFields] = useState({ title: "", issueDate: "" });
  const reader = useRef<HTMLElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadFailed(false);
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error();
        const data: Newsletter[] = await response.json();
        if (controller.signal.aborted) return;
        setIssues(data);
        setCurrent(data[0] ?? null);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setLoadFailed(true);
        showMessage("Could not load your newsletters.");
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [reload, showMessage]);

  function openIssue(issue: Newsletter) {
    setCurrent(issue);
    requestAnimationFrame(() => reader.current?.scrollIntoView({ block: "start" }));
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const response = await fetch(endpoint, { method: "POST", body: form });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not upload this PDF.");
      const issue: Newsletter = result;
      setIssues(previous => [issue, ...previous.filter(row => row.id !== issue.id)]
        .sort((a, b) => b.issueDate.localeCompare(a.issueDate) || b.id - a.id));
      setQuery("");
      setUploading(false);
      openIssue(issue);
      showMessage(response.status === 201 ? "Newsletter added." : "This PDF is already in your library. Opened the saved copy.");
    } catch (err) {
      showMessage(err instanceof Error ? err.message : "Could not upload this PDF.");
    } finally {
      setBusy(false);
    }
  }

  const needle = query.trim().normalize("NFC").toLowerCase();
  const filtered = issues.filter(issue =>
    [issue.title, issue.originalName, issue.issueDate, dateLabel(issue)]
      .some(text => text.normalize("NFC").toLowerCase().includes(needle)));
  const url = endpoint + "?file=" + current?.id;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-2xl font-semibold">
          <NewspaperIcon className="size-6 text-accent" /> Newsletters
        </h2>
        {canUpload && !uploading && (
          <button className={primary} disabled={loading} onClick={() => {
            setFields({ title: "", issueDate: "" });
            setUploading(true);
          }}>
            <DocumentArrowUpIcon className="size-5" /> Add newsletter
          </button>
        )}
      </header>
      {uploading && (
        <form onSubmit={upload} className="card grid min-w-0 gap-4 md:grid-cols-2">
          <label className="min-w-0 text-sm font-medium md:col-span-2">
            Newsletter PDF · up to 15 MB
            <input type="file" name="file" accept=".pdf,application/pdf" required disabled={busy}
              className={input + " file:mr-3 file:cursor-pointer file:font-medium file:text-accent"}
              onChange={event => {
                const file = event.target.files?.[0];
                setFields(newsletterDefaults(file?.name ?? ""));
                const message = file && file.size > 15 * 1024 * 1024 ? "Choose a PDF up to 15 MB." : "";
                event.target.setCustomValidity(message);
                if (message) showMessage(message);
              }} />
          </label>
          <label className="min-w-0 text-sm font-medium">
            Newsletter title
            <input name="title" required disabled={busy} className={input} maxLength={200}
              value={fields.title} onChange={event => setFields({ ...fields, title: event.target.value })} />
          </label>
          <label className="min-w-0 text-sm font-medium">
            Issue date
            <input name="issueDate" type="date" required disabled={busy} className={input}
              value={fields.issueDate} onChange={event => setFields({ ...fields, issueDate: event.target.value })} />
          </label>
          <div className="flex flex-wrap gap-2 md:col-span-2">
            <button className={primary} disabled={busy}>{busy ? "Uploading…" : "Save newsletter"}</button>
            <button type="button" className={button} disabled={busy} onClick={() => {
              setUploading(false);
            }}>Cancel</button>
          </div>
        </form>
      )}
      {loadFailed && !uploading && (
        <button className={button} onClick={() => setReload(value => value + 1)}>Retry loading newsletters</button>
      )}
      {loading ? <p role="status">Loading newsletters…</p> : !issues.length ? (
        !loadFailed && <p className="card text-sm">Your private newsletter library is empty.</p>
      ) : (
        <div className="grid min-w-0 gap-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <aside aria-label="Newsletter archive" className="min-w-0 space-y-3">
            <label className="block text-sm font-semibold">
              Archive · {issues.length}
              <input type="search" className={input + " font-normal"} placeholder="Search by title or date"
                value={query} onChange={event => setQuery(event.target.value)} />
            </label>
            <div className="max-h-56 space-y-2 overflow-y-auto lg:max-h-[70vh]">
              {!filtered.length && <p className="text-sm">No issues match this search.</p>}
              {filtered.map(issue => (
                <button key={issue.id} onClick={() => openIssue(issue)} aria-pressed={current?.id === issue.id}
                  className="block w-full rounded-xl border border-card-border bg-card-bg p-3 text-left hover:border-blue-400 aria-pressed:border-blue-500 aria-pressed:bg-blue-500/10">
                  <span className="block text-xs font-medium text-foreground/70">{dateLabel(issue)}</span>
                  <span className="mt-1 block break-words text-sm font-semibold">{issue.title}</span>
                </button>
              ))}
            </div>
          </aside>
          {current && (
            <section ref={reader} className="card min-w-0 scroll-mt-20 space-y-4" aria-label="Newsletter reader">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="break-words text-lg font-semibold">{current.title}</h3>
                  <p className="text-sm text-foreground/70">{dateLabel(current)} · PDF · {Math.ceil(current.byteSize / 1024)} KB</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a href={url} target="_blank" rel="noopener noreferrer" className={button}>Open PDF</a>
                  <a href={url + "&download=1"} className={button}>Download</a>
                </div>
              </div>
              <PrivatePdfPreview key={current.id} url={url} label={current.title} />
            </section>
          )}
        </div>
      )}
    </div>
  );
}
