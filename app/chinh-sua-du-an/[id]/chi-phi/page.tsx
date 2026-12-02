import { notFound } from "next/navigation";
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
    <div className="mx-auto max-w-[1400px] p-4 sm:p-6 lg:p-8">
      <ProjectConfigHeader project={project} />
      <ProjectCostTemplateConfig projectId={id} utilities={resolveMeterTypes(project)} />
    </div>
  );
}
