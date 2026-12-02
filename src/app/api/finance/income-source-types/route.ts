import { auditedCommand } from "@/lib/audit/command";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { prisma } from "@/lib/prisma";
import { incomeConfigInput } from "@/lib/finance/income";
import {
  financeUserId,
  financeError,
  financeHeaders,
} from "@/lib/finance/server";
export async function GET(request: Request) {
  const denied = await requirePermission("finance.read", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.read", async () => {
    try {
      const types = await prisma.financialIncomeSourceType.findMany({
        where: { userId: financeUserId() },
        orderBy: [{ active: "desc" }, { name: "asc" }],
        select: { id: true, name: true, active: true },
      });
      return Response.json({ types }, { headers: financeHeaders });
    } catch (error) {
      return financeError(error, "load income source types");
    }
  });
}
export async function POST(request: Request) {
  const denied = await requirePermission("finance.settings", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.settings", async () => {
    try {
      const data = incomeConfigInput(await request.json(), false);
      const type = await prisma.$transaction(
        (db) =>
          auditedCommand(
            db,
            {
              model: "financialIncomeSourceType",
              category: "FINANCE",
              entityType: "income-type",
              label: "Income source type",
            },
            async () =>
              db.financialIncomeSourceType.create({
                data: {
                  userId: financeUserId(),
                  name: data.name!,
                  normalizedName: data.normalizedName!,
                  active: data.active,
                },
                select: { id: true, name: true, active: true },
              }),
          ),
        { isolationLevel: "Serializable" },
      );
      return Response.json({ type }, { status: 201, headers: financeHeaders });
    } catch (error) {
      return financeError(error, "create the income source type");
    }
  });
}
