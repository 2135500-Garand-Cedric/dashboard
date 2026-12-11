import "server-only";
import type { AssistantSourceLink } from "./contracts";

export type ReplyValidation =
  | { status: "accepted"; normalizedCitations: number }
  | { status: "rejected"; reason: "empty-response" | "missing-citations" | "unknown-citation" };

export function validateModelReply(text: string, sources: readonly AssistantSourceLink[], previousEventCount: number): {
  validation: ReplyValidation;
  reply?: { text: string; sources: AssistantSourceLink[] };
} {
  const rejected = (reason: Extract<ReplyValidation, { status: "rejected" }>["reason"]) =>
    ({ validation: { status: "rejected" as const, reason } });
  if (!text.trim()) return rejected("empty-response");
  const authorized = new Set(sources.map(({ reference }) => reference));
  let unknown = false;
  let normalizedCitations = 0;
  // Convert bare tokens only in an explicit source clause. Keep inline code
  // intact and never turn an unresolved token into a dashboard citation.
  const references = new Set<string>();
  function normalize(token: string) {
        if (!authorized.has(token)) {
          unknown = true;
          return token;
        }
        normalizedCitations++;
        return `[${token}]`;
  }
  let fence: string | undefined;
  const normalized = text.split("\n").map((line) => {
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (marker?.[0] === fence[0] && marker.length >= fence.length && line.trim() === marker) fence = undefined;
      return line;
    }
    if (marker) {
      fence = marker;
      return line;
    }
    if (/^(?: {4}|\t)/.test(line)) return line;
    let sourceClause = false;
    return line.split(/((`+)[^\r\n]*?\2(?!`))/).filter((_, index) => index % 3 !== 2).map((part, index) => {
      if (index % 2) return part;
      const adjusted = part.replace(/(?<!\\)\[[ \t]*(S\d+)[ \t]*\]/g, (match, token: string) =>
        match === `[${token}]` ? match : normalize(token));
      const label = /\bSources?:\*{0,2}[ \t]+/i.exec(adjusted);
      const start = sourceClause ? 0 : label ? label.index + label[0].length : adjusted.length;
      sourceClause ||= !!label;
      const result = adjusted.slice(0, start) + adjusted.slice(start).replace(/(?<![\w\[/])(S\d+)(?![\w\]])/g, normalize);
      for (const match of result.matchAll(/(?<!\\)\[(S\d+)\]/g)) references.add(match[1]);
      return result;
    }).join("");
  }).join("\n");
  if (unknown || [...references].some((reference) => !authorized.has(reference))) return rejected("unknown-citation");
  if (sources.length > previousEventCount && !references.size) return rejected("missing-citations");
  return {
    validation: { status: "accepted", normalizedCitations },
    reply: {
      text: normalized,
      sources: sources.filter(({ reference, taskFiles }) => taskFiles || references.has(reference)),
    },
  };
}
