import "server-only";
import type { Prisma } from "@/generated/prisma";
import { AccessError, allowedFields } from "@/lib/accounts/policy";
import { workId, workText } from "@/lib/work-management/validation";
import type { AssistantProposalKind, AssistantProposalValues } from "./contracts";

type TaskDetailKind = "task-people" | "task-checklist-add" | "task-checklist-check";

export function isTaskDetailProposal(kind: AssistantProposalKind): kind is TaskDetailKind {
  return kind === "task-people" || kind === "task-checklist-add" || kind === "task-checklist-check";
}

export type TaskDetailCommand =
  | { kind: "people"; requesterId?: number | null; affectedContactIds?: number[] }
  | { kind: "checklist-add"; title: string }
  | { kind: "checklist-check"; id: number; revision: number };

function referencedId(value: string) {
  return /^#[1-9]\d*$/.test(value) ? workId(value.slice(1)) : undefined;
}

export async function inspectTaskDetailDraft(
  db: Prisma.TransactionClient,
  userId: number,
  targetId: number | null,
  kind: TaskDetailKind,
  values: AssistantProposalValues,
) {
  const task = await db.todo.findFirst({
    where: { id: targetId ?? 0, userId, archivedAt: null },
    select: {
      id: true,
      title: true,
      revision: true,
      requester: { select: { id: true, name: true, userId: true } },
      affectedPeople: {
        where: { contact: { userId } },
        orderBy: { contactId: "asc" },
        select: { contact: { select: { id: true, name: true } } },
      },
    },
  });
  if (!task) throw new AccessError("The target task is unavailable.", 404);

  const currentRequester = task.requester?.userId === userId ? task.requester : null;
  const currentAffected = task.affectedPeople.map(({ contact }) => contact);
  const target = { title: task.title, href: `/todos/${task.id}` };
  const revisions: { task: number; project: null; checklist?: number; people?: string } = {
    task: task.revision,
    project: null,
  };
  const before: AssistantProposalValues = {};
  const after: AssistantProposalValues = {};
  const clean: AssistantProposalValues = {};
  let taskDetail: TaskDetailCommand;

  if (kind === "task-people") {
    const input = allowedFields(values, ["requester", "affectedPeople"]);
    if (input.requester === undefined && input.affectedPeople === undefined)
      throw new AccessError("Choose a requester or affected people to change.", 400);

    async function resolve(value: string, current: number[]) {
      const id = referencedId(value);
      const contacts = await db.workContact.findMany({
        where: {
          userId,
          ...(id === undefined ? { name: { equals: value, mode: "insensitive" } } : { id }),
          OR: [{ active: true }, { id: { in: current } }],
        },
        select: { id: true, name: true, revision: true },
        take: 2,
      });
      if (contacts.length !== 1)
        throw new AccessError(
          contacts.length
            ? "Several contacts match. Ask for the exact contact ID from People."
            : "Contact not found. Use an existing active contact’s exact name or #ID.",
          400,
        );
      return contacts[0];
    }

    taskDetail = { kind: "people" };
    const checked: { id: number; revision: number }[] = [];
    const label = (contact: { id: number; name: string }) => `${contact.name} (#${contact.id})`;
    if (input.requester !== undefined) {
      const value = workText(input.requester, "requester", 120, true)?.trim() ?? "";
      const contact = value
        ? await resolve(value, currentRequester ? [currentRequester.id] : [])
        : null;
      if (contact) checked.push(contact);
      clean.requester = contact ? `#${contact.id}` : "";
      taskDetail.requesterId = contact?.id ?? null;
      before.requester = currentRequester ? label(currentRequester) : null;
      after.requester = contact ? label(contact) : null;
    }
    if (input.affectedPeople !== undefined) {
      const text = workText(input.affectedPeople, "affected people", 4000, true) ?? "";
      const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
      if (lines.length > 30)
        throw new AccessError("Choose at most 30 affected people.", 400);
      const contacts = await Promise.all(lines.map((line) =>
        resolve(line, currentAffected.map(({ id }) => id)),
      ));
      const ids = contacts.map(({ id }) => id);
      if (new Set(ids).size !== ids.length)
        throw new AccessError("Choose each affected person only once.", 400);
      checked.push(...contacts);
      clean.affectedPeople = ids.map((id) => `#${id}`).join("\n");
      taskDetail.affectedContactIds = ids;
      before.affectedPeople = currentAffected.map(label).join(", ") || null;
      after.affectedPeople = contacts.map(label).join(", ") || null;
    }
    revisions.people = JSON.stringify(checked.map(({ id, revision }) => [id, revision]));
  } else {
    const input = allowedFields(values, ["item"]);
    const title = workText(input.item, "checklist item", 500)!;
    if (kind === "task-checklist-add") {
      taskDetail = { kind: "checklist-add", title };
      clean.item = title;
      after.item = title;
    } else {
      const id = referencedId(title);
      const entries = await db.subtask.findMany({
        where: {
          todoId: task.id,
          ...(id === undefined ? { title: { equals: title, mode: "insensitive" } } : { id }),
        },
        select: { id: true, title: true, done: true, revision: true },
        take: 2,
      });
      if (entries.length !== 1)
        throw new AccessError("Choose one existing checklist item by exact title or #ID.", 400);
      const entry = entries[0];
      taskDetail = { kind: "checklist-check", id: entry.id, revision: entry.revision };
      revisions.checklist = entry.revision;
      clean.item = `#${entry.id}`;
      before.item = `${entry.title} (${entry.done ? "checked" : "unchecked"})`;
      after.item = `${entry.title} (checked)`;
    }
  }
  return {
    args: { targetId: task.id, values: clean, revisions, taskDetail },
    preview: { target, before, after },
  };
}
