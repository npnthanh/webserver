/**
 * Gộp các bản ghi của cùng một lần vượt ngưỡng thành một dòng trong nhật ký cảnh báo.
 *
 * Một lần vượt có thể nằm ở nhiều bản ghi: bản ghi của bộ đánh giá cảnh báo (alert_events), bản ghi theo từng bản tin
 * của đồng hồ có ngưỡng riêng (gateway_alarms), và dữ liệu của bản 3.0.4 trở về trước (mỗi giờ hoặc mỗi bản tin một dòng).
 * Cùng điểm đo + thông số + chiều vượt, cách nhau không quá `gapMinutes` phút thì là cùng một lần.
 *
 * Mô-đun thuần tính toán (không import gì) để kiểm tra được bằng node.
 */

export type ExceedDirection = "low" | "high";

export type ExceedRecord = {
  id: string;
  /** Điểm đo (hoặc serial khi đồng hồ chưa gắn điểm đo). */
  point: string;
  parameter: string;
  direction: ExceedDirection;
  /** "YYYY-MM-DD HH:MM:SS" (UTC, cách lưu thời gian của hệ thống). */
  start: string;
  end: string;
  /** Bản ghi theo giờ của bản cũ chỉ giữ lần đo cuối trong giờ: nối được với giờ trước tính từ đầu giờ. */
  joinFrom?: string;
  value: number;
  /** Ngưỡng bị vượt; hai nguồn cùng ngưỡng thì giá trị so sánh được với nhau. */
  threshold: number | null;
  /** true = bản ghi của bộ đánh giá cảnh báo (có mức độ, đơn vị, nội dung); false = bản ghi theo bản tin. */
  evaluated: boolean;
};

export type ExceedGroup<T extends ExceedRecord> = {
  /** Bản ghi đại diện: lấy mã, mức độ, đơn vị, nội dung. */
  main: T;
  records: T[];
  start: string;
  end: string;
  /** Giá trị vượt xa ngưỡng nhất trong lần vượt. */
  value: number;
};

const toMs = (stored: string) => Date.parse(`${stored.replace(" ", "T")}Z`);
/** So hai mốc giờ dạng chữ cùng định dạng (nhanh hơn localeCompare khi nhật ký dài). */
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Chiều vượt ngưỡng ghi trong nội dung cảnh báo: "(< Min 210 V)" hoặc "(> Max 240 V)". */
export function directionOfMessage(message: string): ExceedDirection {
  return message.includes("(< Min") ? "low" : "high";
}

/** Bản ghi theo giờ của bản cũ có mã kết thúc bằng YYYYMMDDHH (bản mới có đủ phút giây): trả về đầu giờ đó. */
export function hourlyRecordStart(id: string) {
  const match = /^THR-.+-(\d{4})(\d{2})(\d{2})(\d{2})$/.exec(id);
  return match ? `${match[1]}-${match[2]}-${match[3]} ${match[4]}:00:00` : undefined;
}

export function mergeExceedances<T extends ExceedRecord>(records: T[], gapMinutes: number): ExceedGroup<T>[] {
  const gapMs = Math.max(0, gapMinutes) * 60_000;
  const byKey = new Map<string, T[]>();
  for (const record of records) {
    const key = JSON.stringify([record.point, record.parameter, record.direction]);
    const list = byKey.get(key);
    if (list) list.push(record);
    else byKey.set(key, [record]);
  }

  const groups: ExceedGroup<T>[] = [];
  for (const list of byKey.values()) {
    const from = (record: T) => record.joinFrom ?? record.start;
    list.sort((a, b) => byText(from(a), from(b)) || byText(a.start, b.start));
    let open: { records: T[]; end: string } | null = null;
    const runs: { records: T[]; end: string }[] = [];
    for (const record of list) {
      if (open && toMs(from(record)) - toMs(open.end) <= gapMs) {
        open.records.push(record);
        if (record.end > open.end) open.end = record.end;
      } else {
        open = { records: [record], end: record.end };
        runs.push(open);
      }
    }
    for (const run of runs) groups.push(summarize(run.records, run.end));
  }
  return groups;
}

function summarize<T extends ExceedRecord>(records: T[], end: string): ExceedGroup<T> {
  const start = records.reduce((min, record) => (record.start < min ? record.start : min), records[0].start);
  const evaluated = records.filter((record) => record.evaluated);
  const main = [...(evaluated.length ? evaluated : records)].sort((a, b) => byText(a.start, b.start))[0];
  // Bản ghi theo bản tin chỉ góp giá trị khi cùng ngưỡng với bản ghi đại diện (khác ngưỡng thì có thể khác đơn vị).
  const comparable = records.filter((record) => record.evaluated === main.evaluated || record.threshold === main.threshold);
  const values = comparable.map((record) => record.value);
  return { main, records, start, end, value: main.direction === "low" ? Math.min(...values) : Math.max(...values) };
}

/** "35 phút", "2 giờ 5 phút", "3 ngày 4 giờ"; dưới một phút thì rỗng. */
export function durationText(start: string, end: string) {
  const minutes = Math.floor((toMs(end) - toMs(start)) / 60_000);
  if (!Number.isFinite(minutes) || minutes < 1) return "";
  if (minutes < 60) return `${minutes} phút`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} giờ ${minutes % 60} phút` : `${hours} giờ`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} ngày ${hours % 24} giờ` : `${days} ngày`;
}
