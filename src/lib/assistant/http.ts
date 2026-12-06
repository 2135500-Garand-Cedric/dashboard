import "server-only";
import { getActor } from "@/lib/accounts/access";
import type { Actor } from "@/lib/accounts/context.mjs";
import { AccessError } from "@/lib/accounts/policy";
import { smallJson } from "@/lib/accounts/security";
import { assistantStreamType, type AssistantLiveEvent, type AssistantLiveUpdate, type AssistantRequestView } from "./contracts";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function assistantResponse(
  action: (actor: Actor) => Promise<unknown>,
  fallback = "The Assistant could not complete the operation. Check the request status before sending again.",
) {
  try {
    const actor = await getActor();
    if (!actor) throw new AccessError("Sign in to continue.", 401);
    const result = await action(actor);
    return result instanceof Response ? result : Response.json(result, { headers });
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

export function assistantLiveStream(
  request: Request,
  send: (signal: AbortSignal, update: (event: AssistantLiveUpdate) => void) => Promise<AssistantRequestView>,
) {
  const closed = new AbortController();
  const signal = AbortSignal.any([request.signal, closed.signal]);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      function publish(event: AssistantLiveEvent) {
        if (!signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
      }
      async function run() {
        try {
          const result = await send(signal, publish);
          publish({ type: "result", result });
        } catch (error) {
          if (error instanceof AccessError)
            publish({ type: "error", status: error.status, message: error.message });
          else {
            console.error("Assistant: streamed operation failed.", error instanceof Error ? error.name : "UnknownError");
            publish({ type: "error", status: 500, message: "The Assistant could not complete the operation. Check the request status." });
          }
        } finally {
          if (!closed.signal.aborted) controller.close();
        }
      }
      void run();
    },
    cancel() {
      closed.abort();
    },
  });
  return new Response(stream, {
    headers: {
      ...headers,
      Vary: "Cookie, Accept",
      "Content-Type": assistantStreamType,
      "X-Accel-Buffering": "no",
    },
  });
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
