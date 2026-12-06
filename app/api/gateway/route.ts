import { recordReject } from "@/lib/gateway-rejects";
import { ingestGateway } from "@/lib/gateway-store";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * ACK cho gateway. Không gửi header "Connection: close" (khách hàng không muốn thấy từ này):
 * gateway biết hết ACK nhờ Content-Length, còn server.js tự đóng kết nối ngay sau khi gửi xong ACK.
 */
function ackResponse(payload: unknown, status = 200) {
  const body = `${JSON.stringify(payload)}\n`;
  return new Response(body, {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": String(Buffer.byteLength(body)),
      "Cache-Control": "no-store",
    },
  });
}

/** Bản tin thật khoảng 3 KB; lớn hơn mức này chắc chắn không phải gateway. */
const MAX_BODY_BYTES = 64 * 1024;

export async function POST(request: Request) {
  try {
    const declared = Number(request.headers.get("content-length") ?? 0);
    if (declared > MAX_BODY_BYTES) {
      await recordReject({ disposition: "too_large", reason: `Bản tin ${declared} byte, vượt ${MAX_BODY_BYTES} byte.`, rawText: "", headers: request.headers });
      return ackResponse({ error: "Bản tin quá lớn." }, 413);
    }
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
      await recordReject({ disposition: "too_large", reason: `Bản tin vượt ${MAX_BODY_BYTES} byte.`, rawText: raw, headers: request.headers });
      return ackResponse({ error: "Bản tin quá lớn." }, 413);
    }
    // Không in nguyên văn mọi bản tin ra log (đầy ổ đĩa, nhất là khi bị bắn bản tin rác). Bật tạm khi cần tra:
    // GATEWAY_LOG_RAW=1.
    if (process.env.GATEWAY_LOG_RAW === "1") console.log(`[gateway] ${new Date().toISOString()} ${raw}`);
    return ackResponse(await ingestGateway(raw, request.headers));
  } catch (error) {
    console.error("Gateway ingest error", error);
    return ackResponse({ error: "Không thể lưu bản tin gateway." }, 500);
  }
}
