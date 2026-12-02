export async function assistantFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/assistant${path}`, {
      cache: "no-store",
      ...init,
      headers: {
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
      },
    });
  } catch {
    throw new AssistantFetchError(
      "The connection was interrupted. Check the request status.",
      0,
    );
  }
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

export class AssistantFetchError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}
