"use client";
/* eslint-disable @next/next/no-img-element -- Private authenticated images bypass the public optimizer. */
import { createElement, useId, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  CheckCircleIcon, ExclamationTriangleIcon, LightBulbIcon, QuestionMarkCircleIcon,
} from "@heroicons/react/24/outline";
import Link from "next/link";
import type { Token } from "markdown-it";
import { markdown, safeHref, localImage } from "@/lib/knowledge/markdown";
function Code({ value, language }: { value: string; language: string }) {
  const [message, setMessage] = useState("Copy");
  return (
    <div className="my-4 overflow-hidden rounded-lg border border-card-border bg-black/20">
      <div className="flex items-center justify-between gap-3 border-b border-card-border px-3 py-1 text-xs text-gray-400">
        <span>{language}</span>
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setMessage("Copied");
            } catch {
              setMessage("Select code to copy");
            }
          }}
        >
          {message}
        </button>
      </div>
      <pre className="overflow-x-auto p-4 text-sm">
        <code>{value}</code>
      </pre>
    </div>
  );
}
const allowed = new Set([
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "strong",
  "em",
  "s",
  "blockquote",
  "ul",
  "ol",
  "li",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
]);
function ArticleImage({ src, alt }: { src: string; alt: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="my-3 block max-w-full cursor-zoom-in"
        aria-label={`Enlarge image ${alt}`}
        onClick={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
      >
        <img src={src} alt={alt} loading="lazy" className="max-h-[65vh] rounded-lg object-contain" />
      </button>
      {open && createPortal(
        <dialog
          ref={(node) => { if (node && !node.open) node.showModal(); }}
          aria-label={alt || "Enlarged image"}
          className="fixed inset-0 m-auto max-h-[95dvh] max-w-[96vw] rounded-lg bg-transparent p-0 backdrop:bg-black/80"
          onClose={() => setOpen(false)}
          onClick={(event) => {
            event.preventDefault();
            if (event.target === event.currentTarget) event.currentTarget.close();
          }}
        >
          <img src={src} alt={alt} className="block w-[94vw] max-h-[90dvh] object-contain" />
          <button
            type="button"
            className="absolute right-2 top-2 rounded-full bg-black/80 px-4 py-2 text-white"
            onClick={(event) => event.currentTarget.closest("dialog")?.close()}
          >
            Close
          </button>
        </dialog>,
        document.body,
      )}
    </>
  );
}
const callouts = {
  WARNING: {
    label: "Warning", icon: ExclamationTriangleIcon,
    panel: "border-amber-500/45 bg-amber-500/10", text: "text-amber-800 dark:text-amber-300",
  },
  TIP: {
    label: "Tip", icon: LightBulbIcon,
    panel: "border-sky-500/40 bg-sky-500/10", text: "text-sky-800 dark:text-sky-300",
  },
  SUCCESS: {
    label: "Success", icon: CheckCircleIcon,
    panel: "border-emerald-500/40 bg-emerald-500/10", text: "text-emerald-800 dark:text-emerald-300",
  },
};
type BlockKind = keyof typeof callouts | "IF" | "ELSE" | "OPTIONAL";

// Inspect parsed blockquotes so fenced code, nested lists and ordinary quotes
// retain their Markdown semantics. The existing renderer handles all rich text.
function blockHeader(tokens: Token[], index: number) {
  if (tokens[index]?.type !== "blockquote_open" ||
      tokens[index + 1]?.type !== "paragraph_open" ||
      tokens[index + 2]?.type !== "inline") return;
  const inline = tokens[index + 2];
  const match = /^\[!(WARNING|TIP|SUCCESS|OPTIONAL|IF|ELSE)\](?:[ \t]+|$)/i.exec(inline.content.split("\n", 1)[0].trimEnd());
  const parts = inline.children ?? [];
  if (!match || parts[0]?.type !== "text" || !parts[0].content.startsWith(match[0])) return;
  const split = parts.findIndex(part => part.type === "softbreak" || part.type === "hardbreak");
  const heading = parts.slice(0, split < 0 ? parts.length : split);
  const kind = match[1].toUpperCase() as BlockKind;
  const hasTitle = heading.length > 1 || heading[0].content.length > match[0].length;
  return {
    kind,
    title: hasTitle ? renderTokens(heading, match[0].length) : null,
    rest: split < 0 ? [] : parts.slice(split + 1),
  };
}

function Decision({ question, yes, no }: {
  question: ReactNode;
  yes: ReactNode;
  no?: ReactNode;
}) {
  const [answer, setAnswer] = useState<"Yes" | "No" | null>(null);
  const id = useId();
  return (
    <section className="my-4 rounded-xl border border-indigo-500/40 bg-indigo-500/5 p-4" aria-labelledby={id}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2 font-semibold" id={id}>
          <QuestionMarkCircleIcon className="size-5 shrink-0 text-indigo-500" />
          <span>{question ?? "Does this condition apply?"}</span>
        </div>
        <div role="group" aria-labelledby={id} className="flex gap-2 print:hidden">
          {(["Yes", "No"] as const).map(option => (
            <button key={option} type="button" aria-pressed={answer === option}
              className="min-w-16 rounded-lg border border-card-border bg-card-bg px-4 py-2 text-sm font-medium aria-pressed:border-indigo-600 aria-pressed:bg-indigo-600 aria-pressed:text-white"
              onClick={() => setAnswer(answer === option ? null : option)}>
              {option}
            </button>
          ))}
        </div>
      </div>
      <div aria-live="polite">
        <div className={answer === "Yes" ? "mt-3 border-t border-indigo-500/25" : "hidden print:block"}>
          <strong className="hidden print:block">Yes</strong>{yes}
        </div>
        <div className={answer === "No" ? "mt-3 border-t border-indigo-500/25" : "hidden print:block"}>
          <strong className="hidden print:block">No</strong>{no ?? <p>Skip this step and continue.</p>}
        </div>
      </div>
    </section>
  );
}

function renderTokens(tokens: Token[], skipPrefix = 0): ReactNode[] {
  let position = 0;
  function blockBody(header: NonNullable<ReturnType<typeof blockHeader>>) {
    // Skip the quote opening and the first paragraph, whose title we split off.
    position += 4;
    return (
      <>
        {header.rest.length > 0 && <p>{renderTokens(header.rest)}</p>}
        {nodes()}
      </>
    );
  }
  function nodes(): ReactNode[] {
    const result: ReactNode[] = [];
    while (position < tokens.length) {
      const token = tokens[position++],
        key = position;
      if (token.nesting === -1) break;
      const header = token.type === "blockquote_open" && blockHeader(tokens, position - 1);
      if (header && header.kind !== "ELSE") {
        position--;
        const body = blockBody(header);
        if (header.kind === "IF") {
          const next = blockHeader(tokens, position);
          const no = next?.kind === "ELSE" ? (
            <>{next.title && <strong>{next.title}</strong>}{blockBody(next)}</>
          ) : undefined;
          result.push(<Decision key={key} question={header.title} yes={body} no={no} />);
        } else if (header.kind === "OPTIONAL") {
          result.push(
            <details key={key} className="my-4 rounded-xl border border-dashed border-card-border bg-foreground/[0.03] px-4">
              <summary className="cursor-pointer py-3 font-medium">
                <span className="mr-2 inline-block rounded-md bg-foreground/10 px-2 py-1 text-xs font-semibold">Optional</span>
                {header.title ?? "Show steps"}
              </summary>
              <div className="border-t border-card-border">{body}</div>
            </details>,
          );
        } else {
          const { label, icon: Icon, panel, text } = callouts[header.kind];
          result.push(
            <aside key={key} className={`my-4 rounded-xl border border-l-4 px-4 py-3 ${panel}`}>
              <div className={`flex flex-wrap items-center gap-2 font-semibold ${text}`}>
                <Icon className="size-5 shrink-0" />
                {label}
                {header.title && <span className="font-medium text-foreground">{header.title}</span>}
              </div>
              <div className="[&>:last-child]:mb-0">{body}</div>
            </aside>,
          );
        }
      } else if (token.type === "inline") {
        const parts = token.children || [];
        const check = tokens[position - 3]?.type === "list_item_open" && parts[0]?.type === "text"
          ? /^\[([ xX])\] /.exec(parts[0].content) : null;
        result.push(check ? (
          <label key={key} className="flex cursor-pointer items-start gap-2 py-1">
            <input type="checkbox" defaultChecked={check[1] !== " "}
              className="peer mt-1 size-4 shrink-0 accent-emerald-600" />
            <span className="peer-checked:opacity-65 peer-checked:line-through">{renderTokens(parts, 4)}</span>
          </label>
        ) : <span key={key}>{renderTokens(parts)}</span>);
      } else if (["fence", "code_block"].includes(token.type))
        result.push(<Code key={key} value={token.content} language={token.info.split(/\s/)[0]} />);
      else if (token.type === "code_inline")
        result.push(
          <code key={key} className="rounded bg-black/25 px-1.5 py-0.5 text-[.9em]">
            {token.content}
          </code>,
        );
      else if (token.type === "image") {
        const src = String(token.attrGet("src") || "");
        result.push(
          localImage(src) ? (
            <ArticleImage key={key} src={src} alt={token.content} />
          ) : (
            <span key={key} className="text-gray-400">
              [Image unavailable: {token.content}]
            </span>
          ),
        );
      } else if (token.type === "link_open") {
        const children = nodes(),
          href = safeHref(String(token.attrGet("href") || ""));
        result.push(
          href ? (
            href.startsWith("/") ? (
              <Link key={key} className="text-blue-400 underline" href={href}>
                {children}
              </Link>
            ) : (
              <a
                key={key}
                className="text-blue-400 underline"
                href={href}
                target={href.startsWith("#") ? undefined : "_blank"}
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
              >
                {children}
              </a>
            )
          ) : (
            <span key={key}>{children}</span>
          ),
        );
      } else if (token.nesting === 1) {
        const children = nodes();
        if (allowed.has(token.tag)) {
          const element = createElement(
            token.tag,
            {
              key,
              ...(token.tag === "ol" && token.attrGet("start")
                ? { start: Number(token.attrGet("start")) }
                : {}),
            },
            children,
          );
          result.push(
            token.tag === "table" ? (
              <div key={key} className="my-4 overflow-x-auto">
                {element}
              </div>
            ) : (
              element
            ),
          );
        } else result.push(<span key={key}>{children}</span>);
      } else if (token.type === "hr")
        result.push(<hr key={key} className="my-5 border-card-border" />);
      else if (["softbreak", "hardbreak"].includes(token.type)) result.push(<br key={key} />);
      else if (token.type === "text") {
        result.push(key === 1 ? token.content.slice(skipPrefix) : token.content);
      }
    }
    return result;
  }
  return nodes();
}
export default function Markdown({ body }: { body: string }) {
  return (
    <div key={body} className="knowledge-markdown min-w-0 break-words [overflow-wrap:anywhere]">
      {renderTokens(markdown.parse(body, {}))}
    </div>
  );
}
