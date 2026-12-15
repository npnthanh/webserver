import { notFound } from "next/navigation";
import { PAGE_CONTAINER } from "@/components/ui/PageHeader";
import { ProjectConfigHeader } from "@/components/ProjectConfigHeader";
import { ReportConfigEditor } from "@/components/ReportConfigEditor";
import { getProjectFromDb } from "@/lib/server-projects";

export const metadata = { title: "Cấu hình báo cáo" };

export default async function ProjectReportConfigPage({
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
      <ReportConfigEditor projectId={id} />
    </div>
  );
}
