import { CHART_ORANGE } from "@/lib/chart-colors";
import { formatAppNumber, parseAppNumber } from "@/lib/number-format";
import {
  DEFAULT_SLOT_GROUPS,
  UNKNOWN_BAND_META,
  normalizeGroups,
  normalizeTiers,
  readPricingMode,
  tierBands,
  type BandMeta,
  type PriceTier,
  type PricingMode,
  type SlotGroup,
} from "@/lib/price-tiers";

/** Biểu giá điện sản xuất, Quyết định 1279/QĐ-BCT ngày 09/05/2025. Chưa gồm VAT. */
export const INDUSTRIAL_TARIFF_DECISION = "1279/QĐ-BCT ngày 09/05/2025";
/** Khung giờ sử dụng điện, Quyết định 963/QĐ-BCT năm 2026. */
export const INDUSTRIAL_SCHEDULE_DECISION = "963/QĐ-BCT năm 2026";

export const INDUSTRIAL_VOLTAGE_LEVELS = [
  { id: "kv110", label: "Từ 110 kV trở lên", normal: 1811, off: 1146, peak: 3266 },
  { id: "kv22", label: "Từ 22 đến dưới 110 kV", normal: 1833, off: 1190, peak: 3398 },
  { id: "kv6", label: "Từ 6 đến dưới 22 kV", normal: 1899, off: 1234, peak: 3508 },
  { id: "kv-under-6", label: "Dưới 6 kV", normal: 1987, off: 1300, peak: 3640 },
] as const;

export type VoltageLevelId = (typeof INDUSTRIAL_VOLTAGE_LEVELS)[number]["id"];
export type TouBand = "normal" | "off" | "peak";

export type TouPrices = Record<TouBand, number>;

export const DEFAULT_VOLTAGE_LEVEL: VoltageLevelId = "kv-under-6";

export function voltageLevelById(id: string | undefined) {
  return INDUSTRIAL_VOLTAGE_LEVELS.find((level) => level.id === id) ?? INDUSTRIAL_VOLTAGE_LEVELS[3];
}

export function formatTariffPrice(value: number) {
  return formatAppNumber(value, { maxDecimals: 3 });
}

export function parseTariffPrice(value: unknown) {
  return parseAppNumber(value, 0);
}

export function pricesForLevel(id: string | undefined): TouPrices {
  const level = voltageLevelById(id);
  return { normal: level.normal, off: level.off, peak: level.peak };
}

export function resolveTouPrices(
  voltageLevel: string | undefined,
  raw?: Partial<Record<TouBand, unknown>>,
): { levelId: VoltageLevelId; prices: TouPrices } {
  const level = voltageLevelById(voltageLevel);
  const official = pricesForLevel(level.id);
  const pick = (band: TouBand) => {
    const text = raw?.[band];
    if (text == null || String(text).trim() === "") return official[band];
    const parsed = parseTariffPrice(text);
    return parsed > 0 ? parsed : official[band];
  };
  const n = pick("normal");
  const o = pick("off");
  const p = pick("peak");
  // Nếu dữ liệu cũ đang lưu giá trị test 1 đ/kWh cho cả 3 khung thì dùng biểu giá chuẩn EVN theo cấp điện áp
  if (n === 1 && o === 1 && p === 1) {
    return { levelId: level.id, prices: official };
  }
  return {
    levelId: level.id,
    prices: { normal: n, off: o, peak: p },
  };
}

export type CustomTariffSlot = {
  id: string;
  name: string;
  color: string;
  /** Giờ bắt đầu HH:mm */
  from: string;
  /** Giờ kết thúc HH:mm */
  to: string;
  /** Đơn giá đ/kWh */
  price: string;
  /** Nhóm của khung (id trong danh sách nhóm: normal / off / peak hoặc nhóm tự thêm). */
  bandGroup?: string;
  /** Có áp dụng Chủ nhật không (mặc định true trừ khung Cao điểm). Bản cũ, có `days` thì dùng `days`. */
  applySunday?: boolean;
  /** Các ngày trong tuần áp dụng khung này (0 = Chủ nhật, 1 = Thứ 2 … 6 = Thứ 7). Bỏ trống = theo applySunday. */
  days?: number[];
};

/** Thứ tự hiển thị: Thứ 2 → Chủ nhật. */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const WEEKDAY_LABELS: Record<number, string> = {
  0: "Chủ nhật",
  1: "Thứ 2",
  2: "Thứ 3",
  3: "Thứ 4",
  4: "Thứ 5",
  5: "Thứ 6",
  6: "Thứ 7",
};

