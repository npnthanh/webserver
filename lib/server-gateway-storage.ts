import "server-only";
import type { RowDataPacket } from "mysql2";
import { emsDb, queryRows } from "@/lib/server-db";

/**
 * Cách lưu các bảng lớn của gateway:
 * - `gateway_samples` (số đo thô): nén, chia bảng theo ngày, xếp theo đồng hồ rồi tới giờ. Vẽ biểu đồ một ngày của
 *   một đồng hồ chỉ đọc các trang nằm liền nhau; hết hạn lưu thì bỏ cả ngày một lần (xoá từng dòng không kịp khi có
 *   nhiều đồng hồ, và không trả lại chỗ cho ổ đĩa).
 * - `gateway_packets` (bản tin nguyên văn): nén, chia theo ngày.
 * - `gateway_rollup_15m` (tổng hợp 15 phút): nén.
 *
 * Bảng cũ được chuyển MỘT lần, chạy nền. Lúc chuyển, database khoá ghi bảng đó, nên bảng nhiều dòng chỉ chuyển khi đặt
 * GATEWAY_STORAGE_CONVERT=1 (làm lúc vắng). Chưa chuyển thì mọi thứ vẫn chạy như trước, dữ liệu cũ xoá dần theo lô.
 */

const AUTO_CONVERT_MAX_ROWS = 50_000;
/** Luôn có sẵn bảng con cho ngần ấy ngày tới. */
const DAYS_AHEAD = 3;
const DAY_MS = 86_400_000;

export type PartitionedTable = "gateway_samples" | "gateway_packets";

const partitioned = new Map<PartitionedTable, boolean>();

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const partitionName = (day: string) => `p${day.replace(/-/g, "")}`;
const nextDay = (day: string) => dayOf(Date.parse(`${day}T00:00:00Z`) + DAY_MS);
const partitionSql = (day: string) => `PARTITION ${partitionName(day)} VALUES LESS THAN ('${nextDay(day)}')`;

async function columnsOfIndex(table: string) {
  const rows = await queryRows<RowDataPacket>(
    `SELECT INDEX_NAME AS name, GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) AS cols
       FROM information_schema.STATISTICS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?
      GROUP BY INDEX_NAME`,
    [table],
  );
  return new Map(rows.map((row) => [String(row.name), String(row.cols)]));
}

