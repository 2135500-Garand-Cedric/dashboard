"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import PrivatePdfPreview from "@/components/documents/PrivatePdfPreview";
import { primaryButton, secondaryButton } from "@/components/finance/shared";
import type { AssistantSourceLink } from "@/lib/assistant/contracts";
import { uploadWorkAttachment } from "@/lib/work-management/client";

const acceptedFiles = "image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif,application/pdf,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,.pdf";

async function taskUploadFile(file: File): Promise<File> {
  if (!/\.(heic|heif)$/i.test(file.name) && !/^image\/hei[cf]$/i.test(file.type))
    return file;
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.min(1, Math.sqrt(40_000_000 / (image.naturalWidth * image.naturalHeight)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.floor(image.naturalWidth * scale);
    canvas.height = Math.floor(image.naturalHeight * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Image conversion unavailable.");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!jpeg?.size) throw new Error("Image conversion failed.");
    return new File([jpeg], file.name.replace(/\.[^.]+$/, "") + ".jpg", { type: "image/jpeg" });
  } catch {
    throw new Error("This photo could not be converted here. Save it as JPEG and choose it again.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function TaskFilePicker({ onSelect, disabled }: {
  onSelect: (file: File) => void;
  disabled: boolean;
}) {
  const library = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" className={secondaryButton} disabled={disabled} onClick={() => library.current?.click()}>
        Choose photo or PDF
      </button>
      <button type="button" className={secondaryButton} disabled={disabled} onClick={() => camera.current?.click()}>
        Take photo
      </button>
      <input ref={library} type="file" accept={acceptedFiles} hidden aria-label="Choose task file"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) onSelect(file);
          event.currentTarget.value = "";
        }}
      />
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label="Task photo camera"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (file) onSelect(file);
          event.currentTarget.value = "";
        }}
      />
    </div>
  );
}

function AttachTaskFile({ task, selected, onRelease }: {
  task: AssistantSourceLink;
  selected?: File;
  onRelease: () => void;
}) {
  const [picked, setPicked] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");
  const prepared = useRef<{ original: File; upload: File }>(null);
  const file = picked ?? selected;

  async function upload(candidate: File) {
    setBusy(true);
    setError("");
    try {
      if (prepared.current?.original !== candidate)
        prepared.current = { original: candidate, upload: await taskUploadFile(candidate) };
      const attachment = await uploadWorkAttachment(`/api${task.href}`, prepared.current.upload);
      setSaved(attachment.originalName);
      setPicked(undefined);
      prepared.current = null;
      onRelease();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not upload the file.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-lg border border-card-border p-3">
      <p className="font-medium">Attach to <Link href={task.href} className="text-accent underline">{task.title}</Link></p>
      {saved ? (
        <p role="status" className="break-words">Attached {saved}</p>
      ) : (
        <>
          {file ? <p className="break-words">{file.name}</p> : <p>Choose an image or PDF up to 15 MB.</p>}
          <TaskFilePicker disabled={busy} onSelect={(next) => { setPicked(next); setError(""); }} />
          {file && (
            <button type="button" className={primaryButton} disabled={busy} onClick={() => void upload(file)}>
              {busy ? "Attaching…" : "Attach to task"}
            </button>
          )}
          {error && <p role="alert">{error}</p>}
        </>
      )}
    </div>
  );
}

function TaskFilePreview({ href, label, image }: { href: string; label: string; image: boolean }) {
  const [failed, setFailed] = useState(false);
  const [preview, setPreview] = useState(false);
  return (
    <li className="min-w-0 space-y-1">
      <a href={href} target="_blank" rel="noreferrer" className="block break-words text-accent underline">
        {label}
      </a>
      {image && !failed && (
        <a href={href} target="_blank" rel="noreferrer" aria-label={`Open ${label}`} className="block w-fit">
          {/* The authenticated file endpoint serves private images directly to the browser. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={href} alt={label} loading="lazy" onError={() => setFailed(true)} className="max-h-44 max-w-full rounded-md object-contain" />
        </a>
      )}
      {failed && <p>Preview unavailable.</p>}
      <div className="flex flex-wrap items-center gap-3">
        {!image && (
          <button type="button" aria-expanded={preview} className="text-accent underline" onClick={() => setPreview((current) => !current)}>
            {preview ? "Hide preview" : "Preview PDF"}
          </button>
        )}
        <a className="text-accent underline" href={`${href}?download=1`}>Download</a>
      </div>
      {preview && <PrivatePdfPreview url={href} label={label} />}
    </li>
  );
}

export default function AssistantTaskFiles({ source, selected, onRelease }: {
  source: AssistantSourceLink;
  selected?: File;
  onRelease: () => void;
}) {
  if (!source.taskFiles) return null;
  if (source.taskFiles.mode === "attach")
    return <AttachTaskFile task={source} selected={selected} onRelease={onRelease} />;
  const { items, hasMore } = source.taskFiles;
  return (
    <div className="space-y-2 rounded-lg border border-card-border p-3">
      <p className="font-medium">Files for <Link href={source.href} className="text-accent underline">{source.title}</Link></p>
      {items.length ? (
        <ul className="grid gap-3 sm:grid-cols-2">
          {items.map((file) => (
            <TaskFilePreview key={file.id} label={file.name} image={file.image} href={`/api${source.href}/attachments/${file.id}/file`} />
          ))}
        </ul>
      ) : <p>No matching files.</p>}
      {hasMore && <p>Showing the 12 newest matches. Ask for a filename or open the task to see more.</p>}
    </div>
  );
}
