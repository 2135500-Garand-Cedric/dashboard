import { requirePermission } from "@/lib/accounts/access";
import { noteJson, noteResponse } from "@/lib/notepad/http";
import { deleteNote, editNote, getNote } from "@/lib/notepad/server";
import { noteId } from "@/lib/notepad/input";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("notepad.read", request);
  if (denied) return denied;
  return noteResponse("notepad.read", async (userId) =>
    getNote(userId, noteId((await context.params).id)),
  );
}

export async function PATCH(request: Request, context: Context) {
  const denied = await requirePermission("notepad.update", request);
  if (denied) return denied;
  return noteResponse("notepad.update", async (userId) =>
    editNote(
      userId,
      noteId((await context.params).id),
      await noteJson(request),
    ),
  );
}

export async function DELETE(request: Request, context: Context) {
  const denied = await requirePermission("notepad.delete", request);
  if (denied) return denied;
  return noteResponse("notepad.delete", async (userId) =>
    deleteNote(
      userId,
      noteId((await context.params).id),
      await noteJson(request),
    ),
  );
}
