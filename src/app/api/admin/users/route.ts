import { requireOwner } from "@/lib/require-owner";
import { administrationResponse } from "@/lib/accounts/admin-http";
import { administer, listAdministration } from "@/lib/accounts/roles";
import { smallJson } from "@/lib/accounts/security";

export async function GET(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return administrationResponse(() => listAdministration());
}

export async function POST(request: Request) {
  const denied = await requireOwner(request);
  if (denied) return denied;
  return administrationResponse(async (actor) =>
    administer(
      actor,
      await smallJson(request),
      process.env.NEXTAUTH_URL || request.url,
    ),
  );
}