/** Đọc danh sách ngày đã lưu (0–6, không trùng); không phải mảng = null. */
export function normalizeSlotDays(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null;
  const days = new Set<number>();
  for (const item of raw) {
    const n = typeof item === "number" ? item : Number(item);
    if (Number.isInteger(n) && n >= 0 && n <= 6) days.add(n);
  }
  return WEEKDAY_ORDER.filter((day) => days.has(day));
}

/** Các ngày khung giờ được áp dụng (khung cũ chưa chọn ngày: mọi ngày, trừ Chủ nhật nếu không áp dụng Chủ nhật). */
export function slotDays(slot: Pick<CustomTariffSlot, "name" | "bandGroup" | "applySunday" | "days">): number[] {
  const days = normalizeSlotDays(slot.days);
  if (days) return days;
  const isPeakLike = slot.bandGroup === "peak" || /cao\s*điểm/i.test(slot.name);
  const sunday = slot.applySunday ?? !isPeakLike;
  return WEEKDAY_ORDER.filter((day) => day !== 0 || sunday);
}

/** Các khung áp dụng cho một ngày trong tuần. */
export function slotsForWeekday<T extends CustomTariffSlot>(slots: T[], weekday: number): T[] {
  return slots.filter((slot) => slotDays(slot).includes(weekday));
}

/** Màu mặc định theo nhóm khung giờ. */
export const SLOT_GROUP_COLORS: Record<TouBand, string> = { normal: "#27ae60", off: "#7ec8e3", peak: CHART_ORANGE };

/**
 * 4 khung giờ theo lịch EVN (Thấp điểm 0h–6h, Bình thường 6h–17h30 và 22h30–24h, Cao điểm 17h30–22h30 trừ Chủ nhật)
 * với đơn giá truyền vào: dùng làm khung mặc định khi tạo mẫu / dự án chưa đặt khung giờ.
 */
export function evnTouSlots(prices: { normal: string; off: string; peak: string }): CustomTariffSlot[] {
  return [
    { id: "slot-off", name: "Thấp điểm", color: SLOT_GROUP_COLORS.off, from: "00:00", to: "06:00", price: prices.off, bandGroup: "off", applySunday: true },
    { id: "slot-normal-1", name: "Bình thường", color: SLOT_GROUP_COLORS.normal, from: "06:00", to: "17:30", price: prices.normal, bandGroup: "normal", applySunday: true },
    { id: "slot-peak", name: "Cao điểm", color: SLOT_GROUP_COLORS.peak, from: "17:30", to: "22:30", price: prices.peak, bandGroup: "peak", applySunday: false },
    { id: "slot-normal-2", name: "Bình thường", color: SLOT_GROUP_COLORS.normal, from: "22:30", to: "24:00", price: prices.normal, bandGroup: "normal", applySunday: true },
  ];
}

export type TariffHistoryEntry = {
  id?: string;
  /** Ngày bắt đầu hiệu lực YYYY-MM-DD */
  applyDate: string;
  note?: string;
  voltageLevel: VoltageLevelId;
  /** `none`: đơn giá phần điện năng "Không xác định" khung giờ (bỏ trống = giá giờ bình thường). */
  prices: Record<TouBand, string> & { none?: string };
  /** Nếu có danh sách khung giờ tùy chỉnh (ví dụ 4 khung giá) thì ưu tiên tính theo slots */
  slots?: CustomTariffSlot[];
  /** Danh sách nhóm khung giờ (bỏ trống = Bình thường / Thấp điểm / Cao điểm). */
  groups?: SlotGroup[];
  /** "tiered": bậc thang theo sản lượng tháng của từng điểm đo (không dùng khung giờ). */
  pricingMode?: PricingMode;
  tiers?: PriceTier[];
};

export type SavedElectricityCostConfig = {
  utility?: string;
  applyDate?: string;
  slots?: CustomTariffSlot[];
  flatPrices?: Record<string, string>;
  electricity?: {
    voltageLevel?: string;
    prices?: Partial<Record<TouBand | "none", unknown>>;
    groups?: SlotGroup[];
    pricingMode?: PricingMode;
    tiers?: PriceTier[];
  };
  tariffHistory?: TariffHistoryEntry[];
};

