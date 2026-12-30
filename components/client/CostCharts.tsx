"use client";

import { PointSelectionBar, SaveSelectionButton } from "@/components/client/ChartSelectionContext";
import { POINT_COLORS } from "@/lib/chart-colors";
import { readChartSelections, saveChartSelections } from "@/lib/chart-selections";
import { useParams } from "next/navigation";
import { CARD, CardTitle, KIND_TONE, TABLE_HEAD } from "@/components/ui/surfaces";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChartTimeline } from "@/components/client/ChartTimeline";
import { ChartDataTable, type ChartViewMode } from "@/components/client/ChartViewToolbar";
import { useRefreshFeedback } from "@/components/client/RefreshFeedback";
import { useChartSize } from "@/components/client/useChartSize";
import { exportToExcel } from "@/lib/excel-export";
import { axisLabelPad, fitTextSize, niceAxis } from "@/lib/chart-ticks";
import { formatAppNumber, keepNumbers } from "@/lib/number-format";
import {
  DEFAULT_TIME_FILTER,
  TimeFilterBar,
  timeFilterSpan,
  getTimeFilterLabel,
  getTimeFilterPeriods,
  periodIndexForInstant,
  type TimeFilterValue,
} from "@/components/client/TimeFilterBar";
import {
  containingMeters,
  hydrateClientMeters,
  loadClientMeters,
  orderMetersByTree,
  ownShares,
  type ClientMeter,
} from "@/lib/client-meters";
import {
  loadProjectGatewayEnergySlots,
  loadProjectGatewaySamples,
  type GatewayEnergySlot,
  type ProjectGatewaySample,
} from "@/lib/gateway-series";
import { declaredParamsForType, hydrateDevices, loadDevices, type CatalogDevice } from "@/lib/devices";
import { consumptionUnitWith } from "@/lib/report-config";
import { readUtilityBands } from "@/lib/utility-tariff";
import {
  activeElectricTariff,
  formatTariffPrice,
  resolveTouPrices,
  voltageLevelById,
  type SavedElectricityCostConfig,
  type VoltageLevelId,
  type VietnamClockParts,
} from "@/lib/industrial-electricity";
import {
  createElectricPricer,
  createUtilityPricer,
  electricBandMeta,
  electricTieredBetween,
  monthStartOf,
  readUtilityPricing,
  utilityBandMeta,
} from "@/lib/tariff-engine";
import { walkEnergySlots, walkIndexSamples } from "@/lib/energy-slots";
import { hydrateProjectSettings } from "@/lib/project-settings";
import { hydrateProjects, resolveMeterTypes, type MeterType } from "@/lib/projects";
import { vietnamFromStored } from "@/lib/vietnam-time";

type CostPoint = {
  id: string;
  code: string;
  name: string;
  energy: string;
  color: string;
  deviceId?: string;
};

const ENERGY_KIND_META: Record<string, "bolt" | "heat" | "air" | "steam" | "water"> = {
  Điện: "bolt",
  Nhiệt: "heat",
  "Khí nén": "air",
  Hơi: "steam",
  Nước: "water",
};

type CostBar = { key: string | number; label: string; light: number; dark: number };
/** Theo nhóm khung giờ / bậc (id → giá trị). */
type BandTotals = Record<string, number>;

function formatVnd(n: number) {
  return formatAppNumber(Math.round(n), { maxDecimals: 0 });
}

function formatKwh(n: number) {
  return formatAppNumber(n, { maxDecimals: 3 });
}

const sumValues = (values: BandTotals) => Object.values(values).reduce((sum, value) => sum + value, 0);

function emptyBars(filter: TimeFilterValue): CostBar[] {
  return getTimeFilterPeriods(filter).map((period) => ({ key: period.key, label: period.label, light: 0, dark: 0 }));
}

/**
 * Điện của MỘT điểm đo: tiền theo kỳ + theo nhóm khung giờ / bậc. `slots` có thể gồm cả các khung trước kỳ đang xem
 * (từ đầu tháng, để biết bậc thang) — phần ngoài kỳ chỉ dùng để đếm, không cộng vào kết quả.
 */
function costBarsFromSlots(filter: TimeFilterValue, slots: GatewayEnergySlot[], config: SavedElectricityCostConfig | undefined) {
  const bars = emptyBars(filter);
  const cost: BandTotals = {};
  const amount: BandTotals = {};
  const pricer = createElectricPricer(config);
  const days = new Set<string>();
  let count = 0;
  const { lastIndexKwh } = walkEnergySlots(slots, (parts: VietnamClockParts) => pricer.bandAt(parts), {
    slot: (at) => {
      const bucket = periodIndexForInstant(filter, at, bars.length);
      if (bucket < 0) return;
      bars[bucket].light += 1;
      count += 1;
      const parts = vietnamFromStored(at);
      if (parts) days.add(parts.date);
    },
    energy: (at, delta, unknownBand) => {
      const parts = delta > 0 ? vietnamFromStored(at) : null;
      if (!parts) return;
      const splits = pricer.price(parts, delta, unknownBand);
      const bucket = periodIndexForInstant(filter, at, bars.length);
      if (bucket < 0) return;
      for (const split of splits) {
        bars[bucket].dark += split.cost;
        cost[split.band] = (cost[split.band] ?? 0) + split.cost;
        amount[split.band] = (amount[split.band] ?? 0) + split.amount;
      }
    },
  });
  return { bars, cost, amount, sampleDays: days.size, slotCount: count, lastIndexKwh };
}

/**
 * Loại không phải điện: mỗi lần chỉ số cộng dồn tăng, phần tăng tính theo khung giờ tại thời điểm đọc (giờ Việt
 * Nam) hoặc theo bậc thang của tháng. Chỉ số giảm (thay / reset đồng hồ) thì bắt đầu lại, không trừ ra âm.
 */
function utilityCostFromSamples(
  filter: TimeFilterValue,
  samples: { at: string; values: Record<string, number> }[],
  indexKey: string | undefined,
  costConfig: unknown,
  utility: string,
) {
  const bars = emptyBars(filter);
  const cost: BandTotals = {};
  const amount: BandTotals = {};
  const pricer = createUtilityPricer(costConfig, utility);
  let count = 0;
  const days = new Set<string>();
  const last = walkIndexSamples(
    samples.map((sample) => ({ at: sample.at, value: indexKey ? sample.values[indexKey] : undefined })),
    {
      sample: (at) => {
        const bucket = periodIndexForInstant(filter, at, bars.length);
        if (bucket < 0) return;
        count += 1;
        bars[bucket].light += 1;
        const parts = vietnamFromStored(at);
        if (parts) days.add(parts.date);
      },
      increase: (at, delta) => {
        const parts = vietnamFromStored(at);
        if (!parts) return;
        const splits = pricer.price(parts, delta);
        const bucket = periodIndexForInstant(filter, at, bars.length);
        if (bucket < 0) return;
        for (const split of splits) {
          bars[bucket].dark += split.cost;
          cost[split.band] = (cost[split.band] ?? 0) + split.cost;
          amount[split.band] = (amount[split.band] ?? 0) + split.amount;
        }
      },
    },
  );
  return { bars, cost, amount, last, count, days: days.size };
}

