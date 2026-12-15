import { notFound } from "next/navigation";
import { PAGE_CONTAINER } from "@/components/ui/PageHeader";
import { AddGhgSourceButton } from "@/components/AddGhgSourceButton";
import { GhgConfig } from "@/components/GhgConfig";
import { getProjectFromDb } from "@/lib/server-projects";
import { ProjectConfigHeader } from "@/components/ProjectConfigHeader";

export const metadata = { title: "Cấu hình khí nhà kính" };

export default async function ProjectGhgConfigPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const project = await getProjectFromDb(id);
  if (!project) notFound();
  return (
    <div className={PAGE_CONTAINER}>
      <ProjectConfigHeader project={project} actions={<AddGhgSourceButton />} />
      <GhgConfig projectId={id} />
    </div>
  );
}
