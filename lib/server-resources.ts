import "server-only";
import { statfs, readFile } from "node:fs/promises";
import os from "node:os";
import type { RowDataPacket } from "mysql2";
import { emsDb, queryRows } from "@/lib/server-db";
import { RAW_RETENTION_DAYS } from "@/lib/server-gateway-rollup";
import { vietnamNow } from "@/lib/vietnam-time";
import type { ResourceDay, ServerResources } from "@/lib/resources";

/**
 * Cấu hình website → Tài nguyên máy chủ (chỉ Admin): ổ đĩa, database, RAM, CPU và mức tăng dung lượng mỗi ngày
 * để biết khi nào cần nâng cấp máy chủ. Mỗi ngày lưu một dòng vào server_resource_daily (bộ lập lịch chạy nền ghi,
 * kể cả khi không ai mở trang) để tính tốc độ tăng.
 */

let tableReady: Promise<void> | null = null;

function ensureTable() {
  tableReady ??= emsDb
    .query(
      `CREATE TABLE IF NOT EXISTS server_resource_daily (
         day DATE NOT NULL,
         disk_total BIGINT UNSIGNED NOT NULL,
         disk_used BIGINT UNSIGNED NOT NULL,
         db_bytes BIGINT UNSIGNED NOT NULL,
         updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
         PRIMARY KEY (day)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    )
    .then(() => undefined)
    .catch((error) => {
      tableReady = null;
      throw error;
    });
  return tableReady;
}

/** Database chạy cùng máy với web thì đo ổ chứa thư mục dữ liệu của database, không thì đo ổ chứa web. */
function dbIsLocal() {
  const host = (process.env.DB_HOST || process.env.MYSQL_HOST || "127.0.0.1").trim().toLowerCase();
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

async function measureDisk(): Promise<ServerResources["disk"]> {
  const candidates: { path: string; label: "database" | "web" }[] = [];
  if (dbIsLocal()) {
    const [row] = await queryRows<RowDataPacket>("SELECT @@datadir AS dir").catch(() => []);
    const dir = typeof row?.dir === "string" ? row.dir : "";
    if (dir) candidates.push({ path: dir, label: "database" });
  }
  candidates.push({ path: process.cwd(), label: "web" });
  for (const candidate of candidates) {
    try {
      const fs = await statfs(candidate.path);
      const total = Number(fs.blocks) * Number(fs.bsize);
      // Dung lượng còn ghi được (bavail): phần dành riêng cho root không tính.
      const free = Number(fs.bavail) * Number(fs.bsize);
      const used = Math.max(0, total - Number(fs.bfree) * Number(fs.bsize));
      if (total > 0) return { total, used, free, measured: candidate.label };
    } catch {
      // Không đọc được ổ này (VD hosting dùng chung): thử ổ tiếp theo.
    }
  }
  return null;
}

async function measureMemory(): Promise<ServerResources["memory"]> {
  try {
    const text = await readFile("/proc/meminfo", "utf8");
    const kb = (key: string) => {
      const match = text.match(new RegExp(`^${key}:\\s+(\\d+)\\s*kB`, "m"));
      return match ? Number(match[1]) * 1024 : null;
    };
    const total = kb("MemTotal");
    const available = kb("MemAvailable");
    if (total && available != null) {
      const swapTotal = kb("SwapTotal") ?? 0;
      const swapFree = kb("SwapFree") ?? 0;
      return {
        total,
        used: Math.max(0, total - available),
        swapTotal,
        swapUsed: Math.max(0, swapTotal - swapFree),
      };
    }
  } catch {
    // Không phải Linux: dùng số của Node.
  }
  const total = os.totalmem();
  return { total, used: Math.max(0, total - os.freemem()), swapTotal: 0, swapUsed: 0 };
}

/** Tên dễ hiểu cho các bảng lớn; bảng khác giữ tên gốc. */
const TABLE_LABELS: Record<string, string> = {
  gateway_samples: "Số liệu đo chi tiết",
  gateway_packets: "Gói tin gốc từ gateway",
  gateway_rollup_15m: "Số liệu tổng hợp 15 phút",
  gateway_packet_signatures: "Dấu chống gửi lặp gói tin",
  gateway_alarms: "Cảnh báo từ gateway",
  gateway_rejects: "Gói tin bị từ chối",
  gateway_logs: "Nhật ký gateway",
  gateway_stats_day: "Thống kê theo ngày",
  alert_events: "Nhật ký cảnh báo",
  site_assets: "Hình ảnh website",
  report_files: "Tệp báo cáo",
  meter_readings: "Chỉ số nhập tay",
  gateway_meter_latest: "Số liệu mới nhất từng đồng hồ",
  gateway_devices: "Danh sách gateway",
  meter_points: "Điểm đo",
  devices: "Đồng hồ",
  projects: "Dự án",
  project_settings: "Cấu hình dự án",
  accounts: "Tài khoản quản trị",
  customer_accounts: "Tài khoản khách hàng",
  auth_sessions: "Phiên đăng nhập",
  admin_notifications: "Thông báo quản trị",
  server_resource_daily: "Dung lượng máy chủ theo ngày",
};

async function measureDatabase(): Promise<ServerResources["database"]> {
  const rows = await queryRows<RowDataPacket>(
    `SELECT table_name AS name, COALESCE(data_length, 0) + COALESCE(index_length, 0) AS bytes, table_rows AS rowsCount
       FROM information_schema.TABLES
      WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'`,
  );
  const tables = rows
    .map((row) => ({
      name: String(row.name),
      label: TABLE_LABELS[String(row.name)] ?? String(row.name),
      bytes: Number(row.bytes) || 0,
      rows: row.rowsCount == null ? null : Number(row.rowsCount),
    }))
    .sort((a, b) => b.bytes - a.bytes);
  return { bytes: tables.reduce((sum, table) => sum + table.bytes, 0), tables };
}

