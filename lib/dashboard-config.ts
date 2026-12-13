/**
 * Cấu hình trang chủ của từng dự án (project_settings.dashboardConfig), quản trị viên đặt ở
 * Sửa dự án → Cấu hình trang chủ. Chưa cấu hình thì dùng bố cục mặc định theo loại điểm đo của dự án.
 */
import type { ClientMeter } from "@/lib/client-meters";
import { isElectricMeterType } from "@/lib/report-config";

/** Mọi loại năng lượng (chỉ dùng cho dữ liệu cộng được giữa các loại: tiền, cảnh báo, thiết bị; hoặc biểu đồ chia dòng). */
/** Tiêu đề mặc định của biểu đồ tròn tiền điện chia theo khung giờ. */
export const DEFAULT_BAND_DONUT_TITLE = "Tiền điện theo khung giờ";

/**
 * Tiêu đề biểu đồ tròn theo cấu hình chi phí: biểu giá bậc thang (mọi phần có số liệu là bậc) thì tiêu đề mặc định
 * đổi thành "theo bậc lũy tiến". Quản trị viên đã tự đặt tiêu đề khác thì giữ nguyên.
 */
export function donutDisplayTitle(title: string, groupBy: string, slices: Array<{ id: string; value: number }>) {
  if (groupBy !== "band" || title.trim() !== DEFAULT_BAND_DONUT_TITLE) return title;
  const used = slices.filter((slice) => slice.value > 0 && slice.id !== "none");
  return used.length > 0 && used.every((slice) => slice.id.startsWith("tier-")) ? "Tiền điện theo bậc lũy tiến" : title;
}

export const ALL_UTILITIES = "*";

export const CALC_IDS = [
  "amount",
  "amount_peak",
  "amount_normal",
  "amount_off",
  "cost",
  "cost_peak",
  "cost_normal",
  "cost_off",
  "avg_price",
  "peak",
  "pf",
  "ghg",
  "alerts",
  "online",
] as const;
export type DashCalcId = (typeof CALC_IDS)[number];
export type DashAgg = "latest" | "avg" | "max" | "min" | "delta";
export type DashCombine = "auto" | "sum" | "avg" | "max" | "min";
export type DashSource =
  | { kind: "calc"; id: DashCalcId }
  | { kind: "raw"; key: string; agg: DashAgg; combine: DashCombine };

/** Dữ liệu đã qua hệ thống xử lý. */
export const CALC_METRICS: {
  id: DashCalcId;
  label: string;
  hint: string;
  /** Chỉ dùng cho điện. */
  electric?: boolean;
  /** Chọn được "Tất cả loại". */
  anyUtility?: boolean;
  /** Dùng được ở biểu đồ cột / ngang. */
  bar?: boolean;
  /** Chỉ biểu đồ ngang (không có số theo ngày). */
  rowsOnly?: boolean;
  /** Dùng được ở biểu đồ tròn. */
  donut?: boolean;
  trend: DashTrend;
}[] = [
  { id: "amount", label: "Sản lượng tiêu thụ", hint: "Điện năng (kWh), nước (m³)… trong tháng", bar: true, donut: true, trend: "down" },
  { id: "cost", label: "Tiền (chi phí)", hint: "Sản lượng × đơn giá ở Cấu hình chi phí", anyUtility: true, bar: true, donut: true, trend: "down" },
  { id: "amount_peak", label: "Điện năng giờ cao điểm", hint: "kWh dùng trong giờ cao điểm", electric: true, bar: true, rowsOnly: true, trend: "down" },
  { id: "amount_normal", label: "Điện năng giờ bình thường", hint: "kWh dùng trong giờ bình thường", electric: true, bar: true, rowsOnly: true, trend: "down" },
  { id: "amount_off", label: "Điện năng giờ thấp điểm", hint: "kWh dùng trong giờ thấp điểm", electric: true, bar: true, rowsOnly: true, trend: "none" },
  { id: "cost_peak", label: "Tiền điện giờ cao điểm", hint: "Tiền của phần điện giờ cao điểm", electric: true, bar: true, rowsOnly: true, trend: "down" },
  { id: "cost_normal", label: "Tiền điện giờ bình thường", hint: "Tiền của phần điện giờ bình thường", electric: true, bar: true, rowsOnly: true, trend: "down" },
  { id: "cost_off", label: "Tiền điện giờ thấp điểm", hint: "Tiền của phần điện giờ thấp điểm", electric: true, bar: true, rowsOnly: true, trend: "none" },
  { id: "avg_price", label: "Đơn giá bình quân", hint: "Tổng tiền ÷ tổng sản lượng", trend: "down" },
  { id: "peak", label: "Công suất đỉnh", hint: "Công suất trung bình 30 phút lớn nhất trong tháng (các điểm đo cộng cùng lúc)", electric: true, trend: "down" },
  { id: "pf", label: "Hệ số công suất", hint: "Trung bình tháng, tính từ điện năng tác dụng và phản kháng", electric: true, trend: "up" },
  { id: "ghg", label: "Phát thải khí nhà kính", hint: "Tổng tấn CO₂tđ của các nguồn phát thải đã cấu hình", anyUtility: true, trend: "down" },
  { id: "alerts", label: "Số cảnh báo trong tháng", hint: "Đếm trong nhật ký cảnh báo", anyUtility: true, trend: "down" },
  { id: "online", label: "Thiết bị đang hoạt động", hint: "Số điểm đo đang gửi dữ liệu", anyUtility: true, trend: "none" },
];
export const calcMeta = (id: DashCalcId) => CALC_METRICS.find((item) => item.id === id) ?? CALC_METRICS[0];

