import "server-only";
import {
  maxParallelToolCalls,
  maxToolArgumentLength,
  toolCallIdPattern,
  type ProviderToolCall,
  type ProviderToolExchange,
} from "@/lib/ai/provider";

type LiveToolCall = ProviderToolCall & { id: string; argumentsJson: string; key: string };

function orderJsonKeys(_key: string, value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const fields = value as Record<string, unknown>;
  return Object.fromEntries(Object.keys(fields).sort().map((name) => [name, fields[name]]));
}

export function validateLiveToolBatch(
  calls: readonly ProviderToolCall[],
  offeredNames: ReadonlySet<string>,
  exchanges: readonly ProviderToolExchange[],
) {
  if (calls.length > maxParallelToolCalls) return null;
  const ids = new Set(exchanges.map(({ id }) => id));
  const batch: LiveToolCall[] = [];
  for (const call of calls) {
    const { id, name } = call;
    if (!id || !toolCallIdPattern.test(id) || ids.has(id) || !offeredNames.has(name))
      return null;
    let argumentsJson: string | undefined;
    try {
      argumentsJson = JSON.stringify(call.arguments, orderJsonKeys);
    } catch {
      return null;
    }
    if (argumentsJson === undefined || argumentsJson.length > maxToolArgumentLength) return null;
    ids.add(id);
    batch.push({ ...call, id, argumentsJson, key: `${call.name}:${argumentsJson}` });
  }
  return batch;
}

export async function executeLiveToolBatch<ReadResult>(
  batch: readonly LiveToolCall[],
  seen: Set<string>,
  isIndependentRead: (name: string) => boolean,
  read: (call: LiveToolCall) => Promise<ReadResult>,
) {
  return Promise.all(batch.map(async (call) => {
    if (seen.has(call.key)) return { call, kind: "repeated" } as const;
    const independent = isIndependentRead(call.name);
    if (!independent && batch.length > 1) return { call, kind: "deferred" } as const;
    seen.add(call.key);
    if (!independent) return { call, kind: "single" } as const;
    return { call, kind: "read", result: await read(call) } as const;
  }));
}