/** Các bảng con theo ngày: `until` = mốc trên (không gồm), bảng hứng phần còn lại thì until = null. */
async function listPartitions(table: PartitionedTable) {
  const rows = await queryRows<RowDataPacket>(
    `SELECT PARTITION_NAME AS name, PARTITION_DESCRIPTION AS until
       FROM information_schema.PARTITIONS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND PARTITION_NAME IS NOT NULL
      ORDER BY PARTITION_ORDINAL_POSITION`,
    [table],
  );
  return rows.map((row) => {
    const until = String(row.until ?? "").replace(/'/g, "");
    return { name: String(row.name), until: /^\d{4}-\d{2}-\d{2}/.test(until) ? until.slice(0, 10) : null };
  });
}

/** Bảng đã chia theo ngày chưa (nhớ lại sau lần hỏi đầu). */
export async function isPartitioned(table: PartitionedTable) {
  const known = partitioned.get(table);
  if (known !== undefined) return known;
  const value = (await listPartitions(table)).length > 0;
  partitioned.set(table, value);
  return value;
}

/** Nén mức 4 KB nếu database cho ghi bảng nén; không thì để nguyên kiểu thường (vẫn chia theo ngày). */
async function rowFormat() {
  // MariaDB 10.6 trở lên có thể chặn ghi vào bảng nén (innodb_read_only_compressed): thử trên một bảng tạm trước.
  const probe = "gateway_storage_probe";
  const compressed = "ROW_FORMAT=COMPRESSED KEY_BLOCK_SIZE=4";
  try {
    await emsDb.query(`DROP TABLE IF EXISTS ${probe}`);
    await emsDb.query(`CREATE TABLE ${probe} (id INT NOT NULL PRIMARY KEY, v LONGTEXT NOT NULL) ENGINE=InnoDB ${compressed}`);
    await emsDb.query(`INSERT INTO ${probe} (id, v) VALUES (1, 'x')`);
    await emsDb.query(`UPDATE ${probe} SET v = 'y' WHERE id = 1`);
    const rows = await queryRows<RowDataPacket>(
      "SELECT ROW_FORMAT AS fmt FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?",
      [probe],
    );
    return String(rows[0]?.fmt).toLowerCase() === "compressed" ? compressed : "ROW_FORMAT=DYNAMIC";
  } catch (error) {
    console.warn("[storage] database không ghi được bảng nén, dùng bảng thường:", error instanceof Error ? error.message : error);
    return "ROW_FORMAT=DYNAMIC";
  } finally {
    await emsDb.query(`DROP TABLE IF EXISTS ${probe}`).catch(() => undefined);
  }
}

async function tableInfo(table: string) {
  const rows = await queryRows<RowDataPacket>(
    `SELECT TABLE_ROWS AS n, ROW_FORMAT AS fmt FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
    [table],
  );
  return rows[0] ? { rows: Number(rows[0].n) || 0, format: String(rows[0].fmt ?? "").toLowerCase() } : null;
}

function daysBetween(from: string, to: string) {
  const days: string[] = [];
  for (let day = from; day <= to; day = nextDay(day)) days.push(day);
  return days;
}

async function partitionClause(table: PartitionedTable, keepDays: number) {
  const today = dayOf(Date.now());
  const oldestKept = dayOf(Date.now() - keepDays * DAY_MS);
  const rows = await queryRows<RowDataPacket>(`SELECT LEFT(CAST(MIN(received_at) AS CHAR), 10) AS day FROM ${table}`);
  const first = String(rows[0]?.day ?? "");
  // Dữ liệu quá hạn lưu nằm chung bảng con đầu tiên và được bỏ cùng lúc với nó.
  const from = /^\d{4}-\d{2}-\d{2}$/.test(first) && first > oldestKept && first < today ? first : first && first <= oldestKept ? oldestKept : today;
  const days = daysBetween(from, dayOf(Date.now() + DAYS_AHEAD * DAY_MS));
  return `PARTITION BY RANGE COLUMNS(received_at) (${days.map(partitionSql).join(", ")}, PARTITION pmax VALUES LESS THAN (MAXVALUE))`;
}

async function convertSamples(format: string, keepDays: number) {
  const indexes = await columnsOfIndex("gateway_samples");
  const drops = [...indexes.keys()].filter((name) => name !== "PRIMARY").map((name) => `DROP INDEX \`${name}\``);
  await emsDb.query(
    `ALTER TABLE gateway_samples
       ${[
         ...drops,
         "DROP PRIMARY KEY",
         "ADD PRIMARY KEY (meter_id, received_at, packet_number, gateway_id)",
         "ADD KEY idx_gateway_sample_id (id)",
         // Quét khoảng mất kết nối chỉ cần mốc giờ: đọc chỉ mục nhỏ này thay vì cả bản tin.
         "ADD KEY idx_gateway_sample_meter_time (meter_id, received_at)",
         format.replace(" KEY_BLOCK_SIZE", ", KEY_BLOCK_SIZE"),
       ].join(",\n       ")}
     ${await partitionClause("gateway_samples", keepDays)}`,
  );
}

async function convertPackets(format: string, keepDays: number) {
  await emsDb.query(
    `ALTER TABLE gateway_packets
       DROP PRIMARY KEY, ADD PRIMARY KEY (id, received_at), ${format.replace(" KEY_BLOCK_SIZE", ", KEY_BLOCK_SIZE")}
     ${await partitionClause("gateway_packets", keepDays)}`,
  );
}

let converted = false;

/** Chuyển các bảng lớn sang dạng nén + chia theo ngày. Gọi từ bộ lập lịch nền; làm xong hoặc không cần thì thôi. */
export async function convertGatewayStorage(keep: { sampleDays: number; packetDays: number }) {
  if (converted) return;
  // Nhiều tiến trình cùng chạy: chỉ một tiến trình được chuyển.
  const connection = await emsDb.getConnection();
  try {
    const [lock] = await connection.query<RowDataPacket[]>("SELECT GET_LOCK(CONCAT(DATABASE(), ':gateway-storage'), 0) AS ok");
    if (Number(lock[0]?.ok) !== 1) return;
    const force = process.env.GATEWAY_STORAGE_CONVERT === "1";
    let format = "";
    const jobs = [
      { table: "gateway_samples", done: () => isPartitioned("gateway_samples"), run: () => convertSamples(format, keep.sampleDays) },
      { table: "gateway_packets", done: () => isPartitioned("gateway_packets"), run: () => convertPackets(format, keep.packetDays) },
      {
        table: "gateway_rollup_15m",
        done: async () => (await tableInfo("gateway_rollup_15m"))?.format === "compressed",
        run: () => emsDb.query(`ALTER TABLE gateway_rollup_15m ${format.replace(" KEY_BLOCK_SIZE", ", KEY_BLOCK_SIZE")}`),
      },
    ];
    for (const job of jobs) {
      const info = await tableInfo(job.table);
      if (!info || (await job.done())) continue;
      if (info.rows > AUTO_CONVERT_MAX_ROWS && !force) {
        console.warn(
          `[storage] ${job.table} có khoảng ${info.rows} dòng, chưa chuyển sang dạng nén theo ngày. Đặt GATEWAY_STORAGE_CONVERT=1 rồi khởi động lại vào lúc vắng để chuyển.`,
        );
        continue;
      }
      format ||= await rowFormat();
      if (job.table === "gateway_rollup_15m" && !format.includes("COMPRESSED")) continue;
      const started = Date.now();
      try {
        await job.run();
        if (job.table !== "gateway_rollup_15m") partitioned.set(job.table as PartitionedTable, true);
        console.log(`[storage] đã chuyển ${job.table} (${format}) sau ${Math.round((Date.now() - started) / 1000)} giây`);
      } catch (error) {
        console.error(`[storage] không chuyển được ${job.table}, giữ nguyên dạng cũ`, error);
      }
    }
    converted = true;
  } finally {
    await connection.query("SELECT RELEASE_LOCK(CONCAT(DATABASE(), ':gateway-storage'))").catch(() => undefined);
    connection.release();
  }
}

/** Tạo sẵn bảng con cho các ngày tới. */
export async function addUpcomingPartitions(table: PartitionedTable) {
  if (!(await isPartitioned(table))) return;
  const last = (await listPartitions(table)).reduce<string | null>((max, item) => (item.until && (!max || item.until > max) ? item.until : max), null);
  const lastDay = dayOf(Date.now() + DAYS_AHEAD * DAY_MS);
  const days = daysBetween(last ?? dayOf(Date.now()), lastDay);
  if (!days.length) return;
  await emsDb.query(
    `ALTER TABLE ${table} REORGANIZE PARTITION pmax INTO (${days.map(partitionSql).join(", ")}, PARTITION pmax VALUES LESS THAN (MAXVALUE))`,
  );
}

/**
 * Bỏ các ngày đã quá hạn lưu (cả ngày nằm trước `cutoffDay`).
 * `maxId`: chỉ bỏ ngày mà mọi dòng đã được tổng hợp (id ≤ maxId). Trả về số ngày đã bỏ.
 */
export async function dropExpiredPartitions(table: PartitionedTable, cutoffDay: string, maxId?: number) {
  let dropped = 0;
  for (const part of await listPartitions(table)) {
    if (!part.until || part.until > cutoffDay) break;
    if (maxId !== undefined) {
      const rows = await queryRows<RowDataPacket>(`SELECT MAX(id) AS id FROM ${table} PARTITION (${part.name})`);
      if ((Number(rows[0]?.id) || 0) > maxId) break;
    }
    await emsDb.query(`ALTER TABLE ${table} DROP PARTITION ${part.name}`);
    dropped += 1;
  }
  return dropped;
}
