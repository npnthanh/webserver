import { notFound } from "next/navigation";
import { ClientDashboard } from "@/components/client/ClientDashboard";
import { getProjectFromDb } from "@/lib/server-projects";
import { projectTitle } from "@/lib/server-titles";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return projectTitle((await params).id, "Trang chủ");
}

export default async function ProjectDashboardPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const project = await getProjectFromDb(id);

  if (!project) notFound();

  return <ClientDashboard project={project} />;
}
