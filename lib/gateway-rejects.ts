import "server-only";
import type { RowDataPacket } from "mysql2";
import { ensureGatewaySettingsSchema } from "@/lib/gateway-mac";
import { emsDb, queryRows } from "@/lib/server-db";

/**
 * Vùng riêng cho bản tin gateway KHÔNG được lưu số liệu (sai CRC, sai / thiếu MAC, sai định dạng, trùng,
 * đồng hồ chưa khai báo…), tách khỏi gateway_packets (chỉ còn bản tin hợp lệ).
 * Giới hạn theo dung lượng (mặc định 512 MB, Admin đổi ở trang Gateway, 100–5120 MB (5 GB)): đầy thì xoá dần bản cũ nhất.
 * Bên ngoài bắn bản tin rác chỉ làm quay vòng vùng này, không làm đầy database.
 * Ghi chú: InnoDB không trả lại dung lượng file khi xoá dòng nhưng dùng lại chỗ trống, nên file đứng quanh mức giới hạn.
 */

export const REJECT_MIN_MB = 100;
export const REJECT_MAX_MB = 5120;
export const REJECT_DEFAULT_MB = 512;
/** Một bản tin thật khoảng 3 KB; phần dài hơn bị cắt khi lưu vào vùng lỗi. */
const MAX_RAW_CHARS = 4096;
/** Chi phí ước tính mỗi dòng ngoài nội dung (cột, chỉ mục). */
const ROW_OVERHEAD = 300;
const TRIM_EVERY_MS = 20_000;
const SETTING_KEY = "reject_max_mb";

let schemaReady: Promise<void> | null = null;
let lastTrimAt = 0;
let trimming: Promise<void> | null = null;
let capCache: { mb: number; at: number } | null = null;

