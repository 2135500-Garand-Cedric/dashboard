import { auditedCommand } from "@/lib/audit/command";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { accountInput } from "@/lib/finance/validation";
import {
  financeUserId,
  financeError,
  financeHeaders,
  accountSelect,
} from "@/lib/finance/server";

export async function GET(request: Request) {
  const denied = await requirePermission("finance.read", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.read", async () => {
    try {
      const accounts = await prisma.financialAccount.findMany({
        where: { userId: financeUserId() },
        select: accountSelect,
        orderBy: [{ active: "desc" }, { name: "asc" }],
      });
      return NextResponse.json({ accounts }, { headers: financeHeaders });
    } catch (error) {
      return financeError(error, "load accounts");
    }
  });
}

export async function POST(request: Request) {
  const denied = await requirePermission("finance.settings", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.settings", async () => {
    try {
      const data = accountInput(await request.json());
      const account = await prisma.$transaction(
        (db) =>
          auditedCommand(
            db,
            {
              model: "financialAccount",
              category: "FINANCE",
              entityType: "account",
              label: "Account",
            },
            async () =>
              db.financialAccount.create({
                data: {
                  userId: financeUserId(),
                  name: data.name!,
                  normalizedName: data.normalizedName!,
                  type: data.type!,
                  currency: data.currency!,
                  maskedIdentifier: data.maskedIdentifier,
                  active: data.active,
                },
                select: accountSelect,
              }),
          ),
        { isolationLevel: "Serializable" },
      );
      return NextResponse.json(
        { account },
        { status: 201, headers: financeHeaders },
      );
    } catch (error) {
      return financeError(error, "create the account");
    }
  });
}
