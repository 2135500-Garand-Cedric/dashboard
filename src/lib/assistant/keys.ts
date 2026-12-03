import { AccessError } from "@/lib/accounts/policy";

export function assistantKey(key: unknown) {
  if (
    typeof key !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      key,
    )
  )
    throw new AccessError("A valid request key is required.", 400);
  return key.toLowerCase();
}
