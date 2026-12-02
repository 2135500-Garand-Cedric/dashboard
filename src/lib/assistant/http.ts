import "server-only";
import { getActor } from "@/lib/accounts/access";
import type { Actor } from "@/lib/accounts/context.mjs";
import { AccessError } from "@/lib/accounts/policy";
import { smallJson } from "@/lib/accounts/security";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function assistantResponse(
  action: (actor: Actor) => Promise<unknown>,
  fallback = "The Assistant could not complete the operation. Check the request status before sending again.",
) {
  try {
    const actor = await getActor();
    if (!actor) throw new AccessError("Sign in to continue.", 401);
    return Response.json(await action(actor), { headers });
  } catch (error) {
    if (error instanceof AccessError)
      return Response.json(
        { error: error.message },
        { status: error.status, headers },
      );
    const diagnostic = error as {
      code?: unknown;
      meta?: { code?: unknown };
    } | null;
    const code = diagnostic?.code;
    const databaseCode = diagnostic?.meta?.code;
    console.error("Assistant: scoped operation failed.", {
      kind: error instanceof Error ? error.name : "UnknownError",
      ...(typeof code === "string" && /^P\d{4}$/.test(code) ? { code } : {}),
      ...(typeof databaseCode === "string" && /^[0-9A-Z]{5}$/.test(databaseCode)
        ? { databaseCode }
        : {}),
    });
    return Response.json({ error: fallback }, { status: 500, headers });
  }
}

export async function assistantJson(request: Request): Promise<unknown> {
  try {
    return await smallJson(request);
  } catch {
    throw new AccessError(
      "Send a valid Assistant request within the size limit.",
      400,
    );
  }
}
