import { requirePagePermission } from "@/lib/accounts/page-access";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import ProjectWorkspace from "@/components/projects/ProjectWorkspace";
export default async function ProjectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requirePagePermission("projects.read");
  const { id } = await params;
  if (!/^[1-9]\d*$/.test(id) || Number(id) > 2147483647) notFound();
  return (
    <Suspense fallback={<p role="status">Loading project…</p>}>
      <ProjectWorkspace key={id} id={Number(id)} />
    </Suspense>
  );
}
