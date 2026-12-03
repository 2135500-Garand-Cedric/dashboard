"use client";
import Link from "next/link";
import DashboardBackLink from "@/components/DashboardBack";
import { useState } from "react";
import {
  useKnowledgeRead,
  ReadState,
  card,
  button,
  input,
  typeName,
} from "./shared";
import Markdown from "./Markdown";
import { DateTime } from "@/context/SettingsContext";
type Publication = {
  id: number;
  title: string;
  summary: string;
  body?: string;
  type: string;
  publishedAt: string;
};
export default function PublishedKnowledge({ id }: { id?: number }) {
  const [q, setQ] = useState("");
  const result = useKnowledgeRead<Publication[] | Publication>(
    id
      ? `/api/knowledge/publications/${id}`
      : `/api/knowledge/publications?q=${encodeURIComponent(q)}`,
  );
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">
          {id ? "Published article" : "Published Knowledge"}
        </h1>
        <DashboardBackLink className={button} href="/knowledge" />
      </div>
      {!id && (
        <input
          className={input}
          aria-label="Search published articles"
          placeholder="Search published articles"
          value={q}
          onChange={(event) => setQ(event.target.value)}
        />
      )}
      {!result.data ? (
        <ReadState error={result.error} retry={result.reload} />
      ) : Array.isArray(result.data) ? (
        <div className="grid gap-4 lg:grid-cols-2">
          {result.data.length ? (
            result.data.map((article) => (
              <Link
                key={article.id}
                href={`/knowledge/published/${article.id}`}
                className={card}
              >
                <span className="text-sm text-blue-300">
                  {typeName(article.type)}
                </span>
                <h2 className="mt-2 text-lg font-semibold">{article.title}</h2>
                <p className="mt-2 text-muted">{article.summary}</p>
              </Link>
            ))
          ) : (
            <p>No articles have been published yet.</p>
          )}
        </div>
      ) : (
        <article className={card}>
          <h2 className="text-2xl font-semibold">{result.data.title}</h2>
          <p className="my-3 text-sm text-muted">
            Published <DateTime value={result.data.publishedAt} />
          </p>
          <p className="mb-5 text-muted">{result.data.summary}</p>
          <Markdown body={result.data.body || ""} />
        </article>
      )}
    </div>
  );
}
