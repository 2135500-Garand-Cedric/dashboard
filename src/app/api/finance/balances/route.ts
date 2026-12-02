import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { withUserTimeZone } from "@/lib/user-settings";
import { listBalances } from "@/lib/finance/balance-server";
import { financeError, financeHeaders } from "@/lib/finance/server";
export async function GET(request: Request) {
  const denied = await requirePermission("finance.read", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.read", async () => {
    try {
      return Response.json(await withUserTimeZone(listBalances), {
        headers: financeHeaders,
      });
    } catch (error) {
      return financeError(error, "load account balances");
    }
  });
}
