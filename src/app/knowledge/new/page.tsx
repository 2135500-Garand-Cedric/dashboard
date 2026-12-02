import { requirePagePermission } from "@/lib/accounts/page-access";
import { Suspense } from "react";
import ArticleEditor from "@/components/knowledge/ArticleEditor";
export default async function Page() {
  await requirePagePermission("knowledge.create");
  return (
    <Suspense fallback={<p>Loading editor…</p>}>
      <ArticleEditor />
    </Suspense>
  );
}
