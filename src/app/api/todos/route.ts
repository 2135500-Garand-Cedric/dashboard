import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { workCommand, workResponse } from "@/lib/work-management/validation";
export const runtime = "nodejs";
import { listTodos, createTodo } from "@/lib/work-management/server";

export async function GET(request: Request) {
  const denied = await requirePermission("work.read", request);
  if (denied) return denied;
  return moduleRequest(request, "work.read", async () => {
    return workResponse(
      () =>
        listTodos(new URL(request.url).searchParams.get("archived") === "all"),
      200,
      "load",
    );
  });
}
export async function POST(request: Request) {
  const denied = await requirePermission("work.create", request);
  if (denied) return denied;
  return moduleRequest(request, "work.create", async () => {
    return workResponse(
      async () => createTodo(await request.json(), workCommand(request, false)),
      201,
    );
  });
}
