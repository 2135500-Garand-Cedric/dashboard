function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function evaluationOutcome(result) {
  if (result?.status !== "SUCCEEDED") return "failed";
  return result.partial ? "partial" : "complete";
}

export function evaluationRounds(debug, exchangesByRound, includeRaw) {
  return debug.map((round, index) => {
    const output = parseJson(round.response);
    const exchanges = exchangesByRound[index] ?? [];
    return {
      round: index + 1,
      providerStatus: round.result,
      dispatched: Boolean(round.request),
      providerRequestId: round.providerRequestId,
      detail: round.detail,
      modelValidation: round.modelValidation,
      retrieval: round.retrieval,
      automaticPages: round.automaticPages,
      finalResponse: round.finalResponse,
      catalog: round.catalog,
      timing: round.timing,
      unresolved: round.unresolved,
      listCoverage: round.listCoverage,
      countCoverage: round.countCoverage,
      workloadCoverage: round.workloadCoverage,
      historySelectedOut: round.historySelectedOut,
      conversationContext: round.conversationContext,
      preparedOperations: round.preparedOperations,
      stopReason: round.stopReason,
      transportOutcome: round.transportOutcome,
      fulfillment: round.fulfillment,
      admission: round.admission,
      estimatedInputTokens: round.estimatedInputTokens,
      observedInputTokens: round.observedInputTokens,
      responseTruncated: round.responseTruncated || undefined,
      toolCalls: Array.isArray(output)
        ? output.filter(({ type }) => type === "function_call")
          .map(({ name, arguments: args }) => ({
            name,
            ...(includeRaw ? { arguments: parseJson(args) ?? args } : {}),
          }))
        : [],
      toolResults: exchanges.map(({ name, argumentsJson, outputJson }) => {
        const result = parseJson(outputJson);
        return {
          tool: name,
          status: result?.status,
          message: typeof result?.message === "string" ? result.message.slice(0, 500) : undefined,
          recordCount: Array.isArray(result?.records) ? result.records.length : undefined,
          hasMore: result?.hasMore,
          ...(includeRaw && {
            arguments: parseJson(argumentsJson) ?? argumentsJson,
            output: result ?? outputJson,
          }),
        };
      }),
      ...(includeRaw && {
        sentToOpenAI: parseJson(round.request) ?? round.request,
        receivedFromOpenAI: output ?? round.response,
      }),
    };
  });
}
