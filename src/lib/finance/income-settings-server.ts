import { auditRecordChange } from "@/lib/audit/server";
import { prisma } from "@/lib/prisma";
import { financeUserId } from "./server";
import { FinanceValidationError } from "./validation";
import { incomeSourceSelect, deductionTypeSelect } from "./income-server";
import type { incomeConfigInput } from "./income";

export async function listIncomeConfig(source: boolean) {
  const where = { userId: financeUserId() },
    orderBy = [{ active: "desc" as const }, { name: "asc" as const }];
  return source
    ? {
        sourceTypes: await prisma.financialIncomeSourceType.findMany({
          where,
          orderBy,
          select: { id: true, name: true, active: true, legacyKind: true },
        }),
        sources: await prisma.financialIncomeSource.findMany({
          where,
          select: incomeSourceSelect,
          orderBy,
        }),
      }
    : {
        types: await prisma.financialDeductionType.findMany({
          where,
          select: deductionTypeSelect,
          orderBy,
        }),
      };
}
export async function getIncomeConfig(source: boolean, id: number) {
  const where = { id, userId: financeUserId() };
  const item = source
    ? await prisma.financialIncomeSource.findFirst({
        where,
        select: incomeSourceSelect,
      })
    : await prisma.financialDeductionType.findFirst({
        where,
        select: deductionTypeSelect,
      });
  if (!item) throw new FinanceValidationError("Income setting not found.", 404);
  return source ? { source: item } : { type: item };
}
export async function saveIncomeConfig(
  source: boolean,
  data: ReturnType<typeof incomeConfigInput>,
  id?: number,
) {
  return prisma.$transaction(
    async (db) => {
      if (source) {
        const current =
          id === undefined
            ? null
            : await db.financialIncomeSource.findFirst({
                where: { id, userId: financeUserId() },
              });
        if (id !== undefined && !current)
          throw new FinanceValidationError("Income source not found.", 404);
        const selectedType =
          data.typeId !== undefined || data.kind !== undefined
            ? await db.financialIncomeSourceType.findFirst({
                where: {
                  userId: financeUserId(),
                  ...(data.typeId !== undefined
                    ? { id: data.typeId }
                    : { legacyKind: data.kind }),
                },
              })
            : null;
        if (
          (data.typeId !== undefined ||
            data.kind !== undefined ||
            id === undefined) &&
          !selectedType
        )
          throw new FinanceValidationError(
            "Choose an income source type belonging to you.",
          );
        if (
          selectedType &&
          !selectedType.active &&
          current?.typeId !== selectedType.id
        )
          throw new FinanceValidationError(
            "Choose an active income source type.",
          );
        const sourceData = {
          name: data.name,
          normalizedName: data.normalizedName,
          active: data.active,
          ...(selectedType
            ? {
                typeId: selectedType.id,
                kind: selectedType.legacyKind ?? ("OTHER" as const),
              }
            : {}),
        };
        const saved =
          id === undefined
            ? await db.financialIncomeSource.create({
                data: {
                  userId: financeUserId(),
                  name: data.name!,
                  normalizedName: data.normalizedName!,
                  kind: selectedType?.legacyKind ?? "OTHER",
                  typeId: selectedType!.id,
                  active: data.active,
                },
                select: incomeSourceSelect,
              })
            : await db.financialIncomeSource.update({
                where: { id, userId: financeUserId() },
                data: sourceData,
                select: incomeSourceSelect,
              });
        await auditRecordChange(
          db,
          {
            category: "FINANCE",
            entityType: "income-source",
            entityId: saved.id,
            action: "income-source.saved",
            summary: "Income source saved",
            entityReference: `Source #${saved.id}`,
          },
          current,
          { ...saved, typeId: selectedType?.id ?? current?.typeId },
        );
        return { source: saved };
      }
      const previous =
        id === undefined
          ? null
          : await db.financialDeductionType.findFirst({
              where: { id, userId: financeUserId() },
            });
      const typeData = {
        name: data.name,
        normalizedName: data.normalizedName,
        active: data.active,
      };
      const saved =
        id === undefined
          ? await db.financialDeductionType.create({
              data: {
                userId: financeUserId(),
                name: data.name!,
                normalizedName: data.normalizedName!,
                active: data.active,
              },
              select: deductionTypeSelect,
            })
          : await db.financialDeductionType.update({
              where: { id, userId: financeUserId() },
              data: typeData,
              select: deductionTypeSelect,
            });
      await auditRecordChange(
        db,
        {
          category: "FINANCE",
          entityType: "deduction-type",
          entityId: saved.id,
          action: "deduction-type.saved",
          summary: "Deduction type saved",
          entityReference: `Deduction #${saved.id}`,
        },
        previous,
        saved,
      );
      return { type: saved };
    },
    { isolationLevel: "Serializable" },
  );
}
