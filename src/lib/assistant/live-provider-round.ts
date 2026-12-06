import "server-only";
import { setTimeout as delay } from "node:timers/promises";
import type { AssistantProvider, Generation, ProviderResult } from "@/lib/ai/provider";

export function requestDeadline(startedAt: number, durationMs: number, disconnect: AbortSignal) {
  const remaining = startedAt + durationMs - Date.now();
  if (disconnect.aborted) return disconnect;
  return remaining <= 0
    ? AbortSignal.abort(new DOMException("Assistant deadline exceeded.", "TimeoutError"))
    : AbortSignal.any([disconnect, AbortSignal.timeout(remaining)]);
}

export async function runProviderRound(
  provider: AssistantProvider,
  input: Generation,
  timeoutMs: number,
  isActive: () => Promise<boolean>,
): Promise<ProviderResult> {
  const stop = new AbortController();
  const done = new AbortController();
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = AbortSignal.any([input.signal, timeout, stop.signal]);
  if (signal.aborted) return { status: "canceled" };

  async function monitor() {
    try {
      while (!done.signal.aborted && !signal.aborted) {
        await delay(350, undefined, { signal: done.signal });
        if (!signal.aborted && !(await isActive())) stop.abort();
      }
    } catch {
      if (!done.signal.aborted) stop.abort();
    }
  }

  void monitor();
  const interrupted = Promise.withResolvers<ProviderResult>();
  function onAbort() {
    // An abort after dispatch provides no guarantee about provider billing.
    interrupted.resolve({
      status: "unknown",
      reason: signal.reason?.name === "TimeoutError" ? "timeout" : "interrupted",
    });
  }
  signal.addEventListener("abort", onAbort, { once: true });
  try {
    const generation = provider.generate({
      ...input,
      signal,
      ...(input.onTextDelta && {
        onTextDelta: (text: string) => {
          if (!signal.aborted && !done.signal.aborted) input.onTextDelta?.(text);
        },
      }),
      ...(input.onDebug && {
        onDebug: (details) => {
          if (!signal.aborted && !done.signal.aborted) input.onDebug?.(details);
        },
      }),
    });
    return await Promise.race([generation, interrupted.promise]);
  } catch {
    return { status: "unknown" };
  } finally {
    signal.removeEventListener("abort", onAbort);
    done.abort();
  }
}
