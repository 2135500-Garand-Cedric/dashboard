import { createHash } from "node:crypto";

export const searchChunkLimit = 32;
const chunkChars = 1700;

export function redactSearchText(text: string) {
  return text
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[private key omitted]")
    .replace(/\b(?:sk-(?:proj-)?[A-Za-z0-9_-]{24,}|gh[pousr]_[A-Za-z0-9]{24,}|AKIA[A-Z0-9]{16})\b/g, "[credential omitted]")
    .replace(/(\bBearer[ \t]+)[A-Za-z0-9_./+=-]{16,}/gi, "$1[credential omitted]")
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+:[^\s/@]+@/gi, "$1[credentials omitted]@");
}

export function searchTerms(text: string) {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

function sections(text: string) {
  let heading = "";
  let fence: string | undefined;
  let paragraph: string[] = [];
  const blocks: { heading: string; body: string }[] = [];
  const headings: string[] = [];
  function flush() {
    const body = paragraph.join("\n").trim();
    if (body) blocks.push({ heading, body });
    paragraph = [];
  }
  for (const line of text.split(/\r?\n/)) {
    const opening = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (opening && (!fence || opening[0] === fence[0] && opening.length >= fence.length)) {
      if (!fence) flush();
      paragraph.push(line);
      fence = fence ? undefined : opening;
      if (!fence) flush();
      continue;
    }
    const next = !fence && /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(line);
    if (next) {
      flush();
      headings.length = next[1].length;
      headings[next[1].length - 1] = next[2].slice(0, 180);
      heading = headings.filter(Boolean).join(" › ").slice(0, 300);
    } else if (!line.trim() && !fence) flush();
    else paragraph.push(line);
  }
  flush();
  return blocks;
}

function splitLarge(text: string) {
  const parts: string[] = [];
  while (text.length > chunkChars) {
    const prefix = text.slice(0, chunkChars);
    const boundary = Math.max(prefix.lastIndexOf("\n"), prefix.lastIndexOf(" "));
    const cut = boundary > chunkChars / 2 ? boundary : chunkChars;
    parts.push(text.slice(0, cut).trim());
    text = text.slice(cut).trimStart();
  }
  if (text) parts.push(text);
  return parts;
}

export function embeddingText(title: string, heading: string, body: string) {
  return [title, heading, body].filter(Boolean).join("\n");
}

export function chunkDocument(title: string, body: string) {
  const limit = chunkChars * searchChunkLimit * 2;
  const chunks: { heading: string; body: string }[] = [];
  for (const block of sections(body.slice(0, limit))) {
    for (const text of splitLarge(block.body)) {
      const previous = chunks.at(-1);
      if (previous?.heading === block.heading && previous.body.length + text.length + 2 <= chunkChars)
        previous.body += "\n\n" + text;
      else chunks.push({ heading: block.heading, body: text });
    }
  }
  if (!chunks.length) chunks.push({ heading: "", body: "" });
  return {
    clipped: chunks.length > searchChunkLimit || body.length > limit,
    chunks: chunks.slice(0, searchChunkLimit).map((chunk, position) => {
      const content = embeddingText(title, chunk.heading, chunk.body);
      return { ...chunk, position, terms: searchTerms(content),
        contentHash: createHash("sha256").update(content).digest("hex") };
    }),
  };
}