/** Biểu giá điện đang hiệu lực tại một ngày (mốc lịch sử gần nhất, hoặc cấu hình hiện tại). */
export function activeElectricTariff(config: SavedElectricityCostConfig | undefined, dayKey: string) {
  const history = Array.isArray(config?.tariffHistory) ? config!.tariffHistory : [];
  if (history.length > 0) {
    const sorted = [...history]
      .map((item) => ({ ...item, normDate: normalizeDateKey(item.applyDate) || "0000-01-01" }))
      .sort((a, b) => a.normDate.localeCompare(b.normDate));
    let active = sorted[0];
    for (const entry of sorted) {
      if (entry.normDate <= dayKey) active = entry;
    }
    return {
      mode: readPricingMode(active.pricingMode),
      tiers: normalizeTiers(active.tiers),
      groups: electricGroups(active.groups),
    };
  }
  return {
    mode: readPricingMode(config?.electricity?.pricingMode),
    tiers: normalizeTiers(config?.electricity?.tiers),
    groups: electricGroups(config?.electricity?.groups),
  };
}

/** Nhóm khung giờ đã lưu; chưa đặt thì 3 nhóm mặc định. */
export function electricGroups(raw: unknown): SlotGroup[] {
  const groups = normalizeGroups(raw);
  return groups.length ? groups : DEFAULT_SLOT_GROUPS.map((group) => ({ ...group }));
}

/**
 * Các mục thống kê (nhóm khung giờ / bậc) của biểu giá điện, gộp qua mọi mốc lịch sử, theo thứ tự xuất hiện,
 * cuối cùng là "Không xác định". Dùng làm nhãn / màu cho biểu đồ, báo cáo.
 */
export function electricBandMeta(
  config: SavedElectricityCostConfig | undefined,
  /** Chỉ lấy các mốc có hiệu lực trong khoảng ngày này (YYYY-MM-DD); bỏ trống = mọi mốc. */
  range?: { from: string; to: string },
): BandMeta[] {
  const sources: { mode: PricingMode; tiers: PriceTier[]; groups: SlotGroup[] }[] = [];
  const history = (Array.isArray(config?.tariffHistory) ? config!.tariffHistory : [])
    .map((item) => ({ item, start: normalizeDateKey(item.applyDate) || "0000-01-01" }))
    .sort((x, y) => x.start.localeCompare(y.start));
  history.forEach(({ item: entry, start }, index) => {
    if (range) {
      const nextStart = history[index + 1]?.start;
      // Mốc đầu tiên áp dụng cả cho các ngày trước nó (giống activeElectricTariff).
      if (index > 0 && start > range.to) return;
      if (nextStart && nextStart <= range.from) return;
    }
    sources.push({ mode: readPricingMode(entry.pricingMode), tiers: normalizeTiers(entry.tiers), groups: electricGroups(entry.groups) });
  });
  if (!history.length) {
    sources.push({
      mode: readPricingMode(config?.electricity?.pricingMode),
      tiers: normalizeTiers(config?.electricity?.tiers),
      groups: electricGroups(config?.electricity?.groups),
    });
  }
  const out = new Map<string, BandMeta>();
  // Mốc mới nhất đặt tên / màu sau cùng (tên mới thắng).
  for (const source of sources) {
    const metas =
      source.mode === "tiered"
        ? tierBands(source.tiers)
        : source.groups.map((group) => ({ id: group.id, label: group.name, color: group.color }));
    for (const meta of metas) out.set(meta.id, meta);
  }
  out.set(UNKNOWN_BAND_META.id, UNKNOWN_BAND_META);
  return [...out.values()];
}

function parseHmMinutes(hm: string, isEnd = false) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hm.trim());
  if (!m) return isEnd ? 24 * 60 : 0;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h === 24 && min === 0) return 24 * 60;
  return Math.max(0, Math.min(24 * 60, h * 60 + min));
}

function normalizeDateKey(input: string | undefined): string {
  if (!input) return "";
  const trimmed = input.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
  const dmy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  }
  return "";
}

/**
 * Tra cứu đơn giá & khung giờ điện tại thời điểm `parts` (hỗ trợ đổi từ 3 khung giá sang 4+ khung giá từ ngày hiệu lực `applyDate`).
 */
