import type { NextRequest } from "next/server";
import { canReadProject, denied, unauthorized } from "@/lib/server-access";
import { loadServerSession } from "@/lib/server-auth";
import { DocxError } from "@/lib/server-docx";
import {
  getGhgTemplateInfo,
  loadReportProject,
  readGhgTemplate,
  renderGhgReport,
  sanitizeReportRows,
} from "@/lib/server-ghg-report";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };

/** Đã có mẫu Word chưa (nút Xuất báo cáo Word trên trang Khí nhà kính). */
export async function GET() {
  const session = await loadServerSession({ cached: true }).catch(() => null);
  if (!session) return unauthorized();
  try {
    return Response.json({ available: Boolean(await getGhgTemplateInfo()) }, { headers: noStore });
  } catch (error) {
    console.error("GHG template status failed", error);
    return Response.json({ available: false }, { headers: noStore });
  }
}

/** Điền số liệu trang Khí nhà kính vào mẫu Word, trả về tệp .docx. */
export async function POST(request: NextRequest) {
  const session = await loadServerSession({ cached: true }).catch(() => null);
  if (!session) return unauthorized();
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Dữ liệu gửi lên không hợp lệ." }, { status: 400 });
  }
  const projectId = typeof body.projectId === "string" ? body.projectId.trim() : "";
  if (!projectId || !canReadProject(session, projectId)) return denied();
  const year = Number(body.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return Response.json({ error: "Năm báo cáo không hợp lệ." }, { status: 400 });
  }
  try {
    const rows = sanitizeReportRows(body.rows);
    const [template, project] = await Promise.all([readGhgTemplate(), loadReportProject(projectId)]);
    if (!template) {
      return Response.json({ error: "Chưa có mẫu Word. Quản trị viên tải mẫu ở Thư viện báo cáo." }, { status: 404 });
    }
    if (!project) return Response.json({ error: "Không tìm thấy dự án." }, { status: 404 });
    const file = renderGhgReport(template.data, { year, company: project.company, address: project.address, rows });
    const fileName = `Bao cao kiem ke KNK ${year} - ${projectId}.docx`;
    return new Response(new Uint8Array(file), {
      headers: {
        ...noStore,
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${fileName.replace(/[^\w .-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      },
    });
  } catch (error) {
    if (error instanceof DocxError) return Response.json({ error: error.message }, { status: 400 });
    console.error("GHG report export failed", error);
    return Response.json({ error: "Không tạo được báo cáo Word." }, { status: 500 });
  }
}
