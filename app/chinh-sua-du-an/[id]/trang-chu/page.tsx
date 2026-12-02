import { notFound } from "next/navigation";
import { DashboardConfigEditor } from "@/components/dashboard-config/DashboardConfigEditor";
import { ProjectConfigHeader } from "@/components/ProjectConfigHeader";
import { getProjectFromDb } from "@/lib/server-projects";

export const metadata = { title: "Cấu hình trang chủ" };

export default async function ProjectDashboardConfigPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const project = await getProjectFromDb(id);
  if (!project) notFound();
  return (
    <div className="mx-auto max-w-[1720px] p-4 sm:p-6">
      <ProjectConfigHeader project={project} />
      <DashboardConfigEditor project={project} />
    </div>
  );
}