let lastSnapshotAt = 0;

/** Ghi (hoặc cập nhật) dòng của hôm nay. Tối đa 30 phút một lần trong mỗi tiến trình. */
async function saveSnapshot(disk: ServerResources["disk"], dbBytes: number, force = false) {
  if (!force && Date.now() - lastSnapshotAt < 30 * 60_000) return;
  await ensureTable();
  await emsDb.execute(
    `INSERT INTO server_resource_daily (day, disk_total, disk_used, db_bytes) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE disk_total = VALUES(disk_total), disk_used = VALUES(disk_used), db_bytes = VALUES(db_bytes)`,
    [vietnamNow().date, Math.round(disk?.total ?? 0), Math.round(disk?.used ?? 0), Math.round(dbBytes)],
  );
  lastSnapshotAt = Date.now();
}

/** Bộ lập lịch chạy nền gọi mỗi phút; thực sự ghi tối đa 30 phút một lần. */
export async function recordResourceSnapshot() {
  if (Date.now() - lastSnapshotAt < 30 * 60_000) return;
  const [disk, database] = await Promise.all([measureDisk(), measureDatabase()]);
  await saveSnapshot(disk, database.bytes, true);
}

async function loadHistory(): Promise<ResourceDay[]> {
  await ensureTable();
  const rows = await queryRows<RowDataPacket>(
    `SELECT DATE_FORMAT(day, '%Y-%m-%d') AS day, disk_total AS diskTotal, disk_used AS diskUsed, db_bytes AS dbBytes
       FROM server_resource_daily ORDER BY day DESC LIMIT 31`,
  );
  return rows
    .map((row) => ({
      day: String(row.day),
      diskTotal: Number(row.diskTotal) || 0,
      diskUsed: Number(row.diskUsed) || 0,
      dbBytes: Number(row.dbBytes) || 0,
    }))
    .reverse();
}

/**
 * Mức tăng thường ngày = trung vị của mức tăng từng ngày trong tối đa 30 ngày gần nhất. Không lấy (cuối - đầu) / số
 * ngày: một lần cập nhật website hay dọn ổ đĩa làm dung lượng nhảy vài GB sẽ thành "mỗi ngày tăng vài trăm MB" và
 * báo sai ngày đầy ổ.
 */
function dailyGrowth(history: ResourceDay[], pick: (day: ResourceDay) => number) {
  const points = history.filter((day) => pick(day) > 0);
  const rates: number[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const days = (Date.parse(`${points[i].day}T00:00:00Z`) - Date.parse(`${points[i - 1].day}T00:00:00Z`)) / 86_400_000;
    // Máy chủ nghỉ vài ngày: chia đều cho số ngày trống.
    for (let d = 0; d < days; d += 1) rates.push((pick(points[i]) - pick(points[i - 1])) / days);
  }
  if (!rates.length) return null;
  rates.sort((a, b) => a - b);
  const mid = rates.length >> 1;
  return rates.length % 2 ? rates[mid] : (rates[mid - 1] + rates[mid]) / 2;
}

export async function getServerResources(): Promise<ServerResources> {
  const [disk, memory, database] = await Promise.all([measureDisk(), measureMemory(), measureDatabase()]);
  await saveSnapshot(disk, database.bytes).catch((error) => console.error("[resources] snapshot failed", error));
  const history = await loadHistory().catch(() => []);
  const dbGrowth = dailyGrowth(history, (day) => day.dbBytes);
  const diskMedian = dailyGrowth(history, (day) => day.diskUsed);
  // Ổ đĩa tăng ít nhất bằng database: ngày có dọn tệp không được làm dự báo lạc quan quá.
  const diskGrowth = diskMedian == null ? null : Math.max(diskMedian, dbGrowth ?? 0);
  const daysUntilFull = disk && diskGrowth && diskGrowth > 0 ? disk.free / diskGrowth : null;
  const [load1, load5, load15] = os.loadavg();
  return {
    measuredAt: new Date().toISOString(),
    disk,
    memory,
    cpu: { cores: os.cpus().length || 1, load1, load5, load15 },
    database,
    history,
    growth: { diskPerDay: diskGrowth, dbPerDay: dbGrowth, daysUntilFull, historyDays: history.length },
    rawRetentionDays: RAW_RETENTION_DAYS,
    uptimeSeconds: Math.round(os.uptime()),
  };
}