export function resolveElectricityRateAt(
  config: SavedElectricityCostConfig | undefined,
  parts: { year: number; month: number; day: number; hour: number; minute: number; date?: string },
): { price: number; band: string; slotName?: string } {
  const dayKey =
    parts.date ??
    `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  const weekday = civilWeekday(parts.year, parts.month, parts.day);
  const minuteOfDay = parts.hour * 60 + parts.minute;

  // 1. Kiểm tra lịch sử biểu giá theo ngày hiệu lực (tariffHistory)
  const history = Array.isArray(config?.tariffHistory) ? config!.tariffHistory : [];
  if (history.length > 0) {
    const sorted = [...history]
      .map((item) => ({ ...item, normDate: normalizeDateKey(item.applyDate) || "0000-01-01" }))
      .sort((a, b) => a.normDate.localeCompare(b.normDate));
    let active = sorted[0];
    for (const entry of sorted) {
      if (entry.normDate <= dayKey) active = entry;
    }
    if (active.slots && active.slots.length > 0) {
      const matched =
        matchCustomSlot(active.slots, weekday, minuteOfDay) ??
        normalSlotRate(slotsForWeekday(active.slots, weekday)) ??
        normalSlotRate(active.slots);
      if (matched) return matched;
    }
    const resolved = resolveTouPrices(active.voltageLevel, active.prices);
    const band = industrialBand(weekday, parts.hour, parts.minute);
    return { price: resolved.prices[band], band };
  }

  // 2. Nếu có cấu hình slots tùy chỉnh (ví dụ 4 khung giờ) và ngày hiện tại >= applyDate (hoặc không đặt applyDate)
  const configApplyDate = normalizeDateKey(config?.applyDate);
  const customSlots = Array.isArray(config?.slots) ? config!.slots : [];
  if (customSlots.length > 0 && (!configApplyDate || dayKey >= configApplyDate)) {
    const matched =
      matchCustomSlot(customSlots, weekday, minuteOfDay) ??
      normalSlotRate(slotsForWeekday(customSlots, weekday)) ??
      normalSlotRate(customSlots);
    if (matched) return matched;
  }

  // 3. Mặc định dùng biểu giá 3 khung chuẩn EVN
  const baseTou = resolveTouPrices(config?.electricity?.voltageLevel, config?.electricity?.prices);
  const band = industrialBand(weekday, parts.hour, parts.minute);
  return { price: baseTou.prices[band], band };
}

/** Nhóm của khung giờ tự đặt (theo lựa chọn, không có thì đoán theo tên). */
export function slotBandGroup(slot: Pick<CustomTariffSlot, "name" | "bandGroup">): string {
  return slot.bandGroup ?? (/cao/i.test(slot.name) ? "peak" : /thấp/i.test(slot.name) ? "off" : "normal");
}

/**
 * Giờ không thuộc khung tự đặt nào (VD ngày không áp dụng khung Cao điểm, hoặc giờ bị bỏ trống):
 * tính theo khung nhóm Bình thường đầu tiên có giá (không còn nhóm Bình thường thì khung có giá đầu tiên).
 */
export function normalSlotRate(slots: CustomTariffSlot[]): { price: number; band: string; slotName: string } | null {
  const slot =
    slots.find((item) => slotBandGroup(item) === "normal" && parseTariffPrice(item.price) > 0) ??
    slots.find((item) => parseTariffPrice(item.price) > 0);
  return slot ? { price: parseTariffPrice(slot.price), band: slotBandGroup(slot), slotName: slot.name } : null;
}

function matchCustomSlot(
  slots: CustomTariffSlot[],
  weekday: number,
  minuteOfDay: number,
): { price: number; band: string; slotName: string } | null {
  for (const slot of slots) {
    const price = parseTariffPrice(slot.price);
    if (price <= 0) continue;
    if (!slotDays(slot).includes(weekday)) continue;
    const startMin = parseHmMinutes(slot.from, false);
    const endMin = parseHmMinutes(slot.to, true);
    const inSlot =
      startMin <= endMin
        ? minuteOfDay >= startMin && minuteOfDay < endMin
        : minuteOfDay >= startMin || minuteOfDay < endMin;
    if (inSlot) {
      return { price, band: slotBandGroup(slot), slotName: slot.name };
    }
  }
  return null;
}

/** 0 = Chủ nhật … 6 = thứ Bảy, theo ngày dương lịch Việt Nam. */
export function civilWeekday(year: number, month: number, day: number) {
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

/**
 * Khung giờ điện công nghiệp.
 * Thấp điểm 00:00–06:00 mọi ngày.
 * Cao điểm 17:30–22:30 thứ Hai–thứ Bảy.
 * Chủ nhật từ 06:00 là giờ bình thường.
 */
export function industrialBand(weekday: number, hour: number, minute: number): TouBand {
  const minutes = hour * 60 + minute;
  if (minutes < 6 * 60) return "off";
  if (weekday === 0) return "normal";
  if (minutes >= 17 * 60 + 30 && minutes < 22 * 60 + 30) return "peak";
  return "normal";
}

/** T = A_bt×G_bt + A_td×G_td + A_cd×G_cd */
export function industrialEnergyCost(kwh: TouPrices, prices: TouPrices) {
  const normal = kwh.normal * prices.normal;
  const off = kwh.off * prices.off;
  const peak = kwh.peak * prices.peak;
  return { normal, off, peak, total: normal + off + peak };
}

/* ---------------- Điện năng "Không xác định" khung giờ ---------------- */

/** Mục điện năng không xác định được khung giờ (mất dữ liệu / hỏng đồng hồ vắt qua nhiều khung giờ). */
export const UNKNOWN_BAND = "none" as const;
export const UNKNOWN_BAND_LABEL = "Không xác định";

export type VietnamClockParts = { year: number; month: number; day: number; hour: number; minute: number };

function storedMs(at: string) {
  return Date.parse(`${at.slice(0, 19)}Z`);
}

/** Thời điểm (ms UTC) → ngày giờ Việt Nam. */
export function vietnamClockAt(ms: number): VietnamClockParts {
  const date = new Date(ms + 7 * 3600_000);
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes(),
  };
}

/** Độ dài một khung dữ liệu (15 / 30 phút…) suy ra từ khoảng cách nhỏ nhất giữa các khung liên tiếp. */
export function inferSlotMs(storedTimes: string[], fallbackMs = 30 * 60_000) {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i < storedTimes.length; i++) {
    const diff = storedMs(storedTimes[i]) - storedMs(storedTimes[i - 1]);
    if (diff > 0 && diff < best) best = diff;
  }
  return Number.isFinite(best) ? best : fallbackMs;
}

/**
 * Khung giờ của phần điện năng tích lại GIỮA khung dữ liệu trước (`prevAt`) và khung hiện tại (`at`).
 * - Hai khung liền nhau: thuộc khung giờ của khung hiện tại (như trước đây).
 * - Có khoảng mất dữ liệu: nếu cả khoảng (từ khung trước tới hết khung hiện tại) nằm trọn trong MỘT khung giờ
 *   thì vẫn tính cho khung giờ đó; vắt qua từ 2 khung giờ trở lên → "none" (Không xác định), vì không biết
 *   phần điện năng đó dùng vào giờ nào.
 * `at`, `prevAt`: giờ lưu UTC "YYYY-MM-DDTHH:mm:ss"; `bandAt`: khung giờ tại một thời điểm.
 */
export function bandForGap<B extends string>(
  prevAt: string | null,
  at: string,
  slotMs: number,
  bandAt: (parts: VietnamClockParts) => B,
): B | typeof UNKNOWN_BAND {
  const toMs = storedMs(at);
  const current = bandAt(vietnamClockAt(toMs));
  if (!prevAt) return current;
  const fromMs = storedMs(prevAt);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs) || toMs - fromMs <= slotMs + 1000) return current;
  const endMs = toMs + slotMs;
  for (let t = fromMs; t < endMs; t += 5 * 60_000) {
    if (bandAt(vietnamClockAt(t)) !== current) return UNKNOWN_BAND;
  }
  return current;
}

/** Khung giờ điện công nghiệp tại một thời điểm Việt Nam. */
export function industrialBandAt(parts: VietnamClockParts): TouBand {
  return industrialBand(civilWeekday(parts.year, parts.month, parts.day), parts.hour, parts.minute);
}

/**
 * Đơn giá phần điện năng "Không xác định" khung giờ tại thời điểm `parts`:
 * giá đã cấu hình (biểu giá đang hiệu lực), bỏ trống thì lấy giá giờ bình thường.
 */
export function resolveUnknownPriceAt(
  config: SavedElectricityCostConfig | undefined,
  parts: { year: number; month: number; day: number },
) {
  const dayKey = `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
  const history = Array.isArray(config?.tariffHistory) ? config!.tariffHistory : [];
  if (history.length > 0) {
    const sorted = [...history]
      .map((item) => ({ ...item, normDate: normalizeDateKey(item.applyDate) || "0000-01-01" }))
      .sort((a, b) => a.normDate.localeCompare(b.normDate));
    let active = sorted[0];
    for (const entry of sorted) {
      if (entry.normDate <= dayKey) active = entry;
    }
    const custom = parseTariffPrice(active.prices?.none);
    if (custom > 0) return custom;
    const normal = active.slots?.length ? normalSlotRate(active.slots) : null;
    return normal ? normal.price : resolveTouPrices(active.voltageLevel, active.prices).prices.normal;
  }
  const custom = parseTariffPrice(config?.electricity?.prices?.none);
  if (custom > 0) return custom;
  const normal = config?.slots?.length ? normalSlotRate(config.slots) : null;
  if (normal) return normal.price;
  return resolveTouPrices(config?.electricity?.voltageLevel, config?.electricity?.prices).prices.normal;
}
