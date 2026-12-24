"use client";

import { DatePicker } from "@/components/ui/DatePicker";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { hydrateClientMeters } from "@/lib/client-meters";
import { loadCostTemplates, type CostTemplate } from "@/lib/cost-library";
import { hydrateDevices, updateDeviceRegisters } from "@/lib/devices";
import {
  DEFAULT_VOLTAGE_LEVEL,
  evnTouSlots,
  formatTariffPrice,
  parseTariffPrice,
  resolveTouPrices,
  voltageLevelById,
  type TariffHistoryEntry,
} from "@/lib/industrial-electricity";
import { hydrateProjectSettings, saveProjectSettings } from "@/lib/project-settings";
import { readUtilityBands } from "@/lib/utility-tariff";
import { normalizeGroups, normalizeTiers, readPricingMode, tierLabel } from "@/lib/price-tiers";
import { readUtilityPricing } from "@/lib/tariff-engine";
import { vietnamNow } from "@/lib/vietnam-time";

type CostConfig = Record<string, unknown> & {
  slots?: unknown[];
  tariffHistory?: TariffHistoryEntry[];
  flatPrices?: Record<string, string>;
  utilityBands?: Record<string, unknown[]>;
  templateByUtility?: Record<string, string>;
  /** Chỉ số tính sản lượng theo mẫu đã áp (loại không phải điện). */
  indexKeyByUtility?: Record<string, string>;
  electricity?: {
    voltageLevel?: string;
    prices?: Partial<Record<"normal" | "off" | "peak" | "none", string>>;
    groups?: unknown;
    pricingMode?: string;
    tiers?: unknown;
  };
  utilityPricing?: Record<string, unknown>;
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Trang quản trị Sửa dự án → Cấu hình chi phí: quản trị viên chọn mẫu Thư viện chi phí cho từng loại điểm đo.
 * Áp mẫu = chép biểu giá vào cấu hình chi phí của dự án tại thời điểm đó: khách sửa đơn giá trong dự án không
 * ảnh hưởng mẫu, sửa mẫu trong thư viện cũng không ảnh hưởng dự án đã áp.
 */
export function ProjectCostTemplateConfig({ projectId, utilities }: { projectId: string; utilities: string[] }) {
  const [costConfig, setCostConfig] = useState<CostConfig>({});
  const [templates, setTemplates] = useState<CostTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [applyDate, setApplyDate] = useState(() => vietnamNow().date.slice(0, 10));
  const [pending, setPending] = useState<CostTemplate | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([
      hydrateProjectSettings(projectId, { force: true }).catch(() => ({})),
      loadCostTemplates().catch(() => [] as CostTemplate[]),
    ]).then(([settings, list]) => {
      if (!active) return;
      setCostConfig(record((settings as Record<string, unknown>).costConfig) as CostConfig);
      setTemplates(list);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [projectId]);

  const appliedId = (utility: string) => costConfig.templateByUtility?.[utility] ?? "";

  /** Chép biểu giá của mẫu vào cấu hình chi phí của dự án rồi lưu. */
  async function apply(template: CostTemplate) {
    setPending(null);
    const utility = template.meterType;
    const next: CostConfig = { ...costConfig, templateByUtility: { ...costConfig.templateByUtility, [utility]: template.id } };
    if (utility === "Điện" && template.electricity) {
      // Giống nút Lưu ở trang Chi phí: ghi mốc lịch sử theo ngày áp dụng để ngày trước mốc vẫn tính giá cũ.
      const effectiveDate = applyDate || vietnamNow().date.slice(0, 10);
      const base = resolveTouPrices(costConfig.electricity?.voltageLevel, costConfig.electricity?.prices);
      const baseUnknown = parseTariffPrice(costConfig.electricity?.prices?.none);
      let history = [...(costConfig.tariffHistory ?? [])];
      // Mốc "biểu giá cũ" chỉ thêm khi dự án đã từng có biểu giá điện; dự án mới chưa có biểu giá thì mẫu đầu tiên
      // áp cho toàn bộ số liệu (không chèn biểu giá EVN mặc định cho các ngày trước ngày áp dụng).
      const hadTariff = Boolean(costConfig.electricity) || Boolean(costConfig.slots?.length) || history.length > 0;
      if (hadTariff && !history.some((item) => (item.applyDate || "0000-01-01") < effectiveDate)) {
        history.push({
          applyDate: "",
          voltageLevel: costConfig.electricity ? base.levelId : DEFAULT_VOLTAGE_LEVEL,
          prices: {
            normal: formatTariffPrice(base.prices.normal),
            off: formatTariffPrice(base.prices.off),
            peak: formatTariffPrice(base.prices.peak),
            ...(baseUnknown > 0 ? { none: formatTariffPrice(baseUnknown) } : {}),
          },
          ...(Array.isArray(costConfig.slots) && costConfig.slots.length
            ? { slots: costConfig.slots as TariffHistoryEntry["slots"] }
            : {}),
          ...(normalizeGroups(costConfig.electricity?.groups).length
            ? { groups: normalizeGroups(costConfig.electricity?.groups) }
            : {}),
          pricingMode: readPricingMode(costConfig.electricity?.pricingMode),
          tiers: normalizeTiers(costConfig.electricity?.tiers),
        });
      }
      const entry: TariffHistoryEntry = {
        applyDate: effectiveDate,
        voltageLevel: template.electricity.voltageLevel as TariffHistoryEntry["voltageLevel"],
        prices: { ...template.electricity.prices },
        // Mẫu cũ chưa đặt khung giờ: chép 4 khung theo lịch EVN với đơn giá của mẫu.
        slots: template.electricity.slots.length
          ? template.electricity.slots.map((slot) => ({ ...slot }))
          : evnTouSlots(template.electricity.prices),
        ...(template.electricity.groups?.length ? { groups: template.electricity.groups.map((g) => ({ ...g })) } : {}),
        pricingMode: template.electricity.pricingMode ?? "tou",
        tiers: (template.electricity.tiers ?? []).map((tier) => ({ ...tier })),
      };
      const index = history.findIndex((item) => item.applyDate === effectiveDate);
      if (index >= 0) history[index] = entry;
      else history.push(entry);
      history = history.sort((a, b) => (a.applyDate || "").localeCompare(b.applyDate || ""));
      Object.assign(next, {
        applyDate: effectiveDate,
        slots: entry.slots,
        tariffHistory: history,
        electricity: {
          voltageLevel: entry.voltageLevel,
          prices: entry.prices,
          ...(entry.groups ? { groups: entry.groups } : {}),
          pricingMode: entry.pricingMode,
          tiers: entry.tiers,
        },
      });
    } else {
      const bands = (template.bands ?? []).map((band) => ({ ...band }));
      next.utilityBands = { ...costConfig.utilityBands, [utility]: bands };
      next.flatPrices = { ...costConfig.flatPrices, [utility]: bands[0]?.price ?? "" };
      next.utilityPricing = {
        ...costConfig.utilityPricing,
        [utility]: { mode: template.pricingMode ?? "tou", tiers: (template.tiers ?? []).map((tier) => ({ ...tier })) },
      };
      if (template.indexKey) next.indexKeyByUtility = { ...costConfig.indexKeyByUtility, [utility]: template.indexKey };
    }
    try {
      const stored = await saveProjectSettings(projectId, { costConfig: next });
      setCostConfig(record((stored as Record<string, unknown>).costConfig) as CostConfig);
      let indexNote = "";
      if (utility !== "Điện" && template.indexKey) {
        // Đồng hồ cùng loại trong dự án tính sản lượng theo chỉ số của mẫu (cờ "Cộng dồn" ở Hàm nhận dữ liệu).
        const key = template.indexKey;
        const [meters, devices] = await Promise.all([hydrateClientMeters(projectId), hydrateDevices()]);
        const deviceIds = new Set(meters.filter((meter) => meter.utility === utility && meter.deviceId).map((meter) => meter.deviceId));
        let marked = 0;
        const missing: string[] = [];
        for (const device of devices.filter((item) => deviceIds.has(item.id))) {
          const registers = device.registers ?? [];
          if (!registers.some((row) => row.address?.trim() === key)) {
            missing.push(device.sn || device.name);
            continue;
          }
          await updateDeviceRegisters(
            device.id,
            registers.map((row) => ({ ...row, cumulative: row.address?.trim() === key })),
          );
          marked += 1;
        }
        indexNote = ` Tính sản lượng theo ${key} cho ${marked} đồng hồ.${
          missing.length ? ` Đồng hồ chưa khai báo ${key}: ${missing.join(", ")}.` : ""
        }`;
      }
      setMessage({ ok: true, text: `Đã áp dụng mẫu "${template.name}" cho loại ${utility}.${indexNote}` });
    } catch (error) {
      setMessage({ ok: false, text: error instanceof Error ? error.message : "Không áp dụng được mẫu chi phí." });
    }
    window.setTimeout(() => setMessage(null), 8000);
  }

  /** Tóm tắt biểu giá đang dùng của một loại trong dự án. */
  function currentSummary(utility: string) {
    if (utility === "Điện") {
      if (!costConfig.electricity) return "Biểu giá EVN mặc định (chưa cấu hình)";
      const tou = resolveTouPrices(costConfig.electricity.voltageLevel, costConfig.electricity.prices);
      const unknown = parseTariffPrice(costConfig.electricity.prices?.none);
      const unknownText = unknown > 0 ? ` · Không xác định ${formatTariffPrice(unknown)}` : "";
      if (readPricingMode(costConfig.electricity.pricingMode) === "tiered") {
        const tiers = normalizeTiers(costConfig.electricity.tiers);
        return `Bậc thang: ${tiers.map((tier, i) => `${tierLabel(tiers, i)}: ${tier.price || "chưa đặt giá"}`).join(" · ")} đ/kWh`;
      }
      const slots = (Array.isArray(costConfig.slots) ? costConfig.slots : []) as { name?: string; from?: string; to?: string; price?: string }[];
      if (slots.length) {
        return `${slots
          .map((slot) => `${slot.name || "Khung"} ${slot.from}–${slot.to}: ${slot.price || "chưa đặt giá"}`)
          .join(" · ")} đ/kWh${unknownText}`;
      }
      return `${voltageLevelById(tou.levelId).label} · BT ${formatTariffPrice(tou.prices.normal)} · TĐ ${formatTariffPrice(
        tou.prices.off,
      )} · CĐ ${formatTariffPrice(tou.prices.peak)} đ/kWh${unknownText}`;
    }
    const bands = readUtilityBands(costConfig, utility);
    const indexKey = costConfig.indexKeyByUtility?.[utility];
    const pricing = readUtilityPricing(costConfig, utility);
    if (pricing.mode === "tiered") {
      return `${indexKey ? `Chỉ số ${indexKey} · ` : ""}Bậc thang: ${pricing.tiers
        .map((tier, i) => `${tierLabel(pricing.tiers, i, "")}: ${tier.price || "chưa đặt giá"}`)
        .join(" · ")}`;
    }
    return `${indexKey ? `Chỉ số ${indexKey} · ` : ""}${bands
      .map((band) => `${band.label || "Khung"} ${band.from}–${band.to}: ${band.price || "chưa đặt giá"}`)
      .join(" · ")}`;
  }

  if (loading) return <p className="py-16 text-center text-sm text-muted">Đang tải cấu hình chi phí...</p>;

  return (
    <div className="space-y-4">
      <section className="rounded-card border border-line/70 bg-surface p-5 shadow-card">
        <h2 className="text-[17px] leading-6 font-semibold text-ink">Mẫu chi phí của dự án</h2>
        <p className="mt-0.5 text-sm text-muted">
          Chọn mẫu trong Thư viện chi phí cho từng loại điểm đo. Áp dụng là chép biểu giá vào dự án: khách hàng chỉnh đơn
          giá trong dự án không ảnh hưởng mẫu, sửa mẫu trong thư viện cũng không ảnh hưởng dự án đã áp dụng.
        </p>
        <label className="mt-4 inline-flex flex-wrap items-center gap-2 text-sm text-ink-2">
          <span className="font-semibold">Ngày bắt đầu áp dụng (Điện)</span>
          <DatePicker
            value={applyDate}
            onChange={setApplyDate}
            ariaLabel="Ngày bắt đầu áp dụng (Điện)"
            triggerClassName="inline-flex h-9 min-w-[150px] items-center justify-between gap-2 rounded-control border border-line bg-surface px-3 text-sm text-ink outline-none hover:border-line-strong focus:border-brand"
          />
          <span className="text-xs text-muted">Dữ liệu trước ngày này vẫn tính theo biểu giá cũ.</span>
        </label>
      </section>

      {message ? (
        <p
          className={`rounded-xl border px-4 py-2.5 text-sm font-medium ${
            message.ok ? "border-brand/30 bg-brand-soft text-brand" : "border-bad/30 bg-bad-soft text-bad"
          }`}
        >
          {message.text}
        </p>
      ) : null}

      {utilities.map((utility) => {
        const options = templates.filter((item) => item.meterType === utility);
        const applied = templates.find((item) => item.id === appliedId(utility));
        const selectedId = picked[utility] ?? appliedId(utility);
        const selected = options.find((item) => item.id === selectedId);
        return (
          <section
            key={utility}
            className="rounded-card border border-line/70 bg-surface p-5 shadow-card"
          >
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-ink">{utility}</h3>
                <p className="mt-0.5 text-xs text-muted">
                  Mẫu đang áp dụng:{" "}
                  <strong className="text-ink-2">
                    {applied ? applied.name : appliedId(utility) ? "(mẫu đã bị xóa khỏi thư viện)" : "Chưa chọn"}
                  </strong>
                </p>
                <p className="mt-0.5 text-xs text-muted">Biểu giá trong dự án: {currentSummary(utility)}</p>
              </div>
              <div className="flex w-full gap-2 sm:w-auto">
                <CustomSelect
                  value={selectedId}
                  onChange={(e) => setPicked((current) => ({ ...current, [utility]: e.target.value }))}
                  className="h-10 w-full rounded-control border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-brand sm:w-72"
                >
                  <option value="">{options.length ? "-- Chọn mẫu --" : "Thư viện chưa có mẫu cho loại này"}</option>
                  {options.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </CustomSelect>
                <button
                  type="button"
                  disabled={!selected}
                  onClick={() => selected && setPending(selected)}
                  className="h-10 shrink-0 rounded-control bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50 shadow-xs transition-colors"
                >
                  Áp dụng
                </button>
              </div>
            </div>
          </section>
        );
      })}

      <ConfirmDialog
        open={Boolean(pending)}
        title="Áp dụng mẫu chi phí"
        description={
          pending
            ? pending.meterType === "Điện"
              ? `Áp dụng biểu giá điện của mẫu "${pending.name}" cho dự án từ ngày ${applyDate}? Dữ liệu trước ngày này vẫn tính theo biểu giá cũ.`
              : `Thay khung giờ và đơn giá ${pending.meterType.toLowerCase()} của dự án bằng mẫu "${pending.name}"?`
            : ""
        }
        confirmText="Áp dụng"
        danger={false}
        onConfirm={() => {
          if (pending) void apply(pending);
        }}
        onCancel={() => setPending(null)}
      />
    </div>
  );
}
