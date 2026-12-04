"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PlusIcon } from "@heroicons/react/24/outline";
import Can from "@/components/accounts/Can";
import { newTaskHref } from "./usePersistentQuery";

export default function TasksHeader({ view }: { view: "today" | "all" }) {
  const search = useSearchParams().toString();
  const area = new URLSearchParams();
  const activity = new URLSearchParams(search).get("activityType");
  const project = new URLSearchParams(search).get("project");
  if (activity) area.set("activityType", activity);
  if (project) area.set("project", project);
  const suffix = area.size ? `?${area}` : "";
  const returnTo = `${view === "today" ? "/my-work" : "/todos"}${search ? `?${search}` : ""}`;
  return (
    <header className="mb-4 space-y-3 border-b border-card-border">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
          Tasks
        </h1>
        <Can capability="work.create">
          <Link
            href={newTaskHref(area, returnTo)}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3 text-sm font-medium text-white"
          >
            <PlusIcon className="size-4" aria-hidden="true" /> New task
          </Link>
        </Can>
      </div>
      <nav aria-label="Tasks views" className="flex gap-5 text-sm">
        {(
          [
            { key: "today", href: "/my-work", label: "Today" },
            { key: "all", href: "/todos", label: "All tasks" },
          ] as const
        ).map(({ key, href, label }) => (
          <Link
            key={key}
            href={key === "today" ? href : href + suffix}
            aria-current={key === view ? "page" : undefined}
            className={`border-b-2 py-2 ${key === view ? "border-blue-500 text-accent" : "border-transparent text-foreground/65 hover:text-foreground"}`}
          >
            {label}
          </Link>
        ))}
      </nav>
    </header>
  );
}