export const AGG_LABELS: Record<DashAgg, string> = {
  latest: "Giá trị hiện tại",
  avg: "Trung bình trong tháng",
  max: "Lớn nhất trong tháng",
  min: "Nhỏ nhất trong tháng",
  delta: "Phần tăng trong tháng (chỉ số cộng dồn)",
};
export const COMBINE_LABELS: Record<DashCombine, string> = {
  auto: "Tự động",
  sum: "Cộng lại",
  avg: "Trung bình",
  max: "Lấy điểm đo lớn nhất",
  min: "Lấy điểm đo nhỏ nhất",
};

/** Tăng là xấu ("down" = giảm mới tốt), tăng là tốt ("up"), hoặc không tô màu. */
export type DashTrend = "down" | "up" | "none";
/** Loại năng lượng + điểm đo. points = null: tất cả điểm đo của loại đó (kể cả điểm đo thêm sau này). */
export type DashPick = { utility: string; points: string[] | null };

export type DashCard = DashPick & {
  id: string;
  title: string;
  source: DashSource;
  compare: boolean;
  trend: DashTrend;
  /** Mức yêu cầu: hiện "Đạt" / "Không đạt". */
  target: { op: "gte" | "lte"; value: number } | null;
};
export type DashBar = DashPick & {
  visible: boolean;
  title: string;
  layout: "horizontal" | "column";
  rowBy: "utility" | "point";
  source: DashSource;
  compare: boolean;
};
export type DashDonut = DashPick & {
  visible: boolean;
  title: string;
  groupBy: "band" | "point" | "utility";
  source: DashSource;
  compare: boolean;
  avgPrice: boolean;
};
export type DashGhg = { visible: boolean; title: string; compare: boolean; year: boolean };
export type DashList = { visible: boolean; title: string; points: string[] | null };

export type DashboardConfig = {
  compareMode: "same" | "full";
  cards: DashCard[];
  bar: DashBar;
  donut: DashDonut;
  ghg: DashGhg;
  devices: DashList;
  alerts: DashList;
};
export const MAX_CARDS = 12;

