import "server-only";
import type { RowDataPacket } from "mysql2";
import { splitMac } from "@/lib/gateway-mac";
import { walkEpaed } from "@/lib/meter-continuity";
import { breathe, emsDb, queryRows } from "@/lib/server-db";
import {
  addUpcomingPartitions,
  convertGatewayStorage,
  dropExpiredPartitions,
  isPartitioned,
} from "@/lib/server-gateway-storage";

/**
 * Bảng tổng hợp 15 phút cho dữ liệu gateway (gateway_rollup_15m), để biểu đồ tháng/năm, điện năng theo ngày,
 * slot giờ, chi phí, báo cáo... không phải quét hàng trăm nghìn mẫu thô mỗi lần mở trang.
 *
 * - Cập nhật cộng dồn theo id mẫu (watermark): mỗi lượt chỉ xử lý mẫu mới; mẫu gửi bù vào khung giờ cũ
 *   cũng có id mới nên khung đó được tính lại.
 * - Lần đầu tự xử lý dần toàn bộ dữ liệu cũ. Khi chưa xong, `isRollupReady()` = false để các truy vấn
 *   dùng lại cách tính trên dữ liệu thô (không hụt số liệu).
 * - Mọi thời gian là "giờ tường" UTC như cột gateway_samples.received_at.
 */

export const ROLLUP_SECONDS = 900;
/** Mẻ nhỏ: phân tích số liệu một mẻ lớn làm kẹt tiến trình web. */
const BATCH_ROWS = 1000;
const WRITE_ROWS = 40;
const STATE_WATERMARK = "rollup_watermark";
const STATE_CAUGHT_UP = "rollup_caught_up";

/** Số ngày giữ mẫu thô (15 giây/mẫu). Dữ liệu cũ hơn chỉ còn ở bảng tổng hợp. */
export const RAW_RETENTION_DAYS = Math.max(3, Number(process.env.GATEWAY_RAW_RETENTION_DAYS) || 90);
/** Số ngày giữ bản tin nguyên văn (gateway_packets), chỉ để tra lỗi firmware. */
const PACKET_RETENTION_DAYS = Math.max(1, Number(process.env.GATEWAY_PACKET_RETENTION_DAYS) || 2);
/** Số ngày giữ log gateway. */
const LOG_RETENTION_DAYS = Math.max(7, Number(process.env.GATEWAY_LOG_RETENTION_DAYS) || 30);

let schemaReady: Promise<void> | null = null;
let readyCache: { value: boolean; at: number } = { value: false, at: 0 };
let lastRetentionAt = 0;
let retentionBacklog = false;

