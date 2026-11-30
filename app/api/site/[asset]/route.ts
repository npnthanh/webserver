import type { NextRequest } from "next/server";
import { readSiteAsset } from "@/lib/server-site";
import { DEFAULT_FAVICON, SITE_ASSETS, type SiteAssetId } from "@/lib/site-settings";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Ảnh thương hiệu (logo, favicon, ảnh nền đăng nhập): công khai vì trang đăng nhập cần hiện. */
export async function GET(request: NextRequest, context: { params: Promise<{ asset: string }> }) {
  const { asset } = await context.params;
  const id = SITE_ASSETS.find((item) => item === asset) as SiteAssetId | undefined;
  if (!id) return new Response("Not found", { status: 404 });
  const version = request.nextUrl.searchParams.get("v");
  let file;
  try {
    file = await readSiteAsset(id, version);
  } catch (error) {
    console.error("Site asset error", error);
    return new Response("Error", { status: 500, headers: { "Cache-Control": "no-store" } });
  }
  if (!file) {
    if (id === "favicon") return new Response(null, { status: 307, headers: { Location: DEFAULT_FAVICON, "Cache-Control": "no-cache" } });
    return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  }
  const fresh = version === file.version;
  const etag = `"${file.version}"`;
  const headers = {
    "Content-Type": file.mime,
    "Cache-Control": fresh ? "public, max-age=31536000, immutable" : "no-cache",
    ETag: etag,
    "X-Content-Type-Options": "nosniff",
    // Mở thẳng tệp SVG cũng không chạy được mã trong đó.
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
  };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(new Uint8Array(file.data), { headers });
}
