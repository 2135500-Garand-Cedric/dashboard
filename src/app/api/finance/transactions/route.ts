import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { NextResponse } from "next/server";
import { financeHeaders } from "@/lib/finance/server";
import { transactionInput } from "@/lib/finance/transactions";
import {
  listTransactions,
  saveTransaction,
  transactionError,
} from "@/lib/finance/transaction-server";

export async function GET(request: Request) {
  const denied = await requirePermission("finance.read", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.read", async () => {
    try {
      return NextResponse.json(
        await listTransactions(new URL(request.url).searchParams),
        {
          headers: financeHeaders,
        },
      );
    } catch (error) {
      return transactionError(error, "load transactions");
    }
  });
}

export async function POST(request: Request) {
  const denied = await requirePermission("finance.create", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.create", async () => {
    try {
      const result = await saveTransaction(
        transactionInput(await request.json()),
      );
      return NextResponse.json(result, {
        status: result.replayed ? 200 : 201,
        headers: financeHeaders,
      });
    } catch (error) {
      return transactionError(error, "save the transaction");
    }
  });
}
