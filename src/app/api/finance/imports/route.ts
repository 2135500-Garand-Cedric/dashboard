import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { NextResponse } from "next/server";
import { financeHeaders } from "@/lib/finance/server";
import { transactionError } from "@/lib/finance/transaction-server";
import {
  createStatement,
  listStatements,
} from "@/lib/finance/statement-server";
import { fixedStatementPeriod } from "@/lib/finance/fixed-statement";
import { statementUpload } from "@/lib/finance/statement-files";

export const runtime = "nodejs";
export async function GET(request: Request) {
  const denied = await requirePermission("finance.read", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.read", async () => {
    try {
      return NextResponse.json(
        await listStatements(new URL(request.url).searchParams),
        {
          headers: financeHeaders,
        },
      );
    } catch (error) {
      return transactionError(error, "load statement imports");
    }
  });
}
export async function POST(request: Request) {
  const denied = await requirePermission("finance.import", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.import", async () => {
    try {
      const form = await statementUpload(request);
      const period = fixedStatementPeriod(form.input, form.parsed);
      const result = await createStatement(
        form.input.accountId,
        form.parsed,
        form.file,
        period,
      );
      return NextResponse.json(result, {
        status: result.reused ? 200 : 201,
        headers: financeHeaders,
      });
    } catch (error) {
      return transactionError(error, "upload the statement CSV");
    }
  });
}
