import { requirePagePermission } from "@/lib/accounts/page-access";
import ProjectList from "@/components/projects/ProjectList";
export default async function ProjectsPage() {
  await requirePagePermission("projects.read");
  return <ProjectList />;
}
