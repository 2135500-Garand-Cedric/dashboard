import { requireOwner } from "@/lib/require-owner";
import { AccessError, allowedFields } from "@/lib/accounts/policy";
import { assistantJson, assistantResponse } from "@/lib/assistant/http";
import {
  executeAssistantReadTool,
  prepareAssistantReadTools,
} from "@/lib/assistant/read-tools";

export async function POST(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return assistantResponse(async (actor) => {
    const input = allowedFields(await assistantJson(request), [
      "tool",
      "arguments",
    ]);
    if (typeof input.tool !== "string")
      throw new AccessError("Choose a supported read preview.", 400);
    const { authority, tools } = await prepareAssistantReadTools(actor, [
      "tasks",
      "projects",
      "calendar",
    ]);
    if (!tools.some((tool) => tool.name === input.tool))
      throw new AccessError("Choose a supported read preview.", 400);
    const result = await executeAssistantReadTool(authority, {
      name: input.tool,
      arguments: input.arguments,
    });
    if (result.status === "invalid")
      throw new AccessError(
        "Enter a search term of at least two characters or choose a valid date.",
        400,
      );
    if (result.status !== "ok")
      throw new AccessError("The read preview is currently unavailable.", 403);
    return result;
  }, "Could not load the read preview. Try again.");
}