function ensureSchema() {
  schemaReady ??= (async () => {
    await ensureGatewaySettingsSchema();
    await emsDb.query(
      `CREATE TABLE IF NOT EXISTS gateway_rejects (
        id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
        received_at DATETIME(3) NOT NULL,
        disposition VARCHAR(32) NOT NULL,
        reason VARCHAR(500) NOT NULL,
        gateway_id VARCHAR(64) NULL,
        meter_model VARCHAR(191) NULL,
        meter_id VARCHAR(191) NULL,
        packet_number VARCHAR(64) NULL,
        source_ip VARCHAR(64) NULL,
        raw_length INT UNSIGNED NOT NULL,
        raw_text TEXT NOT NULL,
        row_bytes INT UNSIGNED NOT NULL,
        PRIMARY KEY (id),
        KEY idx_gateway_rejects_received (received_at),
        KEY idx_gateway_rejects_size (disposition, row_bytes)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );
    // Bảng tạo từ bản cũ: thêm chỉ mục để cộng dung lượng / đếm theo lý do mà không phải đọc nội dung bản tin.
    // Chạy nền, không chờ: gateway vẫn nhận ACK ngay trong lúc tạo chỉ mục.
    const indexed = await queryRows<RowDataPacket>(
      `SELECT 1 AS ok FROM information_schema.statistics
        WHERE table_schema = DATABASE() AND table_name = 'gateway_rejects' AND index_name = 'idx_gateway_rejects_size' LIMIT 1`,
    );
    if (!indexed.length) {
      void emsDb
        .query("ALTER TABLE gateway_rejects ADD INDEX idx_gateway_rejects_size (disposition, row_bytes)")
        .catch((error) => console.error("[gateway-rejects] chưa thêm được chỉ mục", error));
    }
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

function clampMb(value: unknown) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return REJECT_DEFAULT_MB;
  return Math.min(REJECT_MAX_MB, Math.max(REJECT_MIN_MB, n));
}

export async function getRejectCapMb() {
  if (capCache && Date.now() - capCache.at < 30_000) return capCache.mb;
  await ensureSchema();
  const rows = await queryRows<RowDataPacket>("SELECT value FROM gateway_settings WHERE name = ? LIMIT 1", [SETTING_KEY]);
  const mb = rows[0]?.value == null ? REJECT_DEFAULT_MB : clampMb(rows[0].value);
  capCache = { mb, at: Date.now() };
  return mb;
}

export async function saveRejectCapMb(value: unknown) {
  await ensureSchema();
  const mb = clampMb(value);
  await emsDb.execute(
    "INSERT INTO gateway_settings (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)",
    [SETTING_KEY, String(mb)],
  );
  capCache = null;
  lastTrimAt = 0;
  await trimRejects();
  return mb;
}

/** IP gửi (thông tin tham khảo: header này giả được khi gửi thẳng HTTP). */
export function sourceIp(headers?: Headers | null) {
  const forwarded = headers?.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (forwarded || headers?.get("x-real-ip")?.trim() || "").slice(0, 64) || null;
}

export async function recordReject(input: {
  disposition: string;
  reason: string;
  gatewayId?: string | null;
  meterModel?: string | null;
  meterId?: string | null;
  packetNumber?: string | null;
  rawText: string;
  headers?: Headers | null;
}) {
  try {
    await ensureSchema();
    const raw = input.rawText.length > MAX_RAW_CHARS ? input.rawText.slice(0, MAX_RAW_CHARS) : input.rawText;
    const reason = input.reason.slice(0, 500);
    const cut = (value: string | null | undefined, max: number) => (value ? String(value).slice(0, max) : null);
    const rowBytes = Buffer.byteLength(raw, "utf8") + Buffer.byteLength(reason, "utf8") + ROW_OVERHEAD;
    await emsDb.execute(
      `INSERT INTO gateway_rejects (
        received_at, disposition, reason, gateway_id, meter_model, meter_id, packet_number, source_ip,
        raw_length, raw_text, row_bytes
      ) VALUES (UTC_TIMESTAMP(3), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        input.disposition.slice(0, 32),
        reason,
        cut(input.gatewayId, 64),
        cut(input.meterModel, 191),
        cut(input.meterId, 191),
        cut(input.packetNumber, 64),
        sourceIp(input.headers),
        input.rawText.length,
        raw,
        rowBytes,
      ],
    );
    if (Date.now() - lastTrimAt > TRIM_EVERY_MS) void trimRejects();
  } catch (error) {
    // Ghi vùng lỗi hỏng không được làm hỏng ACK cho gateway.
    console.error("[gateway-rejects] không ghi được bản tin lỗi", error);
  }
}

/** Đầy quá giới hạn thì xoá bản cũ nhất cho tới khi còn ~90% giới hạn. */
export function trimRejects() {
  if (trimming) return trimming;
  lastTrimAt = Date.now();
  trimming = (async () => {
    try {
      await ensureSchema();
      const capBytes = (await getRejectCapMb()) * 1024 * 1024;
      const [stat] = await queryRows<RowDataPacket>(
        "SELECT COALESCE(SUM(row_bytes), 0) AS total, COUNT(*) AS n FROM gateway_rejects",
      );
      const total = Number(stat?.total ?? 0);
      const count = Number(stat?.n ?? 0);
      if (total <= capBytes || count === 0) return;
      // Giữ các bản mới nhất có tổng ≤ 90% giới hạn: tìm id lớn nhất phải xoá theo tổng dồn từ bản mới nhất.
      const [cut] = await queryRows<RowDataPacket>(
        `SELECT id FROM (
           SELECT id, SUM(row_bytes) OVER (ORDER BY id DESC) AS acc FROM gateway_rejects
         ) ranked
         WHERE acc > ? ORDER BY id DESC LIMIT 1`,
        [Math.floor(capBytes * 0.9)],
      );
      const cutoff = Number(cut?.id ?? 0);
      while (cutoff > 0) {
        const [result] = await emsDb.query("DELETE FROM gateway_rejects WHERE id <= ? ORDER BY id ASC LIMIT 5000", [cutoff]);
        if (Number((result as { affectedRows?: number }).affectedRows ?? 0) === 0) break;
      }
    } catch (error) {
      console.error("[gateway-rejects] dọn vùng bản tin lỗi thất bại", error);
    } finally {
      trimming = null;
    }
  })();
  return trimming;
}

export async function clearRejects() {
  await ensureSchema();
  await emsDb.query("TRUNCATE TABLE gateway_rejects");
}

export type RejectView = {
  id: number;
  receivedAt: string;
  disposition: string;
  reason: string;
  gatewayId: string | null;
  meterId: string | null;
  sourceIp: string | null;
  rawLength: number;
  rawText: string;
};

export type RejectSummary = {
  usedBytes: number;
  capBytes: number;
  count: number;
  oldestAt: string | null;
  byDisposition: Record<string, number>;
  /** Trang bản tin lỗi đang xem (mới nhất trước). */
  latest: RejectView[];
  /** Số bản tin được phép xem qua phân trang (tối đa REJECT_VIEW_LIMIT bản mới nhất). */
  viewable: number;
  page: number;
  size: number;
};

/** Chỉ cho lật trang trong chừng này bản tin lỗi mới nhất (bảng có thể rất lớn). */
export const REJECT_VIEW_LIMIT = 10_000;

export async function getRejectSummary(options: { page?: number; size?: number } = {}): Promise<RejectSummary> {
  const size = Math.max(1, Math.min(100, Math.trunc(options.size ?? 20) || 20));
  await ensureSchema();
  const capBytes = (await getRejectCapMb()) * 1024 * 1024;
  // Hai truy vấn này chỉ đọc chỉ mục, không đọc nội dung bản tin (bảng có thể tới vài GB).
  const [groups, [first]] = await Promise.all([
    queryRows<RowDataPacket>(
      "SELECT disposition, COUNT(*) AS n, SUM(row_bytes) AS bytes FROM gateway_rejects GROUP BY disposition",
    ),
    queryRows<RowDataPacket>(
      "SELECT DATE_FORMAT(MIN(received_at), '%Y-%m-%dT%H:%i:%s.%fZ') AS oldest FROM gateway_rejects",
    ),
  ]);
  const count = groups.reduce((sum, row) => sum + Number(row.n), 0);
  const usedBytes = groups.reduce((sum, row) => sum + Number(row.bytes ?? 0), 0);
  const viewable = Math.min(count, REJECT_VIEW_LIMIT);
  // Kẹp trang theo số bản tin thực có để không trả về trang rỗng.
  const maxPage = Math.max(1, Math.ceil(viewable / size));
  const page = Math.max(1, Math.min(maxPage, Math.trunc(options.page ?? 1) || 1));
  const offset = (page - 1) * size;
  const latest = await queryRows<RowDataPacket>(
    `SELECT id, DATE_FORMAT(received_at, '%Y-%m-%dT%H:%i:%s.%fZ') AS at, disposition, reason, gateway_id,
            meter_id, source_ip, raw_length, raw_text
       FROM gateway_rejects ORDER BY id DESC LIMIT ${size} OFFSET ${offset}`,
  );
  const iso = (value: unknown) => (value ? String(value).replace(/(\.\d{3})\d*Z$/, "$1Z") : null);
  return {
    usedBytes,
    capBytes,
    count,
    oldestAt: iso(first?.oldest),
    byDisposition: Object.fromEntries(groups.map((row) => [String(row.disposition), Number(row.n)])),
    viewable,
    page,
    size,
    latest: latest.map((row) => ({
      id: Number(row.id),
      receivedAt: iso(row.at) ?? "",
      disposition: String(row.disposition),
      reason: String(row.reason),
      gatewayId: row.gateway_id == null ? null : String(row.gateway_id),
      meterId: row.meter_id == null ? null : String(row.meter_id),
      sourceIp: row.source_ip == null ? null : String(row.source_ip),
      rawLength: Number(row.raw_length),
      rawText: String(row.raw_text),
    })),
  };
}
