import { withUserTimeZone } from "@/lib/user-settings";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { NextResponse } from "next/server";
import { financeHeaders } from "@/lib/finance/server";
import { transactionError } from "@/lib/finance/transaction-server";
import { reportFilters } from "@/lib/finance/reporting";
import { financeReport } from "@/lib/finance/reporting-server";

export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("finance.read", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.read", async () => {
    return withUserTimeZone(async () => {
      try {
        return NextResponse.json(
          await financeReport(reportFilters(new URL(request.url).searchParams)),
          { headers: financeHeaders },
        );
      } catch (error) {
        return transactionError(error, "load financial reports");
      }
    });
  });
}