/** Ngày trước `day` (YYYY-MM-DD). */
function dayBefore(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

function costLabel(energy: string) {
  if (energy === "Nhiệt") return "Chi phí nhiệt năng";
  if (energy === "Khí nén") return "Chi phí khí nén";
  if (energy === "Hơi") return "Chi phí hơi";
  if (energy === "Nước") return "Chi phí nước";
  return "Chi phí điện năng";
}

function costSeriesForFilter(filter: TimeFilterValue) {
  return getTimeFilterPeriods(filter).map((period) => ({
    key: period.key,
    label: period.label,
    light: 0,
    dark: 0,
  }));
}

export function CostCharts() {
  const params = useParams<{ id: string }>();
  const projectId = params?.id ?? "default";
  const [energyKinds, setEnergyKinds] = useState<MeterType[]>(() => resolveMeterTypes(null));
  const [energy, setEnergy] = useState<string>("Điện");
  const [timeFilter, setTimeFilter] = useState<TimeFilterValue>(() => ({
    ...DEFAULT_TIME_FILTER,
    mode: "day",
  }));
  const [allPoints, setAllPoints] = useState<CostPoint[]>([]);
  /** Cây điểm đo của dự án: để không cộng trùng điểm cha và điểm con. */
  const [meterTree, setMeterTree] = useState<ClientMeter[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [view, setView] = useState<ChartViewMode>("chart");
  const [showSum, setShowSum] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [slots, setSlots] = useState<GatewayEnergySlot[]>([]);
  const [voltageLevel, setVoltageLevel] = useState<VoltageLevelId>("kv-under-6");
  const [savedCostConfig, setSavedCostConfig] = useState<SavedElectricityCostConfig | undefined>(undefined);
  /** Điểm đo đã lưu (nút "Lưu lựa chọn") theo loại chi phí, khoá "cost:<loại>". */
  const [savedPoints, setSavedPoints] = useState<Record<string, string[]>>({});
  /** Bậc thang: dữ liệu từ đầu tháng tới trước kỳ đang xem (để biết sản lượng đã dùng trong tháng). */
  const [leadSlots, setLeadSlots] = useState<GatewayEnergySlot[]>([]);
  const [leadSamples, setLeadSamples] = useState<ProjectGatewaySample[]>([]);
  // Loại không phải điện: sản lượng lấy từ chỉ số "Cộng dồn" của đồng hồ (mẫu gateway trong kỳ).
  const [devices, setDevices] = useState<CatalogDevice[]>(loadDevices);
  const [utilitySamples, setUtilitySamples] = useState<ProjectGatewaySample[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const refresh = useRefreshFeedback(() => setReloadKey((value) => value + 1));
  const refreshDone = refresh.done;
  const [pointsOpen, setPointsOpen] = useState(false);
  const [range, setRange] = useState({ start: 0, end: 30 });
  const monthAligned = useRef(false);
  const filterTouched = useRef(false);
  const selectionTouched = useRef(false);
  const lastFilterKeyRef = useRef<string>("");

  useEffect(() => {
    monthAligned.current = false;
    filterTouched.current = false;
    selectionTouched.current = false;
  }, [projectId]);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") {
        setReloadKey((value) => value + 1);
      }
    };
    const timer = window.setInterval(tick, 15_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const reload = () => {
      void Promise.all([
        hydrateProjects(),
        hydrateClientMeters(projectId),
        hydrateProjectSettings(projectId),
      ]).then(([projects, meterRows, settings]) => {
        if (!active) return;
        const saved = settings.costConfig as SavedElectricityCostConfig | undefined;
        setSavedCostConfig(saved);
        setSavedPoints(readChartSelections(settings).points);
        setVoltageLevel(resolveTouPrices(saved?.electricity?.voltageLevel, saved?.electricity?.prices).levelId);
        const project = projects.find((item) => item.id === projectId);
        const types = resolveMeterTypes(project);
        setEnergyKinds(types);
        setEnergy((current) => (types.includes(current) ? current : types[0] ?? "Điện"));
        const meters = orderMetersByTree(meterRows.length ? meterRows : loadClientMeters(projectId));
        setMeterTree(meters);
        if (!meters.length) {
          setAllPoints([]);
          return;
        }
        setAllPoints(
          meters.map((meter, index) => ({
            id: meter.id,
            code: meter.code,
            name: meter.name,
            energy: meter.utility,
            color: POINT_COLORS[index % POINT_COLORS.length],
            deviceId: meter.deviceId ?? undefined,
          })),
        );
      });
    };
    reload();
    window.addEventListener("ems-client-meters-changed", reload);
    return () => {
      active = false;
      window.removeEventListener("ems-client-meters-changed", reload);
    };
  }, [projectId, reloadKey]);

  useEffect(() => {
    const span = timeFilterSpan(timeFilter);
    const filterKey = `${projectId}:${timeFilter.mode}:${span.from}:${span.to}`;
    const isSameFilter = lastFilterKeyRef.current === filterKey;
    lastFilterKeyRef.current = filterKey;
    let active = true;
    const requestedAt = Date.now();
    void loadProjectGatewayEnergySlots(projectId, span.from, span.to).then((summary) => {
      if (!active) return;
      setSlots((prev) =>
        isSameFilter && summary.slots.length === 0 && prev.length > 0 ? prev : summary.slots,
      );
      refreshDone(requestedAt);
      if (filterTouched.current) return;
      if (summary.slots.length > 0) {
        monthAligned.current = true;
        return;
      }
      if (monthAligned.current || !summary.latest) return;
      const parts = vietnamFromStored(summary.latest.at);
      monthAligned.current = true;
      if (!parts) return;
      if (timeFilter.mode === "day" && timeFilter.date !== parts.date) {
        setTimeFilter((current) => ({
          ...current,
          mode: "day",
          date: parts.date,
          month: parts.monthKey,
          year: parts.year,
        }));
      } else if (timeFilter.mode === "month" && timeFilter.month !== parts.monthKey) {
        setTimeFilter((current) => ({ ...current, mode: "month", month: parts.monthKey, year: parts.year }));
      }
    });
    return () => {
      active = false;
    };
  }, [projectId, timeFilter, reloadKey, refreshDone]);

  const isElectric = energy === "Điện";

  useEffect(() => {
    const reloadDevices = () => void hydrateDevices().then(setDevices);
    reloadDevices();
    window.addEventListener("ems-devices-changed", reloadDevices);
    return () => window.removeEventListener("ems-devices-changed", reloadDevices);
  }, []);

  const pointsForEnergy = useMemo(
    () => allPoints.filter((p) => p.energy === energy),
    [allPoints, energy],
  );
  /** Loại không phải điện: chỉ cần chỉ số cộng dồn của các điểm đo thuộc loại đang xem. */
  const utilityPointIds = isElectric ? "" : pointsForEnergy.map((point) => point.id).join(",");
  const utilityIndexKeys = isElectric
    ? ""
    : [
        ...new Set(
          pointsForEnergy.flatMap((point) => {
            const device = point.deviceId ? devices.find((item) => item.id === point.deviceId) : undefined;
            const key = device?.registers?.find((row) => row.cumulative && row.address?.trim())?.address.trim();
            return key ? [key] : [];
          }),
        ),
      ].join(",");

  useEffect(() => {
    if (isElectric) return;
    let active = true;
    const span = timeFilterSpan(timeFilter);
    void loadProjectGatewaySamples(projectId, {
      from: span.from,
      to: span.to,
      points: utilityPointIds.split(",").filter(Boolean),
      keys: utilityIndexKeys.split(",").filter(Boolean),
    }).then((rows) => {
      if (active) setUtilitySamples(rows);
    });
    return () => {
      active = false;
    };
  }, [projectId, timeFilter, reloadKey, isElectric, utilityPointIds, utilityIndexKeys]);

  const declaredParams = useMemo(
    () => (isElectric ? [] : declaredParamsForType(devices, energy)),
    [devices, energy, isElectric],
  );
  /** Loại không phải điện chưa đặt đơn giá nào (khung giờ hoặc bậc thang). */
  const utilityNoPrice = useMemo(() => {
    if (isElectric) return false;
    const pricing = readUtilityPricing(savedCostConfig, energy);
    return pricing.mode === "tiered"
      ? pricing.tiers.every((tier) => !tier.price.trim())
      : readUtilityBands(savedCostConfig, energy).every((band) => !band.price.trim());
  }, [isElectric, savedCostConfig, energy]);
  /** Đơn vị sản lượng (Điện: kWh; loại khác: theo chỉ số cộng dồn đã khai báo). */
  const amountUnit = isElectric ? "kWh" : consumptionUnitWith(energy, declaredParams) || "đơn vị";


  const filteredPoints = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return pointsForEnergy;
    return pointsForEnergy.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q),
    );
  }, [pointsForEnergy, query]);

  useEffect(() => {
    setSelectedIds((current) => {
      const kept = current.filter((id) => pointsForEnergy.some((p) => p.id === id));
      if (selectionTouched.current) return kept;
      const saved = savedPoints[`cost:${energy}`]?.filter((id) => pointsForEnergy.some((p) => p.id === id));
      if (saved?.length) return saved;
      const linked = pointsForEnergy.filter((point) => slots.some((slot) => slot.meterPointId === point.id));
      if (linked.length > 0 && !kept.some((id) => linked.some((point) => point.id === id))) {
        return linked.slice(0, 1).map((point) => point.id);
      }
      if (kept.length > 0) return kept;
      const source = linked.length > 0 ? linked : pointsForEnergy;
      return source.slice(0, 1).map((point) => point.id);
    });
  }, [pointsForEnergy, slots, savedPoints, energy]);

  const selectedPoints = useMemo(
    () => pointsForEnergy.filter((p) => selectedIds.includes(p.id)),
    [pointsForEnergy, selectedIds],
  );

  /** Điểm đo đang chọn nằm trong một điểm cha cũng đang chọn: vẫn hiện riêng nhưng không cộng vào tổng. */
  const inside = useMemo(
    () => containingMeters(meterTree, selectedPoints.map((point) => point.id)),
    [meterTree, selectedPoints],
  );

  const { span, tiered, activeTariff } = useMemo(() => {
    const range = timeFilterSpan(timeFilter);
    return {
      span: range,
      tiered: isElectric
        ? electricTieredBetween(savedCostConfig, range.from, range.to)
        : readUtilityPricing(savedCostConfig, energy).mode === "tiered",
      activeTariff: isElectric ? activeElectricTariff(savedCostConfig, range.to) : null,
    };
  }, [timeFilter, isElectric, savedCostConfig, energy]);
  const leadFrom = monthStartOf(span.from);
  const leadTo = tiered && span.from > leadFrom ? dayBefore(span.from) : "";

  useEffect(() => {
    if (!leadTo) return;
    let active = true;
    if (isElectric) {
      void loadProjectGatewayEnergySlots(projectId, leadFrom, leadTo).then((summary) => {
        if (active) setLeadSlots(summary.slots);
      });
    } else {
      void loadProjectGatewaySamples(projectId, {
        from: leadFrom,
        to: leadTo,
        points: utilityPointIds.split(",").filter(Boolean),
        keys: utilityIndexKeys.split(",").filter(Boolean),
      }).then((rows) => {
        if (active) setLeadSamples(rows);
      });
    }
    return () => {
      active = false;
    };
  }, [projectId, isElectric, leadFrom, leadTo, reloadKey, utilityPointIds, utilityIndexKeys]);

  const series = useMemo(
    () => {
      if (!isElectric) {
        // Chi phí = phần chỉ số cộng dồn tăng thêm × đơn giá của khung giờ / bậc tại thời điểm tăng.
        return selectedPoints.map((point) => {
          const device = point.deviceId ? devices.find((item) => item.id === point.deviceId) : undefined;
          const indexKey = device?.registers?.find((row) => row.cumulative && row.address?.trim())?.address.trim();
          const result = utilityCostFromSamples(
            timeFilter,
            [...(leadTo ? leadSamples : []), ...utilitySamples]
              .filter((sample) => sample.meterPointId === point.id)
              .sort((a, b) => a.at.localeCompare(b.at)),
            indexKey,
            savedCostConfig,
            energy,
          );
          return {
            point,
            bars: result.bars,
            cost: result.cost,
            amount: result.amount,
            sampleDays: result.days,
            slotCount: result.count,
            lastIndexKwh: result.last ?? 0,
            hasIndex: Boolean(indexKey),
          };
        });
      }
      return selectedPoints.map((point) => {
        const result = costBarsFromSlots(
          timeFilter,
          [...(leadTo ? leadSlots : []), ...slots].filter((slot) => slot.meterPointId === point.id),
          savedCostConfig,
        );
        return {
          point,
          bars: result.bars,
          cost: result.cost,
          amount: result.amount,
          sampleDays: result.sampleDays,
          slotCount: result.slotCount,
          lastIndexKwh: result.lastIndexKwh,
          hasIndex: true,
        };
      });
    },
    [slots, leadSlots, leadSamples, leadTo, selectedPoints, timeFilter, isElectric, devices, utilitySamples, savedCostConfig, energy],
  );
  /** Điểm đo không phải điện chưa chọn chỉ số tính sản lượng (chi phí sẽ bằng 0). */
  const pointsWithoutIndex = isElectric ? [] : series.filter((item) => !item.hasIndex).map((item) => item.point);

  const primaryBars = series[0]?.bars ?? costSeriesForFilter(timeFilter);
  const barCount = primaryBars.length;

  useEffect(() => {
    setRange({ start: 0, end: Math.max(barCount - 1, 0) });
  }, [timeFilter, barCount]);

  const visibleIndices = useMemo(() => {
    const start = Math.max(0, Math.min(range.start, barCount - 1));
    const end = Math.max(start, Math.min(range.end, barCount - 1));
    return Array.from({ length: end - start + 1 }, (_, i) => start + i);
  }, [barCount, range.end, range.start]);
  const counted = useMemo(() => series.filter((item) => !inside.has(item.point.id)), [inside, series]);
  const grandTotal = counted.reduce(
    (sum, item) => sum + item.bars.reduce((s, b) => s + b.dark, 0),
    0,
  );
  const pointTotals = useMemo(
    () =>
      series.map((item) => ({
        point: item.point,
        total: item.bars.reduce((s, b) => s + b.dark, 0),
      })),
    [series],
  );

  /** Tiền / sản lượng theo nhóm khung giờ / bậc, cộng mọi điểm đo đang chọn (không cộng trùng điểm con). */
  const tou = useMemo(() => {
    const out: BandTotals = {};
    for (const item of counted) for (const [band, value] of Object.entries(item.cost)) out[band] = (out[band] ?? 0) + value;
    return out;
  }, [counted]);
  const kwh = useMemo(() => {
    const out: BandTotals = {};
    for (const item of counted) for (const [band, value] of Object.entries(item.amount)) out[band] = (out[band] ?? 0) + value;
    return out;
  }, [counted]);
  const totalAmount = sumValues(kwh);

  const customSlots = savedCostConfig?.slots ?? [];
  const tariffLabel = tiered
    ? "Bậc thang theo sản lượng tháng của từng điểm đo"
    : !isElectric
      ? "Theo khung giờ"
      : customSlots.length
        ? `Biểu giá theo ${customSlots.length} khung giờ tự đặt (${activeTariff?.groups.length ?? 3} nhóm)`
        : voltageLevelById(voltageLevel).label;
  /** Dòng thống kê: nhóm / bậc của biểu giá + mục phát sinh khác; "Không xác định" chỉ hiện khi có. */
  const bandRows = useMemo(() => {
    const metas = isElectric ? electricBandMeta(savedCostConfig, span) : utilityBandMeta(savedCostConfig, energy, amountUnit);
    const rows = metas.filter(
      (meta) => (tiered ? meta.id.startsWith("tier-") || (kwh[meta.id] ?? 0) > 0 : meta.id !== "none") || (kwh[meta.id] ?? 0) > 0,
    );
    for (const id of Object.keys(kwh)) {
      if (!rows.some((row) => row.id === id) && (kwh[id] ?? 0) > 0) {
        rows.push(metas.find((meta) => meta.id === id) ?? { id, label: id === "none" ? "Chưa đặt giá" : id, color: "#94a3b8" });
      }
    }
    if (isElectric && !tiered && !rows.some((row) => row.id === "none")) {
      rows.push(metas.find((meta) => meta.id === "none") ?? { id: "none", label: "Không xác định", color: "#9aa3af" });
    }
    return rows;
  }, [isElectric, savedCostConfig, span, energy, amountUnit, tiered, kwh]);

  function togglePoint(id: string) {
    selectionTouched.current = true;
    setSelectedIds((current) => {
      if (current.includes(id)) {
        return current.filter((item) => item !== id);
      }
      return [...current, id];
    });
  }

  function selectAllVisible() {
    selectionTouched.current = true;
    setSelectedIds(filteredPoints.map((p) => p.id));
  }

  function clearSelection() {
    selectionTouched.current = true;
    setSelectedIds([]);
  }

  const exportCsv = () => {
    const periodName = getTimeFilterLabel(timeFilter);
    exportToExcel({
      filename: `chi-phi-${energy}-${periodName}`,
      sheetName: `Chi phí ${energy}`,
      title: `Chi tiết chi phí ${energy.toLowerCase()} — Kỳ: ${periodName}`,
      columns: [
        { header: "Thời điểm", width: 22 },
        ...selectedPoints.map((p) => ({
          header: `(${p.code}) ${p.name} (VNĐ)`,
          width: 26,
        })),
      ],
      rows: visibleIndices.map((idx) => [
        primaryBars[idx]?.label ?? "",
        ...series.map((s) => Math.round(s.bars[idx]?.dark ?? 0)),
      ]),
    });
  };

  return (
    <div className="h-full min-h-0 bg-canvas">
    <div className="mx-auto flex h-full min-h-0 w-full max-w-[1920px] md:gap-4 md:p-4 lg:px-8 lg:py-5">
      {pointsOpen ? (
        <button
          type="button"
          aria-label="Đóng danh sách điểm đo"
          className="fixed inset-0 z-30 bg-ink/40 md:hidden"
          onClick={() => setPointsOpen(false)}
        />
      ) : null}
      <aside
        className={`${
          pointsOpen ? "fixed inset-y-0 left-0 z-40 flex" : "hidden"
        } w-[min(280px,85vw)] shrink-0 flex-col overflow-y-auto border-line/70 bg-surface shadow-xl md:relative md:z-0 md:flex md:w-[230px] md:rounded-card md:border md:shadow-card lg:w-[290px]`}
      >
        {/* Đầu ngăn kéo chỉ cần trên điện thoại (để có nút đóng), giống trang Biểu đồ. */}
        <div className="border-b border-line px-5 py-3 md:hidden">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[17px] leading-6 font-semibold text-ink">Điểm đo</h2>
            <button
              type="button"
              onClick={() => setPointsOpen(false)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-subtle md:hidden"
              aria-label="Đóng"
            >
              ×
            </button>
          </div>
        </div>

        <div className="px-4 pt-4 lg:px-5 lg:pt-5">
          <p className="mb-1.5 text-sm font-medium text-ink">Loại chi phí</p>
          <div className="flex h-10 items-center rounded-control border border-line bg-subtle px-3 text-sm font-medium text-ink-2">
            {costLabel(energy)}
          </div>
        </div>

        <div className="flex flex-1 flex-col p-4 lg:p-5">
          <h2 className="mb-3 text-[17px] leading-6 font-semibold text-ink">
            Danh sách điểm đo <span className="text-sm font-normal text-muted">· {energy}</span>
          </h2>
          <label className="relative mb-3 block">
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted">
              <SearchIcon className="h-3.5 w-3.5" />
            </span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm điểm đo..."
              className="h-10 w-full rounded-control border border-line bg-surface pr-3 pl-9 text-sm outline-none placeholder:text-muted focus:border-brand transition-colors"
            />
          </label>
          <PointSelectionBar
            selected={selectedPoints.length}
            total={filteredPoints.length}
            allSelected={filteredPoints.every((p) => selectedIds.includes(p.id))}
            onSelectAll={selectAllVisible}
            onClear={clearSelection}
          />
          <ul className="-mx-2 min-h-[176px] flex-1 space-y-0.5 overflow-y-auto">
            {filteredPoints.length === 0 ? (
              <li className="py-8 text-center text-sm text-muted">
                Không có điểm đo loại {energy}
              </li>
            ) : (
              filteredPoints.map((point, index) => {
                const checked = selectedIds.includes(point.id);
                return (
                  <li key={point.id}>
                    <label
                      className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 transition-colors hover:bg-subtle"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePoint(point.id)}
                        style={{ "--check": point.color } as React.CSSProperties}
                        className="check-box"
                      />
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: point.color }}
                      />
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block truncate text-sm ${
                            checked ? "font-medium text-ink" : "text-ink-2"
                          }`}
                        >
                          {index + 1}. {point.name}
                        </span>
                        <span
                          className="block truncate text-xs text-muted"
                        >
                          ({point.code})
                        </span>
                      </span>
                    </label>
                  </li>
                );
              })
            )}
          </ul>
          {filteredPoints.length ? (
            <div className="mt-2 border-t border-line pt-3">
              <SaveSelectionButton
                variant="block"
                onSave={async () => {
                  const next = await saveChartSelections(projectId, {
                    points: { [`cost:${energy}`]: selectedPoints.map((p) => p.id) },
                  });
                  setSavedPoints(next.points);
                }}
              />
            </div>
          ) : null}
        </div>
      </aside>

      <div className="min-w-0 flex-1 overflow-y-auto p-3 card-scroll md:-mt-2 md:-mr-3 md:-ml-3 md:pt-2 md:pr-0 md:pb-4 md:pl-3">
        <div
          className={`relative z-10 flex flex-wrap items-center gap-x-3 gap-y-2.5 bg-radial-[ellipse_45%_130%_at_100%_50%] ${
            KIND_TONE[ENERGY_KIND_META[energy] ?? "bolt"].glow
          } to-surface px-3 py-3 sm:px-5 ${CARD}`}
        >
          <div className="flex max-w-full items-center gap-1.5 overflow-x-auto scrollbar-none sm:flex-wrap">
            <button
              type="button"
              onClick={() => setPointsOpen(true)}
              className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-control border border-line bg-surface px-3 text-[13px] font-medium text-ink-2 md:hidden"
            >
              Điểm đo ({selectedPoints.length})
            </button>
            {energyKinds.map((item) => {
              const active = energy === item;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => setEnergy(item)}
                  aria-pressed={active}
                  className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-control px-3.5 text-sm transition-colors ${
                    active
                      ? `font-semibold ${KIND_TONE[ENERGY_KIND_META[item] ?? "bolt"].chip}`
                      : "border border-line bg-surface font-medium text-ink-2 hover:bg-subtle"
                  }`}
                >
                  <EnergyGlyph type={ENERGY_KIND_META[item] ?? "bolt"} className="h-4 w-4" />
                  {item}
                </button>
              );
            })}
          </div>
          <TimeFilterBar
            className="sm:w-auto"
            value={timeFilter}
            onChange={(next) => {
              filterTouched.current = true;
              setTimeFilter(next);
            }}
          />
        </div>

        <div className="mt-4 flex w-full min-w-0 flex-col gap-4">
          <article className={`w-full min-w-0 p-4 sm:p-5 ${CARD}`}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <CardTitle>Chi tiết chi phí</CardTitle>
                {!isElectric && (pointsWithoutIndex.length > 0 || utilityNoPrice) ? (
                  <p className="mt-2 rounded-xl bg-caution-soft px-3 py-2 text-[13px] text-caution">
                    {utilityNoPrice ? `Chưa đặt đơn giá ${energy.toLowerCase()}. ` : ""}
                    {pointsWithoutIndex.length > 0
                      ? `Chưa chọn chỉ số tính sản lượng cho: ${pointsWithoutIndex.map((point) => point.name).join(", ")}. `
                      : ""}
                    Cài ở Cấu hình → Chi phí → {energy}.
                  </p>
                ) : null}
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2">
                  {selectedPoints.length === 0 ? (
                    <span className="text-muted">Chọn điểm đo bên trái</span>
                  ) : (
                    selectedPoints.map((point) => (
                      <span key={point.id} className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: point.color }}
                        />
                        ({point.code}) {point.name}
                      </span>
                    ))
                  )}
                  {showSum && selectedPoints.length > 0 ? (
                    <span className="font-semibold text-brand">
                      Σ {formatVnd(grandTotal)} VND
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="flex items-center">
                <IconBtn label="Biểu đồ cột" active={view === "chart"} onClick={() => setView("chart")}>
                  <BarIcon className="h-4 w-4" />
                </IconBtn>
                <IconBtn label="Tổng" active={showSum} onClick={() => setShowSum((v) => !v)}>
                  <SigmaIcon className="h-4 w-4" />
                </IconBtn>
                <IconBtn label="Bảng dữ liệu" active={view === "table"} onClick={() => setView("table")}>
                  <TableIcon className="h-4 w-4" />
                </IconBtn>
                <IconBtn label="Xuất Excel (.xlsx)" onClick={exportCsv}>
                  <SaveIcon className="h-4 w-4" />
                </IconBtn>
                <IconBtn label="Làm mới" onClick={refresh.start} busy={refresh.refreshing}>
                  <RefreshIcon className={`h-4 w-4 ${refresh.refreshing ? "animate-spin" : ""}`} />
                </IconBtn>
              </div>
            </div>
            {series.length === 0 ? (
              <p className="py-16 text-center text-sm text-muted">
                Chưa có điểm đo loại {energy} để hiển thị chi phí
              </p>
            ) : (
              <div className="mt-3 flex w-full min-w-0 flex-col gap-3">
                {view === "table" ? (
                  <ChartDataTable
                    title={`Bảng số liệu chi phí ${energy.toLowerCase()} (VNĐ)`}
                    subtitle={`Kỳ dữ liệu: ${getTimeFilterLabel(timeFilter)}`}
                    filename={`chi-phi-${energy}-${getTimeFilterLabel(timeFilter)}`}
                    columns={[
                      { header: "Thời điểm", align: "left", width: 22 },
                      ...series.map((s) => ({
                        header: `(${s.point.code}) ${s.point.name} (VNĐ)`,
                        color: s.point.color,
                        align: "right" as const,
                        width: 26,
                      })),
                      ...(series.length > 1
                        ? [{ header: "Tổng chi phí (VNĐ)", align: "right" as const, width: 24 }]
                        : []),
                    ]}
                    rows={visibleIndices.map((idx) => {
                      const values = series.map((s) => {
                        const val = Math.round(s.bars[idx]?.dark ?? 0);
                        return { raw: val, display: `${formatVnd(val)} VNĐ` };
                      });
                      if (series.length > 1) {
                        const totalVal = values.reduce(
                          (sum, item, i) => (inside.has(series[i].point.id) ? sum : sum + Number(item.raw ?? 0)),
                          0,
                        );
                        values.push({ raw: totalVal, display: `${formatVnd(totalVal)} VNĐ` });
                      }
                      return {
                        label: primaryBars[idx]?.label ?? "",
                        values,
                      };
                    })}
                  />
                ) : (
                  <MultiCostBarChart series={series} inside={inside} range={range} hover={hover} onHover={setHover} />
                )}
                {/* Thanh thu phóng đặt dưới biểu đồ / bảng, giống biểu đồ điện năng. */}
                <ChartTimeline
                  labels={primaryBars.map((item) => item.label)}
                  values={primaryBars.map((item) => item.dark)}
                  range={range}
                  onRange={setRange}
                />
              </div>
            )}
          </article>

          {selectedPoints.length > 0 ? (
          <div className="grid w-full min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
            <article className={`min-w-0 p-4 sm:p-5 ${CARD}`}>
              <CardTitle tone="caution">Tổng hợp chi phí theo điểm đo</CardTitle>
              <Donut value={grandTotal} segments={pointTotals} inside={inside} />
              <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto">
                {pointTotals.map((item) => {
                  const pct = grandTotal > 0 ? Math.round((item.total / grandTotal) * 100) : 0;
                  return (
                    <div
                      key={item.point.id}
                      className="rounded-xl bg-subtle px-3 py-2 text-[13px] text-ink-2"
                    >
                      <p className="flex items-start gap-2">
                        <span
                          className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: item.point.color }}
                        />
                        <span>
                          ({item.point.code}) {item.point.name}
                          <span className="mt-0.5 block font-semibold text-ink tabular-nums">
                            {formatVnd(item.total)} VND (~{pct}%)
                          </span>
                        </span>
                      </p>
                    </div>
                  );
                })}
              </div>
            </article>

            <article className={`min-w-0 p-4 sm:p-5 ${CARD}`}>
                <CardTitle tone="info" sub={tariffLabel}>
                  {`Tiền ${isElectric ? "điện" : energy.toLowerCase()} theo ${tiered ? "bậc" : "khung giờ"}`}
                </CardTitle>
                <TouChart
                  items={bandRows.map((row) => ({ label: row.label.replace(/\s*\(.*\)$/, ""), color: row.color, value: tou[row.id] ?? 0 }))}
                />
                <div className="mt-3 overflow-x-auto rounded-xl border border-line">
                <table className="w-full text-left text-[13px]" data-band-table>
                  <thead className={TABLE_HEAD}>
                    <tr>
                      <th className="px-3 py-2.5 font-semibold">{tiered ? "Bậc" : "Khung giờ"}</th>
                      <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">{amountUnit}</th>
                      <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Đơn giá</th>
                      <th className="px-3 py-2.5 text-right font-semibold whitespace-nowrap">Thành tiền</th>
                    </tr>
                  </thead>
                  <tbody className="text-ink-2">
                    {bandRows.map((row) => {
                      const amount = kwh[row.id] ?? 0;
                      return (
                        <tr key={row.id} className="border-t border-line" data-band-row={row.id}>
                          <td className="px-3 py-2">
                            <span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ backgroundColor: row.color }} />
                            {row.label}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{formatKwh(amount)}</td>
                          <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">
                            {amount > 0 ? formatTariffPrice((tou[row.id] ?? 0) / amount) : "—"}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{formatVnd(tou[row.id] ?? 0)}</td>
                        </tr>
                      );
                    })}
                    <tr className="border-t border-line bg-subtle font-semibold text-ink">
                      <td className="px-3 py-2">Tổng</td>
                      <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap">{formatKwh(totalAmount)}</td>
                      <td />
                      <td className="px-3 py-2 text-right tabular-nums whitespace-nowrap" data-band-total>{formatVnd(sumValues(tou))}</td>
                    </tr>
                  </tbody>
                </table>
                </div>
                {tiered ? (
                  <p className="mt-2 text-xs leading-relaxed text-muted">
                    Bậc tính theo sản lượng cộng dồn từ đầu tháng của từng điểm đo, sang tháng mới tính lại từ bậc 1.
                  </p>
                ) : null}
                <p className="mt-2 text-xs leading-relaxed text-muted">
                  {isElectric ? "Tiền điện năng trước thuế. Chưa gồm VAT và công suất phản kháng." : "Chưa gồm VAT."}
                </p>
              </article>
          </div>
          ) : null}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <p className="inline-flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${grandTotal > 0 ? "bg-ok-bar" : "bg-line-strong"}`} />
            {keepNumbers(`Tổng chi phí kỳ lọc: ${formatVnd(grandTotal)} VNĐ · Tổng sản lượng: ${formatKwh(totalAmount)} ${amountUnit}`)}
          </p>
        </div>
      </div>
    </div>
    </div>
  );
}

