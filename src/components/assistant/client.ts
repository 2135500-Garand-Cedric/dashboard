import {
  assistantStreamType, type AssistantLiveEvent, type AssistantLiveUpdate, type AssistantRequestView,
} from "@/lib/assistant/contracts";

async function assistantResponse(
  path: string,
  init?: RequestInit,
) {
  const headers = new Headers(init?.headers);
  if (init?.body) headers.set("Content-Type", "application/json");
  try {
    return await fetch(`/api/assistant${path}`, {
      cache: "no-store",
      ...init,
      headers,
    });
  } catch {
    throw new AssistantFetchError(
      "The connection was interrupted. Check the request status.",
      0,
    );
  }
}

async function parseAssistantResponse<T>(response: Response) {
  const body = await response.json().catch(() => null);
  if (!response.ok)
    throw new AssistantFetchError(
      body?.error || "The Assistant could not complete the operation.",
      response.status,
    );
  if (!body)
    throw new AssistantFetchError(
      "The server response was interrupted. Check the request status.",
      0,
    );
  return body as T;
}

export async function assistantFetch<T>(path: string, init?: RequestInit) {
  return parseAssistantResponse<T>(await assistantResponse(path, init));
}

export async function readAssistantLiveStream(
  stream: ReadableStream<Uint8Array>,
  update: (event: AssistantLiveUpdate) => void,
): Promise<AssistantRequestView> {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      pending += decoder.decode(value, { stream: true });
      let newline = pending.indexOf("\n");
      while (newline >= 0) {
        if (newline > 512_000) throw new Error("Oversized Assistant event");
        const event = JSON.parse(pending.slice(0, newline)) as AssistantLiveEvent;
        pending = pending.slice(newline + 1);
        if (event.type === "error") throw new AssistantFetchError(event.message, event.status);
        if (event.type === "result" && typeof event.result?.message === "string") return event.result;
        if (event.type === "progress" || event.type === "delta") update(event);
        newline = pending.indexOf("\n");
      }
      if (pending.length > 512_000) break;
    }
  } catch (error) {
    if (error instanceof AssistantFetchError) throw error;
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  throw new AssistantFetchError("The reply was interrupted. Check the request status.", 0);
}

export async function assistantLiveFetch(
  path: string,
  body: unknown,
  signal: AbortSignal,
  update: (event: AssistantLiveUpdate) => void,
) {
  const response = await assistantResponse(path, {
    method: "POST",
    body: JSON.stringify(body),
    signal,
    headers: { Accept: assistantStreamType },
  });
  if (!response.ok || !response.body || !response.headers.get("content-type")?.startsWith(assistantStreamType))
    return parseAssistantResponse<AssistantRequestView>(response);
  return readAssistantLiveStream(response.body, update);
}

export class AssistantFetchError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export function assistantDebugFilename({ key, createdAt }: { key: string; createdAt: string }) {
  const timestamp = new Date(createdAt).toISOString().replaceAll(":", "-");
  return `assistant-debug-${timestamp}-${key}.json`;
}
