import { auditedCommand } from "@/lib/audit/command";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  accountInput,
  financeId,
  FinanceValidationError,
} from "@/lib/finance/validation";
import {
  financeUserId,
  financeError,
  financeHeaders,
  accountSelect,
} from "@/lib/finance/server";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Context) {
  const denied = await requirePermission("finance.read", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.read", async () => {
    try {
      const id = financeId((await context.params).id);
      const account = await prisma.financialAccount.findFirst({
        where: { id, userId: financeUserId() },
        select: accountSelect,
      });
      if (!account) throw new FinanceValidationError("Account not found.", 404);
      return NextResponse.json({ account }, { headers: financeHeaders });
    } catch (error) {
      return financeError(error, "load the account");
    }
  });
}

export async function PATCH(request: Request, context: Context) {
  const denied = await requirePermission("finance.settings", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.settings", async () => {
    try {
      const id = financeId((await context.params).id);
      const data = accountInput(await request.json(), true);
      const account = await prisma.$transaction(
        async (tx) => {
          return auditedCommand(
            tx,
            {
              model: "financialAccount",
              category: "FINANCE",
              entityType: "account",
              label: "Account",
              id: id,
            },
            async () => {
              const current = await tx.financialAccount.findFirst({
                where: { id, userId: financeUserId() },
                include: {
                  _count: {
                    select: {
                      transactions: true,
                      receipts: true,
                      incomeRecords: true,
                      imports: true,
                      balances: true,
                    },
                  },
                },
              });
              if (!current)
                throw new FinanceValidationError("Account not found.", 404);
              if (
                data.currency &&
                data.currency !== current.currency &&
                Object.values(current._count).some((count) => count > 0)
              )
                throw new FinanceValidationError(
                  "Currency cannot change once an account has financial records. Create a separate account for the new currency.",
                  409,
                );
              return tx.financialAccount.update({
                where: { id, userId: financeUserId() },
                data,
                select: accountSelect,
              });
            },
          );
        },
        { isolationLevel: "Serializable" },
      );
      return NextResponse.json({ account }, { headers: financeHeaders });
    } catch (error) {
      return financeError(error, "update the account");
    }
  });
}
