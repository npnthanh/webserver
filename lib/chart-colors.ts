/**
 * Màu dùng chung cho biểu đồ. Vàng, cam, đỏ, nâu lấy sắc trầm: tô mảng lớn (cột, vòng tròn) bằng màu tươi nhìn lâu bị chói.
 */
export const CHART_ORANGE = "#cc8246";
export const CHART_GOLD = "#d1af4b";
export const CHART_RED = "#c4505a";
export const CHART_DARK_RED = "#8f3a3a";
export const CHART_BROWN = "#8f4f1a";

/** Màu từng điểm đo (trang Biểu đồ và Chi phí). */
export const POINT_COLORS = ["#12a26c", "#2563eb", CHART_ORANGE, "#8b5cf6", "#0ea5b7", "#db2777", CHART_BROWN];

/** Màu mặc định của bản cũ còn lưu trong biểu giá các dự án → sắc trầm đang dùng. */
const RETIRED: Record<string, string> = { "#e67e22": CHART_ORANGE, "#ef4444": CHART_RED, "#eab308": CHART_GOLD };

export function currentColor(color: string) {
  return RETIRED[color.trim().toLowerCase()] ?? color;
}