export function ensureRollupSchema() {
  schemaReady ??= (async () => {
    await emsDb.query(
      `CREATE TABLE IF NOT EXISTS gateway_rollup_15m (
        meter_id BIGINT UNSIGNED NOT NULL,
        bucket_start DATETIME NOT NULL,
        sample_count INT UNSIGNED NOT NULL,
        first_at DATETIME(3) NOT NULL,
        last_at DATETIME(3) NOT NULL,
        epaed_first DECIMAL(18,6) NULL,
        epaed_last DECIMAL(18,6) NULL,
        values_last LONGTEXT NULL,
        PRIMARY KEY (meter_id, bucket_start)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );
    await emsDb.query(
      `CREATE TABLE IF NOT EXISTS gateway_rollup_state (
        name VARCHAR(64) NOT NULL,
        value VARCHAR(64) NOT NULL,
        PRIMARY KEY (name)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );
    // Chỉ mục cho truy vấn theo đồng hồ + thời gian (chỉ mục cũ bắt đầu bằng meter_model nên không dùng được)
    // và cho việc dọn dữ liệu theo thời gian. InnoDB thêm chỉ mục trực tuyến, không chặn ghi.
    // Điện năng trong khung tính từ từng bản tin (bỏ bản tin nhiễu, nối tiếp khi chỉ số reset) — xem walkEpaed.
    await emsDb.query("ALTER TABLE gateway_rollup_15m ADD COLUMN epaed_gain DECIMAL(18,6) NULL").catch(() => undefined);
    await emsDb.query("ALTER TABLE gateway_rollup_15m ADD COLUMN epaed_reset_before DECIMAL(18,6) NULL").catch(() => undefined);
    await emsDb.query("ALTER TABLE gateway_rollup_15m ADD COLUMN epaed_reset_after DECIMAL(18,6) NULL").catch(() => undefined);
    // Bảng đã chia theo ngày có sẵn chỉ mục cần dùng (lib/server-gateway-storage.ts).
    if (!(await isPartitioned("gateway_samples"))) {
      await emsDb
        .query("ALTER TABLE gateway_samples ADD INDEX idx_gateway_sample_meter_time (meter_id, received_at)")
        .catch(() => undefined);
      await emsDb
        .query("ALTER TABLE gateway_samples ADD INDEX idx_gateway_sample_time (received_at)")
        .catch(() => undefined);
    }
    await emsDb
      .query("ALTER TABLE gateway_meter_latest ADD INDEX idx_gateway_latest_meter (meter_id)")
      .catch(() => undefined);
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

/* ---------------- tiện ích thời gian (giờ tường UTC) ---------------- */

const pad = (value: number, size = 2) => String(value).padStart(size, "0");

/** DATETIME từ mysql2 (Date theo giờ máy) hoặc chuỗi → "YYYY-MM-DD HH:MM:SS.mmm" đúng như lưu trong DB. */
function wallTime(value: unknown) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(
      value.getMinutes(),
    )}:${pad(value.getSeconds())}.${pad(value.getMilliseconds(), 3)}`;
  }
  const text = String(value ?? "").replace("T", " ").replace("Z", "");
  return text.length >= 19 ? text : "";
}

function bucketOf(wall: string) {
  const minute = Number(wall.slice(14, 16));
  return `${wall.slice(0, 14)}${pad(minute - (minute % 15))}:00`;
}

function wallToMs(wall: string) {
  return Date.parse(`${wall.slice(0, 19).replace(" ", "T")}Z`);
}

function msToWall(ms: number) {
  return new Date(ms).toISOString().slice(0, 19).replace("T", " ");
}

function parseValues(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  try {
    const parsed = JSON.parse(String(raw ?? "{}"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function positiveEpaed(values: Record<string, unknown>) {
  const value = Number(values.EPaed);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/* ---------------- trạng thái ---------------- */

async function readState(name: string) {
  const rows = await queryRows<RowDataPacket>("SELECT value FROM gateway_rollup_state WHERE name = ? LIMIT 1", [name]);
  return rows[0] ? String(rows[0].value) : null;
}

async function writeState(name: string, value: string) {
  await emsDb.execute(
    "INSERT INTO gateway_rollup_state (name, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value)",
    [name, value],
  );
}

/** Bảng tổng hợp đã theo kịp dữ liệu thô chưa (cache 60 giây). */
export async function isRollupReady() {
  if (Date.now() - readyCache.at < 60_000) return readyCache.value;
  try {
    await ensureRollupSchema();
    readyCache = { value: (await readState(STATE_CAUGHT_UP)) === "1", at: Date.now() };
  } catch {
    readyCache = { value: false, at: Date.now() };
  }
  return readyCache.value;
}

/* ---------------- cập nhật tổng hợp ---------------- */

type BucketAgg = {
  count: number;
  firstAt: string;
  lastAt: string;
  /** Chỉ số đầu / cuối khung (đã bỏ bản tin nhiễu). */
  epaedFirst: number | null;
  epaedLast: number | null;
  /** Điện năng trong khung (tổng phần tăng giữa các bản tin, chỉ số reset thì nối tiếp). */
  epaedGain: number | null;
  /** Lần reset cuối trong khung (kể cả reset ngay ở bản tin đầu khung so với khung trước). */
  resetBefore: number | null;
  resetAfter: number | null;
};

/** Ngữ cảnh đọc thêm trước / sau khoảng tính lại để quyết định bản tin nhiễu hay reset ở mép khoảng. */
const CONTEXT_MS = 3600_000;

type WalkSample = { wall: string; epaed: number | null };

/** Gom các bản tin (theo thời gian, kể cả phần ngữ cảnh) thành khung 15 phút trong [startBucket, endWall). */
function aggregateBuckets(samples: WalkSample[], startBucket: string, endWall: string) {
  const steps = walkEpaed(samples.map((row) => row.epaed));
  const buckets = new Map<string, BucketAgg>();
  samples.forEach(({ wall }, index) => {
    if (wall < startBucket || wall >= endWall) return;
    const key = bucketOf(wall);
    const step = steps[index];
    let agg = buckets.get(key);
    if (!agg) {
      agg = {
        count: 0,
        firstAt: wall,
        lastAt: wall,
        epaedFirst: null,
        epaedLast: null,
        epaedGain: null,
        resetBefore: null,
        resetAfter: null,
      };
      buckets.set(key, agg);
    }
    agg.count += 1;
    agg.lastAt = wall;
    if (step.kind === "accepted") {
      if (agg.epaedFirst == null) agg.epaedFirst = step.value;
      agg.epaedLast = step.value;
      // Phần tăng so với bản tin trước chỉ tính vào khung này khi bản tin trước cũng thuộc khung này
      // (phần nối giữa hai khung do phần ghép chuỗi chỉ số xử lý, để còn nhận ra khoảng mất dữ liệu).
      const sameBucket = step.previousIndex != null && bucketOf(samples[step.previousIndex].wall) === key;
      agg.epaedGain = (agg.epaedGain ?? 0) + (sameBucket ? step.gain : 0);
      if (step.reset) {
        agg.resetBefore = step.reset.before;
        agg.resetAfter = step.reset.after;
      }
    }
  });
  return buckets;
}

const aggColumns = (agg: BucketAgg) => [
  agg.count,
  agg.firstAt,
  agg.lastAt,
  agg.epaedFirst,
  agg.epaedLast,
  agg.epaedGain == null ? null : Number(agg.epaedGain.toFixed(6)),
  agg.resetBefore,
  agg.resetAfter,
];

type BucketWrite = { meterId: string; bucket: string; agg: BucketAgg; valuesLast: string };

async function writeBuckets(writes: BucketWrite[]) {
  // Khung cũ hơn hạn lưu: số đo thô đã bị bỏ, tính lại chỉ thấy vài bản tin gửi bù → không đè lên số đã tổng hợp.
  const floor = rawRetentionCutoffWall();
  for (const [list, keepExisting] of [
    [writes.filter((item) => item.bucket >= floor), false],
    [writes.filter((item) => item.bucket < floor), true],
  ] as const) {
    for (let i = 0; i < list.length; i += WRITE_ROWS) {
      const chunk = list.slice(i, i + WRITE_ROWS);
      await emsDb.query(
        `INSERT ${keepExisting ? "IGNORE " : ""}INTO gateway_rollup_15m
           (meter_id, bucket_start, sample_count, first_at, last_at, epaed_first, epaed_last, epaed_gain,
            epaed_reset_before, epaed_reset_after, values_last)
         VALUES ${chunk.map(() => "(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").join(",")}
         ${
           keepExisting
             ? ""
             : `ON DUPLICATE KEY UPDATE sample_count = VALUES(sample_count), first_at = VALUES(first_at),
           last_at = VALUES(last_at), epaed_first = VALUES(epaed_first), epaed_last = VALUES(epaed_last),
           epaed_gain = VALUES(epaed_gain), epaed_reset_before = VALUES(epaed_reset_before),
           epaed_reset_after = VALUES(epaed_reset_after), values_last = VALUES(values_last)`
         }`,
        chunk.flatMap((item) => [item.meterId, item.bucket, ...aggColumns(item.agg), item.valuesLast]),
      );
      await breathe();
    }
  }
}

/** Tính lại toàn bộ các khung 15 phút của một đồng hồ trong khoảng [startWall, endWall), đọc từ số đo thô. */
async function recomputeRange(meterId: string, startWall: string, endWall: string) {
  const startBucket = bucketOf(wallTime(startWall) || startWall);
  const rows = await queryRows<RowDataPacket>(
    `SELECT received_at, values_json
       FROM gateway_samples
      WHERE meter_id = ? AND received_at >= ? AND received_at < ?
      ORDER BY received_at ASC`,
    [meterId, msToWall(wallToMs(startBucket) - CONTEXT_MS), msToWall(wallToMs(endWall) + CONTEXT_MS)],
  );
  const samples: WalkSample[] = [];
  const valuesAt = new Map<string, string>();
  for (const row of rows) {
    const wall = wallTime(row.received_at);
    if (!wall) continue;
    const values = parseValues(row.values_json);
    samples.push({ wall, epaed: positiveEpaed(values) });
    valuesAt.set(wall, JSON.stringify(values));
  }
  await writeBuckets(
    [...aggregateBuckets(samples, startBucket, endWall)].map(([bucket, agg]) => ({
      meterId,
      bucket,
      agg,
      valuesLast: valuesAt.get(agg.lastAt) ?? "{}",
    })),
  );
}

/* ---------------- phần đuôi trong bộ nhớ ---------------- */

/**
 * Chỉ số điện năng của các bản tin gần nhất từng đồng hồ. Bản tin tới đúng thứ tự (gần như luôn vậy) thì tính lại khung
 * hiện tại từ đây, không phải đọc lại hơn 2 giờ bản tin của mọi đồng hồ mỗi phút. Bản tin gửi bù / đến muộn: đọc database.
 */
type MeterTail = {
  samples: WalkSample[];
  /** Từ mốc này trở đi, `samples` có đủ mọi bản tin đã tổng hợp. */
  coverFrom: string;
  /** Nội dung đã ghi của từng khung, để không ghi lại khung không đổi. */
  written: Map<string, string>;
};
/** Giữ đủ cho lần tính sau: lùi 1 giờ + ngữ cảnh 1 giờ + một khung 15 phút. */
const TAIL_MS = 2 * CONTEXT_MS + 30 * 60_000;
const tails = new Map<string, MeterTail>();
/** Mốc id mà `tails` đang khớp: tiến trình khác đã tổng hợp thêm thì phần đuôi ở đây thiếu, phải nạp lại. */
let tailsWatermark = -1;
let tailsGeneration = 0;

/** Gọi sau khi xoá / sửa số đo thô. */
export function resetRollupTails() {
  tails.clear();
  tailsGeneration += 1;
}

async function seedTail(meterId: string, lastWall: string, maxId: number) {
  const generation = tailsGeneration;
  const coverFrom = msToWall(wallToMs(lastWall) - TAIL_MS);
  const rows = await queryRows<RowDataPacket>(
    `SELECT received_at, values_json FROM gateway_samples
      WHERE meter_id = ? AND received_at >= ? AND id <= ? ORDER BY received_at ASC`,
    [meterId, coverFrom, maxId],
  );
  if (generation !== tailsGeneration) return;
  tails.set(meterId, {
    coverFrom,
    samples: rows.map((row) => ({ wall: wallTime(row.received_at), epaed: positiveEpaed(parseValues(row.values_json)) })),
    written: new Map(),
  });
}

type NewSample = { wall: string; epaed: number | null; json: string };

/** Tính từ phần đuôi trong bộ nhớ; trả về null khi bản tin mới không nối tiếp được (phải đọc database). */
function appendToTail(meterId: string, fresh: NewSample[]): BucketWrite[] | null {
  const tail = tails.get(meterId);
  const first = fresh[0].wall;
  const last = fresh[fresh.length - 1].wall;
  if (!tail?.samples.length || first <= tail.samples[tail.samples.length - 1].wall) return null;
  if (wallToMs(last) - wallToMs(first) > 24 * 3600_000) return null;
  // Lùi 1 giờ: bản tin mới có thể đổi kết luận nhiễu / reset của các bản tin ngay trước đó.
  const startBucket = bucketOf(msToWall(wallToMs(bucketOf(first)) - CONTEXT_MS));
  const contextFrom = msToWall(wallToMs(startBucket) - CONTEXT_MS);
  if (contextFrom < tail.coverFrom) return null;

  for (const { wall, epaed } of fresh) tail.samples.push({ wall, epaed });
  const endWall = msToWall(wallToMs(bucketOf(last)) + ROLLUP_SECONDS * 1000);
  const jsonAt = new Map(fresh.map((item) => [item.wall, item.json]));
  const writes: BucketWrite[] = [];
  const stale: BucketWrite[] = [];
  for (const [bucket, agg] of aggregateBuckets(tail.samples.filter((item) => item.wall >= contextFrom), startBucket, endWall)) {
    const content = aggColumns(agg).join("|");
    if (tail.written.get(bucket) === content) continue;
    const json = jsonAt.get(agg.lastAt);
    (json === undefined ? stale : writes).push({ meterId, bucket, agg, valuesLast: json ?? "" });
    tail.written.set(bucket, content);
  }
  const keepFrom = msToWall(wallToMs(last) - TAIL_MS);
  if (keepFrom > tail.coverFrom) {
    tail.coverFrom = keepFrom;
    tail.samples = tail.samples.filter((item) => item.wall >= keepFrom);
    for (const bucket of tail.written.keys()) if (bucket < keepFrom) tail.written.delete(bucket);
  }
  return [...writes, ...stale];
}

/** Khung cũ chỉ đổi kết luận nhiễu / reset (bản tin cuối không đổi): không ghi lại nội dung bản tin. */
async function updateBucketNumbers(items: BucketWrite[]) {
  for (const item of items) {
    await emsDb.execute(
      `UPDATE gateway_rollup_15m SET sample_count = ?, first_at = ?, last_at = ?, epaed_first = ?, epaed_last = ?,
              epaed_gain = ?, epaed_reset_before = ?, epaed_reset_after = ?
        WHERE meter_id = ? AND bucket_start = ?`,
      [...aggColumns(item.agg), item.meterId, item.bucket],
    );
  }
}

/** id lớn nhất mà mọi bản tin có id nhỏ hơn đều đã ghi xong (giao dịch đang dở có thể giữ id nhỏ hơn id mới nhất). */
export async function settledSampleId(waitMs = 3_000) {
  const rows = await queryRows<RowDataPacket>("SELECT MAX(id) AS id FROM gateway_samples");
  const id = Number(rows[0]?.id) || 0;
  if (id && waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
  return id;
}

/** Xử lý mẫu mới theo watermark trong giới hạn thời gian; trả về số mẫu đã xử lý. */
export async function processRollups(budgetMs = 20_000, maxId = Number.MAX_SAFE_INTEGER) {
  await ensureRollupSchema();
  const started = Date.now();
  let processed = 0;
  while (Date.now() - started < budgetMs) {
    const watermark = Number((await readState(STATE_WATERMARK)) ?? 0) || 0;
    if (watermark !== tailsWatermark) resetRollupTails();
    const rows = await queryRows<RowDataPacket>(
      `SELECT id, meter_id, received_at, values_json FROM gateway_samples
        WHERE id > ? AND id <= ? ORDER BY id ASC LIMIT ${BATCH_ROWS}`,
      [watermark, maxId],
    );
    if (!rows.length) {
      tailsWatermark = watermark;
      await writeState(STATE_CAUGHT_UP, "1");
      readyCache = { value: true, at: Date.now() };
      break;
    }

    const byMeter = new Map<string, NewSample[]>();
    for (const row of rows) {
      const wall = wallTime(row.received_at);
      if (!wall) continue;
      const meterId = String(row.meter_id);
      const list = byMeter.get(meterId) ?? [];
      const json = typeof row.values_json === "string" ? row.values_json : JSON.stringify(row.values_json ?? {});
      list.push({ wall, epaed: positiveEpaed(parseValues(json)), json });
      byMeter.set(meterId, list);
    }
    const lastId = Number(rows[rows.length - 1].id);
    let pending: BucketWrite[] = [];
    for (const [meterId, fresh] of byMeter) {
      fresh.sort((a, b) => (a.wall < b.wall ? -1 : a.wall > b.wall ? 1 : 0));
      const writes = appendToTail(meterId, fresh);
      if (writes) {
        pending.push(...writes.filter((item) => item.valuesLast));
        await updateBucketNumbers(writes.filter((item) => !item.valuesLast));
        if (pending.length >= WRITE_ROWS) {
          await writeBuckets(pending);
          pending = [];
        }
        continue;
      }
      // Các khung bị ảnh hưởng → gom thành các đoạn liên tiếp (≤ 1 ngày) để tính lại từ số đo thô.
      const buckets = [...new Set(fresh.map((item) => bucketOf(item.wall)))];
      let rangeStart = msToWall(wallToMs(buckets[0]) - CONTEXT_MS);
      let rangeEnd = buckets[0];
      for (const bucket of buckets.slice(1)) {
        if (wallToMs(bucket) - wallToMs(rangeEnd) <= 24 * 3600_000) {
          rangeEnd = bucket;
          continue;
        }
        await recomputeRange(meterId, rangeStart, msToWall(wallToMs(rangeEnd) + ROLLUP_SECONDS * 1000));
        rangeStart = bucket;
        rangeEnd = bucket;
      }
      await recomputeRange(meterId, rangeStart, msToWall(wallToMs(rangeEnd) + ROLLUP_SECONDS * 1000));
      const known = tails.get(meterId)?.samples.at(-1)?.wall ?? "";
      const newest = fresh[fresh.length - 1].wall;
      await seedTail(meterId, newest > known ? newest : known, lastId);
    }
    await writeBuckets(pending);

    await writeState(STATE_WATERMARK, String(lastId));
    tailsWatermark = lastId;
    processed += rows.length;
    if (rows.length < BATCH_ROWS) {
      await writeState(STATE_CAUGHT_UP, "1");
      readyCache = { value: true, at: Date.now() };
      break;
    }
  }
  if (Date.now() - started < budgetMs) await backfillGain(started + budgetMs).catch((error) => {
    console.error("[rollup] backfill điện năng trong khung thất bại", error);
  });
  return processed;
}

/**
 * Khung tổng hợp tạo trước khi có cột epaed_gain: tính lại từ mẫu thô (còn trong thời gian giữ mẫu thô),
 * khung cũ hơn (mẫu thô đã xoá) lấy chỉ số cuối − chỉ số đầu như trước.
 */
async function backfillGain(deadline: number) {
  const cutoff = rawRetentionCutoffWall();
  while (Date.now() < deadline) {
    const [result] = await emsDb.execute(
      `UPDATE gateway_rollup_15m SET epaed_gain = GREATEST(0, epaed_last - epaed_first)
        WHERE epaed_gain IS NULL AND epaed_first IS NOT NULL AND bucket_start < ? LIMIT 5000`,
      [cutoff],
    );
    if (Number((result as { affectedRows?: number }).affectedRows ?? 0) < 5000) break;
  }
  while (Date.now() < deadline) {
    const pending = await queryRows<RowDataPacket>(
      `SELECT meter_id, MIN(bucket_start) AS first_bucket FROM gateway_rollup_15m
        WHERE epaed_gain IS NULL AND epaed_first IS NOT NULL
        GROUP BY meter_id LIMIT 20`,
    );
    if (!pending.length) return;
    for (const row of pending) {
      if (Date.now() >= deadline) return;
      const meterId = String(row.meter_id);
      const start = wallTime(row.first_bucket).slice(0, 19);
      const end = msToWall(wallToMs(start) + 86_400_000);
      await recomputeRange(meterId, start, end);
      // Khung không còn mẫu thô: giữ cách tính cũ để không lặp lại mãi.
      await emsDb.execute(
        `UPDATE gateway_rollup_15m SET epaed_gain = GREATEST(0, epaed_last - epaed_first)
          WHERE meter_id = ? AND bucket_start >= ? AND bucket_start < ? AND epaed_gain IS NULL AND epaed_first IS NOT NULL`,
        [meterId, start, end],
      );
    }
  }
}

/* ---------------- dọn dữ liệu cũ ---------------- */

async function deleteInBatches(sql: string, params: unknown[], budgetEnd: number) {
  while (Date.now() < budgetEnd) {
    const [result] = await emsDb.execute(sql, params as never);
    if (Number((result as { affectedRows?: number }).affectedRows ?? 0) < 5000) return { unfinished: false };
  }
  return { unfinished: true };
}

const STATE_SIGNATURE_CURSOR = "signature_backfill_cursor";
const STATE_SIGNATURE_DONE = "signature_backfill_done";
let signatureBackfillDone = false;

/**
 * Lần đầu sau khi có bộ lọc "CRC + MAC trùng": lấy dấu CRC + MAC của các bản tin đã nhận trước đó
 * (nhật ký gateway_packets, giữ khoảng 30 ngày) để bắn lại dữ liệu cũ cũng bị chặn. Chạy dần theo con trỏ id.
 */
export async function backfillPacketSignatures(budgetMs = 5_000) {
  if (signatureBackfillDone) return;
  await ensureRollupSchema();
  if ((await readState(STATE_SIGNATURE_DONE)) === "1") {
    signatureBackfillDone = true;
    return;
  }
  await emsDb.query(
    `CREATE TABLE IF NOT EXISTS gateway_packet_signatures (
      crc VARCHAR(16) NOT NULL,
      mac VARCHAR(64) NOT NULL,
      gateway_id VARCHAR(191) NULL,
      seen_at DATETIME NOT NULL,
      PRIMARY KEY (crc, mac),
      KEY idx_gateway_packet_signatures_seen (seen_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  );
  const deadline = Date.now() + budgetMs;
  let cursor = Number((await readState(STATE_SIGNATURE_CURSOR)) ?? 0) || 0;
  while (Date.now() < deadline) {
    const rows = await queryRows<RowDataPacket>(
      `SELECT id, received_at, gateway_id, checksum, raw_text FROM gateway_packets WHERE id > ? ORDER BY id ASC LIMIT 1000`,
      [cursor],
    );
    if (!rows.length) {
      await writeState(STATE_SIGNATURE_DONE, "1");
      signatureBackfillDone = true;
      return;
    }
    const values: unknown[] = [];
    let count = 0;
    for (const row of rows) {
      const mac = splitMac(String(row.raw_text ?? ""))?.mac.replace(/^0x/i, "").trim().toLowerCase();
      const crc = String(row.checksum ?? "").replace(/^0x/i, "").trim().toUpperCase();
      const seen = wallTime(row.received_at);
      if (!mac || !crc || !seen) continue;
      values.push(crc.slice(0, 16), mac.slice(0, 64), String(row.gateway_id ?? ""), seen.slice(0, 19));
      count += 1;
    }
    if (count) {
      await emsDb.execute(
        `INSERT IGNORE INTO gateway_packet_signatures (crc, mac, gateway_id, seen_at) VALUES ${Array.from(
          { length: count },
          () => "(?, ?, ?, ?)",
        ).join(",")}`,
        values as never,
      );
    }
    cursor = Number(rows[rows.length - 1].id);
    await writeState(STATE_SIGNATURE_CURSOR, String(cursor));
  }
}

/** Chuyển bảng lớn sang dạng nén + chia theo ngày (một lần, xem lib/server-gateway-storage.ts). */
export async function prepareGatewayStorage() {
  await ensureRollupSchema();
  await convertGatewayStorage({ sampleDays: RAW_RETENTION_DAYS, packetDays: PACKET_RETENTION_DAYS });
}

/**
 * Xoá dữ liệu quá hạn lưu: số đo thô (đã tổng hợp), bản tin nguyên văn, log. Mỗi giờ một lần; còn sót thì lượt sau làm
 * tiếp ngay. Mỗi bảng có phần thời gian riêng để bảng này nhiều không làm bảng kia không bao giờ được dọn.
 */
export async function runRetention(budgetMs = 20_000) {
  if (!retentionBacklog && Date.now() - lastRetentionAt < 3600_000) return;
  lastRetentionAt = Date.now();
  retentionBacklog = false;
  const purge = async (sql: string, params: unknown[]) => {
    const deleted = await deleteInBatches(sql, params, Date.now() + budgetMs / 4);
    if (deleted.unfinished) retentionBacklog = true;
  };
  const cleanups: Array<[string, () => Promise<unknown>]> = [
    [
      "gateway_samples",
      async () => {
        await addUpcomingPartitions("gateway_samples");
        const rollupMark = Number((await readState(STATE_WATERMARK)) ?? 0) || 0;
        // Mẫu chưa cộng vào thống kê ngày (lib/server-gateway-stats.ts) thì chưa xoá.
        const watermark = Math.min(rollupMark, Number((await readState("stats_watermark")) ?? 0) || 0);
        if (watermark <= 0) return;
        const cutoff = rawRetentionCutoffWall();
        if (await isPartitioned("gateway_samples")) {
          await dropExpiredPartitions("gateway_samples", cutoff.slice(0, 10), watermark);
        } else {
          await purge("DELETE FROM gateway_samples WHERE received_at < ? AND id <= ? LIMIT 5000", [cutoff, watermark]);
        }
      },
    ],
    [
      "gateway_packets",
      async () => {
        await addUpcomingPartitions("gateway_packets");
        // received_at là chuỗi ISO UTC; so với đầu ngày nên cả hai cách xoá cho cùng kết quả.
        const cutoffDay = msToWall(Date.now() - PACKET_RETENTION_DAYS * 86_400_000).slice(0, 10);
        if (await isPartitioned("gateway_packets")) await dropExpiredPartitions("gateway_packets", cutoffDay);
        else await purge("DELETE FROM gateway_packets WHERE received_at < ? LIMIT 5000", [cutoffDay]);
      },
    ],
    [
      "gateway_logs",
      () =>
        purge("DELETE FROM gateway_logs WHERE received_at < ? LIMIT 5000", [
          new Date(Date.now() - LOG_RETENTION_DAYS * 86_400_000).toISOString(),
        ]),
    ],
    // Dấu CRC + MAC chống gửi lặp: giữ bằng thời gian giữ mẫu thô.
    [
      "gateway_packet_signatures",
      () => purge("DELETE FROM gateway_packet_signatures WHERE seen_at < ? LIMIT 5000", [rawRetentionCutoffWall()]),
    ],
  ];
  for (const [table, run] of cleanups) {
    await run().catch((error) => console.error(`[rollup] dọn ${table} thất bại`, error));
  }
}

/* ---------------- đọc tổng hợp ---------------- */

export type RollupBucket = {
  bucketStart: string;
  lastAt: string;
  count: number;
  epaedFirst: number | null;
  epaedLast: number | null;
  /** Điện năng trong khung (null = khung cũ chưa tính lại). */
  epaedGain: number | null;
  /** Lần chỉ số reset cuối trong khung. */
  reset: { before: number; after: number } | null;
  valuesLast: Record<string, unknown>;
};

/** Các khung 15 phút của một đồng hồ trong [startWall, endWall). */
export async function loadRollupBuckets(
  meterId: string,
  startWall: string,
  endWall: string,
  options?: { withValues?: boolean },
): Promise<RollupBucket[]> {
  await ensureRollupSchema();
  const rows = await queryRows<RowDataPacket>(
    `SELECT bucket_start, last_at, sample_count, epaed_first, epaed_last, epaed_gain, epaed_reset_before,
            epaed_reset_after${options?.withValues ? ", values_last" : ""}
       FROM gateway_rollup_15m
      WHERE meter_id = ? AND bucket_start >= ? AND bucket_start < ?
      ORDER BY bucket_start ASC`,
    [meterId, bucketOf(wallTime(startWall) || startWall), endWall],
  );
  return rows.map((row) => ({
    bucketStart: wallTime(row.bucket_start).slice(0, 19),
    lastAt: wallTime(row.last_at),
    count: Number(row.sample_count) || 0,
    epaedFirst: row.epaed_first == null ? null : Number(row.epaed_first),
    epaedLast: row.epaed_last == null ? null : Number(row.epaed_last),
    epaedGain: row.epaed_gain == null ? null : Number(row.epaed_gain),
    reset:
      row.epaed_reset_before == null || row.epaed_reset_after == null
        ? null
        : { before: Number(row.epaed_reset_before), after: Number(row.epaed_reset_after) },
    valuesLast: options?.withValues ? parseValues(row.values_last) : {},
  }));
}

/** Đầu khung 15 phút gần nhất trước `beforeWall` có chỉ số điện năng của đồng hồ (null = chưa từng có). */
export async function lastEpaedBucketBefore(meterId: string, beforeWall: string) {
  await ensureRollupSchema();
  const rows = await queryRows<RowDataPacket>(
    `SELECT bucket_start
       FROM gateway_rollup_15m
      WHERE meter_id = ? AND bucket_start < ? AND epaed_last IS NOT NULL
      ORDER BY bucket_start DESC
      LIMIT 1`,
    [meterId, beforeWall],
  );
  return rows[0] ? wallTime(rows[0].bucket_start).slice(0, 19) : null;
}

/**
 * Chỉ số EPaed của các bản tin MỚI chưa vào bảng tổng hợp (bảng chỉ được cập nhật mỗi phút một lần):
 * bản tin của đồng hồ nhận sau `afterWall` (mốc bản tin cuối đã tổng hợp) và trước `endWall`.
 */
export async function loadRawEpaedTail(meterId: string, afterWall: string, endWall: string) {
  // Chỉ các bản tin có id lớn hơn mốc đã tổng hợp (watermark): bảng tổng hợp đã có mọi bản tin id ≤ mốc.
  const watermark = Number((await readState(STATE_WATERMARK)) ?? 0) || 0;
  if (!watermark) return [];
  const rows = await queryRows<RowDataPacket>(
    `SELECT received_at,
            CAST(JSON_UNQUOTE(JSON_EXTRACT(values_json, '$.EPaed')) AS DECIMAL(18,6)) AS epaed
       FROM gateway_samples
      WHERE id > ? AND meter_id = ? AND received_at > ? AND received_at < ?
        AND JSON_EXTRACT(values_json, '$.EPaed') IS NOT NULL
      ORDER BY received_at ASC
      LIMIT 2000`,
    [watermark, meterId, afterWall, endWall],
  );
  const out: Array<{ wall: string; bucket: string; epaed: number }> = [];
  for (const row of rows) {
    const wall = wallTime(row.received_at);
    const epaed = Number(row.epaed);
    if (!wall || !Number.isFinite(epaed) || epaed <= 0) continue;
    out.push({ wall, bucket: bucketOf(wall), epaed });
  }
  return out;
}

/** Như loadRollupBuckets nhưng chỉ lấy vài thông số (database tự bóc, không tải cả bản tin về). */
export async function loadRollupParams(meterId: string, startWall: string, endWall: string, keys: string[]) {
  await ensureRollupSchema();
  const rows = await queryRows<RowDataPacket>(
    `SELECT DATE_FORMAT(bucket_start, '%Y-%m-%d %H:%i:%s') AS bucket_start,
            DATE_FORMAT(last_at, '%Y-%m-%d %H:%i:%s') AS last_at
            ${keys.map((_, index) => `, JSON_EXTRACT(values_last, ?) AS v${index}`).join("")}
       FROM gateway_rollup_15m
      WHERE meter_id = ? AND bucket_start >= ? AND bucket_start < ?
      ORDER BY bucket_start ASC`,
    [...keys.map((key) => `$."${key.replace(/["\\]/g, "")}"`), meterId, bucketOf(wallTime(startWall) || startWall), endWall],
  );
  return rows.map((row) => {
    const values: Record<string, number> = {};
    keys.forEach((key, index) => {
      const raw = row[`v${index}`];
      if (raw == null) return;
      const value = Number(String(raw).replace(/^"|"$/g, "").trim() || Number.NaN);
      if (Number.isFinite(value)) values[key] = value;
    });
    return { bucketStart: String(row.bucket_start), lastAt: String(row.last_at), values };
  });
}

/** Giờ tường UTC "YYYY-MM-DD HH:MM:SS" → ngày giờ Việt Nam { day, hour, minute }. */
export function vietnamParts(wall: string) {
  const ms = wallToMs(wall) + 7 * 3600_000;
  const iso = new Date(ms).toISOString();
  return { day: iso.slice(0, 10), hour: Number(iso.slice(11, 13)), minute: Number(iso.slice(14, 16)) };
}

/** Từ mốc này (0 giờ UTC) trở đi chắc chắn còn đủ số đo thô; trước đó chỉ chắc chắn có bảng tổng hợp. */
export function rawRetentionCutoffWall() {
  return `${msToWall(Date.now() - RAW_RETENTION_DAYS * 86_400_000).slice(0, 10)} 00:00:00`;
}

/**
 * Dọn mẫu thô bị lưu hai lần cho CÙNG một bản tin (cùng đồng hồ, cùng giờ đo sampled_unix) nhưng khác mốc giờ:
 * trước đây mẫu đồng bộ từ server upstream lấy giờ upstream nhận bản tin, trong khi mẫu gửi thẳng lấy giờ đo của
 * gateway, nên đồ thị có giá trị lặp lệch vài giây và chỉ số lùi. Giữ bản có mốc gần giờ đo nhất, xoá bản còn lại,
 * rồi tính lại bảng 15 phút của đoạn đó. Chạy một lượt cho dữ liệu cũ (theo con trỏ), sau đó chỉ quét 2 giờ gần nhất.
 */
const STATE_DEDUPE_CURSOR = "dedupe_cursor";
const DEDUPE_BACKFILL_DAYS = 30;
const DEDUPE_STEP_MS = 3 * 3600_000;
const DEDUPE_RECENT_MS = 2 * 3600_000;

async function dedupeWindow(startWall: string, endWall: string) {
  const rows = await queryRows<RowDataPacket>(
    `SELECT id, meter_id, sampled_unix, received_at
       FROM gateway_samples
      WHERE received_at >= ? AND received_at < ? AND sampled_unix > 1000000000`,
    [startWall, msToWall(wallToMs(endWall) + 10 * 60_000)],
  );
  const groups = new Map<string, Array<{ id: number; meterId: string; unix: number; wall: string }>>();
  for (const row of rows) {
    const wall = wallTime(row.received_at);
    if (!wall) continue;
    const item = { id: Number(row.id), meterId: String(row.meter_id), unix: Number(row.sampled_unix), wall };
    // Chỉ xét bản ghi lưu gần giờ đo (≤ 15 phút): gateway lệch / đứng đồng hồ (nhiều bản tin cùng TIM) không bị xoá nhầm.
    if (Math.abs(wallToMs(wall) - item.unix * 1000) > 15 * 60_000) continue;
    const key = `${item.meterId}:${item.unix}`;
    const list = groups.get(key);
    if (list) list.push(item);
    else groups.set(key, [item]);
  }
  const deleteIds: number[] = [];
  const touched = new Map<string, { min: string; max: string }>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const distance = (item: (typeof list)[number]) => Math.abs(wallToMs(item.wall) - item.unix * 1000);
    const keep = list.reduce((best, item) =>
      distance(item) < distance(best) || (distance(item) === distance(best) && item.id < best.id) ? item : best,
    );
    for (const item of list) {
      if (item.id === keep.id) continue;
      deleteIds.push(item.id);
      const range = touched.get(item.meterId) ?? { min: item.wall, max: item.wall };
      for (const wall of [item.wall, keep.wall]) {
        if (wall < range.min) range.min = wall;
        if (wall > range.max) range.max = wall;
      }
      touched.set(item.meterId, range);
    }
  }
  for (let i = 0; i < deleteIds.length; i += 500) {
    const chunk = deleteIds.slice(i, i + 500);
    await emsDb.execute(`DELETE FROM gateway_samples WHERE id IN (${chunk.map(() => "?").join(",")})`, chunk);
  }
  if (deleteIds.length) resetRollupTails();
  for (const [meterId, range] of touched) {
    await recomputeRange(meterId, range.min, msToWall(wallToMs(range.max) + ROLLUP_SECONDS * 1000));
  }
  return deleteIds.length;
}

export async function dedupeSampleCopies(budgetMs = 10_000) {
  await ensureRollupSchema();
  const started = Date.now();
  const recentStart = started - DEDUPE_RECENT_MS;
  let deleted = await dedupeWindow(msToWall(recentStart), msToWall(started + 60_000));
  let cursor = await readState(STATE_DEDUPE_CURSOR);
  if (cursor === "done") return deleted;
  if (!cursor) cursor = msToWall(started - DEDUPE_BACKFILL_DAYS * 86_400_000);
  while (Date.now() - started < budgetMs) {
    const startMs = wallToMs(cursor);
    if (!Number.isFinite(startMs) || startMs >= recentStart) {
      await writeState(STATE_DEDUPE_CURSOR, "done");
      break;
    }
    const endMs = Math.min(startMs + DEDUPE_STEP_MS, recentStart);
    deleted += await dedupeWindow(cursor, msToWall(endMs));
    cursor = msToWall(endMs);
    await writeState(STATE_DEDUPE_CURSOR, cursor);
  }
  if (deleted > 0) console.log(`[rollup] đã dọn ${deleted} mẫu lưu trùng (cùng giờ đo, khác mốc giờ)`);
  return deleted;
}
