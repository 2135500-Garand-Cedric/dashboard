import { auditedCommand } from "@/lib/audit/command";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { prisma } from "@/lib/prisma";
import { incomeConfigInput } from "@/lib/finance/income";
import { financeId } from "@/lib/finance/validation";
import {
  financeUserId,
  financeError,
  financeHeaders,
} from "@/lib/finance/server";
export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("finance.settings", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.settings", async () => {
    try {
      const id = financeId((await context.params).id),
        data = incomeConfigInput(await request.json(), false, true);
      const type = await prisma.$transaction(
        (db) =>
          auditedCommand(
            db,
            {
              model: "financialIncomeSourceType",
              category: "FINANCE",
              entityType: "income-type",
              label: "Income source type",
              id: id,
            },
            async () =>
              db.financialIncomeSourceType.update({
                where: { id, userId: financeUserId() },
                data: {
                  name: data.name,
                  normalizedName: data.normalizedName,
                  active: data.active,
                },
                select: { id: true, name: true, active: true },
              }),
          ),
        { isolationLevel: "Serializable" },
      );
      return Response.json({ type }, { headers: financeHeaders });
    } catch (error) {
      return financeError(error, "update the income source type");
    }
  });
}
