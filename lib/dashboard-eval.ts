/** Tính các con số hiển thị trên trang chủ dự án từ cấu hình + dữ liệu server đã tổng hợp. */
import { CHART_GOLD, CHART_ORANGE } from "@/lib/chart-colors";
import { isConnectivityEvent, type AlertEvent } from "@/lib/alert-events";
import type { ClientMeter } from "@/lib/client-meters";
import {
  ALL_UTILITIES,
  calcMeta,
  type DashBar,
  type DashCard,
  type DashCombine,
  type DashDonut,
  type DashPick,
  type DashSource,
  type DashboardConfig,
  type DashTrend,
} from "@/lib/dashboard-config";
import type { DashMonth, DashPayload, DashPointMonth, DashQuery } from "@/lib/dashboard-data";
import { declaredParamsForType, type CatalogDevice } from "@/lib/devices";
import type { ProjectGatewaySample } from "@/lib/gateway-series";
import { computeSourceTons, type GhgEmissionSource } from "@/lib/ghg-sources";
import { METER_PARAMETERS } from "@/lib/meter-parameters";
import { formatAppNumber } from "@/lib/number-format";
import { consumptionUnitWith, isElectricMeterType } from "@/lib/report-config";
import { vietnamFromStored } from "@/lib/vietnam-time";

export type PointStatus = "normal" | "warning" | "offline";
export type DashContext = {
  meters: ClientMeter[];
  devices: CatalogDevice[];
  payload: DashPayload;
  /** Các nhóm điểm đo đã xin công suất đỉnh (cùng thứ tự payload.*.peaks). */
  peakGroups: string[][];
  latest: Record<string, ProjectGatewaySample>;
  alerts: AlertEvent[];
  ghgSources: GhgEmissionSource[];
  status: Record<string, PointStatus>;
  year: number;
  month: number;
};
export type Which = "cur" | "prev";
export type Metric = { value: number | null; unit: string; money: boolean; at?: string; of?: number };

const COLORS: Record<string, string> = { Điện: "#257de0", Nước: CHART_ORANGE, Nhiệt: "#00b894", Hơi: CHART_GOLD, "Khí nén": "#8b5cf6" };
export const PALETTE = ["#257de0", CHART_ORANGE, "#00b894", CHART_GOLD, "#8b5cf6", "#db2777", "#0e7490", "#65a30d"];
export const BAND_COLORS: Record<string, string> = { peak: "#257de0", normal: CHART_ORANGE, off: "#00b894", none: "#94a3b8" };

export function utilityColor(utility: string, index = 0) {
  return COLORS[utility] ?? (isElectricMeterType(utility) ? COLORS["Điện"] : PALETTE[(index + 4) % PALETTE.length]);
}

/* ---------------- Điểm đo ---------------- */

/** Điểm đo được chọn (đã bỏ điểm đo không còn trong dự án / khác loại). */
export function pickMeters(meters: ClientMeter[], pick: DashPick): ClientMeter[] {
  return meters.filter(
    (meter) =>
      (pick.utility === ALL_UTILITIES || meter.utility === pick.utility) && (pick.points === null || pick.points.includes(meter.id)),
  );
}

/**
 * Khi cộng: bỏ điểm đo con nếu điểm đo cha (có gắn đồng hồ, cùng loại) cũng được chọn, vì số của cha đã gồm số của con.
 */
export function countedMeters(meters: ClientMeter[], selected: ClientMeter[]): ClientMeter[] {
  const byId = new Map(meters.map((meter) => [meter.id, meter]));
  const chosen = new Set(selected.map((meter) => meter.id));
  return selected.filter((meter) => {
    const seen = new Set<string>([meter.id]);
    let parent = meter.parentId ? byId.get(meter.parentId) : undefined;
    while (parent && !seen.has(parent.id)) {
      seen.add(parent.id);
      if (chosen.has(parent.id) && parent.utility === meter.utility && (parent.deviceId || parent.serialNumber)) return false;
      parent = parent.parentId ? byId.get(parent.parentId) : undefined;
    }
    return true;
  });
}

const peakKey = (ids: string[]) => [...ids].sort().join("|");

