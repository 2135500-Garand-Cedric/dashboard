import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { NextResponse } from "next/server";
import { financeHeaders, financeError } from "@/lib/finance/server";
import { incomeConfigInput } from "@/lib/finance/income";
import { financeId } from "@/lib/finance/validation";
import {
  getIncomeConfig,
  saveIncomeConfig,
} from "@/lib/finance/income-settings-server";

type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("finance.read", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.read", async () => {
    try {
      return NextResponse.json(
        await getIncomeConfig(false, financeId((await context.params).id)),
        {
          headers: financeHeaders,
        },
      );
    } catch (error) {
      return financeError(error, "load the income setting");
    }
  });
}
export async function PATCH(request: Request, context: Context) {
  const denied = await requirePermission("finance.settings", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.settings", async () => {
    try {
      return NextResponse.json(
        await saveIncomeConfig(
          false,
          incomeConfigInput(await request.json(), false, true),
          financeId((await context.params).id),
        ),
        { headers: financeHeaders },
      );
    } catch (error) {
      return financeError(error, "update the income setting");
    }
  });
}
