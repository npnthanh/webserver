import "server-only";
import type { RowDataPacket } from "mysql2";
import { breathe, emsDb, jsonField, queryRows } from "@/lib/server-db";
import { ensureRollupSchema } from "@/lib/server-gateway-rollup";

/**
 * Bảng thống kê ngày (gateway_stats_day): nhỏ nhất / lớn nhất (kèm thời điểm) / tổng / số mẫu của TỪNG thông số,
 * tính trên mọi mẫu thô (không phải mẫu 15 phút) nên "công suất lớn nhất tháng" không sót đỉnh ngắn.
 * Mỗi mẫu chỉ được cộng một lần theo id (watermark, có khoá dòng nên nhiều tiến trình chạy cùng lúc không cộng đôi).
 * Ngày tính theo giờ Việt Nam. Dung lượng: khoảng 7 KB / đồng hồ / ngày.
 */

const BATCH_ROWS = 500;
const STATE_WATERMARK = "stats_watermark";
const STATE_CAUGHT_UP = "stats_caught_up";

/** [nhỏ nhất, lúc, lớn nhất, lúc, tổng, số mẫu] — "lúc" là giây Unix. */
export type DayStat = [min: number, minAt: number, max: number, maxAt: number, sum: number, count: number];

let schemaReady: Promise<void> | null = null;
let readyCache = { value: false, at: 0 };

export function ensureStatsSchema() {
  schemaReady ??= (async () => {
    await ensureRollupSchema();
    await emsDb.query(
      `CREATE TABLE IF NOT EXISTS gateway_stats_day (
        meter_id BIGINT UNSIGNED NOT NULL,
        day CHAR(10) NOT NULL,
        stats LONGTEXT NOT NULL,
        PRIMARY KEY (meter_id, day)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );
    await emsDb.query(
      "INSERT IGNORE INTO gateway_rollup_state (name, value) VALUES ('stats_watermark', '0'), ('stats_caught_up', '0')",
    );
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

/** Bảng thống kê đã xử lý hết dữ liệu cũ chưa (cache 30 giây). */
export async function isStatsReady() {
  if (readyCache.value || Date.now() - readyCache.at < 30_000) return readyCache.value;
  try {
    await ensureStatsSchema();
    const rows = await queryRows<RowDataPacket>("SELECT value FROM gateway_rollup_state WHERE name = ?", [STATE_CAUGHT_UP]);
    readyCache = { value: String(rows[0]?.value) === "1", at: Date.now() };
  } catch {
    readyCache = { value: false, at: Date.now() };
  }
  return readyCache.value;
}

/** Xử lý một lô mẫu mới; trả về số mẫu. */
async function processBatch(maxId: number): Promise<number> {
  const connection = await emsDb.getConnection();
  try {
    await connection.beginTransaction();
    const [state] = await connection.execute<RowDataPacket[]>(
      "SELECT value FROM gateway_rollup_state WHERE name = ? FOR UPDATE",
      [STATE_WATERMARK],
    );
    const watermark = Number(state[0]?.value) || 0;
    const [rows] = await connection.query<RowDataPacket[]>(
      `SELECT id, meter_id, DATE_FORMAT(received_at, '%Y-%m-%dT%H:%i:%s') AS at, values_json
         FROM gateway_samples WHERE id > ? AND id <= ? ORDER BY id ASC LIMIT ${BATCH_ROWS}`,
      [watermark, maxId],
    );
    if (rows.length) {
      const groups = new Map<string, { meterId: string; day: string; stats: Record<string, DayStat> }>();
      for (const row of rows) {
        const ms = Date.parse(`${String(row.at)}Z`);
        if (!Number.isFinite(ms)) continue;
        const day = new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
        const meterId = String(row.meter_id);
        const key = `${meterId}|${day}`;
        const group = groups.get(key) ?? { meterId, day, stats: {} };
        groups.set(key, group);
        const unix = Math.floor(ms / 1000);
        for (const [name, raw] of Object.entries(jsonField<Record<string, unknown>>(row.values_json, {}))) {
          const value = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : Number.NaN;
          if (Number.isFinite(value)) addStat(group.stats, name, [value, unix, value, unix, value, 1]);
        }
      }
      // Đọc và ghi theo nhóm: mỗi phút có thể có hàng nghìn đồng hồ.
      const list = [...groups.values()];
      for (let i = 0; i < list.length; i += 25) {
        const chunk = list.slice(i, i + 25);
        const [existing] = await connection.query<RowDataPacket[]>(
          "SELECT meter_id, day, stats FROM gateway_stats_day WHERE meter_id IN (?) AND day IN (?)",
          [[...new Set(chunk.map((item) => item.meterId))], [...new Set(chunk.map((item) => item.day))]],
        );
        const before = new Map(existing.map((row) => [`${row.meter_id}|${row.day}`, row.stats]));
        const values = chunk.map(({ meterId, day, stats }) => {
          const merged = jsonField<Record<string, DayStat>>(before.get(`${meterId}|${day}`), {});
          for (const [name, stat] of Object.entries(stats)) addStat(merged, name, stat);
          return [meterId, day, JSON.stringify(merged)];
        });
        await connection.query(
          "INSERT INTO gateway_stats_day (meter_id, day, stats) VALUES ? ON DUPLICATE KEY UPDATE stats = VALUES(stats)",
          [values],
        );
      }
      await connection.execute("UPDATE gateway_rollup_state SET value = ? WHERE name = ?", [
        String(rows[rows.length - 1].id),
        STATE_WATERMARK,
      ]);
    }
    if (rows.length < BATCH_ROWS) {
      await connection.execute("UPDATE gateway_rollup_state SET value = '1' WHERE name = ?", [STATE_CAUGHT_UP]);
      readyCache = { value: true, at: Date.now() };
    }
    await connection.commit();
    return rows.length;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

function addStat(target: Record<string, DayStat>, name: string, next: DayStat) {
  const current = target[name];
  if (!current) {
    target[name] = next;
    return;
  }
  if (next[0] < current[0]) [current[0], current[1]] = [next[0], next[1]];
  if (next[2] > current[2]) [current[2], current[3]] = [next[2], next[3]];
  current[4] = Number((current[4] + next[4]).toFixed(6));
  current[5] += next[5];
}

/** Chạy nền mỗi phút; lần đầu xử lý dần dữ liệu cũ trong giới hạn thời gian. */
export async function processDayStats(budgetMs = 10_000, maxId = Number.MAX_SAFE_INTEGER) {
  await ensureStatsSchema();
  const started = Date.now();
  let total = 0;
  while (Date.now() - started < budgetMs) {
    const count = await processBatch(maxId);
    total += count;
    if (count < BATCH_ROWS) break;
    await breathe();
  }
  return total;
}

/** Thống kê từng ngày của một đồng hồ, chỉ các thông số cần dùng. */
export async function loadDayStats(meterId: string, fromDay: string, toDay: string, keys: string[]) {
  await ensureStatsSchema();
  const rows = await queryRows<RowDataPacket>(
    "SELECT day, stats FROM gateway_stats_day WHERE meter_id = ? AND day >= ? AND day <= ? ORDER BY day",
    [meterId, fromDay, toDay],
  );
  return rows.map((row) => {
    const all = jsonField<Record<string, DayStat>>(row.stats, {});
    const stats: Record<string, DayStat> = {};
    for (const key of keys) if (Array.isArray(all[key])) stats[key] = all[key];
    return { day: String(row.day), stats };
  });
}

export { addStat };
