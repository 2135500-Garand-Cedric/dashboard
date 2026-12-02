import { requirePagePermission } from "@/lib/accounts/page-access";
import ProtectedLayout from "@/components/ProtectedLayout";
import AuditLog from "@/components/audit/AuditLog";
export const metadata = { title: "Activity logs" };
export default async function Page() {
  await requirePagePermission("logs.read");
  return (
    <ProtectedLayout capability="logs.read">
      <AuditLog />
    </ProtectedLayout>
  );
}