function MultiCostBarChart({
  series,
  inside,
  range,
  hover,
  onHover,
}: {
  series: {
    point: CostPoint;
    bars: CostBar[];
  }[];
  /** Điểm con → điểm cha đã gồm nó (xem containingMeters). */
  inside: Map<string, string>;
  range: { start: number; end: number };
  hover: number | null;
  onHover: (index: number | null) => void;
}) {
  const { ref, width: W, height: H } = useChartSize();
  const all = series[0]?.bars ?? [];
  const visibleLen = Math.max(range.end - range.start + 1, 1);
  const base = all.slice(range.start, range.end + 1);
  // Cột xếp chồng: mỗi kỳ một cột, mỗi điểm đo một đoạn (điểm cha: phần chưa có điểm con đo).
  const costAt = (item: { bars: CostBar[] }, index: number) => Math.max(0, item.bars[index]?.dark ?? 0);
  const totalAt = (index: number) =>
    series.reduce((sum, item) => (inside.has(item.point.id) ? sum : sum + costAt(item, index)), 0);
  const columns = base.map((_, i) =>
    ownShares(new Map(series.map((item) => [item.point.id, costAt(item, range.start + i)])), inside),
  );
  const maxValue = Math.max(0, ...columns.map((column) => [...column.values()].reduce((sum, value) => sum + value, 0)));
  // Trục tung ~5 vạch "tròn"; lề trái đủ chỗ cho nhãn tiền lớn (hàng triệu / tỷ đồng).
  const axis = niceAxis(maxValue <= 0 ? 1000 : maxValue * 1.05);
  const yMax = axis.max;
  const ticks = axis.ticks;
  const pad = { l: axisLabelPad(ticks.map(axis.format), 52), r: 16, t: 28, b: 32 };
  const innerW = W - pad.l - pad.r;
  const innerH = H - pad.t - pad.b;
  const yAt = (v: number) => pad.t + ((yMax - v) / yMax) * innerH;
  const groupW = innerW / visibleLen;
  const colW = Math.max(3, groupW * 0.7);
  const tipW = 260;
  const maxLabels = Math.max(3, Math.floor(innerW / 46));
  const labelStep = Math.max(1, Math.ceil(visibleLen / maxLabels));
  const lastStepIdx = Math.floor(Math.max(0, visibleLen - 1) / labelStep) * labelStep;

  return (
    <div ref={ref} className="mt-2 h-[240px] w-full min-w-0 sm:h-[360px] lg:h-[420px]">
    {W > 0 && H > 0 ? (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-full w-full"
      onMouseLeave={() => onHover(null)}
    >
      <text x={pad.l} y="16" className="fill-muted" fontSize="12">
        (VND)
      </text>
      {ticks.map((v) => {
        const y = yAt(v);
        return (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y} y2={y} stroke="var(--line)" />
            <text x={pad.l - 8} y={y + 4} textAnchor="end" className="fill-muted" fontSize="11">
              {axis.format(v)}
            </text>
          </g>
        );
      })}
      {base.map((bar, i) => {
        const globalIndex = range.start + i;
        const gx = pad.l + i * groupW;
        const hasSamples = series.some((item) => (item.bars[globalIndex]?.light ?? 0) > 0);
        const x = gx + (groupW - colW) / 2;
        const dim = hover == null || hover === globalIndex ? 1 : 0.4;
        const total = totalAt(globalIndex);
        let stacked = 0;
        return (
          <g key={bar.key} onMouseEnter={() => onHover(globalIndex)}>
            <rect
              x={gx + 2}
              y={pad.t}
              width={Math.max(groupW - 4, 2)}
              height={innerH}
              fill={hasSamples ? "var(--brand-soft)" : "transparent"}
              opacity={hover == null || hover === globalIndex ? 0.85 : 0.35}
            />
            {series.map((item) => {
              const value = columns[i].get(item.point.id) ?? 0;
              if (value <= 0) return null;
              const y0 = yAt(stacked);
              stacked += value;
              const y1 = yAt(stacked);
              return (
                <rect
                  key={item.point.id}
                  x={x}
                  y={y1}
                  width={colW}
                  height={Math.max(0, y0 - y1)}
                  fill={item.point.color}
                  stroke="white"
                  strokeWidth={series.length > 1 ? 0.5 : 0}
                  opacity={dim}
                />
              );
            })}
            {/* Có bản tin nhưng chi phí = 0: đánh dấu sát trục để phân biệt với "không có dữ liệu". */}
            {total <= 0 && hasSamples ? (
              <g opacity={dim}>
                <line x1={x} x2={x + colW} y1={yAt(0) - 1} y2={yAt(0) - 1} stroke="#10b981" strokeWidth="3" />
                <circle cx={x + colW / 2} cy={yAt(0) - 6} r="3.5" fill="#10b981" />
              </g>
            ) : null}
            {i % labelStep === 0 ||
            (i === base.length - 1 && innerW >= 90 && (base.length - 1 - lastStepIdx) * groupW >= 42) ? (
              <text
                x={gx + groupW / 2}
                y={H - 10}
                textAnchor="middle"
                className="fill-muted"
                fontSize={W < 420 ? "10" : "11"}
              >
                {bar.label}
              </text>
            ) : null}
          </g>
        );
      })}
      {hover != null && all[hover]
        ? (() => {
            const total = totalAt(hover);
            const colX = pad.l + (hover - range.start) * groupW;
            // Cột ở nửa phải thì đặt tooltip bên trái cột.
            const tipX =
              colX + groupW / 2 > W / 2 ? Math.max(pad.l, colX - tipW - 8) : Math.min(colX + groupW + 8, W - tipW - 4);
            const shortName = (name: string) => (name.length > 16 ? `${name.slice(0, 15)}…` : name);
            return (
              <g transform={`translate(${tipX}, ${pad.t + 6})`} pointerEvents="none">
                <rect width={tipW} height={44 + series.length * 30} rx="6" fill="var(--surface)" stroke="var(--line)" />
                <text x="10" y="17" className="fill-muted" fontSize="11" fontWeight="600">
                  {all[hover].label}
                </text>
                <text x="10" y="35" className="fill-slate-800" fontSize="12" fontWeight="700">
                  Tổng: {formatVnd(total)} VND
                </text>
                {series.map((item, i) => {
                  const samples = item.bars[hover]?.light ?? 0;
                  const cost = costAt(item, hover);
                  const pct = total > 0 ? (cost / total) * 100 : 0;
                  const y = 54 + i * 30;
                  return (
                    <g key={item.point.id}>
                      <rect x="10" y={y - 9} width="9" height="9" rx="2" fill={item.point.color} />
                      <text x="24" y={y} fontSize="11" className="fill-slate-600">
                        {shortName(item.point.name || item.point.code)}
                      </text>
                      <text x={tipW - 10} y={y} fontSize="11" fontWeight="600" textAnchor="end" fill={item.point.color}>
                        {formatVnd(cost)} VND ({formatAppNumber(pct, { minDecimals: 1, maxDecimals: 1 })}%)
                      </text>
                      <text x="24" y={y + 13} fontSize="10" fill="var(--muted)">
                        {samples > 0 ? `${samples} khung đo` : "Không có bản tin"}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })()
        : null}
    </svg>
    ) : null}
    </div>
  );
}

function Donut({
  value,
  segments,
  inside,
}: {
  value: number;
  segments: { point: CostPoint; total: number }[];
  /** Điểm con → điểm cha đã gồm nó: phần của cha trên vòng chỉ còn phần chưa có điểm con đo. */
  inside: Map<string, string>;
}) {
  const r = 58;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const shares = ownShares(new Map(segments.map((item) => [item.point.id, item.total])), inside);
  const whole = Math.max(value, [...shares.values()].reduce((sum, share) => sum + share, 0));

  return (
    <div className="relative mx-auto my-3 h-[168px] w-[168px]">
      <svg viewBox="0 0 160 160" className="h-full w-full">
        <circle cx="80" cy="80" r={r} fill="none" stroke="var(--line)" strokeWidth="22" />
        {segments.map((item) => {
          const portion = whole > 0 ? (shares.get(item.point.id) ?? 0) / whole : 0;
          const dash = portion * c;
          const el = (
            <circle
              key={item.point.id}
              cx="80"
              cy="80"
              r={r}
              fill="none"
              stroke={item.point.color}
              strokeWidth="22"
              strokeDasharray={`${dash} ${c}`}
              strokeDashoffset={-offset}
              strokeLinecap="butt"
              transform="rotate(-90 80 80)"
            />
          );
          offset += dash;
          return el;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <p
          className="font-semibold leading-none whitespace-nowrap text-ink"
          style={{ fontSize: fitTextSize(formatVnd(value), 22, 90) }}
        >
          {formatVnd(value)}
        </p>
        <p className="mt-1 text-xs text-muted">VND</p>
      </div>
    </div>
  );
}

function TouChart({ items }: { items: { label: string; color: string; value: number }[] }) {
  const W = Math.max(300, items.length * 70);
  const H = 180;
  const pad = { l: 18, r: 18, t: 28, b: 38 };
  const innerW = W - pad.l - pad.r;
  const yMax = Math.max(1, ...items.map((item) => item.value));
  const yAt = (v: number) => pad.t + ((yMax - v) / yMax) * (H - pad.t - pad.b);
  const groupW = innerW / items.length;
  const barW = 28;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="mt-1 h-[180px] w-full"
    >
      {items.map((item, i) => {
        const x = pad.l + i * groupW + (groupW - barW) / 2;
        const h = Math.max(item.value === 0 ? 3 : 0, yAt(0) - yAt(item.value));
        return (
          <g key={item.label}>
            <text
              x={x + barW / 2}
              y={item.value === 0 ? H - pad.b - 10 : yAt(item.value) - 8}
              textAnchor="middle"
              className="fill-ink-2"
              fontSize="11"
            >
              {formatVnd(item.value)}
            </text>
            <rect
              x={x}
              y={yAt(item.value) - (item.value === 0 ? 3 : 0)}
              width={barW}
              height={h}
              fill={item.color}
            />
            <text x={x + barW / 2} y={H - 18} textAnchor="middle" className="fill-ink-2" fontSize="12">
              {/* Nhãn dài (VD "Không xác định") xuống hai dòng để không chồng lên cột bên cạnh. */}
              {item.label.length > 8 && item.label.includes(" ") ? (
                <>
                  <tspan x={x + barW / 2}>{item.label.split(" ")[0]}</tspan>
                  <tspan x={x + barW / 2} dy="13">
                    {item.label.split(" ").slice(1).join(" ")}
                  </tspan>
                </>
              ) : (
                <tspan x={x + barW / 2} dy="6">
                  {item.label}
                </tspan>
              )}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

function IconBtn({
  children,
  label,
  onClick,
  active = false,
  busy = false,
}: {
  children: React.ReactNode;
  label: string;
  onClick?: () => void;
  active?: boolean;
  /** Đang chạy (nút Làm mới đang tải): khoá nút, đổi chú thích. */
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      title={busy ? "Đang làm mới dữ liệu…" : label}
      aria-label={busy ? "Đang làm mới dữ liệu" : label}
      aria-busy={busy || undefined}
      disabled={busy}
      onClick={onClick}
      className={`flex h-8 w-8 items-center justify-center rounded-md ${
        busy ? "bg-brand-soft text-brand" : active ? "bg-subtle text-ink-2" : "text-muted hover:bg-subtle hover:text-ink-2"
      }`}
    >
      {children}
    </button>
  );
}

function EnergyGlyph({
  type,
  className,
}: {
  type: "bolt" | "heat" | "air" | "steam" | "water";
  className?: string;
}) {
  if (type === "heat") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <path d="M12 20a5 5 0 0 0 5-5c0-3-5-8-5-8s-5 5-5 8a5 5 0 0 0 5 5Z" stroke="currentColor" strokeWidth="1.7" />
      </svg>
    );
  }
  if (type === "air") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <path d="M4 9h12a3 3 0 1 0-3-3M4 15h14a3 3 0 1 1-3 3" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  if (type === "steam") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <path d="M5 18h14M8 18V9l4-4 4 4v9M9.5 12h5M9.5 15h5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (type === "water") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <path d="M12 4s6 7 6 11a6 6 0 1 1-12 0c0-4 6-11 6-11Z" stroke="currentColor" strokeWidth="1.7" />
      </svg>
    );
  }
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M13 2 4.5 13.5h6.2L9.2 22 19.5 10h-6.2L13 2Z" />
    </svg>
  );
}

function BarIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M5 18V10M10 18V6M15 18v-5M20 18V8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function SigmaIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M17 6H7l5 6-5 6h10" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
    </svg>
  );
}

function TableIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="4" y="5" width="16" height="14" rx="1.8" stroke="currentColor" strokeWidth="1.6" />
      <path d="M4 10h16M10 10v9" stroke="currentColor" strokeWidth="1.6" />
    </svg>
  );
}

function RefreshIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M20 12a8 8 0 1 1-2.3-5.7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M20 5v5h-5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function SaveIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M7 3.5h8L19.5 8V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M9 3.5V9h7" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
    </svg>
  );
}

function CalendarIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="4" y="5" width="16" height="15" rx="2" stroke="currentColor" strokeWidth="1.7" />
      <path d="M8 3.5V7M16 3.5V7M4 10h16" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function SearchIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="11" cy="11" r="6.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M16 16.5 20 20.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}
