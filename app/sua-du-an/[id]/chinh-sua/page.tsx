import { AddProjectForm } from "@/components/AddProjectForm";
import { getProjectFromDb } from "@/lib/server-projects";
import { notFound } from "next/navigation";

export const metadata = { title: "Sửa thông tin dự án" };

export default async function EditProjectDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const project = await getProjectFromDb(id);
  if (!project) notFound();

  return <AddProjectForm initialProject={project} />;
}
