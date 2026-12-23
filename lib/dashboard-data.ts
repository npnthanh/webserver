/** Dữ liệu trang chủ dự án do server tính sẵn (POST /api/gateway/series). Dùng chung hai phía. */

export type DashBand = { id: string; label: string; amount: number; cost: number; color?: string };

export type DashParamDay = { min: number; max: number; sum: number; count: number; delta: number };
export type DashParam = {
  min: number | null;
  minAt: string | null;
  max: number | null;
  maxAt: string | null;
  avg: number | null;
  /** Tổng phần tăng trong kỳ (chỉ số cộng dồn). */
  delta: number | null;
  days: Record<string, DashParamDay>;
};

export type DashPointMonth = {
  /** Sản lượng (Điện: kWh; loại khác: theo chỉ số cộng dồn). null = không có dữ liệu. */
  amount: number | null;
  cost: number | null;
  bands: DashBand[];
  /** Ngày "YYYY-MM-DD" → [sản lượng, tiền]. */
  days: Record<string, [number, number]>;
  /** kWh để tính khí nhà kính (điện: bằng sản lượng trong kỳ, như trang Khí nhà kính). */
  ghgKwh: number;
  params: Record<string, DashParam>;
};

export type DashPeak = { kw: number; at: string } | null;

export type DashMonth = {
  points: Record<string, DashPointMonth>;
  /** Công suất đỉnh 30 phút của từng nhóm điểm đo trong yêu cầu (cùng thứ tự `peaks`). */
  peaks: DashPeak[];
};

export type DashPayload = {
  cur: DashMonth;
  prev: DashMonth;
  /** kWh từng điểm đo từ đầu năm tới hết tháng trước (chỉ khi yêu cầu). */
  yearKwh: Record<string, number> | null;
  /** Giờ lưu (UTC) kết thúc phần dữ liệu tháng trước được so sánh; null = cả tháng. */
  prevUntil: string | null;
};

export type DashQuery = {
  /** Thông số cần nhỏ nhất / lớn nhất / trung bình. */
  stats: string[];
  /** Thông số cần phần tăng trong kỳ. */
  deltas: string[];
  /** Các nhóm điểm đo cần công suất đỉnh. */
  peaks: string[][];
  compare: "same" | "full";
  year: boolean;
};

export const EMPTY_MONTH: DashMonth = { points: {}, peaks: [] };
export const EMPTY_PAYLOAD: DashPayload = { cur: EMPTY_MONTH, prev: EMPTY_MONTH, yearKwh: null, prevUntil: null };

const KEY_PATTERN = /^[^"\\\u0000-\u001f]{1,60}$/;

/** Làm sạch yêu cầu từ trình duyệt. */
export function normalizeDashQuery(raw: unknown): DashQuery {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const keys = (value: unknown) =>
    Array.from(
      new Set((Array.isArray(value) ? value : []).filter((item): item is string => typeof item === "string" && KEY_PATTERN.test(item))),
    ).slice(0, 24);
  return {
    stats: keys(source.stats),
    deltas: keys(source.deltas),
    peaks: (Array.isArray(source.peaks) ? source.peaks : [])
      .slice(0, 12)
      .map((group) => (Array.isArray(group) ? group.filter((id): id is string => typeof id === "string").slice(0, 300) : [])),
    compare: source.compare === "full" ? "full" : "same",
    year: source.year === true,
  };
}
