import type { Prisma } from "@/generated/prisma";
import { prisma } from "@/lib/prisma";
import { appendAudit } from "@/lib/audit/writer.mjs";
import { WorkValidationError } from "@/lib/work-management/validation";
import { assertWriteAccess } from "@/lib/accounts/policy";
import { currentActor } from "@/lib/accounts/context.mjs";
import type { Capability } from "@/lib/accounts/capabilities";
import {
  creationKey,
  noteId,
  noteInput,
  noteQuery,
  noteText,
  noteVersion,
  NOTE_PAGE_SIZE,
} from "./input";

const select = {
  id: true,
  body: true,
  version: true,
  createdAt: true,
  updatedAt: true,
};

function write<T>(
  userId: number,
  capability: Capability,
  action: (db: Prisma.TransactionClient) => Promise<T>,
) {
  noteId(userId);
  return prisma.$transaction(async (db) => {
    if (currentActor()?.id !== userId)
      throw new WorkValidationError(
        "An authenticated note owner is required.",
        403,
      );
    await assertWriteAccess(db, capability);
    await db.$executeRaw`SELECT pg_advisory_xact_lock(94742, ${userId}::integer)`;
    return action(db);
  });
}

function audit(
  db: Prisma.TransactionClient,
  userId: number,
  id: number,
  action: string,
  version: number,
  assistantProposalId?: string,
) {
  return appendAudit(db, {
    userId,
    actorUserId: userId,
    actorKind: "USER",
    category: "NOTEPAD",
    action: `notepad.${action}`,
    entityType: "notepad-note",
    entityId: id,
    entityReference: `Note #${id}`,
    summary: `Note ${action}`,
    after: { revision: version },
    ...(assistantProposalId
      ? { originType: "assistant-proposal", originId: assistantProposalId }
      : {}),
    eventKey: `notepad:${userId}:${id}:${version}:${action}`,
  });
}

export function listNotes(userId: number, params: URLSearchParams) {
  noteId(userId);
  const { q, page } = noteQuery(params);
  const where: Prisma.NotepadNoteWhereInput = {
    userId,
    deletedAt: null,
    ...(q ? { body: { contains: q, mode: "insensitive" } } : {}),
  };
  return prisma.$transaction(
    async (db) => ({
      items: await db.notepadNote.findMany({
        where,
        select,
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
        skip: (page - 1) * NOTE_PAGE_SIZE,
        take: NOTE_PAGE_SIZE,
      }),
      total: await db.notepadNote.count({ where }),
      page,
      pageSize: NOTE_PAGE_SIZE,
    }),
    { isolationLevel: "RepeatableRead" },
  );
}

export async function getNote(userId: number, id: number) {
  const note = await prisma.notepadNote.findFirst({
    where: { id: noteId(id), userId: noteId(userId), deletedAt: null },
    select,
  });
  if (!note)
    throw new WorkValidationError("This note is no longer available.", 404);
  return note;
}

export function createNote(
  userId: number,
  value: unknown,
  assistant?: { transaction: Prisma.TransactionClient; proposalId: string },
) {
  const input = noteInput(value, ["body", "creationKey"]);
  const body = noteText(input.body),
    key = creationKey(input.creationKey);
  const execute = async (db: Prisma.TransactionClient) => {
    const existing = await db.notepadNote.findUnique({
      where: { userId_creationKey: { userId, creationKey: key } },
    });
    if (existing) {
      if (
        existing.deletedAt ||
        existing.body !== body ||
        existing.version !== 1
      )
        throw new WorkValidationError(
          "This save identifier was already used. Your text is preserved; save it as a separate note if needed.",
          409,
        );
      return db.notepadNote.findUniqueOrThrow({
        where: { id: existing.id },
        select,
      });
    }
    const note = await db.notepadNote.create({
      data: { userId, body, creationKey: key },
      select,
    });
    await audit(
      db,
      userId,
      note.id,
      "created",
      note.version,
      assistant?.proposalId,
    );
    return note;
  };
  if (!assistant) return write(userId, "notepad.create", execute);
  return execute(assistant.transaction);
}

export function editNote(
  userId: number,
  id: number,
  value: unknown,
  assistant?: { transaction: Prisma.TransactionClient; proposalId: string },
) {
  const input = noteInput(value, ["body", "version"]);
  const body = noteText(input.body),
    version = noteVersion(input.version);
  noteId(id);
  const execute = async (db: Prisma.TransactionClient) => {
    const note = await db.notepadNote.findFirst({
      where: { id, userId, deletedAt: null },
    });
    if (!note)
      throw new WorkValidationError("This note is no longer available.", 404);
    // A lost successful response may be retried without creating another version.
    if (
      note.body === body &&
      (note.version === version || note.version === version + 1)
    )
      return db.notepadNote.findUniqueOrThrow({ where: { id }, select });
    if (note.version !== version)
      throw new WorkValidationError(
        "This note changed in another tab. Your text is preserved; reload the saved version before trying again.",
        409,
      );
    const saved = await db.notepadNote.update({
      where: { id },
      data: { body, version: { increment: 1 } },
      select,
    });
    await audit(db, userId, id, "edited", saved.version, assistant?.proposalId);
    return saved;
  };
  if (!assistant) return write(userId, "notepad.update", execute);
  return execute(assistant.transaction);
}

export function deleteNote(userId: number, id: number, value: unknown) {
  const input = noteInput(value, ["version"]),
    version = noteVersion(input.version);
  noteId(id);
  return write(userId, "notepad.delete", async (db) => {
    const note = await db.notepadNote.findFirst({ where: { id, userId } });
    if (!note)
      throw new WorkValidationError("This note is no longer available.", 404);
    if (note.deletedAt && note.version === version + 1)
      return { deleted: true };
    if (note.deletedAt || note.version !== version)
      throw new WorkValidationError(
        "This note changed in another tab. Reload it before deleting.",
        409,
      );
    await db.notepadNote.update({
      where: { id },
      data: { body: "", deletedAt: new Date(), version: { increment: 1 } },
    });
    await audit(db, userId, id, "deleted", version + 1);
    return { deleted: true };
  });
}
