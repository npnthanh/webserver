import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ClientShell } from "@/components/client/ClientShell";
import { getProjectFromDb } from "@/lib/server-projects";
import { projectTitle } from "@/lib/server-titles";

/** Tiêu đề trình duyệt các trang con trong dự án: "<trang> – <tên dự án> | <tên website>". */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const { title } = await projectTitle(id);
  const absolute = (title as { absolute: string }).absolute;
  return { title: { absolute, template: `%s – ${absolute}` } };
}

export default async function ProjectClientLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const project = await getProjectFromDb(id);

  if (!project) notFound();

  return <ClientShell project={project}>{children}</ClientShell>;
}
