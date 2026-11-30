import { formatAppNumber } from "@/lib/number-format";
import type { ReportRenderData } from "@/lib/report-render";
import type { ReportFieldDef, ReportHeaderFooterConfig, ReportTypeId } from "@/lib/report-config";
import { vietnamNow } from "@/lib/vietnam-time";

/** Giờ / ngày xuất báo cáo (giờ Việt Nam) cho các thông tin chèn. */
export function exportTimeTokens(): Record<string, string> {
  const now = vietnamNow();
  const pad = (value: number) => String(value).padStart(2, "0");
  return {
    exportDate: `${pad(now.day)}/${pad(now.month)}/${now.year}`,
    exportTime: `${pad(now.hour)}:${pad(now.minute)}`,
    day: pad(now.day),
    month: pad(now.month),
    year: String(now.year),
  };
}

export function headerFooterTokens(config: ReportHeaderFooterConfig): Record<string, string> {
  return {
    company: config.companyName,
    department: config.department,
    preparedBy: config.preparedByTitle,
    reviewedBy: config.reviewedByTitle,
    approvedBy: config.approvedByTitle,
    footerNote: config.footerNote,
  };
}

const SAMPLE_POINTS = ["(TBA1) Tủ tổng MSB", "(TBA2) Xưởng sản xuất", "(TBA3) Văn phòng", "(TBA4) Trạm khí nén"];

const UNIT_IN_LABEL = /\(([^()]+)\)\s*$/;

/** Số liệu minh hoạ theo tên / đơn vị của trường, chỉ để xem trước bố cục. */
function sampleValue(field: ReportFieldDef, row: number, utility: string, detail: boolean) {
  if (field.align !== "right") {
    const key = field.key.toLowerCase();
    if (key === "period" || key.includes("time") || key.includes("date")) return detail ? `0${row + 1}/11/2026` : "Tháng 11/2026";
    if (key === "utility") return utility;
    if (key === "point" || key === "target" || key === "meter") return SAMPLE_POINTS[row % SAMPLE_POINTS.length];
    return row === 0 ? "Nội dung mẫu" : "—";
  }
  const unit = UNIT_IN_LABEL.exec(field.label)?.[1] ?? "";
  const seed = (row + 1) * 137.31 + field.key.length * 61.7;
  if (/VN[ĐD]/i.test(unit)) return `${formatAppNumber(Math.round(seed * 18_330), { maxDecimals: 0 })} VNĐ`;
  if (unit === "%") return `${formatAppNumber(seed % 100, { maxDecimals: 1 })}%`;
  if (/CO/.test(unit)) return `${formatAppNumber(seed / 1000, { maxDecimals: 4 })} ${unit}`;
  if (!unit) return `${Math.round(seed) % 15} lần`;
  return `${formatAppNumber(seed * 3.2, { maxDecimals: 2 })} ${unit}`;
}

/** Dữ liệu minh hoạ cho màn hình thiết kế trong Thư viện báo cáo (chưa gắn với dự án nào). */
export function sampleReportData(input: {
  reportId: ReportTypeId;
  title: string;
  formCode: string;
  templateName: string;
  utility: string;
  headerFooter: ReportHeaderFooterConfig;
  fields: ReportFieldDef[];
  visibleKeys: string[];
}): ReportRenderData {
  const unit = input.utility === "Điện" ? "kWh" : "m³";
  const kpis =
    input.reportId === "ghg"
      ? [
          { label: "Tổng phát thải các nguồn", value: "128,450 tCO₂e" },
          { label: "Phạm vi 1 (Scope 1)", value: "24,120 tCO₂e" },
          { label: "Phạm vi 2 (Scope 2)", value: "98,310 tCO₂e" },
          { label: "Phạm vi 3 (Scope 3)", value: "6,020 tCO₂e" },
        ]
      : input.reportId === "alerts"
        ? [
            { label: "Tổng cảnh báo trong kỳ", value: "12 lần" },
            { label: "Mức độ Nghiêm trọng", value: "2 lần" },
            { label: "Mức độ Cảnh báo", value: "7 lần" },
            { label: "Mức độ Thông tin", value: "3 lần" },
          ]
        : [
            { label: "Tổng sản lượng tiêu thụ", value: `48 215,500 ${unit}` },
            { label: "Tổng chi phí năng lượng", value: "92 345 600 VNĐ" },
            { label: "Số điểm đo", value: "4 điểm đo" },
            { label: "Tổng cảnh báo ghi nhận", value: "12 sự kiện" },
          ];
  const visible = input.fields.filter((field) => input.visibleKeys.includes(field.key));
  const makeRows = (count: number, detail: boolean) =>
    Array.from({ length: count }, (_, row) =>
      Object.fromEntries(input.fields.map((field) => [field.key, { display: sampleValue(field, row, input.utility, detail) }])),
    );
  const tokens: Record<string, string> = {
    ...headerFooterTokens(input.headerFooter),
    ...exportTimeTokens(),
    project: "Nhà máy mẫu",
    reportTitle: input.title,
    formCode: input.formCode,
    templateName: input.templateName || "Mẫu báo cáo",
    period: "Tháng 11/2026",
    utility: input.utility,
    meters: SAMPLE_POINTS.join(", "),
    meterCount: String(SAMPLE_POINTS.length),
  };
  kpis.forEach((kpi, index) => {
    tokens[`kpi${index + 1}`] = kpi.value;
  });
  return {
    title: input.title,
    tokens,
    kpis,
    chartBars: SAMPLE_POINTS.map((label, index) => ({ label, value: [18250, 15480, 8920, 5565][index], unit })),
    summaryRows: makeRows(4, false),
    detailRows: makeRows(8, true),
    visibleFields: visible.length ? visible : input.fields,
    allowedFields: input.fields,
  };
}
