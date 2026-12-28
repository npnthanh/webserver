import { CHART_DARK_RED, CHART_GOLD, CHART_ORANGE, CHART_RED, currentColor } from "@/lib/chart-colors";
import { parseAppNumber } from "@/lib/number-format";

/**
 * Cách tính giá dùng chung cho Điện và các loại khác (Nước, Khí nén, …):
 * - "tou": theo khung giờ (mỗi khung một đơn giá, khung thuộc một nhóm để thống kê).
 * - "tiered": bậc thang theo sản lượng trong tháng của TỪNG điểm đo (như giá điện sinh hoạt):
 *   VD 0–100 kWh giá 1.000 đ, 100–200 kWh giá 2.000 đ, trên 200 kWh giá 3.000 đ. Sang tháng mới đếm lại từ 0.
 */
export type PricingMode = "tou" | "tiered";

/** Một bậc: từ mức của bậc trước tới `upTo` (bỏ trống = trở lên). */
export type PriceTier = { id: string; upTo: string; price: string };

/** Nhóm khung giờ (Bình thường, Thấp điểm, Cao điểm, … tự thêm / bớt) để thống kê sản lượng / chi phí. */
export type SlotGroup = { id: string; name: string; color: string };

/** Thống kê theo nhóm / bậc: id, tên, màu. */
export type BandMeta = { id: string; label: string; color: string };

export const UNKNOWN_BAND_META: BandMeta = { id: "none", label: "Không xác định", color: "#9aa3af" };

export const DEFAULT_SLOT_GROUPS: SlotGroup[] = [
  { id: "normal", name: "Bình thường", color: "#27ae60" },
  { id: "off", name: "Thấp điểm", color: "#7ec8e3" },
  { id: "peak", name: "Cao điểm", color: CHART_ORANGE },
];

export const GROUP_COLORS = ["#27ae60", "#7ec8e3", CHART_ORANGE, "#8b5cf6", CHART_RED, "#0ea5e9", CHART_GOLD, "#ec4899"];
const TIER_COLORS = ["#22c55e", "#84cc16", CHART_GOLD, CHART_ORANGE, CHART_RED, CHART_DARK_RED, "#7c3aed", "#0f766e"];

export function readPricingMode(value: unknown): PricingMode {
  return value === "tiered" ? "tiered" : "tou";
}

function text(value: unknown) {
  return typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

export function normalizeTiers(raw: unknown): PriceTier[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item, index) => ({ id: text(item.id) || `tier-${index + 1}`, upTo: text(item.upTo), price: text(item.price) }));
}

export function normalizeGroups(raw: unknown): SlotGroup[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object" && Boolean(text(item.id)))
    .map((item, index) => ({
      id: text(item.id),
      name: text(item.name) || `Nhóm ${index + 1}`,
      color: currentColor(text(item.color)) || GROUP_COLORS[index % GROUP_COLORS.length],
    }));
}

/** Bậc mặc định khi chuyển sang bậc thang (giống biểu giá sinh hoạt, đơn giá để trống cho người dùng nhập). */
export function defaultTiers(): PriceTier[] {
  return [
    { id: "tier-1", upTo: "50", price: "" },
    { id: "tier-2", upTo: "100", price: "" },
    { id: "tier-3", upTo: "200", price: "" },
    { id: "tier-4", upTo: "", price: "" },
  ];
}

const num = (value: unknown) => parseAppNumber(value, Number.NaN);

/** Mức trên của từng bậc (Infinity = trở lên). Bậc cuối luôn là "trở lên"; mức sai (không tăng dần) = trở lên. */
function tierBounds(tiers: PriceTier[]) {
  let previous = 0;
  return tiers.map((tier, index) => {
    const raw = num(tier.upTo);
    const last = index === tiers.length - 1;
    const upper = !last && Number.isFinite(raw) && raw > previous ? raw : Infinity;
    const from = previous;
    if (Number.isFinite(upper)) previous = upper;
    return { from, upper, price: Math.max(0, parseAppNumber(tier.price, 0)) };
  });
}

function formatAmount(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/\.?0+$/, "");
}

/**
 * Số bắt đầu HIỂN THỊ của bậc, theo cách ghi của EVN: bậc 1 từ 0, bậc sau = mức cuối bậc trước + 1
 * (bậc 1 đến 100 thì bậc 2 "từ 101"). Chỉ để hiển thị; cách tính không đổi (kWh thứ 101 trở đi thuộc bậc 2).
 * Mức lẻ (VD 100,5) thì giữ nguyên số.
 */
