import "server-only";
import type { Prisma } from "@/generated/prisma";
import { actorCan } from "@/lib/accounts/module-access.mjs";
import { AccessError, allowedFields, assertWriteAccess } from "@/lib/accounts/policy";
import { prisma } from "@/lib/prisma";
import type { ProviderTool, ProviderToolCall } from "@/lib/ai/provider";
import type { AssistantSourceLink } from "./contracts";
import { assertPilot, readPolicy } from "./ledger";
import { referenceId } from "./proposals";
import type { AssistantReadAuthority } from "./read-tools";

type TaskFiles = NonNullable<AssistantSourceLink["taskFiles"]>;
const fileLimit = 12;

export function assistantTaskFileTools(authority: Pick<AssistantReadAuthority, "actor" | "enabledSources">): ProviderTool[] {
  if (!authority.enabledSources.includes("tasks")) return [];
  const target = { type: "string", description: "The exact reference from a unique task lookup." };
  const tools: ProviderTool[] = [];
  if (actorCan("work.files.read", authority.actor)) {
    tools.push({
      name: "show_task_files",
      description: "Display saved task files in Chat. Filter by part of the filename if specified, by images if requested, or show the latest match. The dashboard displays the actual files locally.",
      parameters: {
        type: "object",
        properties: {
          target,
          filename: { type: ["string", "null"], maxLength: 200 },
          imagesOnly: { type: "boolean" },
          latestOnly: { type: "boolean" },
        },
        required: ["target", "filename", "imagesOnly", "latestOnly"],
        additionalProperties: false,
      },
    });
  }
  if (actorCan("assistant.actions", authority.actor) && actorCan("work.files.manage", authority.actor)) {
    tools.push({
      name: "prepare_task_file_attachment",
      description: "Show the task destination and an upload control so the user can explicitly attach a local file to it.",
      parameters: {
        type: "object",
        properties: { target },
        required: ["target"],
        additionalProperties: false,
      },
    });
  }
  return tools;
}

export function isTaskFileTool(name: string) {
  return name === "show_task_files" || name === "prepare_task_file_attachment";
}

export async function resolveTaskFileCard(
  authority: AssistantReadAuthority,
  call: ProviderToolCall,
  verifiedTasks: AssistantSourceLink[],
) {
  const attach = call.name === "prepare_task_file_attachment";
  if (!assistantTaskFileTools(authority).some(({ name }) => name === call.name))
    throw new AccessError("Task files are unavailable.", 403);
  const input = allowedFields(
    call.arguments,
    attach ? ["target"] : ["target", "filename", "imagesOnly", "latestOnly"],
  );
  const filename = input.filename;
  if (!attach && (
    (filename != null && (typeof filename !== "string" || filename.length > 200)) ||
    typeof input.imagesOnly !== "boolean" ||
    typeof input.latestOnly !== "boolean"
  )) throw new AccessError("Choose a valid task file filter.", 400);
  const id = referenceId(input.target, verifiedTasks, "todos");
  return prisma.$transaction(async (db) => {
    const { actor, accessStamp, gateVersion } = authority;
    const stamp = await assertWriteAccess(db, attach
      ? ["assistant.use", "assistant.actions", "work.files.manage"]
      : ["assistant.use", "work.files.read"], actor);
    const policy = await readPolicy(db);
    assertPilot(policy);
    if (policy.paused || stamp !== accessStamp || policy.gateVersion !== gateVersion)
      throw new AccessError("Task files are unavailable.", 403);
    const task = await db.todo.findFirst({
      where: { id, userId: actor.id, archivedAt: null },
      select: { title: true },
    });
    if (!task) throw new AccessError("Task unavailable.", 404);
    const target = { title: task.title.slice(0, 180), href: `/todos/${id}` };
    if (attach) return { ...target, taskFiles: { mode: "attach" } satisfies TaskFiles };
    const query = typeof filename === "string" ? filename.trim().replace(/[\\%_]/g, "\\$&") : "";
    const rows = await db.workAttachment.findMany({
      where: {
        userId: actor.id,
        todoId: id,
        inlineImage: false,
        removedAt: null,
        ...(query ? { originalName: { contains: query, mode: "insensitive" } } : {}),
        ...(input.imagesOnly ? { mimeType: { startsWith: "image/" } } : {}),
      },
      select: { id: true, originalName: true, mimeType: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: input.latestOnly ? 1 : fileLimit + 1,
    });
    return {
      ...target,
      taskFiles: {
        mode: "show",
        items: rows.slice(0, fileLimit).map(({ id, originalName, mimeType }) => ({
          id,
          name: originalName,
          image: mimeType.startsWith("image/"),
        })),
        hasMore: rows.length > fileLimit,
      } satisfies TaskFiles,
    };
  });
}

function record(value: Prisma.JsonValue | undefined): value is Prisma.JsonObject {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function storedTaskFiles(value: Prisma.JsonValue | undefined): TaskFiles | undefined {
  if (!record(value)) return undefined;
  if (value.mode === "attach") return { mode: "attach" };
  if (value.mode !== "show" || !Array.isArray(value.items)) return undefined;
  return {
    mode: "show",
    items: value.items.slice(0, fileLimit).flatMap((item) =>
      record(item) &&
      typeof item.id === "number" && Number.isSafeInteger(item.id) && item.id > 0 &&
      typeof item.name === "string" && typeof item.image === "boolean"
        ? [{ id: item.id, name: item.name, image: item.image }]
        : [],
    ),
    hasMore: value.hasMore === true,
  };
}
