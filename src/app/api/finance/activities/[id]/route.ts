import { requirePermission } from "@/lib/accounts/access";
import { moduleRequest } from "@/lib/accounts/module-request";
import { NextResponse } from "next/server";
import { financeId } from "@/lib/finance/validation";
import { financeHeaders } from "@/lib/finance/server";
import { transactionError } from "@/lib/finance/transaction-server";
import {
  deleteActivity,
  saveActivityNotes,
} from "@/lib/finance/activity-server";
export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("finance.delete", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.delete", async () => {
    try {
      await deleteActivity(
        financeId((await context.params).id),
        request.headers.get("If-Match"),
      );
      return NextResponse.json({ success: true }, { headers: financeHeaders });
    } catch (error) {
      return transactionError(error, "delete financial activity");
    }
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const denied = await requirePermission("finance.update", request);
  if (denied) return denied;
  return moduleRequest(request, "finance.update", async () => {
    try {
      const raw = await request.text();
      if (raw.length > 12000)
        return NextResponse.json(
          { error: "Notes request is too large." },
          { status: 413, headers: financeHeaders },
        );
      return NextResponse.json(
        await saveActivityNotes(
          financeId((await context.params).id),
          JSON.parse(raw),
          request.headers.get("If-Match"),
        ),
        { headers: financeHeaders },
      );
    } catch (error) {
      return transactionError(error, "save financial activity notes");
    }
  });
}
