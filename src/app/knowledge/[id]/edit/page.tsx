import { requirePagePermission } from "@/lib/accounts/page-access";
import { Suspense } from "react";
import ArticleEditor from "@/components/knowledge/ArticleEditor";
import { notFound } from "next/navigation";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requirePagePermission("knowledge.update");
  const { id } = await params;
  if (!/^[1-9]\d*$/.test(id) || Number(id) > 2147483647) notFound();
  return (
    <Suspense fallback={<p>Loading editor…</p>}>
      <ArticleEditor id={Number(id)} />
    </Suspense>
  );
}
