/**
 * Tính tiền dùng chung (trang chủ, Chi phí, Báo cáo, Biểu đồ): mỗi phần sản lượng → các phần theo nhóm khung giờ
 * hoặc theo bậc thang, kèm đơn giá. Một "pricer" ứng với MỘT điểm đo (bậc thang đếm sản lượng tháng riêng từng
 * điểm đo); cho sản lượng vào theo đúng thứ tự thời gian.
 */
import {
  activeElectricTariff,
  electricBandMeta,
  resolveElectricityRateAt,
  resolveUnknownPriceAt,
  type SavedElectricityCostConfig,
  type VietnamClockParts,
} from "@/lib/industrial-electricity";
import {
  GROUP_COLORS,
  createTierCounter,
  monthKeyOf,
  normalizeTiers,
  readPricingMode,
  tierBands,
  type BandMeta,
  type PriceTier,
  type PricingMode,
} from "@/lib/price-tiers";
import { priceAt, readUtilityBands } from "@/lib/utility-tariff";

export type CostSplit = { band: string; amount: number; price: number; cost: number };

const dayKeyOf = (parts: VietnamClockParts) =>
  `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;

export function createElectricPricer(config: SavedElectricityCostConfig | undefined) {
  const counter = createTierCounter();
  const tariffs = new Map<string, ReturnType<typeof activeElectricTariff>>();
  const tariffOn = (parts: VietnamClockParts) => {
    const key = dayKeyOf(parts);
    let tariff = tariffs.get(key);
    if (!tariff) {
      tariff = activeElectricTariff(config, key);
      tariffs.set(key, tariff);
    }
    return tariff;
  };
  return {
    /** Nhóm khung giờ tại thời điểm (bậc thang: một nhóm chung, nên không có phần "Không xác định"). */
    bandAt(parts: VietnamClockParts): string {
      return tariffOn(parts).mode === "tiered" ? "tiered" : resolveElectricityRateAt(config, parts).band;
    },
    /** `unknownBand`: phần điện năng không biết thuộc khung giờ nào (khoảng mất dữ liệu). */
    price(parts: VietnamClockParts, kwh: number, unknownBand = false): CostSplit[] {
      if (!(kwh > 0)) return [];
      const tariff = tariffOn(parts);
      if (tariff.mode === "tiered") {
        return counter
          .split(tariff.tiers, parts, kwh)
          .map((part) => ({ band: part.band, amount: part.amount, price: part.price, cost: part.amount * part.price }));
      }
      const rate = unknownBand
        ? { band: "none", price: resolveUnknownPriceAt(config, parts) }
        : resolveElectricityRateAt(config, parts);
      return [{ band: rate.band, amount: kwh, price: rate.price, cost: kwh * rate.price }];
    },
    isTiered(parts: VietnamClockParts) {
      return tariffOn(parts).mode === "tiered";
    },
  };
}

/** Có mốc biểu giá điện nào tính bậc thang trong khoảng ngày [from, to] không (cần đọc thêm từ đầu tháng). */
export function electricTieredBetween(config: SavedElectricityCostConfig | undefined, from: string, to: string) {
  if (activeElectricTariff(config, from).mode === "tiered") return true;
  for (const entry of config?.tariffHistory ?? []) {
    if (readPricingMode(entry.pricingMode) === "tiered" && entry.applyDate >= from && entry.applyDate <= to) return true;
  }
  return false;
}

export { electricBandMeta };

/* ---------------- Loại không phải điện ---------------- */

export type UtilityPricing = { mode: PricingMode; tiers: PriceTier[] };

/** Cách tính giá của một loại (Nước, Khí nén, …): khung giờ (mặc định) hoặc bậc thang. */
export function readUtilityPricing(costConfig: unknown, utility: string): UtilityPricing {
  const source = costConfig && typeof costConfig === "object" ? (costConfig as Record<string, unknown>) : {};
  const all = source.utilityPricing;
  const raw =
    all && typeof all === "object" && !Array.isArray(all) ? (all as Record<string, unknown>)[utility] : undefined;
  const item = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return { mode: readPricingMode(item.mode), tiers: normalizeTiers(item.tiers) };
}

export const OUTSIDE_BANDS_META: BandMeta = { id: "none", label: "Ngoài khung giờ", color: "#9aa3af" };

export function utilityBandMeta(costConfig: unknown, utility: string, unit = ""): BandMeta[] {
  const pricing = readUtilityPricing(costConfig, utility);
  if (pricing.mode === "tiered") return tierBands(pricing.tiers, unit);
  return [
    ...readUtilityBands(costConfig, utility).map((band, index) => ({
      id: band.id,
      label: band.label || `${band.from}–${band.to}`,
      color: GROUP_COLORS[index % GROUP_COLORS.length],
    })),
    OUTSIDE_BANDS_META,
  ];
}

export function createUtilityPricer(costConfig: unknown, utility: string) {
  const pricing = readUtilityPricing(costConfig, utility);
  const bands = readUtilityBands(costConfig, utility);
  const counter = createTierCounter();
  return {
    tiered: pricing.mode === "tiered",
    price(parts: VietnamClockParts, amount: number): CostSplit[] {
      if (!(amount > 0)) return [];
      if (pricing.mode === "tiered") {
        return counter
          .split(pricing.tiers, parts, amount)
          .map((part) => ({ band: part.band, amount: part.amount, price: part.price, cost: part.amount * part.price }));
      }
      const hit = priceAt(bands, parts.hour, parts.minute);
      const price = hit?.price ?? 0;
      return [{ band: hit?.band.id ?? "none", amount, price, cost: amount * price }];
    },
  };
}

/** Ngày đầu tháng của ngày `day` (YYYY-MM-DD): bậc thang cần sản lượng từ đầu tháng. */
export function monthStartOf(day: string) {
  return `${day.slice(0, 7)}-01`;
}

export { monthKeyOf };
