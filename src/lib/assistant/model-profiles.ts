import "server-only";

// Standard OpenAI Responses rates in USD per million tokens, verified 2026-12-11.
const responsesCapabilities = {
  api: "responses", streaming: true, functionCalling: true, contextWindow: 1_050_000, maxOutput: 128_000,
} as const;

export const modelProfiles = {
  luna: {
    ...responsesCapabilities,
    id: "luna", model: "gpt-6-luna", label: "GPT-6 Luna", provider: "openai",
    reasoning: "none", rateVersion: "luna-standard-20261202",
    rates: { input: "0.10", cached: "0.01", write: "0.125", output: "0.50" },
  },
  "luna-56": {
    ...responsesCapabilities,
    id: "luna-56", model: "gpt-5.6-luna", label: "GPT-5.6 Luna (low reasoning)", provider: "openai",
    reasoning: "low", rateVersion: "luna56-standard-20261211",
    rates: { input: "0.20", cached: "0.02", write: "0.25", output: "1.20" },
  },
  terra: {
    ...responsesCapabilities,
    id: "terra", model: "gpt-6.1-terra", label: "GPT-6.1 Terra (medium reasoning)", provider: "openai",
    reasoning: "medium", rateVersion: "terra-standard-20261211",
    rates: { input: "1.00", cached: "0.05", write: "1.25", output: "5.00" },
  },
} as const;

export const defaultModelProfile = modelProfiles.luna;
export type ModelProfile = typeof modelProfiles[keyof typeof modelProfiles];

export function enabledModelProfiles() {
  const optIn = (process.env.ASSISTANT_MODEL_PROFILES ?? "").split(",").map((id) => id.trim());
  return Object.values(modelProfiles).filter(({ id }) => id === defaultModelProfile.id || optIn.includes(id));
}

export function modelProfile(id: unknown) {
  return enabledModelProfiles().find((candidate) => candidate.id === (id ?? defaultModelProfile.id));
}
