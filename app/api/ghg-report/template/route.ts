import type { NextRequest } from "next/server";
import { denied } from "@/lib/server-access";
import { requirePermission } from "@/lib/server-auth";
import { DocxError } from "@/lib/server-docx";
import { deleteGhgTemplate, getGhgTemplateInfo, readGhgTemplate, saveGhgTemplate } from "@/lib/server-ghg-report";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const noStore = { "Cache-Control": "no-store" };

/** Thông tin mẫu Word; `?download=1` tải tệp mẫu đang dùng. */
export async function GET(request: NextRequest) {
  const gate = await requirePermission("libraries.view");
  if (!gate.ok) return denied();
  if (request.nextUrl.searchParams.get("download") === "1") {
    const file = await readGhgTemplate();
    if (!file) return Response.json({ error: "Chưa có mẫu Word." }, { status: 404, headers: noStore });
    return new Response(new Uint8Array(file.data), {
      headers: {
        ...noStore,
        "Content-Type": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "Content-Disposition": `attachment; filename="${file.fileName.replace(/[^\w .-]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
      },
    });
  }
  return Response.json({ template: await getGhgTemplateInfo() }, { headers: noStore });
}

/** Tải mẫu Word lên (thay mẫu cũ): { fileName, data: base64 }. */
export async function POST(request: NextRequest) {
  const gate = await requirePermission("libraries.update");
  if (!gate.ok || !gate.session) return denied("Không có quyền chỉnh sửa thư viện báo cáo.");
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const template = await saveGhgTemplate(
      typeof body.fileName === "string" ? body.fileName : "",
      typeof body.data === "string" ? body.data : "",
      gate.session.displayName || gate.session.username,
    );
    return Response.json({ template }, { headers: noStore });
  } catch (error) {
    if (error instanceof DocxError) return Response.json({ error: error.message }, { status: 400 });
    console.error("GHG template upload failed", error);
    return Response.json({ error: "Không lưu được mẫu Word." }, { status: 500 });
  }
}

export async function DELETE() {
  const gate = await requirePermission("libraries.delete");
  if (!gate.ok) return denied("Không có quyền xoá mẫu báo cáo.");
  await deleteGhgTemplate();
  return Response.json({ template: null }, { headers: noStore });
}
