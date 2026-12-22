/** Kiểu dữ liệu và cách hiển thị của trang Tài nguyên máy chủ (dùng chung server / trình duyệt). */

export type ResourceDay = { day: string; diskTotal: number; diskUsed: number; dbBytes: number };

export type ServerResources = {
  measuredAt: string;
  /** null: không đo được ổ đĩa (VD hosting dùng chung). measured: đo ổ chứa database hay ổ chứa web. */
  disk: { total: number; used: number; free: number; measured: "database" | "web" } | null;
  memory: { total: number; used: number; swapTotal: number; swapUsed: number };
  cpu: { cores: number; load1: number; load5: number; load15: number };
  database: { bytes: number; tables: { name: string; label: string; bytes: number; rows: number | null }[] };
  history: ResourceDay[];
  growth: { diskPerDay: number | null; dbPerDay: number | null; daysUntilFull: number | null; historyDays: number };
  rawRetentionDays: number;
  uptimeSeconds: number;
};

export type ResourceLevel = "ok" | "watch" | "upgrade";

/** Ngưỡng theo tỷ lệ đã dùng: dưới 70% ổn, 70–85% nên theo dõi, từ 85% nên nâng cấp. */
export function levelOf(ratio: number): ResourceLevel {
  if (ratio >= 0.85) return "upgrade";
  if (ratio >= 0.7) return "watch";
  return "ok";
}

export const LEVEL_LABEL: Record<ResourceLevel, string> = {
  ok: "Ổn định",
  watch: "Nên theo dõi",
  upgrade: "Nên nâng cấp",
};

const number1 = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });
const number0 = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 0 });

/** 1.234 B → "1,2 KB"; dùng đơn vị 1024 như hệ điều hành. */
export function formatBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${(value >= 100 || unit === 0 ? number0 : number1).format(value)} ${units[unit]}`;
}

export function formatPercent(ratio: number) {
  return `${number0.format(Math.round(ratio * 100))}%`;
}

export function formatNumber(value: number, digits = 1) {
  return new Intl.NumberFormat("vi-VN", { maximumFractionDigits: digits }).format(value);
}
