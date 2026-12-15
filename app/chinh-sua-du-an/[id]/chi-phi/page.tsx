import { notFound } from "next/navigation";
import { PAGE_CONTAINER } from "@/components/ui/PageHeader";
import { ProjectConfigHeader } from "@/components/ProjectConfigHeader";
import { ProjectCostTemplateConfig } from "@/components/ProjectCostTemplateConfig";
import { resolveMeterTypes } from "@/lib/projects";
import { getProjectFromDb } from "@/lib/server-projects";

export const metadata = { title: "Cấu hình chi phí" };

export default async function ProjectCostConfigPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const project = await getProjectFromDb(id);
  if (!project) notFound();
  return (
    <div className={PAGE_CONTAINER}>
      <ProjectConfigHeader project={project} />
      <ProjectCostTemplateConfig projectId={id} utilities={resolveMeterTypes(project)} />
    </div>
  );
}
