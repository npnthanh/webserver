import type { Metadata } from "next";
import { projectTitle } from "@/lib/server-titles";

/** Tiêu đề trình duyệt các trang con trong dự án: "<trang> – <tên dự án> | <tên website>". */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const { title } = await projectTitle(id);
  const absolute = (title as { absolute: string }).absolute;
  return { title: { absolute, template: `%s – ${absolute}` } };
}

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
