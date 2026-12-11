import type { Prisma } from "@/generated/prisma";
import type { ProviderTool } from "@/lib/ai/provider";
import { AccessError, allowedFields } from "@/lib/accounts/policy";
import { calendarDate } from "@/lib/finance/transactions";
import type { AssistantReadSource } from "./read-tools";

export type ModuleDB = Prisma.TransactionClient;
export type ModuleSource = { href: string; title: string; target?: string };
export type ModuleResult = {
  data: Prisma.InputJsonObject;
  sources: ModuleSource[];
  facts?: string;
};

export const pageSize = 8;
export const idField = { type: ["integer", "null"], minimum: 1, maximum: 2147483647 };
export const pageField = { type: ["integer", "null"], minimum: 1, maximum: 1000 };
export const textField = { type: ["string", "null"], maxLength: 120 };
export const dateField = { type: ["string", "null"], description: "Inclusive date in YYYY-MM-DD." };

export function choiceField(...values: string[]) {
  return { type: ["string", "null"], enum: [null, ...values] };
}

export function moduleTool(name: string, description: string, properties: Record<string, unknown>): ProviderTool {
  return {
    name, description,
    parameters: { type: "object", properties, required: Object.keys(properties), additionalProperties: false },
  };
}

export function moduleFields(tool: ProviderTool, input: unknown) {
  return allowedFields(input, Object.keys(tool.parameters.properties as Record<string, unknown>));
}

export function integer(value: unknown, label: string, min = 1, max = 2147483647) {
  if (value == null) return undefined;
  if (typeof value !== "number" || !Number.isInteger(value) || value < min || value > max)
    throw new AccessError(`Choose a valid ${label}.`, 400);
  return value;
}

export function term(value: unknown, label: string, limit = 120) {
  if (value == null) return undefined;
  if (typeof value !== "string" || value.length > limit || value.includes("\0"))
    throw new AccessError(`Enter ${label} using at most ${limit} characters.`, 400);
  return value.trim() || undefined;
}

export function choice<T extends string>(value: unknown, label: string, values: readonly T[]) {
  if (value == null) return undefined;
  const selected = values.find((item) => item === value);
  if (!selected) throw new AccessError(`Choose ${label} from ${values.join(", ")}.`, 400);
  return selected;
}

export function contains(value: string) {
  return { contains: value.replace(/[\\%_]/g, "\\$&"), mode: "insensitive" as const };
}

export function paging(value: unknown) {
  const page = integer(value, "page", 1, 1000) ?? 1;
  return { page, skip: (page - 1) * pageSize, take: pageSize };
}

export function pagination(page: number, totalCount: number) {
  return { page, pageSize, totalCount, nextPage: page * pageSize < totalCount ? page + 1 : null };
}

export function dateRange(from: unknown, to: unknown) {
  const start = calendarDate(from, "Start date");
  const end = calendarDate(to, "End date");
  if (start > end || start < "1900-01-01" || end > "9998-12-31" ||
      Date.parse(end) - Date.parse(start) > 7320 * 86400000)
    throw new AccessError("Choose an ordered date range up to 20 years.", 400);
  return { from: start, to: end };
}

export function phaseSixPath(path: string): AssistantReadSource | undefined {
  if (/^\/finance(?:\/(?:transactions\/[1-9]\d{0,9}|settings\/(?:accounts|categories|income-sources)|(?:expenses|income)))?$/.test(path)) return "finance";
  if (/^\/japanese\/(?:vocabulary(?:\/[1-9]\d{0,9})?|categories|statistics|practice(?:\/history)?)$/.test(path)) return "japanese";
  if (/^\/notepad(?:\?note=[1-9]\d{0,9})?$/.test(path)) return "notepad";
  if (/^\/knowledge(?:\/(?:templates|published))?$/.test(path)) return "knowledge";
  if (/^\/api\/(?:todos|projects|knowledge)\/[1-9]\d{0,9}\/attachments\/[1-9]\d{0,9}\/file$/.test(path)) return "files";
}
