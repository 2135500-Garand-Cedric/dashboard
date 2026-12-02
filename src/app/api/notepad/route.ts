import { requirePermission } from "@/lib/accounts/access";
import { noteJson, noteResponse } from "@/lib/notepad/http";
import { createNote, listNotes } from "@/lib/notepad/server";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const denied = await requirePermission("notepad.read", request);
  if (denied) return denied;
  return noteResponse("notepad.read", (userId) =>
    listNotes(userId, new URL(request.url).searchParams),
  );
}

export async function POST(request: Request) {
  const denied = await requirePermission("notepad.create", request);
  if (denied) return denied;
  return noteResponse("notepad.create", async (userId) =>
    createNote(userId, await noteJson(request)),
  );
}
