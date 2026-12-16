import type { CSSProperties } from "react";

/**
 * Icon và màu của loại điểm đo (MT). Dùng chung client + server (không import gì phía client).
 * Màu chỉ chọn trong bảng có sẵn để giao diện luôn đồng bộ, mỗi màu có tông riêng cho nền sáng / tối.
 */

export const METER_TYPE_ICON_IDS = [
  "bolt",
  "drop",
  "thermo",
  "steam",
  "air",
  "gauge",
  "flame",
  "sun",
  "generic",
] as const;

export type MeterTypeIconId = (typeof METER_TYPE_ICON_IDS)[number];

export const METER_TYPE_ICON_LABELS: Record<MeterTypeIconId, string> = {
  bolt: "Điện",
  drop: "Nước",
  thermo: "Nhiệt",
  steam: "Hơi",
  air: "Khí / gió",
  gauge: "Áp suất",
  flame: "Gas / nhiên liệu",
  sun: "Năng lượng mặt trời",
  generic: "Chung",
};

export type MeterTypeColor = { id: string; label: string; light: string; dark: string };

export const METER_TYPE_COLORS: MeterTypeColor[] = [
  { id: "amber", label: "Vàng hổ phách", light: "#b45309", dark: "#fbbf24" },
  { id: "orange", label: "Cam", light: "#c2410c", dark: "#fb923c" },
  { id: "rose", label: "Đỏ hồng", light: "#be123c", dark: "#fb7185" },
  { id: "pink", label: "Hồng", light: "#be185d", dark: "#f472b6" },
  { id: "violet", label: "Tím", light: "#6d28d9", dark: "#a78bfa" },
  { id: "indigo", label: "Chàm", light: "#4338ca", dark: "#818cf8" },
  { id: "sky", label: "Xanh da trời", light: "#0369a1", dark: "#38bdf8" },
  { id: "teal", label: "Xanh mòng két", light: "#0f766e", dark: "#2dd4bf" },
  { id: "emerald", label: "Xanh lục", light: "#047857", dark: "#34d399" },
  { id: "slate", label: "Xám", light: "#475569", dark: "#94a3b8" },
];

const COLOR_BY_ID = new Map(METER_TYPE_COLORS.map((item) => [item.id, item]));

export function isMeterTypeIcon(value: unknown): value is MeterTypeIconId {
  return typeof value === "string" && (METER_TYPE_ICON_IDS as readonly string[]).includes(value);
}

export function isMeterTypeColor(value: unknown): value is string {
  return typeof value === "string" && COLOR_BY_ID.has(value);
}

function norm(name: string) {
  return name.trim().toLowerCase();
}

export function inferMeterTypeIcon(name: string): MeterTypeIconId {
  const value = norm(name);
  if (value.includes("điện") || value.includes("dien") || value.includes("thế")) return "bolt";
  if (value.includes("nước") || value.includes("nuoc")) return "drop";
  if (value.includes("nhiệt") || value.includes("nhiet")) return "thermo";
  if (value.includes("hơi") || value.includes("hoi")) return "steam";
  if (value.includes("áp suất") || value.includes("ap suat")) return "gauge";
  if (value.includes("gas") || value.includes("dầu") || value.includes("nhiên liệu")) return "flame";
  if (value.includes("mặt trời") || value.includes("solar")) return "sun";
  if (value.includes("khí") || value.includes("khi") || value.includes("gió") || value.includes("air")) return "air";
  return "generic";
}

/** Màu mặc định khi loại chưa được chọn màu (theo tên, giống icon). */
export function inferMeterTypeColor(name: string): string {
  const icon = inferMeterTypeIcon(name);
  const byIcon: Record<MeterTypeIconId, string> = {
    bolt: "amber",
    drop: "sky",
    thermo: "rose",
    steam: "orange",
    air: "teal",
    gauge: "indigo",
    flame: "orange",
    sun: "amber",
    generic: "slate",
  };
  return byIcon[icon];
}

export function meterTypeColor(id: string | null | undefined, name = ""): MeterTypeColor {
  return COLOR_BY_ID.get(id || "") ?? COLOR_BY_ID.get(inferMeterTypeColor(name))!;
}

/** Biến CSS cho class `.mt-tint` (globals.css): tô nền nhạt + chữ/icon theo màu loại, tự đổi tông ở chế độ tối. */
export function meterTypeTintStyle(id: string | null | undefined, name = "") {
  const color = meterTypeColor(id, name);
  // Nền / viền là màu chữ kèm độ trong suốt (hex 8 chữ số) để không phụ thuộc color-mix trên trình duyệt cũ.
  return {
    "--mt-light": color.light,
    "--mt-dark": color.dark,
    "--mt-bg-light": `${color.light}1c`,
    "--mt-bg-dark": `${color.dark}26`,
    "--mt-line-light": `${color.light}42`,
    "--mt-line-dark": `${color.dark}42`,
  } as CSSProperties;
}
