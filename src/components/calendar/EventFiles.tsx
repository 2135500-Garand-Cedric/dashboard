"use client";
import { useSnackbar } from "@/context/SnackbarContext";
import { useEffect, useState } from "react";
import Can from "@/components/accounts/Can";
import { workRead } from "@/lib/work-management/client";

type Attachment = { id: number; name: string; mimeType: string };

export default function EventFiles({ eventId }: { eventId: number }) {
  const { confirmAction } = useSnackbar();
  const url = `/api/events/${eventId}/attachments`;
  const [files, setFiles] = useState<Attachment[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let active = true;
    workRead<Attachment[]>(url).then(
      (data) => { if (active) setFiles(data); },
      (err) => { if (active) setError(err.message); },
    );
    return () => { active = false; };
  }, [url, refresh]);

  async function change(file: File | Attachment) {
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      const removing = "id" in file;
      if (!removing) form.set("file", file);
      const response = removing
        ? await fetch(url + "?file=" + file.id, { method: "DELETE" })
        : await fetch(url, { method: "POST", body: form });
      if (!response.ok) throw new Error((await response.json()).error || "Unable to update attachments.");
      setFiles(null);
      setRefresh((value) => value + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to update attachments.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3 border-t border-card-border p-5 sm:px-8">
      <h2 className="font-semibold">Attachments</h2>
      {files?.map((file) => (
        <div key={file.id} className="flex items-center justify-between gap-3 text-sm">
          <a className="break-all text-accent underline" target="_blank" rel="noopener noreferrer"
            href={url + "?file=" + file.id}>{file.name}</a>
          <Can capability="calendar.update">
            <button type="button" disabled={busy} onClick={async () => {
              if (await confirmAction("Remove", `Remove ${file.name} from this event?`)) void change(file);
            }}>Remove</button>
          </Can>
        </div>
      ))}
      <Can capability="calendar.update">
        <label className="block text-sm">
          Attach an image or PDF (up to 15 MB)
          <input className="mt-2 block w-full file:mr-3 file:rounded-lg file:border file:border-card-border file:p-2"
            type="file" accept="image/jpeg,image/png,image/webp,image/gif,application/pdf"
            disabled={busy || !files} onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void change(file);
            }} />
        </label>
      </Can>
      {error ? <p role="alert">{error} <button type="button" className="underline" onClick={() => {
        setError("");
        setRefresh((value) => value + 1);
      }}>Reload files</button></p> : (busy || !files) && <p role="status">Updating files…</p>}
    </section>
  );
}
