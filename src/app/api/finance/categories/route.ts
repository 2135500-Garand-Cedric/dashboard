import { auditedCommand } from "@/lib/audit/command";
import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { categoryInput } from "@/lib/finance/validation";
import {
  financeUserId,
  financeError,
  financeHeaders,
  categorySelect,
} from "@/lib/finance/server";

export async function GET(request: Request) {
  const denied = await requirePermission("finance.read", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.read", async () => {
    try {
      const categories = await prisma.financeCategory.findMany({
        where: { userId: financeUserId() },
        select: categorySelect,
        orderBy: [{ type: "asc" }, { active: "desc" }, { name: "asc" }],
      });
      return NextResponse.json({ categories }, { headers: financeHeaders });
    } catch (error) {
      return financeError(error, "load categories");
    }
  });
}

export async function POST(request: Request) {
  const denied = await requirePermission("finance.settings", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.settings", async () => {
    try {
      const data = categoryInput(await request.json());
      const category = await prisma.$transaction(
        (db) =>
          auditedCommand(
            db,
            {
              model: "financeCategory",
              category: "FINANCE",
              entityType: "category",
              label: "Expense category",
            },
            async () =>
              db.financeCategory.create({
                data: {
                  userId: financeUserId(),
                  name: data.name!,
                  normalizedName: data.normalizedName!,
                  type: data.type!,
                  active: data.active,
                },
                select: categorySelect,
              }),
          ),
        { isolationLevel: "Serializable" },
      );
      return NextResponse.json(
        { category },
        { status: 201, headers: financeHeaders },
      );
    } catch (error) {
      return financeError(error, "create the category");
    }
  });
}
