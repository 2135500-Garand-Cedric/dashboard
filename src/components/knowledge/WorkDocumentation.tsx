"use client";
import { useSnackbar } from "@/context/SnackbarContext";
import Can from "@/components/accounts/Can";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  useTaskRead,
  useInitialTaskLoad,
} from "@/components/work/TaskInitialLoad";
import { createWorkWriter } from "@/lib/work-management/client";
import ArticlePicker from "./ArticlePicker";
import {
  button,
  card,
  Paging,
  ReadState,
  type ArticleSummary,
  type Page,
} from "./shared";
export default function WorkDocumentation({
  kind,
  id,
  title,
  onCountChange,
  compact = false,
}: {
  kind: "task" | "project";
  id: number;
  title: string;
  onCountChange?: (count: number) => void;
  compact?: boolean;
}) {
  return (
    <section
      aria-label="Documentation"
      className={compact ? "space-y-2 border-t border-card-border pt-3" : card}
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">
          {compact ? "Project documentation" : "Documentation"}
        </h2>
        <Can capability="knowledge.create">
          <Link
            className={button}
            href={`/knowledge/new?${kind === "task" ? "taskId" : "projectId"}=${id}&title=${encodeURIComponent(title)}`}
          >
            Create article
          </Link>
        </Can>
      </div>
      <WorkArticles kind={kind} id={id} onCountChange={onCountChange} />
      {kind === "project" && (
        <div className="mt-4 border-t border-card-border pt-3">
          <h3 className="mb-3 text-sm font-medium text-gray-400">
            From project tasks
          </h3>
          <WorkArticles kind={kind} id={id} indirect />
        </div>
      )}
    </section>
  );
}
function WorkArticles({
  kind,
  id,
  indirect = false,
  onCountChange,
}: {
  kind: string;
  id: number;
  indirect?: boolean;
  onCountChange?: (count: number) => void;
}) {
  const { showMessage } = useSnackbar();
  const read = useTaskRead(),
    [page, setPage] = useState(1),
    [data, setData] = useState<Page<ArticleSummary> | null>(null),
    [error, setError] = useState(""),
    [refresh, setRefresh] = useState(0),
    [picker, setPicker] = useState(false),
    [busy, setBusy] = useState(false);
  const writer = useRef(createWorkWriter());
  const url = `/api/knowledge/work?kind=${kind}&id=${id}&page=${page}${indirect ? "&indirect=1" : ""}`;
  useEffect(() => {
    let active = true;
    setData(null);
    setError("");
    void read<Page<ArticleSummary>>(url)
      .then((value) => {
        if (active) setData(value);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [read, url, refresh]);
  useInitialTaskLoad(!data && !error);
  useEffect(() => {
    if (data) onCountChange?.(data.total);
  }, [data, onCountChange]);
  async function link(article: ArticleSummary, linked: boolean) {
    setBusy(true);
    setError("");
    try {
      await writer.current(`/api/knowledge/${article.id}/links`, "POST", {
        kind,
        id,
        linked,
      });
      setPicker(false);
      if (kind === "task")
        showMessage(linked ? "Article linked." : "Article unlinked.");
      setRefresh((value) => value + 1);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to change documentation links.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-3">
      {!indirect && (
        <button
          className={button}
          disabled={busy}
          onClick={() => setPicker(true)}
        >
          Link article
        </button>
      )}
      {!data ? (
        <ReadState
          error={error}
          retry={() => setRefresh((value) => value + 1)}
        />
      ) : (
        <>
          {error && (
            <p role="alert" className="text-rose-400">
              {error}
            </p>
          )}
          <ul className="space-y-3">
            {data.items.map((article) => (
              <li
                key={article.id}
                className="flex items-start justify-between gap-3"
              >
                <div className="min-w-0 break-words">
                  <Link
                    href={`/knowledge/${article.id}`}
                    className="text-accent"
                  >
                    {article.title}
                    {article.archivedAt ? " · Archived" : ""}
                  </Link>
                  {!!article.tasks?.length && (
                    <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-foreground/65">
                      {article.tasks.map(({ todo }) => (
                        <li key={todo.id}>
                          <Link
                            href={`/todos/${todo.id}`}
                            className="underline"
                          >
                            {todo.title}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                {!indirect && (
                  <button
                    className={button}
                    aria-label={`Unlink ${article.title}`}
                    disabled={busy}
                    onClick={() => link(article, false)}
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>
          {!data.total && (
            <p className="text-sm text-gray-400">No linked articles.</p>
          )}
          <Paging {...data} onPage={setPage} />
        </>
      )}
      <ArticlePicker
        open={picker}
        onClose={() => {
          if (!busy) setPicker(false);
        }}
        onSelect={(article) => {
          if (!busy) void link(article, true);
        }}
      />
    </div>
  );
}
