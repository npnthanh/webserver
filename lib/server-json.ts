import "server-only";
import { gzip } from "node:zlib";
import { promisify } from "node:util";

const gzipAsync = promisify(gzip);
/** Gói nhỏ: nén không lợi gì. */
const MIN_BYTES = 2048;

/** Trả JSON, nén gzip khi trình duyệt nhận được (Next không tự nén kết quả của route API). */
export async function compressedJson(request: { headers: Headers }, data: unknown): Promise<Response> {
  const body = Buffer.from(JSON.stringify(data) ?? "null", "utf8");
  if (body.length < MIN_BYTES || !/\bgzip\b/.test(request.headers.get("accept-encoding") ?? "")) {
    return new Response(body, { headers: { "Content-Type": "application/json", Vary: "Accept-Encoding" } });
  }
  return new Response(new Uint8Array(await gzipAsync(body, { level: 5 })), {
    headers: { "Content-Type": "application/json", "Content-Encoding": "gzip", Vary: "Accept-Encoding" },
  });
}
