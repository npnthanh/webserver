import { dbFetch, emitDbChange } from "@/lib/db-client";
import type { UtilityBand } from "@/lib/utility-tariff";
import { normalizeSlotDays } from "@/lib/industrial-electricity";
import {
  normalizeGroups,
  normalizeTiers,
  readPricingMode,
  type PriceTier,
  type PricingMode,
  type SlotGroup,
} from "@/lib/price-tiers";

/**
 * Thư viện chi phí (Cấu hình → Thư viện chi phí): nhiều mẫu biểu giá có tên theo loại điểm đo.
 * Dự án chọn mẫu ở Cấu hình → Chi phí để chép biểu giá vào cấu hình của dự án.
 */
export type CostTemplateSlot = {
  id: string;
  name: string;
  color: string;
  from: string;
  to: string;
  price: string;
  /** Nhóm để thống kê (id trong danh sách nhóm của biểu giá; mặc định Bình thường / Thấp điểm / Cao điểm). */
  bandGroup?: string;
  /** Có áp dụng ngày Chủ nhật không (mặc định có). */
  applySunday?: boolean;
  /** Ngày trong tuần áp dụng (0 = Chủ nhật … 6 = Thứ 7). */
  days?: number[];
};

export type CostTemplate = {
  id: string;
  name: string;
  /** Loại điểm đo (Điện, Nước, …) */
  meterType: string;
  /** Điện: các khung giờ tự đặt (tên, giờ, nhóm, đơn giá) + đơn giá điện năng không xác định (prices.none). */
  electricity?: {
    voltageLevel: string;
    prices: { normal: string; off: string; peak: string; none: string };
    slots: CostTemplateSlot[];
    /** Nhóm khung giờ tự đặt (bỏ trống = 3 nhóm mặc định). */
    groups?: SlotGroup[];
    pricingMode?: PricingMode;
    tiers?: PriceTier[];
  };
  /** Loại khác: "tiered" = bậc thang theo sản lượng tháng (thay cho khung giờ). */
  pricingMode?: PricingMode;
  tiers?: PriceTier[];
  /** Loại khác: khung giờ và đơn giá. */
  bands?: UtilityBand[];
  /** Loại khác: chỉ số cộng dồn tính sản lượng (tên thông số gateway, VD "Vm3"). */
  indexKey?: string;
};

function text(value: unknown) {
  return typeof value === "string" ? value : typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

function record(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export function normalizeCostTemplates(payload: unknown): CostTemplate[] {
  const list = record(payload).templates;
  if (!Array.isArray(list)) return [];
  return list
    .map((raw) => {
      const item = record(raw);
      const electricity = record(item.electricity);
      const prices = record(electricity.prices);
      const template: CostTemplate = {
        id: text(item.id).trim(),
        name: text(item.name).trim(),
        meterType: text(item.meterType).trim(),
        ...(text(item.indexKey).trim() ? { indexKey: text(item.indexKey).trim() } : {}),
      };
      if (item.electricity) {
        template.electricity = {
          voltageLevel: text(electricity.voltageLevel),
          prices: { normal: text(prices.normal), off: text(prices.off), peak: text(prices.peak), none: text(prices.none) },
          slots: (Array.isArray(electricity.slots) ? electricity.slots : []).map((slotRaw, index) => {
            const slot = record(slotRaw);
            return {
              id: text(slot.id) || `slot-${index + 1}`,
              name: text(slot.name),
              color: text(slot.color) || "#64748b",
              from: text(slot.from),
              to: text(slot.to),
              price: text(slot.price),
              ...(text(slot.bandGroup) ? { bandGroup: text(slot.bandGroup) } : {}),
              ...(typeof slot.applySunday === "boolean" ? { applySunday: slot.applySunday } : {}),
              ...(normalizeSlotDays(slot.days) ? { days: normalizeSlotDays(slot.days)! } : {}),
            };
          }),
          ...(normalizeGroups(electricity.groups).length ? { groups: normalizeGroups(electricity.groups) } : {}),
          ...(readPricingMode(electricity.pricingMode) === "tiered" ? { pricingMode: "tiered" as const } : {}),
          ...(normalizeTiers(electricity.tiers).length ? { tiers: normalizeTiers(electricity.tiers) } : {}),
        };
      }
      if (readPricingMode(item.pricingMode) === "tiered") template.pricingMode = "tiered";
      if (normalizeTiers(item.tiers).length) template.tiers = normalizeTiers(item.tiers);
      if (Array.isArray(item.bands)) {
        template.bands = item.bands.map((bandRaw, index) => {
          const band = record(bandRaw);
          return {
            id: text(band.id) || `band-${index + 1}`,
            label: text(band.label),
            from: text(band.from),
            to: text(band.to),
            price: text(band.price),
          };
        });
      }
      return template;
    })
    .filter((item) => item.id && item.name && item.meterType);
}

export async function loadCostTemplates() {
  return normalizeCostTemplates(await dbFetch<unknown>("cost-library"));
}

export async function saveCostTemplates(templates: CostTemplate[]) {
  const saved = await dbFetch<unknown>("cost-library", {
    method: "POST",
    body: JSON.stringify({ templates }),
  });
  emitDbChange("cost-library");
  return normalizeCostTemplates(saved);
}