/** Dữ liệu cần xin server cho một cấu hình. */
export function dashboardQuery(config: DashboardConfig, meters: ClientMeter[]): { query: DashQuery; peakGroups: string[][] } {
  const stats = new Set<string>();
  const deltas = new Set<string>();
  const groups = new Map<string, string[]>();
  const visit = (source: DashSource, pick: DashPick) => {
    if (source.kind === "raw") {
      if (!source.key) return;
      if (source.agg === "delta") deltas.add(source.key);
      else stats.add(source.key);
      return;
    }
    if (source.id === "pf") {
      deltas.add("EPaed");
      deltas.add("EQred");
      stats.add("PFt");
    }
    if (source.id === "peak") {
      const ids = countedMeters(meters, pickMeters(meters, pick))
        .filter((meter) => isElectricMeterType(meter.utility))
        .map((meter) => meter.id);
      groups.set(peakKey(ids), ids);
    }
  };
  for (const card of config.cards) visit(card.source, card);
  if (config.bar.visible) visit(config.bar.source, config.bar);
  if (config.donut.visible) visit(config.donut.source, config.donut);
  const peakGroups = [...groups.values()].slice(0, 12);
  return {
    peakGroups,
    query: {
      stats: [...stats].slice(0, 24),
      deltas: [...deltas].slice(0, 24),
      peaks: peakGroups,
      compare: config.compareMode,
      year: config.ghg.visible && config.ghg.year,
    },
  };
}

/* ---------------- Thông số thô ---------------- */

export type RawParam = { key: string; label: string; unit: string };

/** Thông số gửi lên của một loại: danh mục PM (điện), Hàm nhận dữ liệu của đồng hồ, và các khoá có trong bản tin mới nhất. */
export function rawParams(ctx: Pick<DashContext, "meters" | "devices" | "latest">, utility: string): RawParam[] {
  const list: RawParam[] = [];
  const add = (item: RawParam) => {
    if (item.key && !list.some((row) => row.key === item.key)) list.push(item);
  };
  const electric = utility === ALL_UTILITIES || isElectricMeterType(utility);
  const meters = ctx.meters.filter((meter) => utility === ALL_UTILITIES || meter.utility === utility);
  const types = utility === ALL_UTILITIES ? Array.from(new Set(meters.map((meter) => meter.utility))) : [utility];
  for (const type of types) for (const item of declaredParamsForType(ctx.devices, type)) add(item);
  if (electric) for (const item of METER_PARAMETERS) add({ key: item.key, label: item.name, unit: item.unit });
  for (const meter of meters) for (const key of Object.keys(ctx.latest[meter.id]?.values ?? {})) add({ key, label: key, unit: "" });
  return list;
}

function rawUnit(ctx: DashContext, key: string, meter: ClientMeter) {
  const device = meter.deviceId ? ctx.devices.find((item) => item.id === meter.deviceId) : undefined;
  const declared = device?.registers?.find((row) => row.address?.trim() === key)?.unit?.trim();
  if (declared) return declared;
  if (isElectricMeterType(meter.utility)) return METER_PARAMETERS.find((item) => item.key === key)?.unit ?? "";
  return declaredParamsForType(ctx.devices, meter.utility).find((item) => item.key === key)?.unit ?? "";
}

/** Đơn vị mà cộng các điểm đo lại thì vô nghĩa → lấy trung bình. */
const AVERAGED = /^(v|kv|a|hz|%|°c|oc|c|bar|mbar|kpa|mpa|pa|psi|)$/i;

function combineValues(values: number[], mode: Exclude<DashCombine, "auto">) {
  if (!values.length) return null;
  if (mode === "max") return Math.max(...values);
  if (mode === "min") return Math.min(...values);
  const sum = values.reduce((total, value) => total + value, 0);
  return mode === "sum" ? sum : sum / values.length;
}

/* ---------------- Một con số ---------------- */

const monthOf = (ctx: DashContext, which: Which): DashMonth => ctx.payload[which];
const pointOf = (ctx: DashContext, which: Which, id: string): DashPointMonth | undefined => monthOf(ctx, which).points[id];

export function amountUnit(ctx: Pick<DashContext, "devices">, utility: string) {
  return isElectricMeterType(utility) ? "kWh" : consumptionUnitWith(utility, declaredParamsForType(ctx.devices, utility));
}

function sameMonth(at: string, year: number, month: number) {
  const parts = vietnamFromStored(at);
  return parts !== null && parts.year === year && parts.month === month;
}

