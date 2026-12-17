/**
 * Báo cáo kiểm kê khí nhà kính xuất ra Word: dữ liệu trang Khí nhà kính gửi lên máy chủ để điền vào mẫu .docx.
 * Dùng chung trình duyệt và máy chủ (không import gì phía máy chủ).
 */

/** Một nguồn phát thải trong báo cáo (bảng tóm tắt và Bảng 5). */
export type GhgReportRow = {
  name: string;
  scope: number;
  /** Đơn vị mức tiêu thụ (kWh, lít, tấn…). */
  unit: string;
  /** Nguồn có nhiều số liệu (VD soda và đá vôi): cột Mức tiêu thụ và Đơn vị ghi "./.". */
  multi: boolean;
  /** Mức tiêu thụ năm báo cáo. */
  consumption: number;
  /** Mức tiêu thụ năm trước; null = năm trước chưa có số liệu (ghi "-"). */
  prevConsumption: number | null;
  /** Tấn CO₂tđ năm báo cáo. */
  tons: number;
  /** Tấn CO₂tđ năm trước; null = chưa có số liệu. */
  prevTons: number | null;
};

export type GhgReportRequest = {
  projectId: string;
  year: number;
  rows: GhgReportRow[];
};

/** Giới hạn để máy chủ không phải xử lý dữ liệu bất thường. */
export const GHG_REPORT_LIMITS = { rows: 200, name: 300, unit: 40 } as const;

/** Mẫu Word tối đa 10 MB. */
export const GHG_TEMPLATE_MAX_BYTES = 10 * 1024 * 1024;

export type GhgTemplateInfo = { fileName: string; size: number; uploadedAt: string; uploadedBy: string } | null;

const groupFormatters = new Map<number, Intl.NumberFormat>();

/**
 * Số theo kiểu của mẫu báo cáo: dấu chấm ngăn hàng nghìn, dấu phẩy thập phân (30.343,32), làm tròn như Excel
 * (nửa đơn vị làm tròn ra xa số 0; bỏ sai số dấu phẩy động trước khi làm tròn).
 */
export function formatReportNumber(value: number, decimals = 2) {
  if (!Number.isFinite(value)) return "-";
  let formatter = groupFormatters.get(decimals);
  if (!formatter) {
    formatter = new Intl.NumberFormat("vi-VN", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: true,
    });
    groupFormatters.set(decimals, formatter);
  }
  const cleaned = Number(value.toPrecision(15));
  return formatter.format(Object.is(cleaned, -0) ? 0 : cleaned);
}

export function ghgReportTotals(rows: GhgReportRow[]) {
  const total = rows.reduce((sum, row) => sum + (Number.isFinite(row.tons) ? row.tons : 0), 0);
  const withPrev = rows.filter((row) => row.prevTons != null && Number.isFinite(row.prevTons));
  const prevTotal = withPrev.length ? withPrev.reduce((sum, row) => sum + (row.prevTons ?? 0), 0) : null;
  return { total, prevTotal };
}
