import { WorkValidationError } from "@/lib/work-management/validation";

export const NOTE_LIMIT = 10000;
export const NOTE_PAGE_SIZE = 18;

export function noteId(value: unknown): number {
  if (
    !/^[1-9]\d*$/.test(String(value)) ||
    !Number.isSafeInteger(Number(value)) ||
    Number(value) > 2147483647
  )
    throw new WorkValidationError("Choose a valid note.");
  return Number(value);
}

export function noteInput(value: unknown, fields: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new WorkValidationError("Send a valid note.");
  const body = value as Record<string, unknown>;
  if (Object.keys(body).some((key) => !fields.includes(key)))
    throw new WorkValidationError("This request contains unsupported fields.");
  return body;
}

export function noteText(value: unknown): string {
  if (typeof value !== "string" || !value.trim())
    throw new WorkValidationError("Write something before saving your note.");
  if (value.length > NOTE_LIMIT || value.includes("\0"))
    throw new WorkValidationError(
      "Notes can contain up to 10,000 characters and no null characters.",
    );
  return value.trim();
}

export function creationKey(value: unknown): string {
  if (
    typeof value !== "string" ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
      value,
    )
  )
    throw new WorkValidationError(
      "A valid save identifier is required. Try saving again.",
    );
  return value.toLowerCase();
}

export function noteVersion(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1)
    throw new WorkValidationError(
      "Reload the saved note before changing it.",
      428,
    );
  return value;
}

export function noteQuery(params: URLSearchParams) {
  if ([...params.keys()].some((key) => !["q", "page"].includes(key)))
    throw new WorkValidationError("Choose supported note filters.");
  const q = (params.get("q") || "").trim();
  if (q.length > 200 || q.includes("\0"))
    throw new WorkValidationError("Search using up to 200 characters.");
  const page = noteId(params.get("page") || "1");
  if (page > 10000)
    throw new WorkValidationError("Choose a smaller page number.");
  return { q, page };
}
