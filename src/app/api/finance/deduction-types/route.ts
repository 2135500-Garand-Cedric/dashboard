import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { NextResponse } from "next/server";
import { financeHeaders, financeError } from "@/lib/finance/server";
import { incomeConfigInput } from "@/lib/finance/income";
import {
  listIncomeConfig,
  saveIncomeConfig,
} from "@/lib/finance/income-settings-server";

export async function GET(request: Request) {
  const denied = await requirePermission("finance.read", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.read", async () => {
    try {
      return NextResponse.json(await listIncomeConfig(false), {
        headers: financeHeaders,
      });
    } catch (error) {
      return financeError(error, "load income settings");
    }
  });
}
export async function POST(request: Request) {
  const denied = await requirePermission("finance.settings", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.settings", async () => {
    try {
      return NextResponse.json(
        await saveIncomeConfig(
          false,
          incomeConfigInput(await request.json(), false),
        ),
        { status: 201, headers: financeHeaders },
      );
    } catch (error) {
      return financeError(error, "create the income setting");
    }
  });
}