function displayStart(from: number) {
  return from > 0 && Number.isInteger(from) ? from + 1 : from;
}

/** Nhãn bậc: "Bậc 1 (0–100 kWh)", "Bậc 2 (101–200 kWh)", bậc cuối "Bậc 4 (từ 201 kWh trở lên)". */
export function tierLabel(tiers: PriceTier[], index: number, unit = "kWh") {
  const bound = tierBounds(tiers)[index];
  if (!bound) return `Bậc ${index + 1}`;
  const range = Number.isFinite(bound.upper)
    ? `${formatAmount(displayStart(bound.from))}–${formatAmount(bound.upper)}${unit ? ` ${unit}` : ""}`
    : `từ ${formatAmount(displayStart(bound.from))}${unit ? ` ${unit}` : ""} trở lên`;
  return `Bậc ${index + 1} (${range})`;
}

export function tierBandId(index: number) {
  return `tier-${index + 1}`;
}

export function tierBands(tiers: PriceTier[], unit = "kWh"): BandMeta[] {
  return tiers.map((_, index) => ({
    id: tierBandId(index),
    label: tierLabel(tiers, index, unit),
    color: TIER_COLORS[index % TIER_COLORS.length],
  }));
}

export type TierSplit = { band: string; amount: number; price: number };

/**
 * Chia `amount` (dùng thêm) theo bậc, biết trước trong tháng đã dùng `usedBefore`.
 * VD bậc 0–100 / trên 100, đã dùng 90, thêm 30 → 10 theo bậc 1 + 20 theo bậc 2.
 * Bậc cuối (trở lên) nhận phần còn lại.
 */
export function splitByTiers(tiers: PriceTier[], usedBefore: number, amount: number): TierSplit[] {
  if (!(amount > 0)) return [];
  // Chưa đặt bậc nào: vẫn đếm sản lượng, đơn giá 0.
  if (!tiers.length) return [{ band: "none", amount, price: 0 }];
  const bounds = tierBounds(tiers);
  const out: TierSplit[] = [];
  let start = Math.max(0, usedBefore);
  let left = amount;
  bounds.forEach((bound, index) => {
    if (left <= 0) return;
    const isLast = index === bounds.length - 1;
    const upper = isLast ? Infinity : bound.upper;
    if (start >= upper) return;
    const take = Math.min(left, upper - start);
    if (take <= 0) return;
    out.push({ band: tierBandId(index), amount: take, price: bound.price });
    start += take;
    left -= take;
  });
  return out;
}

/** Kiểm tra bậc thang: mức không tăng dần, bậc chưa có giá (bậc cuối là "trở lên", không cần mức). */
export function tierIssues(tiers: PriceTier[]) {
  const problems: string[] = [];
  let previous = 0;
  tiers.slice(0, -1).forEach((tier, index) => {
    const raw = num(tier.upTo);
    if (!Number.isFinite(raw)) problems.push(`Bậc ${index + 1}: chưa nhập mức "đến"`);
    else if (raw <= previous) problems.push(`Bậc ${index + 1}: mức "đến" phải lớn hơn ${formatAmount(previous)}`);
    else previous = raw;
  });
  const missing = tiers.filter((tier) => !(parseAppNumber(tier.price, 0) > 0)).length;
  return { problems, missing };
}

/** Mức "từ" của từng bậc (để hiển thị trong bảng). */
export function tierStarts(tiers: PriceTier[]) {
  return tierBounds(tiers).map((bound) => formatAmount(displayStart(bound.from)));
}

/** Khoá tháng (giờ Việt Nam) để đếm sản lượng bậc thang. */
export function monthKeyOf(parts: { year: number; month: number }) {
  return `${parts.year}-${String(parts.month).padStart(2, "0")}`;
}

/** Bộ đếm sản lượng trong tháng của MỘT điểm đo để chia bậc. */
export function createTierCounter() {
  const used = new Map<string, number>();
  return {
    split(tiers: PriceTier[], parts: { year: number; month: number }, amount: number) {
      const key = monthKeyOf(parts);
      const before = used.get(key) ?? 0;
      used.set(key, before + Math.max(0, amount));
      return splitByTiers(tiers, before, amount);
    },
  };
}
