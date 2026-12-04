import { localToday } from "./date-format";
import { isClosed, WORK_PRIORITIES, type WorkListSnapshot } from "./types";

const localPlanningFilters = new Set([
  "active",
  "overdue",
  "waiting",
  "new",
  "followups",
  "next-seven",
]);
// Match the database enum order used by the server-side Status sort.
const statusOrder = [
  "TODO",
  "IN_PROGRESS",
  "DONE",
  "NEW",
  "BACKLOG",
  "WAITING",
  "CANCELLED",
];
const titleOrder = new Intl.Collator("en");

export function workListQuery(params: URLSearchParams) {
  const query = new URLSearchParams(params);
  for (const key of [
    "activityType",
    "status",
    "sort",
    "page",
    "mode",
    "tab",
    "group",
  ])
    query.delete(key);
  if (localPlanningFilters.has(query.get("planning") ?? ""))
    query.delete("planning");
  if (["active", "all", "history"].includes(query.get("view") ?? ""))
    query.delete("view");
  query.set("snapshot", "1");
  query.sort();
  return query.toString();
}

export function showWorkList(
  snapshot: WorkListSnapshot,
  params: URLSearchParams,
  now = new Date(),
) {
  const activity = params.get("activityType");
  const status = params.get("status");
  const planning =
    params.get("planning") ||
    (!status &&
    !["archived", "all", "history"].includes(params.get("view") ?? "")
      ? "active"
      : "");
  const zone = snapshot.snapshotTimeZone;
  const today = localToday(now, zone);
  const lastDay = new Date(Date.parse(today) + 7 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  function upcoming(date?: string | null, at?: string | null) {
    const day = date ?? (at ? localToday(new Date(at), zone) : "");
    return day > today && day <= lastDay;
  }
  const visible = snapshot.items.filter((task) => {
    if (
      activity &&
      activity !==
        (task.activityTypeId == null ? "none" : String(task.activityTypeId))
    )
      return false;
    if (status && task.status !== status) return false;
    if (!localPlanningFilters.has(planning)) return true;
    if (task.archivedAt || isClosed(task.status)) return false;
    switch (planning) {
      case "overdue":
        return Boolean(
          (task.deadlineDate && task.deadlineDate < today) ||
            (task.deadlineAt && Date.parse(task.deadlineAt) < now.getTime()),
        );
      case "waiting":
        return task.status === "WAITING";
      case "new":
        return task.status === "NEW";
      case "followups": {
        const date = task.activeFollowUp?.date,
          at = task.activeFollowUp?.at;
        return Boolean(
          (date && date <= today) || (at && Date.parse(at) <= now.getTime()),
        );
      }
      case "next-seven":
        return (
          upcoming(task.deadlineDate, task.deadlineAt) ||
          upcoming(task.activeFollowUp?.date, task.activeFollowUp?.at)
        );
      default:
        return true;
    }
  });
  const sort = params.get("sort");
  if (sort && sort !== "updated") {
    const priorityRank = (
      level: (typeof WORK_PRIORITIES)[number] | null | undefined,
    ) => (level ? WORK_PRIORITIES.indexOf(level) : WORK_PRIORITIES.length);
    visible.sort((a, b) => {
      const recent = () =>
        b.updatedAt.localeCompare(a.updatedAt) || b.id - a.id;
      switch (sort) {
        case "created":
          return (
            (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || b.id - a.id
          );
        case "title":
          return titleOrder.compare(a.title, b.title) || a.id - b.id;
        case "status":
          return (
            statusOrder.indexOf(a.status) - statusOrder.indexOf(b.status) ||
            recent()
          );
        case "priority":
          return (
            priorityRank(a.priorityLevel) - priorityRank(b.priorityLevel) ||
            recent()
          );
        case "deadline":
          return (
            (a.deadlineOrder ?? Infinity) - (b.deadlineOrder ?? Infinity) ||
            a.id - b.id
          );
        case "followup":
          return (
            (a.followUpOrder ?? Infinity) - (b.followUpOrder ?? Infinity) ||
            a.id - b.id
          );
        default:
          return recent();
      }
    });
  }
  return { ...snapshot, items: visible, total: visible.length };
}