export function alertsInMonth(ctx: DashContext, meters: ClientMeter[] | null, which: Which) {
  const prev = which === "prev";
  const year = prev && ctx.month === 1 ? ctx.year - 1 : ctx.year;
  const month = prev ? (ctx.month === 1 ? 12 : ctx.month - 1) : ctx.month;
  const until = prev ? ctx.payload.prevUntil : null;
  const ids = meters ? new Set(meters.map((meter) => meter.id)) : null;
  return ctx.alerts.filter(
    (event) =>
      sameMonth(event.occurredAt, year, month) &&
      (!until || event.occurredAt.replace(" ", "T").slice(0, 19) < until) &&
      !(isConnectivityEvent(event) && event.parameter === "Kết nối trở lại") &&
      !event.cleared &&
      (!ids || (event.meterPointId !== undefined && event.meterPointId !== null && ids.has(event.meterPointId))),
  ).length;
}

export function ghgTons(ctx: DashContext, which: Which) {
  const prev = which === "prev";
  const year = prev && ctx.month === 1 ? ctx.year - 1 : ctx.year;
  const month = prev ? (ctx.month === 1 ? 12 : ctx.month - 1) : ctx.month;
  const kwh: Record<string, number> = {};
  for (const [id, point] of Object.entries(monthOf(ctx, which).points)) kwh[id] = point.ghgKwh;
  const rows = ctx.ghgSources.map((source) => ({
    id: source.id,
    name: source.name,
    tons: computeSourceTons(source, kwh, 0, { mode: "month", year, month }),
  }));
  return { rows, total: rows.reduce((sum, row) => sum + row.tons, 0) };
}

/** Phát thải từ đầu năm tới hết tháng đang xem; chưa có dữ liệu = null. */
export function ghgYearTons(ctx: DashContext) {
  const before = ctx.payload.yearKwh;
  if (!before) return null;
  let total = ghgTons(ctx, "cur").total;
  for (const source of ctx.ghgSources) {
    if (source.method === "meter") total += computeSourceTons(source, before, 0);
    else for (let m = 1; m < ctx.month; m += 1) total += computeSourceTons(source, {}, 0, { mode: "month", year: ctx.year, month: m });
  }
  return total;
}

/** Giá trị của một nguồn dữ liệu trên các điểm đo đã chọn. */
export function evalMetric(ctx: DashContext, source: DashSource, pick: DashPick, which: Which): Metric {
  const selected = pickMeters(ctx.meters, pick);
  if (source.kind === "raw") return evalRaw(ctx, source, selected, which);

  if (source.id === "alerts") {
    const everything = pick.points === null && pick.utility === ALL_UTILITIES;
    return { value: alertsInMonth(ctx, everything ? null : selected, which), unit: "lần", money: false };
  }
  if (source.id === "online") {
    if (which === "prev") return { value: null, unit: "", money: false };
    return {
      value: selected.filter((meter) => ctx.status[meter.id] && ctx.status[meter.id] !== "offline").length,
      of: selected.length,
      unit: `/ ${selected.length} điểm đo`,
      money: false,
    };
  }
  if (source.id === "ghg") {
    return { value: ctx.ghgSources.length ? ghgTons(ctx, which).total : null, unit: "tấn CO₂tđ", money: false };
  }

  const counted = countedMeters(ctx.meters, selected).filter((meter) => !calcMeta(source.id).electric || isElectricMeterType(meter.utility));
  if (source.id === "peak") {
    const key = peakKey(counted.map((meter) => meter.id));
    const index = ctx.peakGroups.findIndex((group) => peakKey(group) === key);
    const peak = index >= 0 ? monthOf(ctx, which).peaks[index] : null;
    return { value: peak?.kw ?? null, at: peak?.at, unit: "kW", money: false };
  }

  const points = counted
    .map((meter) => ({ meter, data: pointOf(ctx, which, meter.id) }))
    .filter((item): item is { meter: ClientMeter; data: DashPointMonth } => Boolean(item.data));

  if (source.id === "pf") {
    let p = 0;
    let q = 0;
    const averages: number[] = [];
    for (const { data } of points) {
      p += data.params.EPaed?.delta ?? 0;
      q += data.params.EQred?.delta ?? 0;
      if (data.params.PFt?.avg != null) averages.push(data.params.PFt.avg);
    }
    if (p > 0 && q > 0) return { value: p / Math.hypot(p, q), unit: "", money: false };
    // Đồng hồ không gửi điện năng phản kháng: dùng trung bình của hệ số công suất đo được.
    return { value: combineValues(averages, "avg"), unit: "", money: false };
  }

  const withData = points.filter(({ data }) => data.amount !== null);
  const sum = (read: (data: DashPointMonth) => number) =>
    withData.length ? withData.reduce((total, { data }) => total + read(data), 0) : null;
  if (source.id === "cost") return { value: sum((data) => data.cost ?? 0), unit: "₫", money: true };
  if (source.id.startsWith("cost_") || source.id.startsWith("amount_")) {
    const [field, band] = source.id.split("_") as ["cost" | "amount", string];
    return {
      value: sum((data) => data.bands.find((item) => item.id === band)?.[field] ?? 0),
      unit: field === "cost" ? "₫" : "kWh",
      money: field === "cost",
    };
  }
  // Sản lượng của nhiều loại khác đơn vị thì không cộng được.
  const units = Array.from(new Set((withData.length ? withData.map(({ meter }) => meter) : counted).map((meter) => amountUnit(ctx, meter.utility))));
  if (units.length > 1) return { value: null, unit: "", money: false };
  const unit = units[0] ?? (pick.utility === ALL_UTILITIES ? "" : amountUnit(ctx, pick.utility));
  const amount = sum((data) => data.amount ?? 0);
  if (source.id === "avg_price") {
    const cost = sum((data) => data.cost ?? 0);
    return { value: amount && cost !== null ? cost / amount : null, unit: unit ? `₫/${unit}` : "₫", money: false };
  }
  return { value: amount, unit, money: false };
}

