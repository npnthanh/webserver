import { notFound } from "next/navigation";
import { PAGE_CONTAINER } from "@/components/ui/PageHeader";
import { AlertConfig } from "@/components/AlertConfig";
import { getProjectFromDb } from "@/lib/server-projects";
import { resolveMeterTypes } from "@/lib/projects";
import { ProjectConfigHeader } from "@/components/ProjectConfigHeader";

export const metadata = { title: "Cấu hình cảnh báo" };

export default async function ProjectAlertConfigPage({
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
      <AlertConfig projectId={id} initialUtilities={resolveMeterTypes(project)} />
    </div>
  );
}
