import { requirePagePermission } from "@/lib/accounts/page-access";
import TransactionEntry from "@/components/finance/TransactionEntry";
import { notFound } from "next/navigation";
export default async function TransactionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requirePagePermission("finance.read");
  const { id } = await params;
  if (!/^[1-9]\d*$/.test(id) || Number(id) > 2147483647) notFound();
  return <TransactionEntry id={id} />;
}