function evalRaw(ctx: DashContext, source: Extract<DashSource, { kind: "raw" }>, selected: ClientMeter[], which: Which): Metric {
  const unit = selected.map((meter) => rawUnit(ctx, source.key, meter)).find(Boolean) ?? "";
  const auto =
    source.agg === "max" ? "max" : source.agg === "min" ? "min" : source.agg !== "delta" && AVERAGED.test(unit) ? "avg" : "sum";
  const mode = source.combine === "auto" ? auto : source.combine;
  const meters = mode === "sum" ? countedMeters(ctx.meters, selected) : selected;
  if (source.agg === "latest") {
    if (which === "prev") {
      // "Giá trị hiện tại" so với tháng trước: lấy trung bình tháng trước làm mốc.
      const values = meters.map((meter) => pointOf(ctx, "prev", meter.id)?.params[source.key]?.avg).filter(isNumber);
      return { value: combineValues(values, mode), unit, money: false };
    }
    const samples = meters
      .map((meter) => ctx.latest[meter.id])
      .filter((sample): sample is ProjectGatewaySample => Boolean(sample) && isNumber(sample.values[source.key]));
    return {
      value: combineValues(samples.map((sample) => sample.values[source.key]), mode),
      at: samples.map((sample) => sample.at).sort().at(-1),
      unit,
      money: false,
    };
  }
  const params = meters.map((meter) => pointOf(ctx, which, meter.id)?.params[source.key]).filter((item) => item !== undefined);
  const agg = source.agg;
  const values = params.map((param) => param[agg]).filter(isNumber);
  const value = combineValues(values, mode);
  let at: string | undefined;
  if ((agg === "max" || agg === "min") && mode === agg) {
    const hit = params.find((param) => param[agg] === value);
    at = (agg === "max" ? hit?.maxAt : hit?.minAt) ?? undefined;
  }
  return { value, unit, money: false, at };
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

/* ---------------- Hiển thị số ---------------- */

export function smartNumber(value: number) {
  const abs = Math.abs(value);
  const digits = abs >= 1000 ? 1 : abs >= 1 ? 2 : abs === 0 ? 0 : 3;
  return formatAppNumber(value, { maxDecimals: digits });
}

/** Tiền: tự chọn đồng / nghìn / triệu / tỷ. */
export function moneyParts(value: number): { text: string; unit: string } {
  const abs = Math.abs(value);
  const [scale, unit] = abs >= 1e9 ? [1e9, "tỷ ₫"] : abs >= 1e6 ? [1e6, "triệu ₫"] : abs >= 1e3 ? [1e3, "nghìn ₫"] : [1, "₫"];
  return { text: formatAppNumber(value / scale, { maxDecimals: scale === 1 ? 0 : 2 }), unit };
}

export function metricParts(metric: Metric): { text: string; unit: string } {
  if (metric.value === null) return { text: "—", unit: metric.money ? "₫" : metric.unit };
  if (metric.money) return moneyParts(metric.value);
  if (metric.unit.startsWith("₫/")) return { text: formatAppNumber(metric.value, { maxDecimals: 0 }), unit: metric.unit };
  return { text: smartNumber(metric.value), unit: metric.unit };
}

export function metricText(metric: Metric) {
  if (metric.value === null) return "—";
  const { text, unit } = metricParts(metric);
  return unit ? `${text} ${unit}` : text;
}

/* ---------------- So sánh ---------------- */

export type Tone = "good" | "bad" | "neutral";
export type Chip = { text: string; tone: Tone; title?: string };

export function toneOf(diff: number, trend: DashTrend): Tone {
  if (Math.abs(diff) < 1e-9 || trend === "none") return "neutral";
  return diff < 0 === (trend === "down") ? "good" : "bad";
}

/** Phần trăm chênh lệch; tháng trước không có dữ liệu hoặc bằng 0 = null. */
export function percentChange(cur: number | null, prev: number | null) {
  if (cur === null || prev === null || prev === 0) return null;
  return ((cur - prev) / Math.abs(prev)) * 100;
}

export function percentText(pct: number) {
  const abs = Math.abs(pct);
  const text = formatAppNumber(abs, { maxDecimals: abs >= 100 ? 0 : 1 });
  return text === "0" ? "0%" : `${pct > 0 ? "↑" : "↓"} ${text}%`;
}

export function compareChip(source: DashSource, trend: DashTrend, cur: Metric, prev: Metric): Chip {
  if (cur.value === null || prev.value === null) return { text: "Chưa có dữ liệu tháng trước", tone: "neutral" };
  const diff = cur.value - prev.value;
  const title = `Tháng trước: ${metricText(prev)}`;
  const absolute = source.kind === "calc" && (source.id === "alerts" || source.id === "pf");
  const pct = absolute ? null : percentChange(cur.value, prev.value);
  if (pct !== null) return { text: `${percentText(pct)} so với tháng trước`, tone: toneOf(Math.abs(pct) < 0.05 ? 0 : diff, trend), title };
  const text = smartNumber(Math.abs(diff));
  if (text === "0") return { text: "Bằng tháng trước", tone: "neutral", title };
  return { text: `${diff > 0 ? "↑" : "↓"} ${text} so với tháng trước`, tone: toneOf(diff, trend), title };
}

/* ---------------- Card ---------------- */

export function evalCard(ctx: DashContext, card: DashCard) {
  const cur = evalMetric(ctx, card.source, card, "cur");
  const chips: Chip[] = [];
  if (card.target && cur.value !== null) {
    const ok = card.target.op === "gte" ? cur.value >= card.target.value : cur.value <= card.target.value;
    chips.push({
      text: `${ok ? "Đạt" : "Không đạt"} (${card.target.op === "gte" ? "≥" : "≤"} ${smartNumber(card.target.value)})`,
      tone: ok ? "good" : "bad",
    });
  }
  const canCompare = !(card.source.kind === "calc" && card.source.id === "online");
  if (card.compare && canCompare) chips.push(compareChip(card.source, card.trend, cur, evalMetric(ctx, card.source, card, "prev")));
  if (!chips.length && cur.at) {
    const parts = vietnamFromStored(cur.at);
    if (parts) chips.push({ text: `${parts.label.slice(0, 5)} · ${parts.label.slice(11, 16)}`, tone: "neutral" });
  }
  return { ...metricParts(cur), chips };
}

/* ---------------- Biểu đồ ngang ---------------- */

export type BarRow = { id: string; name: string; sub: string; color: string; cur: Metric; prev: Metric; max: number };

export function evalRows(ctx: DashContext, bar: DashBar): BarRow[] {
  const selected = pickMeters(ctx.meters, bar);
  const utilities = Array.from(new Set(selected.map((meter) => meter.utility)));
  utilities.sort((a, b) => Number(isElectricMeterType(b)) - Number(isElectricMeterType(a)));
  const row = (id: string, name: string, color: string, pick: DashPick): BarRow => {
    const cur = evalMetric(ctx, bar.source, pick, "cur");
    const prev = bar.compare ? evalMetric(ctx, bar.source, pick, "prev") : { ...cur, value: null };
    return { id, name, sub: cur.money ? "₫" : cur.unit || prev.unit, color, cur, prev, max: 0 };
  };
  const rows =
    bar.rowBy === "utility"
      ? utilities.map((utility, index) =>
          row(utility, utility, utilityColor(utility, index), {
            utility,
            points: selected.filter((meter) => meter.utility === utility).map((meter) => meter.id),
          }),
        )
      : selected.map((meter) =>
          row(meter.id, meter.name, utilityColor(meter.utility, utilities.indexOf(meter.utility)), {
            utility: meter.utility,
            points: [meter.id],
          }),
        );
  // Cùng đơn vị thì chung một thang đo, khác đơn vị mỗi dòng một thang riêng.
  const scale = new Map<string, number>();
  for (const item of rows) scale.set(item.sub, Math.max(scale.get(item.sub) ?? 0, item.cur.value ?? 0, item.prev.value ?? 0));
  for (const item of rows) item.max = scale.get(item.sub) ?? 0;
  return rows;
}

/* ---------------- Biểu đồ cột theo ngày ---------------- */

export type DayPoint = { day: number; cur: number | null; prev: number | null };
export type DaySeries = { utility: string; unit: string; money: boolean; color: string; days: DayPoint[]; total: Metric; prevTotal: Metric };

function dayValue(ctx: DashContext, source: DashSource, meters: ClientMeter[], which: Which, date: string): number | null {
  if (source.kind === "calc") {
    const index = source.id === "cost" ? 1 : 0;
    const list = meters.map((meter) => pointOf(ctx, which, meter.id)?.days[date]).filter((item) => item !== undefined);
    return list.length ? list.reduce((sum, item) => sum + item[index], 0) : null;
  }
  const unit = meters.map((meter) => rawUnit(ctx, source.key, meter)).find(Boolean) ?? "";
  const days = meters.map((meter) => pointOf(ctx, which, meter.id)?.params[source.key]?.days[date]).filter((item) => item !== undefined);
  if (!days.length) return null;
  if (source.agg === "delta") return days.reduce((sum, item) => sum + item.delta, 0);
  const values = days
    .filter((item) => item.count > 0)
    .map((item) => (source.agg === "max" ? item.max : source.agg === "min" ? item.min : item.sum / item.count));
  const auto = source.agg === "max" ? "max" : source.agg === "min" ? "min" : AVERAGED.test(unit) ? "avg" : "sum";
  return combineValues(values, source.combine === "auto" ? auto : source.combine);
}

/** Mỗi loại năng lượng một chuỗi ngày (chọn "Tất cả loại" thì trang chủ hiện nút chuyển loại). */
export function evalDays(ctx: DashContext, bar: DashBar): DaySeries[] {
  const selected = pickMeters(ctx.meters, bar);
  const mergeMoney = bar.source.kind === "calc" && bar.source.id === "cost";
  const utilities = Array.from(new Set(selected.map((meter) => meter.utility)));
  utilities.sort((a, b) => Number(isElectricMeterType(b)) - Number(isElectricMeterType(a)));
  const groups = mergeMoney && utilities.length > 1 ? [ALL_UTILITIES] : utilities;
  const prevYear = ctx.month === 1 ? ctx.year - 1 : ctx.year;
  const prevMonth = ctx.month === 1 ? 12 : ctx.month - 1;
  const pad = (value: number) => String(value).padStart(2, "0");
  const last = new Date(Date.UTC(ctx.year, ctx.month, 0)).getUTCDate();
  const prevLast = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  return groups.map((utility, index) => {
    const own = selected.filter((meter) => utility === ALL_UTILITIES || meter.utility === utility);
    const sums = bar.source.kind === "calc" || bar.source.agg === "delta" || bar.source.combine === "sum";
    const meters = sums ? countedMeters(ctx.meters, own) : own;
    const pick = { utility, points: own.map((meter) => meter.id) };
    const total = evalMetric(ctx, bar.source, pick, "cur");
    return {
      utility,
      unit: total.money ? "₫" : total.unit,
      money: total.money,
      color: utility === ALL_UTILITIES ? PALETTE[0] : utilityColor(utility, index),
      total,
      prevTotal: evalMetric(ctx, bar.source, pick, "prev"),
      days: Array.from({ length: Math.max(last, bar.compare ? prevLast : 0) }, (_, i) => ({
        day: i + 1,
        cur: i < last ? dayValue(ctx, bar.source, meters, "cur", `${ctx.year}-${pad(ctx.month)}-${pad(i + 1)}`) : null,
        prev:
          bar.compare && i < prevLast
            ? dayValue(ctx, bar.source, meters, "prev", `${prevYear}-${pad(prevMonth)}-${pad(i + 1)}`)
            : null,
      })),
    };
  });
}

/* ---------------- Biểu đồ tròn ---------------- */

export type Slice = { id: string; name: string; value: number; color: string };
export type DonutData = { slices: Slice[]; total: Metric; prev: Metric; avgPrice: Metric | null; problem: string };

export function evalDonut(ctx: DashContext, donut: DashDonut): DonutData {
  const selected = pickMeters(ctx.meters, donut);
  const counted = countedMeters(ctx.meters, selected);
  const total = evalMetric(ctx, donut.source, donut, "cur");
  const prev = evalMetric(ctx, donut.source, donut, "prev");
  const utilities = Array.from(new Set(selected.map((meter) => meter.utility)));
  let problem = "";
  if (!selected.length) problem = "Chưa có điểm đo";
  let slices: Slice[] = [];
  if (donut.groupBy === "band" && donut.source.kind === "calc") {
    const field = donut.source.id === "cost" ? "cost" : "amount";
    if (utilities.length > 1) problem = "Chia theo khung giờ cần chọn một loại năng lượng";
    const merged = new Map<string, Slice>();
    for (const meter of counted) {
      for (const band of pointOf(ctx, "cur", meter.id)?.bands ?? []) {
        const slice = merged.get(band.id) ?? { id: band.id, name: band.label, value: 0, color: band.color ?? "" };
        slice.value += band[field];
        merged.set(band.id, slice);
      }
    }
    slices = [...merged.values()].filter((slice) => slice.id !== "none" || slice.value > 0);
    slices.forEach((slice, index) => {
      slice.color = BAND_COLORS[slice.id] ?? (slice.color || PALETTE[index % PALETTE.length]);
    });
  } else if (donut.groupBy === "utility") {
    slices = utilities.map((utility, index) => ({
      id: utility,
      name: utility,
      value:
        evalMetric(ctx, donut.source, { utility, points: selected.filter((m) => m.utility === utility).map((m) => m.id) }, "cur").value ?? 0,
      color: utilityColor(utility, index),
    }));
  } else {
    slices = counted
      .map((meter) => ({
        id: meter.id,
        name: meter.name,
        value: evalMetric(ctx, donut.source, { utility: meter.utility, points: [meter.id] }, "cur").value ?? 0,
        color: "",
      }))
      .sort((a, b) => b.value - a.value);
    if (slices.length > 8) {
      const rest = slices.slice(7);
      slices = [...slices.slice(0, 7), { id: "rest", name: `Khác (${rest.length})`, value: rest.reduce((sum, item) => sum + item.value, 0), color: "#94a3b8" }];
    }
    slices.forEach((slice, index) => {
      slice.color ||= PALETTE[index % PALETTE.length];
    });
  }
  slices = slices.map((slice) => ({ ...slice, value: Math.max(0, slice.value) }));
  // Số ở giữa luôn bằng tổng các phần đang vẽ.
  const shown = slices.reduce((sum, slice) => sum + slice.value, 0);
  const avgPrice =
    donut.avgPrice && utilities.length === 1 ? evalMetric(ctx, { kind: "calc", id: "avg_price" }, donut, "cur") : null;
  if (!problem && total.value === null && shown === 0 && utilities.length > 1 && !total.money) {
    problem = "Các loại khác đơn vị không cộng được, hãy chọn một loại hoặc hiển thị theo tiền";
  }
  return { slices, total: { ...total, value: total.value === null && shown === 0 ? null : shown }, prev, avgPrice, problem };
}
