import { getActor, hasPermission } from "@/lib/accounts/access";
import { runAsActor } from "@/lib/accounts/context.mjs";
import type { Capability } from "@/lib/accounts/capabilities";
import { AccessError } from "@/lib/accounts/policy";
import { workNoteJson } from "@/lib/work-management/files";
import { WorkValidationError } from "@/lib/work-management/validation";

export const noteJson = (request: Request) => workNoteJson(request, 64 * 1024);

export async function noteResponse(
  capability: Capability,
  action: (userId: number) => Promise<unknown>,
) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const actor = await getActor();
    if (!actor)
      return Response.json(
        { error: "Sign in to continue." },
        { status: 401, headers },
      );
    if (!hasPermission(actor, capability))
      return Response.json(
        { error: "You cannot use this app." },
        { status: 403, headers },
      );
    return Response.json(await runAsActor(actor, () => action(actor.id)), {
      headers,
    });
  } catch (error) {
    if (error instanceof WorkValidationError || error instanceof AccessError)
      return Response.json(
        { error: error.message },
        { status: error.status, headers },
      );
    if (error instanceof SyntaxError)
      return Response.json(
        { error: "Send valid JSON." },
        { status: 400, headers },
      );
    // Never log note text, search terms, request bodies, or Prisma parameters.
    console.error("Notepad: operation failed.");
    return Response.json(
      {
        error:
          "Unable to access your notes right now. Your draft is preserved; try again.",
      },
      {
        status: 500,
        headers,
      },
    );
  }
}