export function newCardId() {
  return `card-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

export function dashCard(id: string, title: string, source: DashSource, utility: string, patch: Partial<DashCard> = {}): DashCard {
  const trend = source.kind === "calc" ? calcMeta(source.id).trend : "none";
  return { id, title, source, utility, points: null, compare: true, trend, target: null, ...patch };
}

/** Bố cục mặc định: dự án chỉ có điện theo mẫu "chỉ có điện", nhiều loại thì theo mẫu nhiều loại. */
export function defaultDashboardConfig(utilities: string[], meters: ClientMeter[]): DashboardConfig {
  const list = utilities.length ? utilities : ["Điện"];
  const electric = list.find((item) => isElectricMeterType(item));
  const calc = (id: DashCalcId): DashSource => ({ kind: "calc", id });
  const base = {
    compareMode: "same" as const,
    ghg: { visible: true, title: "Phát thải khí nhà kính", compare: true, year: true },
    devices: { visible: true, title: "Trạng thái thiết bị", points: null },
    alerts: { visible: true, title: "Nhật ký cảnh báo", points: null },
  };
  if (list.length === 1) {
    const only = list[0];
    const many = meters.filter((meter) => meter.utility === only).length > 1;
    const name = electric ? "Điện năng" : `${only} tiêu thụ`;
    return {
      ...base,
      cards: [
        dashCard("card-cost", electric ? "Tiền điện" : `Tiền ${only.toLowerCase()}`, calc("cost"), only),
        dashCard("card-amount", name, calc("amount"), only),
        ...(electric
          ? [
              dashCard("card-peak", "Công suất đỉnh", calc("peak"), only, { compare: false }),
              dashCard("card-pf", "Hệ số công suất", calc("pf"), only, { compare: false, target: { op: "gte", value: 0.9 } }),
            ]
          : []),
        dashCard("card-alerts", "Cảnh báo tháng này", calc("alerts"), ALL_UTILITIES),
      ],
      bar: {
        visible: true,
        title: "Tiêu thụ năng lượng so với tháng trước",
        layout: many ? "horizontal" : "column",
        rowBy: "point",
        source: calc("amount"),
        utility: only,
        points: null,
        compare: true,
      },
      donut: {
        visible: true,
        title: electric ? DEFAULT_BAND_DONUT_TITLE : `Tiền ${only.toLowerCase()} theo điểm đo`,
        groupBy: electric ? "band" : "point",
        source: calc("cost"),
        utility: only,
        points: null,
        compare: false,
        avgPrice: true,
      },
    };
  }
  // Điện luôn đứng đầu.
  const ordered = [...(electric ? [electric] : []), ...list.filter((item) => item !== electric)];
  return {
    ...base,
    cards: [
      dashCard("card-cost", "Tổng chi phí", calc("cost"), ALL_UTILITIES),
      ...ordered.slice(0, 5).map((utility, index) => dashCard(`card-u${index}`, utility, calc("amount"), utility)),
    ],
    bar: {
      visible: true,
      title: "Tiêu thụ năng lượng so với tháng trước",
      layout: "horizontal",
      rowBy: "utility",
      source: calc("amount"),
      utility: ALL_UTILITIES,
      points: null,
      compare: true,
    },
    donut: {
      visible: true,
      title: "Chi phí theo điểm đo",
      groupBy: "point",
      source: calc("cost"),
      utility: ALL_UTILITIES,
      points: null,
      compare: true,
      avgPrice: false,
    },
  };
}

/* ---------------- Đọc cấu hình đã lưu ---------------- */

type Raw = Record<string, unknown>;
const rec = (value: unknown): Raw => (value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : {});
const str = (value: unknown, fallback: string, max = 120) => (typeof value === "string" ? value.slice(0, max) : fallback);
const bool = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
const oneOf = <T extends string>(value: unknown, list: readonly T[], fallback: T): T =>
  list.includes(value as T) ? (value as T) : fallback;
const points = (value: unknown): string[] | null =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 500) : null;

function source(value: unknown, fallback: DashSource): DashSource {
  const raw = rec(value);
  if (raw.kind === "calc" && CALC_IDS.includes(raw.id as DashCalcId)) return { kind: "calc", id: raw.id as DashCalcId };
  if (raw.kind === "raw" && typeof raw.key === "string") {
    return {
      kind: "raw",
      key: raw.key.slice(0, 60),
      agg: oneOf(raw.agg, ["latest", "avg", "max", "min", "delta"] as const, "latest"),
      combine: oneOf(raw.combine, ["auto", "sum", "avg", "max", "min"] as const, "auto"),
    };
  }
  return fallback;
}

/** Cấu hình đã lưu, thiếu phần nào lấy phần đó của mặc định. Chưa lưu gì = null. */
export function readDashboardConfig(settings: unknown, fallback: DashboardConfig): DashboardConfig | null {
  const raw = rec(rec(settings).dashboardConfig);
  if (!Object.keys(raw).length) return null;
  const pick = (value: Raw, base: DashPick): DashPick => ({ utility: str(value.utility, base.utility), points: points(value.points) });
  const bar = rec(raw.bar);
  const donut = rec(raw.donut);
  const ghg = rec(raw.ghg);
  const list = (value: unknown, base: DashList): DashList => {
    const item = rec(value);
    return { visible: bool(item.visible, base.visible), title: str(item.title, base.title), points: points(item.points) };
  };
  const seen = new Set<string>();
  return {
    compareMode: oneOf(raw.compareMode, ["same", "full"] as const, "same"),
    cards: (Array.isArray(raw.cards) ? raw.cards : []).slice(0, MAX_CARDS).map((value, index) => {
      const item = rec(value);
      const target = rec(item.target);
      let id = str(item.id, "", 60) || `card-${index}`;
      while (seen.has(id)) id = `${id}x`;
      seen.add(id);
      const metric = source(item.source, { kind: "calc", id: "amount" });
      return {
        id,
        title: str(item.title, ""),
        source: metric,
        ...pick(item, { utility: fallback.bar.utility, points: null }),
        compare: bool(item.compare, true),
        trend: oneOf(item.trend, ["down", "up", "none"] as const, metric.kind === "calc" ? calcMeta(metric.id).trend : "none"),
        target:
          typeof target.value === "number" && Number.isFinite(target.value)
            ? { op: oneOf(target.op, ["gte", "lte"] as const, "gte"), value: target.value }
            : null,
      };
    }),
    bar: {
      visible: bool(bar.visible, true),
      title: str(bar.title, fallback.bar.title),
      layout: oneOf(bar.layout, ["horizontal", "column"] as const, fallback.bar.layout),
      rowBy: oneOf(bar.rowBy, ["utility", "point"] as const, fallback.bar.rowBy),
      source: source(bar.source, fallback.bar.source),
      ...pick(bar, fallback.bar),
      compare: bool(bar.compare, true),
    },
    donut: {
      visible: bool(donut.visible, true),
      title: str(donut.title, fallback.donut.title),
      groupBy: oneOf(donut.groupBy, ["band", "point", "utility"] as const, fallback.donut.groupBy),
      source: source(donut.source, fallback.donut.source),
      ...pick(donut, fallback.donut),
      compare: bool(donut.compare, false),
      avgPrice: bool(donut.avgPrice, true),
    },
    ghg: {
      visible: bool(ghg.visible, true),
      title: str(ghg.title, fallback.ghg.title),
      compare: bool(ghg.compare, true),
      year: bool(ghg.year, true),
    },
    devices: list(raw.devices, fallback.devices),
    alerts: list(raw.alerts, fallback.alerts),
  };
}
