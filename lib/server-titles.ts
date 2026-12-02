import "server-only";
import type { Metadata } from "next";
import { connection } from "next/server";
import { getProjectFromDb } from "@/lib/server-projects";
import { getSiteInfo } from "@/lib/server-site";

/**
 * Tiêu đề trình duyệt cho trang nằm CÙNG cấp với layout đặt mẫu tiêu đề (mẫu của layout chỉ áp cho trang con,
 * xem generateMetadata → title.template), nên phải ghi đủ.
 */
export async function siteTitle(page: string): Promise<Metadata> {
  await connection();
  const site = await getSiteInfo();
  return { title: { absolute: `${page} | ${site.title || site.name}` } };
}

/** "<trang> – <tên dự án> | <tên website>". */
export async function projectTitle(id: string, page?: string): Promise<Metadata> {
  await connection();
  const [project, site] = await Promise.all([getProjectFromDb(id).catch(() => undefined), getSiteInfo()]);
  const siteName = site.title || site.name;
  if (!project) return { title: { absolute: `Không tìm thấy dự án | ${siteName}` } };
  return { title: { absolute: page ? `${page} – ${project.name} | ${siteName}` : `${project.name} | ${siteName}` } };
}
