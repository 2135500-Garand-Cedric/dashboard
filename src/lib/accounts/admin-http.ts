import { getActor } from "./access";
import { AccessError } from "./policy";
import type { Actor } from "./context.mjs";
import { OWNER_DATABASE_USER_ID } from "@/lib/owner-policy";

export async function administrationResponse(
  action: (actor: Actor) => Promise<unknown>,
) {
  const headers = { "Cache-Control": "private, no-store" };
  try {
    const actor = await getActor();
    if (!actor) throw new AccessError("Sign in to continue.", 401);
    if (actor.id !== OWNER_DATABASE_USER_ID || actor.role !== "OWNER")
      throw new AccessError("Owner access is required.");
    return Response.json(await action(actor), { headers });
  } catch (error) {
    if (error instanceof AccessError)
      return Response.json(
        { error: error.message },
        { status: error.status, headers },
      );
    if (error instanceof SyntaxError)
      return Response.json(
        { error: "Send valid JSON." },
        { status: 400, headers },
      );
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "P2002"
    )
      return Response.json(
        { error: "This role name is already in use." },
        { status: 409, headers },
      );
    console.error("Access administration: operation unavailable.");
    return Response.json(
      { error: "Unable to update access right now. Reload and try again." },
      { status: 500, headers },
    );
  }
}
