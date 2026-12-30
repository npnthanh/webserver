"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CARD, CardTitle, pillTab, SEG_TRACK, segItem, KIND_TONE } from "@/components/ui/surfaces";
import { ChartTimeline } from "@/components/client/ChartTimeline";
import { ChartDataTable } from "@/components/client/ChartViewToolbar";
import { RefreshingContext, useRefreshFeedback } from "@/components/client/RefreshFeedback";
import { useChartSize } from "@/components/client/useChartSize";
import {
  DEFAULT_TIME_FILTER,
  TimeFilterBar,
  getTimeFilterLabel,
  getTimeFilterPeriods,
  periodIndexForInstant,
  timeFilterSpan,
  type TimeFilterValue,
} from "@/components/client/TimeFilterBar";
import { FrequencyChart } from "@/components/client/FrequencyChart";
import { HarmonicsChart } from "@/components/client/HarmonicsChart";
import { PowerChart, PowerFactorChart } from "@/components/client/PowerChart";
import { ChartSelectionContext, PointSelectionBar, SaveSelectionButton, useChartSelections } from "@/components/client/ChartSelectionContext";
import {
  readChartSelections,
  saveChartSelections,
  type ChartSelections,
  type ChartSelectionsPatch,
} from "@/lib/chart-selections";
import {
  mergeOverlaySamples,
  SampleTrendChart,
  TrendOverlayContext,
  typicalStepMs,
  type OverlayPoint,
  type TrendSeriesConfig,
} from "@/components/client/SampleTrendChart";
import { UiWaveform } from "@/components/client/UiWaveform";
import { UnbalanceChart } from "@/components/client/UnbalanceChart";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { POINT_COLORS } from "@/lib/chart-colors";
import {
  containingMeters,
  hydrateClientMeters,
  loadClientMeters,
  orderMetersByTree,
  ownShares,
  type ClientMeter,
} from "@/lib/client-meters";
import { hydrateDevices, loadDevices, type CatalogDevice } from "@/lib/devices";
import { axisLabelPad, fitTextSize, niceAxis } from "@/lib/chart-ticks";
import { formatAppNumber } from "@/lib/number-format";
import { hydrateProjects, loadProjects, resolveMeterTypes } from "@/lib/projects";
import {
  loadProjectGatewayDailyRange,
  loadProjectGatewayEnergySlots,
  type GatewayDailyPoint,
  type GatewayEnergySlot,
  type ProjectGatewaySample,
} from "@/lib/gateway-series";
import { ChartSampleStore, EMPTY_SNAPSHOT, loadChartIndex, type ChartIndex } from "@/lib/chart-samples";
import { formatStoredVietnam, vietnamFromStored } from "@/lib/vietnam-time";
import { hydrateMeterReadings, type MeterReading } from "@/lib/meter-readings";
import {
  bandForGap,
  civilWeekday,
  industrialBand,
  industrialBandAt,
  inferSlotMs,
  type SavedElectricityCostConfig,
  type VietnamClockParts,
} from "@/lib/industrial-electricity";
import { walkEnergySlots } from "@/lib/energy-slots";
import { createElectricPricer, electricBandMeta, electricTieredBetween, monthStartOf } from "@/lib/tariff-engine";

/** Ngày trước `day` (YYYY-MM-DD). */
function dayBeforeDay(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}
import { METER_PARAMETERS, registerToKwh } from "@/lib/meter-parameters";
import {
  allTabKeys,
  isParamAllowed,
  readChartParameterConfig,
  readUtilityChartHidden,
  type ChartParameterConfig,
  type UtilityChartHidden,
} from "@/lib/chart-parameters";
import { readChartShowMarkers, setChartDisplay } from "@/lib/chart-display";
import { hydrateProjectSettings } from "@/lib/project-settings";

type EnergyKind = string;
type MetricId = "energy" | "ui" | "freq" | "power" | "pf" | "harm" | "unbalance" | "pst";
type ViewMode = "chart" | "table";

type MeterPoint = {
  id: string;
  code: string;
  name: string;
  energy: EnergyKind;
  color: string;
  deviceId?: string;
};

/** Thông số khai báo ở "Hàm nhận dữ liệu từ gateway" của đồng hồ: tên (key), mô tả, đơn vị, cộng dồn. */
type DeclaredParam = { key: string; label: string; unit: string; cumulative: boolean };

function declaredParamsFor(point: MeterPoint | null | undefined, devices: CatalogDevice[]): DeclaredParam[] {
  const device = point?.deviceId ? devices.find((item) => item.id === point.deviceId) : undefined;
  const list: DeclaredParam[] = [];
  for (const row of device?.registers ?? []) {
    const key = row.address?.trim();
    if (!key || list.some((item) => item.key === key)) continue;
    list.push({ key, label: row.name?.trim() || "", unit: row.unit?.trim() || "", cumulative: Boolean(row.cumulative) });
  }
  return list;
}

/** Tên hiển thị của thông số: mô tả (viết hoa chữ đầu), không có mô tả thì dùng tên. */
function paramTitle(param: DeclaredParam) {
  const text = param.label || param.key;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Chia kỳ lọc (tháng / năm / tùy chọn) thành các cột theo bộ lọc thời gian. */
function periodLayout(filter: TimeFilterValue): BucketLayout {
  const periods = getTimeFilterPeriods(filter);
  return { periods, indexOf: (at) => periodIndexForInstant(filter, at, periods.length) };
}

/**
 * Sản lượng theo cột từ chỉ số cộng dồn (giá trị gốc gateway gửi): cộng phần tăng giữa 2 mẫu liên tiếp vào cột
 * của mẫu sau; chỉ số giảm (thay / reset đồng hồ) thì bắt đầu lại từ giá trị mới, không trừ ra âm.
 */
function utilityBarsFromSamples(samples: ProjectGatewaySample[], key: string, layout: BucketLayout): BarPoint[] {
  const buckets = layout.periods.map(() => 0);
  const ordered = [...samples].sort((a, b) => a.at.localeCompare(b.at));
  let last: number | null = null;
  for (const sample of ordered) {
    const value = sample.values[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    if (last !== null && value > last) {
      const index = layout.indexOf(sample.at);
      if (index >= 0) buckets[index] += value - last;
    }
    last = value;
  }
  return layout.periods.map((period, index) => ({
    minute: index,
    label: period.label,
    kwh: Number(buckets[index].toFixed(4)),
  }));
}

/** Màu chip và quầng sáng của thẻ lọc theo loại năng lượng (cùng bộ màu với trang chủ dự án). */
const ENERGY_KIND_META: Record<string, "bolt" | "heat" | "air" | "water" | "steam"> = {
  Điện: "bolt",
  Nhiệt: "heat",
  "Khí nén": "air",
  Nước: "water",
  Hơi: "steam",
};

const METRICS: { id: MetricId; label: string }[] = [
  { id: "energy", label: "Điện năng" },
  { id: "ui", label: "U / I" },
  { id: "freq", label: "Tần số" },
  { id: "power", label: "Công suất" },
  { id: "pf", label: "Hệ số công suất" },
  { id: "harm", label: "Sóng hài" },
  { id: "unbalance", label: "Mất cân bằng pha" },
  { id: "pst", label: "Pst/Plt" },
];

type BarPoint = { minute: number; label: string; kwh: number };

function emptyEnergyBars(filter: TimeFilterValue): BarPoint[] {
  return getTimeFilterPeriods(filter).map((period, index) => ({
    minute: index,
    label: period.label,
    kwh: 0,
  }));
}

function energyBarsFromReadings(
  filter: TimeFilterValue,
  pointId: string | undefined,
  readings: MeterReading[],
) {
  const rows = readings.filter((row) => row.meterPointId === pointId && row.metric === "energy");
  if (!rows.length) return emptyEnergyBars(filter);
  const periods = getTimeFilterPeriods(filter);
  const values = new Map<number, number>();
  for (const row of rows) {
    const date = row.recordedAt.slice(0, 10);
    let index = -1;
    if (filter.mode === "month") {
      if (date.slice(0, 7) === filter.month) index = Number(date.slice(8, 10)) - 1;
    } else if (filter.mode === "year") {
      if (Number(date.slice(0, 4)) === filter.year) index = Number(date.slice(5, 7)) - 1;
    } else if (filter.mode === "day" && date === filter.date) {
      const hour = Number(row.recordedAt.slice(11, 13));
      const min = Number(row.recordedAt.slice(14, 16) || "0");
      index = periods.length === 48 ? hour * 2 + (min >= 30 ? 1 : 0) : hour;
    } else if (
      filter.mode === "custom_date" &&
      filter.customDateMode !== "range" &&
      date === filter.customDate.slice(0, 10)
    ) {
      const hour = Number(row.recordedAt.slice(11, 13));
      const min = Number(row.recordedAt.slice(14, 16) || "0");
      index = periods.length === 48 ? hour * 2 + (min >= 30 ? 1 : 0) : hour;
    } else if (filter.mode === "custom_date" && filter.customDateMode === "range") {
      index = periodIndexForInstant(filter, row.recordedAt, periods.length);
    }
    if (index >= 0 && index < periods.length) values.set(index, (values.get(index) ?? 0) + row.value);
  }
  if (!values.size) return emptyEnergyBars(filter);
  return periods.map((period, index) => ({
    minute: index,
    label: period.label,
    kwh: Number((values.get(index) ?? 0).toFixed(1)),
  }));
}

function periodIndex(filter: TimeFilterValue, at: string, length: number) {
  const normalized = at.includes("T") ? at : at.replace(" ", "T");
  const date = normalized.slice(0, 10);
  let index = -1;
  if (filter.mode === "month") {
    if (date.slice(0, 7) === filter.month) index = Number(date.slice(8, 10)) - 1;
  } else if (filter.mode === "year") {
    if (Number(date.slice(0, 4)) === filter.year) index = Number(date.slice(5, 7)) - 1;
  } else if (filter.mode === "day" && date === filter.date) {
    const hour = Number(normalized.slice(11, 13));
    const min = Number(normalized.slice(14, 16) || "0");
    index = length === 48 ? hour * 2 + (min >= 30 ? 1 : 0) : hour;
  } else if (
    filter.mode === "custom_date" &&
    filter.customDateMode !== "range" &&
    date === filter.customDate.slice(0, 10)
  ) {
    const hour = Number(normalized.slice(11, 13));
    const min = Number(normalized.slice(14, 16) || "0");
    index = length === 48 ? hour * 2 + (min >= 30 ? 1 : 0) : hour;
  } else if (filter.mode === "custom_date" && filter.customDateMode === "range") {
    index = periodIndexForInstant(filter, normalized, length);
  }
  return index >= 0 && index < length ? index : -1;
}

function filterValidOrderedEpaedKwh(rawList: number[]): number[] {
  if (rawList.length === 0) return [];
  const out: number[] = [];
  for (let i = 0; i < rawList.length; i++) {
    const val = rawList[i];
    if (!Number.isFinite(val) || val < 0) continue;
    if (out.length > 0) {
      const prev = out[out.length - 1];
      // Nếu chỉ số giảm đột ngột (ví dụ gói test = 0 hoặc nhỏ hơn hẳn) nhưng các mẫu sau lại quay về vùng cũ (~prev), bỏ qua mẫu nhiễu này
      if (val < prev - 1) {
        const nextValid = rawList.slice(i + 1, i + 8).some((n) => Number.isFinite(n) && n >= prev - 1);
        if (nextValid) continue;
      }
    }
    out.push(val);
  }
  return out;
}

function slotStoredAt(day: string, hour: number, minute: number) {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date, hour, minute) - 7 * 60 * 60 * 1000).toISOString().slice(0, 19);
}

type SlotInterval = 15 | 30 | 60;
const SLOT_INTERVALS: SlotInterval[] = [15, 30, 60];
const SLOT_INTERVAL_STORAGE_KEY = "ems:energy-day-interval";

type BucketLayout = {
  periods: { key: string | number; label: string }[];
  indexOf: (storedAt: string) => number;
};

/** Chia một ngày (giờ Việt Nam) thành các cột theo khoảng thời gian người dùng chọn. */
function dayBucketLayout(date: string, interval: SlotInterval): BucketLayout {
  const count = Math.round((24 * 60) / interval);
  return {
    periods: Array.from({ length: count }, (_, i) => {
      const minutes = i * interval;
      return {
        key: i,
        label: `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`,
      };
    }),
    indexOf: (storedAt) => {
      const parts = vietnamFromStored(storedAt);
      if (!parts || parts.date !== date) return -1;
      const index = Math.floor((parts.hour * 60 + parts.minute) / interval);
      return index >= 0 && index < count ? index : -1;
    },
  };
}

/** Gộp cột 30 phút (dữ liệu dự phòng không có slot) thành cột 1 giờ. */
function mergeHalfHourBars(bars: { minute: number; label: string; kwh: number }[]) {
  const merged: { minute: number; label: string; kwh: number }[] = [];
  for (let i = 0; i < bars.length; i += 2) {
    const kwh = bars[i].kwh + (bars[i + 1]?.kwh ?? 0);
    merged.push({ minute: merged.length, label: bars[i].label, kwh: Number(kwh.toFixed(4)) });
  }
  return merged;
}

function energyAndTouFromSlots(filter: TimeFilterValue, slots: GatewayEnergySlot[], layout?: BucketLayout) {
  const periods = layout?.periods ?? getTimeFilterPeriods(filter);
  const bucketOf = (at: string) =>
    layout ? layout.indexOf(at) : periodIndexForInstant(filter, at, periods.length);
  const buckets = periods.map(() => 0);
  const tou = { peak: 0, normal: 0, off: 0, none: 0 };
  const ordered = [...slots].sort(
    (a, b) => a.day.localeCompare(b.day) || a.hour - b.hour || a.minute - b.minute,
  );
  let previous: number | null = null;
  // Khung dữ liệu trước (để biết phần điện năng tích lại có vắt qua khoảng mất dữ liệu nhiều khung giờ không).
  let prevAt: string | null = null;
  const slotMs = inferSlotMs(ordered.map((slot) => slotStoredAt(slot.day, slot.hour, slot.minute)));
  for (let i = 0; i < ordered.length; i++) {
    const slot = ordered[i];
    const startKwh = registerToKwh(slot.firstWh);
    const rawEndKwh = registerToKwh(slot.lastWh);
    const nextSlot = ordered[i + 1];
    const nextStartKwh = nextSlot ? registerToKwh(nextSlot.firstWh) : NaN;
    const endKwh =
      rawEndKwh < startKwh - 1 &&
      ordered
        .slice(i + 1, i + 4)
        .some((s) => registerToKwh(s.firstWh) >= startKwh - 1 || registerToKwh(s.lastWh) >= startKwh - 1)
        ? Number.isFinite(nextStartKwh) && nextStartKwh >= startKwh && nextStartKwh - startKwh < 100
          ? nextStartKwh
          : startKwh
        : rawEndKwh;
    if (!Number.isFinite(startKwh) || !Number.isFinite(endKwh) || endKwh < 0) continue;
    // Khung đầu kỳ: nối tiếp từ số đọc cuối cùng trước kỳ (như walkEnergySlots).
    if (previous == null && slot.carryKwh != null && slot.carryAt) {
      previous = slot.carryKwh;
      prevAt = slot.carryAt;
    }
    // Bỏ qua slot bị nhiễu do bản tin test xen vào làm firstWh tụt xuống thấp rồi nhảy vọt lại về mức cũ
    if (previous != null && startKwh < previous - 1) {
      const prevVal = previous;
      const returnsToPrev =
        endKwh >= prevVal - 1 ||
        ordered.slice(i + 1, i + 4).some((s) => registerToKwh(s.lastWh) >= prevVal - 1);
      if (returnsToPrev) {
        const clampedStart = Math.max(prevVal, startKwh);
        const clampedEnd = Math.max(clampedStart, endKwh);
        const delta = Math.max(0, clampedEnd - prevVal);
        if (delta > 0 && delta < 500) {
          const at = slotStoredAt(slot.day, slot.hour, slot.minute);
          const bucket = bucketOf(at);
          if (bucket >= 0) buckets[bucket] += delta;
          const parts = vietnamFromStored(at);
          if (parts) {
            const band = industrialBand(civilWeekday(parts.year, parts.month, parts.day), parts.hour, parts.minute);
            tou[band] += delta;
          } else {
            tou.none += delta;
          }
        }
        previous = Math.max(prevVal, endKwh);
        prevAt = slotStoredAt(slot.day, slot.hour, slot.minute);
        continue;
      }
    }
    // Chỉ số đã được máy chủ nối liên tục qua lần thay đồng hồ, nên đổi serial không phải là lý do bỏ khoảng trống.
    if (previous != null && startKwh < previous) previous = startKwh;
    const within = Math.max(0, endKwh - startKwh);
    const gap = previous == null ? 0 : Math.max(0, startKwh - previous);
    const delta = within + gap;
    const at = slotStoredAt(slot.day, slot.hour, slot.minute);
    const bucket = bucketOf(at);
    if (bucket >= 0 && delta > 0) {
      buckets[bucket] += delta;
      const parts = vietnamFromStored(at);
      if (parts) {
        const band = industrialBand(civilWeekday(parts.year, parts.month, parts.day), parts.hour, parts.minute);
        tou[band] += within;
        // Phần tích lại sau khoảng mất dữ liệu vắt qua nhiều khung giờ → Không xác định.
        if (gap > 0) tou[bandForGap(prevAt, at, slotMs, industrialBandAt)] += gap;
      } else {
        tou.none += delta;
      }
    }
    previous = endKwh;
    prevAt = at;
  }
  return {
    bars: periods.map((period, index) => ({
      minute: index,
      label: period.label,
      kwh: Number(buckets[index].toFixed(4)),
    })),
    tou,
  };
}

function energyBarsFromGateway(filter: TimeFilterValue, samples: ProjectGatewaySample[]) {
  const periods = getTimeFilterPeriods(filter);
  const buckets = periods.map(() => 0);
  const ordered = [...samples].sort((a, b) => a.at.localeCompare(b.at));
  const validSamples: Array<{ at: string; kwh: number }> = [];
  const rawKwhs = ordered.map((s) => (typeof s.values.EPaed === "number" ? registerToKwh(s.values.EPaed) : NaN));
  for (let i = 0; i < ordered.length; i++) {
    const val = rawKwhs[i];
    if (!Number.isFinite(val) || val < 0) continue;
    if (validSamples.length > 0) {
      const prev = validSamples[validSamples.length - 1].kwh;
      if (val < prev - 1) {
        const nextValid = rawKwhs.slice(i + 1, i + 8).some((n) => Number.isFinite(n) && n >= prev - 1);
        if (nextValid) continue;
      }
    }
    validSamples.push({ at: ordered[i].at, kwh: val });
  }
  for (let i = 1; i < validSamples.length; i++) {
    const delta = validSamples[i].kwh - validSamples[i - 1].kwh;
    if (delta > 0 && delta < 500) {
      const index = periodIndexForInstant(filter, validSamples[i].at, periods.length);
      if (index >= 0) buckets[index] += delta;
    }
  }
  return periods.map((period, index) => ({
    minute: index,
    label: period.label,
    kwh: Number(buckets[index].toFixed(4)),
  }));
}

function energyBarsFromDaily(filter: TimeFilterValue, rows: GatewayDailyPoint[]) {
  const periods = getTimeFilterPeriods(filter);
  const buckets = periods.map(() => 0);
  const sorted = [...rows].sort((a, b) => a.day.localeCompare(b.day));
  for (const row of sorted) {
    const index = periodIndexForInstant(filter, `${row.day}T00:00:00`, periods.length);
    if (index < 0) continue;
    const delta = Math.max(0, registerToKwh(row.lastWh) - registerToKwh(row.firstWh));
    buckets[index] += delta;
  }
  return periods.map((period, index) => ({
    minute: index,
    label: period.label,
    kwh: Number(buckets[index].toFixed(4)),
  }));
}

function formatNum(n: number) {
  return formatAppNumber(n, { maxDecimals: 1 });
}

function formatKwh(n: number) {
  if (!Number.isFinite(n)) return "0";
  const digits = Math.abs(n) > 0 && Math.abs(n) < 10 ? 3 : 1;
  return formatAppNumber(n, { maxDecimals: digits, minDecimals: 0 });
}

function seriesFor(count: number): number[][] {
  return Array.from({ length: Math.max(count, 0) }, () => Array.from({ length: 25 }, () => 0));
}

function metricMeta(energy: EnergyKind, metric: MetricId) {
  if (energy !== "Điện") {
    return {
      title: `Chi tiết tiêu thụ ${energy.toLowerCase()}`,
      unit: energy === "Nước" ? "M³" : energy === "Nhiệt" ? "KWH NHIỆT" : "M³ KHÍ NÉN",
    };
  }
  const map: Record<MetricId, { title: string; unit: string }> = {
    energy: { title: "Chi tiết tiêu thụ điện năng", unit: "KILOWATT-GIỜ (KWH)" },
    ui: { title: "Điện áp / Dòng điện", unit: "VOLT (V)" },
    freq: { title: "Tần số lưới điện", unit: "HERTZ (HZ)" },
    power: { title: "Công suất tức thời", unit: "KILOWATT (KW)" },
    pf: { title: "Hệ số công suất (PF / DPF)", unit: "COSΦ" },
    harm: { title: "Sóng hài (THD)", unit: "PHẦN TRĂM (%)" },
    unbalance: { title: "Mất cân bằng pha", unit: "PHẦN TRĂM (%)" },
    pst: { title: "Nháy sáng Pst/Plt", unit: "CHỈ SỐ PST" },
  };
  return map[metric];
}

export function EnergyCharts() {
  const params = useParams<{ id: string }>();
  const projectId = params?.id ?? "default";
  // Tham số vẽ trên từng biểu đồ (Cấu hình → Tham số biểu đồ).
  const [chartParams, setChartParams] = useState<ChartParameterConfig>({});
  /** Biểu giá điện (nhóm khung giờ / bậc thang) để chia sản lượng theo nhóm. */
  const [costConfig, setCostConfig] = useState<SavedElectricityCostConfig | undefined>(undefined);
  const [leadSlots, setLeadSlots] = useState<GatewayEnergySlot[]>([]);
  const [utilityHidden, setUtilityHidden] = useState<UtilityChartHidden>({});
  /** Lựa chọn đã lưu (nhóm thông số, đường trên chú thích, điểm đo): null khi chưa tải xong. */
  const [chartSelections, setChartSelections] = useState<ChartSelections | null>(null);
  const chartSelectionValue = useMemo(
    () => ({
      selections: chartSelections,
      save: async (patch: ChartSelectionsPatch) => setChartSelections(await saveChartSelections(projectId, patch)),
    }),
    [chartSelections, projectId],
  );
  useEffect(() => {
    let active = true;
    void hydrateProjectSettings(projectId, { force: true })
      .then((settings) => {
        if (!active) return;
        setChartParams(readChartParameterConfig(settings));
        setCostConfig(settings.costConfig as SavedElectricityCostConfig | undefined);
        setUtilityHidden(readUtilityChartHidden(settings as Record<string, unknown>));
        setChartDisplay({ showMarkers: readChartShowMarkers(settings) });
        setChartSelections(readChartSelections(settings));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [projectId]);
  const [energyKinds, setEnergyKinds] = useState<EnergyKind[]>(["Điện", "Nước", "Nhiệt", "Hơi"]);
  const [energy, setEnergy] = useState<EnergyKind>("Điện");
  const [metricChoice, setMetric] = useState<MetricId>("energy");
  /** Thông số đang xem ở tab không phải điện (Nhiệt, Nước, …): theo tên khai báo của đồng hồ. */
  const [utilityParamChoice, setUtilityParamChoice] = useState("");
  const [view, setView] = useState<ViewMode>("chart");
  const [zoom, setZoom] = useState(1);
  const [hover, setHover] = useState<number | null>(null);
  const [showSum, setShowSum] = useState(false);
  const [range, setRange] = useState({ start: 0, end: 30 });
  const [slotInterval, setSlotIntervalState] = useState<SlotInterval>(30);
  const [allPoints, setAllPoints] = useState<MeterPoint[]>([]);
  /** Cây điểm đo của dự án: để không cộng trùng điểm cha và điểm con. */
  const [meterTree, setMeterTree] = useState<ClientMeter[]>([]);
  const [devices, setDevices] = useState<CatalogDevice[]>(loadDevices);

  useEffect(() => {
    const reloadDevices = () => void hydrateDevices().then(setDevices);
    reloadDevices();
    window.addEventListener("ems-devices-changed", reloadDevices);
    return () => window.removeEventListener("ems-devices-changed", reloadDevices);
  }, []);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [pointQuery, setPointQuery] = useState("");
  const [timeFilter, setTimeFilter] = useState<TimeFilterValue>(() => ({
    ...DEFAULT_TIME_FILTER,
    mode: "day",
  }));
  const [pointsOpen, setPointsOpen] = useState(false);

  useEffect(() => {
    try {
      const saved = Number(window.localStorage.getItem(SLOT_INTERVAL_STORAGE_KEY));
      // Đọc sau khi mount (không dùng lazy init) để HTML render phía server khớp lần hydrate đầu.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (SLOT_INTERVALS.includes(saved as SlotInterval)) setSlotIntervalState(saved as SlotInterval);
    } catch {
      // localStorage có thể bị chặn (chế độ riêng tư): dùng mặc định 30 phút.
    }
  }, []);

  const setSlotInterval = (next: SlotInterval) => {
    setSlotIntervalState(next);
    try {
      window.localStorage.setItem(SLOT_INTERVAL_STORAGE_KEY, String(next));
    } catch {
      // bỏ qua
    }
  };
  const [readings, setReadings] = useState<MeterReading[]>([]);
  /** Điểm đo nào có số liệu trong kỳ + đồng hồ gửi thông số nào; null = chưa hỏi xong lần đầu. */
  const [chartIndex, setChartIndex] = useState<ChartIndex | null>(null);
  /** Mẫu đã tải: chỉ các điểm đo đang chọn và thông số của những tab đã mở. */
  const [sampleSnapshot, setSampleSnapshot] = useState(EMPTY_SNAPSHOT);
  const [sampleStore] = useState(() => new ChartSampleStore(setSampleSnapshot));
  const [dailyRows, setDailyRows] = useState<GatewayDailyPoint[]>([]);
  const [energySlots, setEnergySlots] = useState<GatewayEnergySlot[]>([]);
  const [reloadTick, setReloadTick] = useState(0);
  const [livePollTick, setLivePollTick] = useState(0);
  const gatewayMonthAligned = useRef(false);
  const filterTouched = useRef(false);
  const selectionTouched = useRef(false);
  const lastFilterKeyRef = useRef<string>("");
  // Tự làm mới nhẹ: lần tải đầy đủ gần nhất + những gì đang xem (để chỉ xin phần mẫu mới).
  const lastFullLoadRef = useRef<{ key: string; at: number; reloadTick: number }>({ key: "", at: 0, reloadTick: -1 });
  const viewingRef = useRef<{ points: string[]; keys: string[] }>({ points: [], keys: [] });
  const indexEmptyRef = useRef(true);
  const refresh = useRefreshFeedback(() => {
    setReloadTick((value) => value + 1);
    setLivePollTick((value) => value + 1);
  });
  const handleRefresh = refresh.start;
  const refreshDone = refresh.done;

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") {
        setLivePollTick((value) => value + 1);
      }
    };
    const timer = window.setInterval(tick, 10_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);

  useEffect(() => {
    gatewayMonthAligned.current = false;
    filterTouched.current = false;
    selectionTouched.current = false;
  }, [projectId]);

  useEffect(() => {
    let active = true;
    const reload = () => {
      void Promise.all([
        hydrateProjects(),
        hydrateClientMeters(projectId),
        hydrateMeterReadings(projectId),
      ]).then(([projects, meterRows, readingRows]) => {
        if (!active) return;
        setReadings(readingRows);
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
  }, [projectId, reloadTick]);

  useEffect(() => {
    const span = timeFilterSpan(timeFilter);
    const filterKey = `${projectId}:${timeFilter.mode}:${span.from}:${span.to}`;
    const isSameFilter = lastFilterKeyRef.current === filterKey;
    lastFilterKeyRef.current = filterKey;
    let active = true;
    const fullKey = `${filterKey}:${slotInterval}`;
    const now = Date.now();
    const requestedAt = now;
    const sinceFull = now - lastFullLoadRef.current.at;
    const manualReload = lastFullLoadRef.current.reloadTick !== reloadTick;
    const autoRefresh = isSameFilter && lastFullLoadRef.current.key === fullKey && !manualReload;
    // Chế độ Tháng/Năm: số liệu ít đổi, làm mới tối đa mỗi 60 giây thay vì mỗi 10 giây.
    if (!span.hourly && autoRefresh && sinceFull < 60_000) return;
    // Chế độ Ngày: tự làm mới chỉ tải phần mẫu mới; cứ 5 phút tải lại toàn bộ để nhận dữ liệu gửi bù / đồng bộ muộn.
    const tailOnly = span.hourly && autoRefresh && sinceFull < 5 * 60_000;
    if (!tailOnly) lastFullLoadRef.current = { key: fullKey, at: now, reloadTick };
    const viewing = viewingRef.current;
    // Kỳ mới: số liệu do lượt "tải phần còn thiếu" bên dưới lấy; ở đây chỉ làm mới kỳ đang xem.
    const samplesDone = !isSameFilter || !viewing.points.length
      ? Promise.resolve(true)
      : tailOnly
        ? sampleStore.ensure(viewing.points, viewing.keys).then(() => sampleStore.tail(viewing.points))
        : autoRefresh || manualReload
          ? sampleStore.reload(viewing.points, viewing.keys)
          : Promise.resolve(true);
    const indexDone = tailOnly && !indexEmptyRef.current
      ? Promise.resolve()
      : loadChartIndex(projectId, span.from, span.to).then(async (index) => {
          if (!active) return;
          if (span.hourly && index && !index.points.length && !filterTouched.current && !gatewayMonthAligned.current) {
            gatewayMonthAligned.current = true;
            const summary = await loadProjectGatewayDailyRange(projectId, "2026-01-01", span.to);
            if (!active) return;
            const parts = summary.latest ? vietnamFromStored(summary.latest.at) : null;
            if (parts && parts.date !== timeFilter.date) {
              setTimeFilter((current) => ({
                ...current,
                mode: "day",
                date: parts.date,
                month: parts.monthKey,
                year: parts.year,
              }));
              return;
            }
          }
          if (index) indexEmptyRef.current = !index.points.length;
          setChartIndex((prev) => index ?? (isSameFilter ? prev : null) ?? { points: [], keys: {} });
        });
    if (span.hourly) {
      const slotsDone = loadProjectGatewayEnergySlots(
        projectId,
        span.from,
        span.to,
        timeFilter.mode === "day" && slotInterval === 15 ? 15 : 30,
      ).then((slotSummary) => {
        if (!active) return;
        setEnergySlots((prev) =>
          isSameFilter && slotSummary.slots.length === 0 && prev.length > 0 ? prev : slotSummary.slots,
        );
        if (!isSameFilter) setDailyRows([]);
      });
      void Promise.all([indexDone, slotsDone, samplesDone]).then(() => {
        if (active) refreshDone(requestedAt);
      });
    } else {
      void Promise.all([
        loadProjectGatewayDailyRange(projectId, span.from, span.to),
        loadProjectGatewayEnergySlots(projectId, span.from, span.to),
        indexDone,
        samplesDone,
      ]).then(([summary, slotSummary]) => {
        if (!active) return;
        setDailyRows((prev) =>
          isSameFilter && summary.days.length === 0 && prev.length > 0 ? prev : summary.days,
        );
        setEnergySlots((prev) =>
          isSameFilter && slotSummary.slots.length === 0 && prev.length > 0 ? prev : slotSummary.slots,
        );
        refreshDone(requestedAt);
        if (filterTouched.current || gatewayMonthAligned.current || !summary.latest) return;
        const parts = vietnamFromStored(summary.latest.at);
        gatewayMonthAligned.current = true;
        if (!parts || (timeFilter.mode === "month" && timeFilter.month === parts.monthKey)) return;
        setTimeFilter((current) => ({ ...current, month: parts.monthKey, year: parts.year }));
      });
    }
    return () => {
      active = false;
    };
  }, [projectId, timeFilter, reloadTick, livePollTick, slotInterval, refreshDone, sampleStore]);

  const pointsForEnergy = useMemo(
    () => allPoints.filter((p) => p.energy === energy),
    [allPoints, energy],
  );

  const filteredPoints = useMemo(() => {
    const q = pointQuery.trim().toLowerCase();
    if (!q) return pointsForEnergy;
    return pointsForEnergy.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q),
    );
  }, [pointQuery, pointsForEnergy]);

  // Khi đổi loại năng lượng, giữ các điểm đã chọn thuộc loại đó; nếu trống thì chọn 1–2 điểm đầu
  useEffect(() => {
    // Chưa biết điểm đo nào có số liệu thì chưa chọn, để khỏi tải nhầm điểm đo trống.
    if (!chartIndex) return;
    setSelectedIds((current) => {
      const kept = current.filter((id) => pointsForEnergy.some((p) => p.id === id));
      if (selectionTouched.current) return kept;
      // Điểm đo đã lưu (nút "Lưu lựa chọn") cho loại năng lượng đang xem.
      const saved = chartSelections?.points[`energy:${energy}`]?.filter((id) => pointsForEnergy.some((p) => p.id === id));
      if (saved?.length) return saved;
      const linked = pointsForEnergy.filter(
        (point) =>
          chartIndex.points.includes(point.id) ||
          dailyRows.some((row) => row.meterPointId === point.id),
      );
      if (linked.length > 0 && !kept.some((id) => linked.some((point) => point.id === id))) {
        return linked.slice(0, Math.min(2, linked.length)).map((point) => point.id);
      }
      if (kept.length > 0) return kept;
      const source = linked.length > 0 ? linked : pointsForEnergy;
      return source.slice(0, Math.min(2, source.length)).map((point) => point.id);
    });
  }, [dailyRows, pointsForEnergy, chartIndex, chartSelections, energy]);

  const selectedPoints = useMemo(
    () => pointsForEnergy.filter((p) => selectedIds.includes(p.id)),
    [pointsForEnergy, selectedIds],
  );

  /** Điểm đo đang chọn nằm trong một điểm cha cũng đang chọn: vẫn hiện riêng nhưng không cộng vào tổng. */
  const inside = useMemo(
    () => containingMeters(meterTree, selectedPoints.map((point) => point.id)),
    [meterTree, selectedPoints],
  );

  const values = useMemo(
    () => seriesFor(selectedPoints.length),
    [selectedPoints.length],
  );

  const filterSpan = useMemo(() => timeFilterSpan(timeFilter), [timeFilter]);

  const isDayMode = timeFilter.mode === "day";
  /** 15 phút chỉ dùng được khi mọi điểm đo đang chọn đều có slot điện năng (EPaed); nếu không thì lùi về 30 phút. */
  const effectiveInterval: SlotInterval = useMemo(() => {
    if (slotInterval !== 15) return slotInterval;
    const allHaveSlots =
      selectedPoints.length > 0 &&
      selectedPoints.every((point) => energySlots.some((slot) => slot.meterPointId === point.id));
    return allHaveSlots ? 15 : 30;
  }, [energySlots, selectedPoints, slotInterval]);

  const isElectric = energy === "Điện";

  /**
   * Thông số của tab không phải điện: lấy từ "Hàm nhận dữ liệu từ gateway" của các đồng hồ thuộc loại này
   * (đồng hồ chưa khai báo thì lấy theo bản tin gateway), bỏ các thông số ẩn ở Cấu hình → Tham số biểu đồ.
   */
  const utilityParams = useMemo<DeclaredParam[]>(() => {
    if (isElectric) return [];
    const list: DeclaredParam[] = [];
    for (const point of pointsForEnergy) {
      for (const param of declaredParamsFor(point, devices)) {
        if (!list.some((item) => item.key === param.key)) list.push(param);
      }
    }
    if (!list.length) {
      for (const point of pointsForEnergy) {
        for (const key of chartIndex?.keys[point.id] ?? []) {
          if (list.some((item) => item.key === key)) continue;
          const known = METER_PARAMETERS.find((item) => item.key === key);
          list.push({ key, label: known?.name ?? "", unit: known?.unit ?? "", cumulative: false });
        }
      }
    }
    const hidden = utilityHidden[energy] ?? [];
    return list.filter((item) => !hidden.includes(item.key));
  }, [chartIndex, devices, energy, isElectric, pointsForEnergy, utilityHidden]);

  const utilityParam =
    utilityParams.find((item) => item.key === utilityParamChoice) ??
    utilityParams.find((item) => item.cumulative) ??
    utilityParams[0] ??
    null;
  const utilityKey = utilityParam?.cumulative ? utilityParam.key : "";

  // Pst/Plt (nháy sáng): tab chỉ hiện khi đồng hồ có gửi các chỉ số này.
  const pstKeys = useMemo(
    () => flickerKeys(selectedPoints.flatMap((point) => chartIndex?.keys[point.id] ?? [])),
    [chartIndex, selectedPoints],
  );
  const metric: MetricId = metricChoice === "pst" && pstKeys.length === 0 ? "energy" : metricChoice;

  /** Thông số tab đang xem cần: chỉ tải đúng các thông số này. */
  const wantedKeys = !isElectric
    ? utilityParam?.key ?? ""
    : metric === "pst"
      ? pstKeys.join(",")
      : allTabKeys(metric).join(",");
  const wantedPoints = selectedPoints.map((point) => point.id).join(",");

  useEffect(() => {
    viewingRef.current = {
      points: wantedPoints ? wantedPoints.split(",") : [],
      keys: wantedKeys ? wantedKeys.split(",") : [],
    };
  }, [wantedKeys, wantedPoints]);

  const indexReady = chartIndex !== null;
  useEffect(() => {
    if (!indexReady) return;
    sampleStore.open({ projectId, from: filterSpan.from, to: filterSpan.to, limit: filterSpan.hourly ? 18000 : 3000 });
    void sampleStore.ensure(
      wantedPoints ? wantedPoints.split(",") : [],
      wantedKeys ? wantedKeys.split(",") : [],
    );
  }, [filterSpan, indexReady, projectId, sampleStore, wantedKeys, wantedPoints]);

  /** Mẫu của các điểm đo đang chọn đã tải đủ thông số của tab đang xem (điểm đo chưa có ở đây = đang tải). */
  const gatewayByPoint = useMemo(() => {
    const grouped = new Map<string, ProjectGatewaySample[]>();
    const keys = wantedKeys ? wantedKeys.split(",") : [];
    for (const [id, entry] of sampleSnapshot.points) {
      if (!entry.rows.length || keys.every((key) => entry.keys.has(key))) grouped.set(id, entry.rows);
    }
    return grouped;
  }, [sampleSnapshot, wantedKeys]);

  const electricBars = useMemo(
    () =>
      selectedPoints.map((point) => {
        const samples = gatewayByPoint.get(point.id);
        const daily = dailyRows.filter((row) => row.meterPointId === point.id);
        const slots = energySlots.filter((slot) => slot.meterPointId === point.id);
        if (isDayMode && slots.length > 0) {
          return {
            point,
            bars: energyAndTouFromSlots(timeFilter, slots, dayBucketLayout(timeFilter.date, effectiveInterval)).bars,
          };
        }
        const bars =
          slots.length > 0
            ? energyAndTouFromSlots(timeFilter, slots).bars
            : !filterSpan.hourly && daily.length
              ? energyBarsFromDaily(timeFilter, daily)
              : samples?.length
                ? energyBarsFromGateway(timeFilter, samples)
                : energyBarsFromReadings(timeFilter, point.id, readings);
        return { point, bars: isDayMode && effectiveInterval === 60 ? mergeHalfHourBars(bars) : bars };
      }),
    [dailyRows, effectiveInterval, energySlots, filterSpan.hourly, gatewayByPoint, isDayMode, readings, selectedPoints, timeFilter],
  );

  /** Thông số cộng dồn: biểu đồ cột sản lượng theo kỳ cho từng điểm đo đang chọn. */
  const utilityBars = useMemo(() => {
    if (!utilityKey) return [];
    const layout = isDayMode ? dayBucketLayout(timeFilter.date, slotInterval) : periodLayout(timeFilter);
    return selectedPoints.map((point) => ({
      point,
      bars: utilityBarsFromSamples(gatewayByPoint.get(point.id) ?? [], utilityKey, layout),
    }));
  }, [gatewayByPoint, isDayMode, selectedPoints, slotInterval, timeFilter, utilityKey]);

  const multiBars = isElectric ? electricBars : utilityBars;

  /** Điểm đo (node) cung cấp dữ liệu thời gian thực: điểm đầu tiên đang chọn có mẫu gateway. */
  const livePoint = useMemo(
    () => selectedPoints.find((point) => (gatewayByPoint.get(point.id)?.length ?? 0) > 0) ?? null,
    [gatewayByPoint, selectedPoints],
  );
  const liveSamples = useMemo(
    () => (livePoint ? gatewayByPoint.get(livePoint.id) ?? [] : []),
    [gatewayByPoint, livePoint],
  );
  /** Biểu đồ đường: mỗi điểm đo đang chọn một bộ biểu đồ riêng (cùng tham số, cùng thang thời gian). */
  const trendPoints = useMemo(
    () =>
      selectedPoints.flatMap((point) => {
        const samples = gatewayByPoint.get(point.id);
        return samples ? [{ point, samples }] : [];
      }),
    [gatewayByPoint, selectedPoints],
  );
  const trendLoading = !indexReady || (selectedPoints.length > 0 && trendPoints.length === 0);

  const barCount = multiBars[0]?.bars.length ?? 30;

  useEffect(() => {
    setRange({ start: 0, end: Math.max(barCount - 1, 0) });
  }, [timeFilter, barCount]);

  /** Tiêu thụ năng lượng/hạ tầng — áp dụng mọi loại (Điện, Nước, …) */
  const isConsumptionChart = metric === "energy";
  const isEnergyChart = isElectric && isConsumptionChart;
  const isUiChart = isElectric && metric === "ui";
  const isFreqChart = isElectric && metric === "freq";
  const isPowerChart = isElectric && metric === "power";
  const isPfChart = isElectric && metric === "pf";
  const isHarmChart = isElectric && metric === "harm";
  const isUnbChart = isElectric && metric === "unbalance";
  const isPstChart = isElectric && metric === "pst";
  const meta = metricMeta(energy, isElectric ? metric : "energy");
  const yMax = isConsumptionChart ? 7 : Math.max(...values.flat(), 1) * 1.08;
  const yMin = isConsumptionChart ? 0 : Math.min(0, Math.min(...values.flat()) * 0.92);

  // Rời tab Điện → về chế độ tiêu thụ
  useEffect(() => {
    if (!isElectric && metric !== "energy") {
      setMetric("energy");
    }
  }, [isElectric, metric]);

  const consumptionUnit = !isElectric && utilityParam
    ? utilityParam.unit
    : energy === "Nước"
      ? "m³"
      : energy === "Khí nén"
        ? "Nm³"
        : energy === "Hơi"
          ? "t"
          : energy === "Nhiệt"
            ? "kWh"
            : "kWh";

  const primaryBars =
    multiBars[0]?.bars ?? (isElectric ? energyBarsFromReadings(timeFilter, selectedPoints[0]?.id, readings) : emptyEnergyBars(timeFilter));
  const consumptionTitle = isElectric
    ? "Chi tiết tiêu thụ điện năng"
    : `Chi tiết ${(utilityParam ? paramTitle(utilityParam) : energy).toLowerCase()}`;
  /** Bảng dữ liệu theo từng bản tin (chế độ Ngày) chỉ dùng cho điện (chỉ số EPaed). */
  const realtimeTable = isElectric && filterSpan.hourly && liveSamples.length > 0;
  const visibleBars = primaryBars.slice(range.start, range.end + 1);
  const barSum = multiBars.reduce(
    (sum, series) =>
      inside.has(series.point.id)
        ? sum
        : sum + series.bars.slice(range.start, range.end + 1).reduce((s, p) => s + p.kwh, 0),
    0,
  );

  const pointTotals = useMemo(
    () =>
      multiBars.map((item) => ({
        point: item.point,
        total: item.bars.reduce((s, p) => s + p.kwh, 0),
      })),
    [multiBars],
  );

  const grandTotal = pointTotals.reduce((s, item) => (inside.has(item.point.id) ? s : s + item.total), 0);

  const { bandSpan, bandTiered } = useMemo(() => {
    const range = timeFilterSpan(timeFilter);
    return { bandSpan: range, bandTiered: electricTieredBetween(costConfig, range.from, range.to) };
  }, [timeFilter, costConfig]);
  const leadFrom = monthStartOf(bandSpan.from);
  const leadTo = isElectric && bandTiered && bandSpan.from > leadFrom ? dayBeforeDay(bandSpan.from) : "";
  useEffect(() => {
    if (!leadTo) return;
    let active = true;
    void loadProjectGatewayEnergySlots(projectId, leadFrom, leadTo).then((summary) => {
      if (active) setLeadSlots(summary.slots);
    });
    return () => {
      active = false;
    };
  }, [projectId, leadFrom, leadTo]);

  /** Sản lượng theo nhóm khung giờ / bậc của biểu giá (Cấu hình → Chi phí). */
  const tou = useMemo(() => {
    const result: Record<string, number> = {};
    const add = (band: string, value: number) => {
      result[band] = (result[band] ?? 0) + value;
    };
    const length = getTimeFilterPeriods(timeFilter).length;
    for (const point of selectedPoints) {
      if (inside.has(point.id)) continue;
      const pricer = createElectricPricer(costConfig);
      const slots = energySlots.filter((slot) => slot.meterPointId === point.id);
      if (slots.length > 0) {
        walkEnergySlots(
          [...(leadTo ? leadSlots.filter((slot) => slot.meterPointId === point.id) : []), ...slots],
          (parts: VietnamClockParts) => pricer.bandAt(parts),
          {
            energy: (at, kwh, unknownBand) => {
              const parts = kwh > 0 ? vietnamFromStored(at) : null;
              if (!parts) return;
              const splits = pricer.price(parts, kwh, unknownBand);
              if (periodIndexForInstant(timeFilter, at, length) < 0) return;
              for (const split of splits) add(split.band, split.amount);
            },
          },
        );
        continue;
      }
      const samples = gatewayByPoint.get(point.id);
      if (!samples?.length) continue;
      const ordered = [...samples].sort((a, b) => a.at.localeCompare(b.at));
      const rawKwhs = ordered.map((s) =>
        typeof s.values.EPaed === "number" ? registerToKwh(s.values.EPaed) : NaN,
      );
      let prevKwh: number | null = null;
      for (let i = 0; i < ordered.length; i++) {
        const currKwh = rawKwhs[i];
        if (!Number.isFinite(currKwh) || currKwh < 0) continue;
        if (prevKwh != null && currKwh < prevKwh - 1) {
          const nextValid = rawKwhs.slice(i + 1, i + 8).some((n) => Number.isFinite(n) && n >= prevKwh! - 1);
          if (nextValid) continue;
        }
        const delta = prevKwh == null ? 0 : Math.max(0, currKwh - prevKwh);
        prevKwh = currKwh;
        if (delta <= 0 || delta >= 500) continue;
        const parts = vietnamFromStored(ordered[i].at);
        if (!parts) {
          add("none", delta);
          continue;
        }
        for (const split of pricer.price(parts, delta)) add(split.band, split.amount);
      }
    }
    return Object.fromEntries(Object.entries(result).map(([band, value]) => [band, Math.round(value * 100) / 100]));
  }, [energySlots, leadSlots, leadTo, gatewayByPoint, inside, selectedPoints, timeFilter, costConfig]);
  /** Cột của biểu đồ theo khung giờ: nhóm / bậc của biểu giá; "Không xác định" chỉ hiện khi có. */
  const touItems = useMemo(() => {
    const metas = electricBandMeta(costConfig, bandSpan);
    const items = metas
      .filter((meta) => (bandTiered ? meta.id.startsWith("tier-") : meta.id !== "none") || (tou[meta.id] ?? 0) > 0)
      .map((meta) => ({ id: meta.id, label: meta.label.replace(/\s*\(.*\)$/, ""), color: meta.color, value: tou[meta.id] ?? 0 }));
    if (!bandTiered && !items.some((item) => item.id === "none")) {
      items.push({ id: "none", label: "Không xác định", color: "#9aa3af", value: tou.none ?? 0 });
    }
    return items;
  }, [costConfig, bandSpan, tou, bandTiered]);


  const totals = useMemo(() => {
    if (isConsumptionChart) {
      return {
        kind: "energy" as const,
        total: formatNum(grandTotal),
        count: selectedPoints.length,
      };
    }
    const flat = values.flat();
    if (flat.length === 0) {
      return { kind: "stats" as const, min: "--", max: "--", avg: "--", count: selectedPoints.length };
    }
    const min = Math.min(...flat);
    const max = Math.max(...flat);
    const avg = flat.reduce((a, b) => a + b, 0) / flat.length;
    return {
      kind: "stats" as const,
      min: formatAppNumber(min, { minDecimals: 2, maxDecimals: 2 }),
      max: formatAppNumber(max, { minDecimals: 2, maxDecimals: 2 }),
      avg: formatAppNumber(avg, { minDecimals: 2, maxDecimals: 2 }),
      count: selectedPoints.length,
    };
  }, [grandTotal, values, isConsumptionChart, selectedPoints.length]);

  const statsUnit =
    metric === "pst"
      ? "Pst"
      : metric === "freq"
        ? "Hz"
        : metric === "ui"
          ? "V"
          : metric === "power"
            ? "kW"
            : metric === "pf"
              ? "cosφ"
            : metric === "harm" || metric === "unbalance"
              ? "%"
              : "";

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

  return (
    <RefreshingContext.Provider value={refresh.refreshing}>
    <ChartSelectionContext.Provider value={chartSelectionValue}>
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
          {/* Đầu ngăn kéo chỉ cần trên điện thoại (để có nút đóng); màn rộng bắt đầu thẳng bằng danh sách. */}
          <div className="border-b border-line px-5 py-3 md:hidden">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-ink">Điểm đo</h2>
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
          <div className="flex flex-1 flex-col p-4 lg:p-5">
            <h2 className="mb-3 text-[17px] leading-6 font-semibold text-ink">
              Danh sách điểm đo <span className="text-sm font-normal text-muted">· {energy}</span>
            </h2>
            <label className="relative mb-3 block">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted">
                <SearchIcon className="h-3.5 w-3.5" />
              </span>
              <input
                value={pointQuery}
                onChange={(e) => setPointQuery(e.target.value)}
                placeholder="Tìm điểm đo..."
                className="h-10 w-full rounded-control border border-line bg-surface pr-3 pl-9 text-sm outline-none placeholder:text-muted focus:border-brand"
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
                  Không có điểm đo loại {energy}. Thêm tại Cấu hình → Cụm điểm đo.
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
                  onSave={() => chartSelectionValue.save({ points: { [`energy:${energy}`]: selectedPoints.map((p) => p.id) } })}
                />
              </div>
            ) : null}
          </div>
        </aside>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto p-3 md:gap-2 md:overflow-visible md:p-0">
          <div
            className={`relative z-10 shrink-0 bg-radial-[ellipse_45%_130%_at_100%_50%] ${
              KIND_TONE[ENERGY_KIND_META[energy] ?? "bolt"].glow
            } to-surface px-3 py-3 sm:px-5 ${CARD}`}
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
              <div className={`flex max-w-full items-center gap-1.5 overflow-x-auto scrollbar-none sm:flex-wrap ${energyKinds.length ? "" : "md:hidden"}`}>
                <button
                  type="button"
                  onClick={() => setPointsOpen(true)}
                  className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-control border border-line bg-surface px-3 text-[13px] font-medium text-ink-2 md:hidden"
                >
                  Điểm đo ({selectedPoints.length})
                </button>
                {energyKinds.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => {
                      setEnergy(item);
                      setMetric("energy");
                    }}
                    aria-pressed={energy === item}
                    className={`inline-flex h-10 shrink-0 items-center gap-2 rounded-control px-3.5 text-sm transition-colors ${
                      energy === item
                        ? `font-semibold ${KIND_TONE[ENERGY_KIND_META[item] ?? "bolt"].chip}`
                        : "border border-line bg-surface font-medium text-ink-2 hover:bg-subtle"
                    }`}
                  >
                    <EnergyGlyph type={ENERGY_KIND_META[item] ?? "bolt"} className="h-4 w-4" />
                    {item}
                  </button>
                ))}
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
            <div className="mt-3 flex items-center gap-2 overflow-x-auto border-t border-line pt-3 scrollbar-none sm:flex-wrap">
              {!isElectric ? (
                utilityParams.length ? (
                  utilityParams.map((param) => (
                    <button
                      key={param.key}
                      type="button"
                      onClick={() => setUtilityParamChoice(param.key)}
                      title={`${param.key}${param.cumulative ? " · cộng dồn (biểu đồ cột)" : " · biểu đồ đường"}`}
                      className={pillTab(utilityParam?.key === param.key)}
                    >
                      {paramTitle(param)}
                      {param.unit ? ` (${param.unit})` : ""}
                    </button>
                  ))
                ) : (
                  <span className="text-xs text-muted">
                    Chưa có thông số: khai báo ở Danh sách đồng hồ → đồng hồ loại {energy} → Hàm nhận dữ liệu từ gateway.
                  </span>
                )
              ) : METRICS.filter((m) => m.id !== "pst" || pstKeys.length > 0).map(
                (item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setMetric(item.id)}
                    aria-pressed={metric === item.id}
                    className={pillTab(metric === item.id)}
                  >
                    {item.label}
                  </button>
                ),
              )}
            </div>
          </div>

          <div className="min-w-0 flex-1 card-scroll md:-mr-3 md:-ml-3 md:min-h-0 md:overflow-y-auto md:pt-2 md:pb-4 md:pl-3">
          {isPstChart || isUiChart || isFreqChart || isPowerChart || isPfChart || isHarmChart || isUnbChart ? (
            <PointTrends
              items={trendPoints}
              loading={trendLoading}
              render={(samples) =>
                isPstChart ? (
                  <PstTrend keys={pstKeys} samples={samples} onRefresh={handleRefresh} />
                ) : isUiChart ? (
                  <div className="w-full min-w-0">
                    <UiWaveform timeFilter={timeFilter} samples={samples} onRefresh={handleRefresh} chartParams={chartParams} />
                  </div>
                ) : isFreqChart ? (
                  <FrequencyChart timeFilter={timeFilter} samples={samples} onRefresh={handleRefresh} chartParams={chartParams} />
                ) : isPowerChart ? (
                  <PowerChart timeFilter={timeFilter} samples={samples} onRefresh={handleRefresh} chartParams={chartParams} />
                ) : isPfChart ? (
                  <PowerFactorChart timeFilter={timeFilter} samples={samples} onRefresh={handleRefresh} chartParams={chartParams} />
                ) : isHarmChart ? (
                  <HarmonicsChart timeFilter={timeFilter} samples={samples} onRefresh={handleRefresh} chartParams={chartParams} />
                ) : (
                  <UnbalanceChart timeFilter={timeFilter} samples={samples} onRefresh={handleRefresh} chartParams={chartParams} />
                )
              }
            />
          ) : !isElectric && !utilityParam ? (
            <section className={`p-8 text-center text-sm text-muted ${CARD}`}>
              Đồng hồ loại {energy} chưa có thông số đo. Khai báo ở Danh sách đồng hồ → Hàm nhận dữ liệu từ gateway.
            </section>
          ) : !isElectric && utilityParam && !utilityParam.cumulative ? (
            <PointTrends
              items={trendPoints}
              loading={trendLoading}
              render={(samples, point) => (
                <UtilityParamTrend param={utilityParam} nodeName={point.name} samples={samples} onRefresh={handleRefresh} />
              )}
            />
          ) : isConsumptionChart ? (
            <>
              <div className="flex w-full min-w-0 flex-col gap-4">
                <article className={`w-full min-w-0 p-4 sm:p-5 ${CARD}`}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <CardTitle
                      sub={
                        selectedPoints.length === 0 ? (
                          <span className="text-muted">Chọn điểm đo bên trái để hiển thị</span>
                        ) : (
                          <>
                            {selectedPoints.length} điểm đo · {getTimeFilterLabel(timeFilter)}
                            {showSum ? (
                              <span className="ml-3 font-semibold text-brand">
                                Σ {formatNum(barSum)} {consumptionUnit}
                              </span>
                            ) : null}
                          </>
                        )
                      }
                    >
                      {consumptionTitle}
                    </CardTitle>
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {isDayMode ? (
                        <div
                          className={SEG_TRACK}
                          role="group"
                          aria-label="Khoảng thời gian mỗi cột"
                          title="Khoảng thời gian mỗi cột"
                        >
                          {SLOT_INTERVALS.map((option) => (
                            <button
                              key={option}
                              type="button"
                              onClick={() => setSlotInterval(option)}
                              aria-pressed={slotInterval === option}
                              className={segItem(slotInterval === option, "sm")}
                            >
                              {option === 60 ? "1 giờ" : `${option} phút`}
                            </button>
                          ))}
                        </div>
                      ) : null}
                      <div className="flex items-center gap-1">
                      <IconBtn
                        label="Biểu đồ cột"
                        active={view === "chart"}
                        onClick={() => setView("chart")}
                      >
                        <BarIcon className="h-4 w-4" />
                      </IconBtn>
                      <IconBtn label="Tổng" active={showSum} onClick={() => setShowSum((v) => !v)}>
                        <SigmaIcon className="h-4 w-4" />
                      </IconBtn>
                      <IconBtn
                        label="Bảng dữ liệu"
                        active={view === "table"}
                        onClick={() => setView("table")}
                      >
                        <TableIcon className="h-4 w-4" />
                      </IconBtn>
                      <IconBtn label="Làm mới" onClick={handleRefresh} busy={refresh.refreshing}>
                        <RefreshIcon className={`h-4 w-4 ${refresh.refreshing ? "animate-spin" : ""}`} />
                      </IconBtn>
                      </div>
                    </div>
                  </div>

                  {selectedPoints.length === 0 ? (
                    <p className="py-16 text-center text-sm text-muted">
                      Tick chọn điểm đo bên trái để xem tiêu thụ
                    </p>
                  ) : view === "chart" ? (
                    <div className="mt-3 flex w-full min-w-0 flex-col gap-3">
                      <MultiConsumptionBarChart
                        series={multiBars}
                        inside={inside}
                        range={range}
                        hover={hover}
                        onHover={setHover}
                        unit={consumptionUnit}
                      />
                      <ChartTimeline
                        labels={primaryBars.map((item) => item.label)}
                        values={primaryBars.map((item) => item.kwh)}
                        range={range}
                        onRange={setRange}
                      />
                      <ul className="flex flex-wrap items-center justify-center gap-x-6 gap-y-1.5 border-t border-line pt-3 text-[13px] text-ink">
                        {selectedPoints.map((point) => (
                          <li key={point.id} className="inline-flex items-center gap-2">
                            <span className="h-3 w-3 rounded-[3px]" style={{ backgroundColor: point.color }} />
                            ({point.code}) {point.name}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <div className="mt-3 flex w-full min-w-0 flex-col gap-3">
                      <ChartDataTable
                        title={consumptionTitle}
                        subtitle={`Kỳ lọc: ${getTimeFilterLabel(timeFilter)} · Đơn vị: ${consumptionUnit}${
                          realtimeTable
                            ? ` · Thời gian thực (${formatAppNumber(liveSamples.length, 0)} bản ghi)`
                            : ""
                        }`}
                        filename={`tieu-thu-${energy.toLowerCase()}`}
                        columns={[
                          { header: realtimeTable ? "Time (Thời gian thực)" : "Thời điểm" },
                          ...selectedPoints.map((p) => ({
                            header: `(${p.code}) ${p.name} (${consumptionUnit})`,
                            color: p.color,
                          })),
                        ]}
                        rows={
                          realtimeTable
                            ? liveSamples.slice(-500).map((sample) => ({
                                label: formatStoredVietnam(sample.at) ?? sample.at,
                                values: selectedPoints.map((p) => {
                                  const ptSamples = gatewayByPoint.get(p.id);
                                  const raw =
                                    (ptSamples?.find((s) => s.at === sample.at) ?? sample).values.EPaed;
                                  const kwh =
                                    typeof raw === "number" && Number.isFinite(raw)
                                      ? Number(registerToKwh(raw).toFixed(2))
                                      : 0;
                                  return {
                                    raw: kwh,
                                    display: `${formatAppNumber(kwh, { maxDecimals: 2 })} ${consumptionUnit}`,
                                  };
                                }),
                              }))
                            : visibleBars.map((point, rowIdx) => ({
                                label: point.label,
                                values: multiBars.map((series) => {
                                  const kwh = Number(
                                    (series.bars[range.start + rowIdx]?.kwh ?? 0).toFixed(3),
                                  );
                                  return {
                                    raw: kwh,
                                    display: `${formatKwh(kwh)} ${consumptionUnit}`,
                                  };
                                }),
                              }))
                        }
                      />
                      <ChartTimeline
                        labels={primaryBars.map((item) => item.label)}
                        values={primaryBars.map((item) => item.kwh)}
                        range={range}
                        onRange={setRange}
                      />
                    </div>
                  )}
                </article>

                {/* Biểu đồ xu hướng chỉ số điện năng 2 chiều (6 tham số) hoặc tham số động cho Nước/Khí nén/Nhiệt/Hơi */}
                {isElectric ? (
                  <PointTrends
                    items={trendPoints}
                    loading={trendLoading}
                    render={(samples, point) => (
                      <BidirectionalEnergyTrend
                        samples={samples}
                        nodeName={point.name}
                        onRefresh={handleRefresh}
                        chartParams={chartParams}
                      />
                    )}
                  />
                ) : null}

                {isElectric ? (
                <div className="grid w-full min-w-0 grid-cols-1 gap-4 md:grid-cols-2">
                  <article className={`flex min-w-0 flex-col p-4 sm:p-5 ${CARD}`}>
                    <CardTitle tone="info">Tổng điện năng tiêu thụ</CardTitle>
                    <div className="flex flex-1 flex-col items-center gap-x-6 gap-y-2 sm:flex-row md:flex-col xl:flex-row">
                    <ConsumptionDonut
                      value={grandTotal}
                      unit={consumptionUnit}
                      segments={pointTotals}
                      inside={inside}
                    />
                    <ul className="max-h-44 w-full min-w-0 flex-1 space-y-1 overflow-y-auto">
                      {pointTotals.map((item) => {
                        const pct = grandTotal > 0 ? Math.round((item.total / grandTotal) * 100) : 0;
                        return (
                          <li key={item.point.id} className="flex items-center gap-2.5 py-1 text-sm text-ink-2">
                            <span
                              className="h-2.5 w-2.5 shrink-0 rounded-full"
                              style={{ backgroundColor: item.point.color }}
                            />
                            <span className="min-w-0 flex-1 truncate" title={`(${item.point.code}) ${item.point.name}`}>
                              ({item.point.code}) {item.point.name}
                            </span>
                            <span className="shrink-0 whitespace-nowrap tabular-nums">
                              <b className="font-semibold text-ink">{formatNum(item.total)}</b> {consumptionUnit} (~{pct}%)
                            </span>
                          </li>
                        );
                      })}
                      {pointTotals.length === 0 ? (
                        <li className="py-4 text-center text-xs text-muted">Chưa chọn điểm đo</li>
                      ) : null}
                    </ul>
                    </div>
                  </article>

                  {isElectric ? (
                    <article className={`flex min-w-0 flex-col p-4 sm:p-5 ${CARD}`}>
                      <div className="flex items-start justify-between gap-3">
                        <CardTitle tone="caution">
                          {bandTiered ? "Tổng hợp tiêu thụ theo bậc" : "Tổng hợp tiêu thụ theo khung giờ"}
                        </CardTitle>
                        <p className="shrink-0 text-[13px] leading-6 text-ink-2">Đơn vị: {consumptionUnit}</p>
                      </div>
                      <TouConsumptionChart items={touItems} />
                    </article>
                  ) : null}
                </div>
                ) : null}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex h-9 items-center gap-2 rounded-control border border-line bg-surface px-3 text-xs font-semibold text-ink-2">
                  <span className="text-muted font-normal">Kỳ lọc:</span>
                  <span className="text-ink">{getTimeFilterLabel(timeFilter)}</span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                  <p className="flex items-center gap-2">
                    <span className={`h-2.5 w-2.5 rounded-full ${liveSamples.length ? "bg-ok-bar" : "bg-line-strong"}`} />
                    {liveSamples.length ? "Đang có số liệu đo" : "Chưa có số liệu đo"}
                  </p>
                  <p>{liveSamples.length ? `Cập nhật: ${formatStoredVietnam(liveSamples[liveSamples.length - 1].at) ?? liveSamples[liveSamples.length - 1].at}` : "Chưa có số liệu"}</p>
                </div>
              </div>
            </>
          ) : (
            <section className={`p-4 sm:p-5 ${CARD}`}>
              <div className="relative">
                <h1 className="text-center text-[15px] font-semibold text-ink sm:text-[16px]">
                  {meta.title}
                </h1>
                <div className="absolute top-0 right-0 flex items-center gap-0.5">
                  <IconBtn label="Biểu đồ" active={view === "chart"} onClick={() => setView("chart")}>
                    <BarIcon className="h-4 w-4" />
                  </IconBtn>
                  <IconBtn label="Tổng" active={showSum} onClick={() => setShowSum((v) => !v)}>
                    <SigmaIcon className="h-4 w-4" />
                  </IconBtn>
                  <IconBtn label="Bảng dữ liệu" active={view === "table"} onClick={() => setView("table")}>
                    <TableIcon className="h-4 w-4" />
                  </IconBtn>
                  <IconBtn label="Làm mới" onClick={handleRefresh} busy={refresh.refreshing}>
                    <RefreshIcon className={`h-4 w-4 ${refresh.refreshing ? "animate-spin" : ""}`} />
                  </IconBtn>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[13px] text-ink-2">
                {selectedPoints.length === 0 ? (
                  <span className="text-muted">Chọn điểm đo bên trái để hiển thị</span>
                ) : (
                  selectedPoints.map((point) => (
                    <span key={point.id} className="inline-flex items-center gap-1.5">
                      <span
                        className="inline-block h-2.5 w-2.5 rounded-[2px]"
                        style={{ backgroundColor: point.color }}
                      />
                      ({point.code}) {point.name}
                    </span>
                  ))
                )}
              </div>

              {view === "chart" ? (
                <div className="relative mt-2">
                  <LineChart
                    values={values}
                    colors={selectedPoints.map((p) => p.color)}
                    names={selectedPoints.map((p) => p.name)}
                    yMin={yMin}
                    yMax={yMax}
                    zoom={zoom}
                    hover={hover}
                    onHover={setHover}
                  />
                  <div className="absolute top-3 right-1 flex flex-col gap-1">
                    <IconBtn label="Phóng to" onClick={() => setZoom((z) => Math.min(3, z + 0.35))}>
                      +
                    </IconBtn>
                    <IconBtn label="Thu nhỏ" onClick={() => setZoom((z) => Math.max(1, z - 0.35))}>
                      −
                    </IconBtn>
                    <IconBtn label="Về mặc định" onClick={() => setZoom(1)}>
                      <HomeIcon className="h-4 w-4" />
                    </IconBtn>
                  </div>
                </div>
              ) : (
                <ChartDataTable
                  title={meta.title}
                  subtitle={`Kỳ lọc: ${getTimeFilterLabel(timeFilter)}`}
                  filename={`bieu-do-${metric}`}
                  columns={[
                    { header: "Thời điểm" },
                    ...selectedPoints.map((p) => ({
                      header: `(${p.code}) ${p.name}`,
                      color: p.color,
                    })),
                  ]}
                  rows={Array.from({ length: 25 }, (_, i) => ({
                    label: `${String(i).padStart(2, "0")}:00`,
                    values: values.map((row) => {
                      const num = Number((row[i] ?? 0).toFixed(2));
                      return { raw: num, display: formatAppNumber(num, { minDecimals: 1, maxDecimals: 1 }) };
                    }),
                  }))}
                />
              )}

              {isElectric && totals.kind === "stats" ? (
                <div className="mt-4 grid gap-3 md:grid-cols-3">
                  <StatCard
                    label={`GIÁ TRỊ NHỎ NHẤT (${totals.count} ĐIỂM)`}
                    value={totals.min}
                    unit={statsUnit}
                    color="text-brand"
                  />
                  <StatCard
                    label={`GIÁ TRỊ LỚN NHẤT (${totals.count} ĐIỂM)`}
                    value={totals.max}
                    unit={statsUnit}
                    color="text-red-500"
                  />
                  <StatCard
                    label={`GIÁ TRỊ TRUNG BÌNH (${totals.count} ĐIỂM)`}
                    value={totals.avg}
                    unit={statsUnit}
                    color="text-brand"
                  />
                </div>
              ) : null}
            </section>
          )}

          {!isUiChart &&
          !isFreqChart &&
          !isPowerChart &&
          !isPfChart &&
          !isHarmChart &&
          !isUnbChart &&
          !isConsumptionChart ? null : isConsumptionChart ? null : (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
              <p className="flex items-center gap-3">
                <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${liveSamples.length ? "bg-ok-soft text-ok" : "bg-subtle text-muted"}`}>
                  {liveSamples.length ? "Đang có số liệu" : "Chưa có số liệu"}
                </span>
                <span>{liveSamples.length ? `Cập nhật: ${formatStoredVietnam(liveSamples[liveSamples.length - 1].at) ?? liveSamples[liveSamples.length - 1].at}` : "Chưa có số liệu"}</span>
              </p>
              <p className="inline-flex items-center gap-1.5 font-medium text-muted">
                <ShieldIcon className="h-4 w-4" />
                Dữ liệu bảo mật
              </p>
            </div>
          )}
          </div>
        </div>
      </div>
      </div>
    </ChartSelectionContext.Provider>
    </RefreshingContext.Provider>
  );
}

function MultiConsumptionBarChart({
  series,
  inside,
  range,
  hover,
  onHover,
  unit = "kWh",
}: {
  series: { point: MeterPoint; bars: BarPoint[] }[];
  /** Điểm con → điểm cha đã gồm nó (xem containingMeters). */
  inside: Map<string, string>;
  range: { start: number; end: number };
  hover: number | null;
  onHover: (index: number | null) => void;
  unit?: string;
}) {
  const { ref, width: W, height: H } = useChartSize();
  const base = series[0]?.bars ?? [];
  const visibleLen = Math.max(range.end - range.start + 1, 1);
  // Cột xếp chồng: mỗi mốc thời gian là một cột, mỗi điểm đo là một đoạn của cột (điểm cha: phần chưa có điểm con đo).
  const valueAt = (item: { bars: BarPoint[] }, index: number) => Math.max(0, item.bars[index]?.kwh ?? 0);
  const totalAt = (index: number) =>
    series.reduce((sum, item) => (inside.has(item.point.id) ? sum : sum + valueAt(item, index)), 0);
  const columns = Array.from({ length: visibleLen }, (_, i) =>
    ownShares(new Map(series.map((item) => [item.point.id, valueAt(item, range.start + i)])), inside),
  );
  const rawMax = Math.max(0, ...columns.map((column) => [...column.values()].reduce((sum, value) => sum + value, 0)));
  // Trục tung ~5 vạch "tròn" (số lớn tới hàng tỷ không vẽ hàng trăm nhãn chồng nhau); lề trái theo nhãn dài nhất.
  // Đỉnh trục theo cột cao nhất; chưa có số liệu thì vẽ khung trống tới 300.
  const axis = niceAxis(rawMax > 0 ? rawMax * 1.05 : 260);
  const yMax = axis.max;
  const yTicks = axis.ticks;
  const pad = { l: axisLabelPad(yTicks.map(axis.format), 48), r: 16, t: 28, b: 32 };
  const innerW = W - pad.l - pad.r;
  const innerH = H - pad.t - pad.b;
  const yAt = (v: number) => pad.t + ((yMax - v) / yMax) * innerH;
  const groupW = innerW / visibleLen;
  const colW = Math.max(2, groupW * 0.7);
  const tipW = 250;

  return (
    <div ref={ref} className="mt-1 h-[240px] w-full min-w-0 sm:h-[360px] lg:h-[420px]">
      {W > 0 && H > 0 ? (
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-full w-full"
        onMouseLeave={() => onHover(null)}
      >
        <text x={pad.l} y="16" className="fill-muted" fontSize="12">
          ({unit})
        </text>
        {yTicks.map((v, tickIndex) => {
          const y = yAt(v);
          const label = axis.format(v);
          return (
            <g key={tickIndex}>
              <line
                x1={pad.l}
                x2={W - pad.r}
                y1={y}
                y2={y}
                stroke={tickIndex === 0 ? "var(--line-strong)" : "var(--line)"}
                strokeDasharray={tickIndex === 0 ? undefined : "4 4"}
              />
              <text x={pad.l - 8} y={y + 4} textAnchor="end" className="fill-muted" fontSize="11">
                {label}
              </text>
            </g>
          );
        })}
        {Array.from({ length: visibleLen }, (_, i) => {
          const globalIndex = range.start + i;
          if (!base[globalIndex]) return null;
          const x = pad.l + i * groupW + (groupW - colW) / 2;
          let stacked = 0;
          // Đoạn trên cùng của cột bo góc trên, các đoạn dưới để vuông.
          const column = columns[i];
          const topId = series.findLast((item) => (column.get(item.point.id) ?? 0) > 0)?.point.id;
          return (
            <g
              key={`col-${globalIndex}`}
              opacity={hover == null || hover === globalIndex ? 1 : 0.4}
              onMouseEnter={() => onHover(globalIndex)}
            >
              {/* Vùng bắt hover cả chiều cao để rê vào cột thấp vẫn hiện chi tiết. */}
              <rect x={pad.l + i * groupW} y={pad.t} width={groupW} height={innerH} fill="transparent" />
              {series.map((item) => {
                const value = column.get(item.point.id) ?? 0;
                if (value <= 0) return null;
                const y0 = yAt(stacked);
                stacked += value;
                const y1 = yAt(stacked);
                return (
                  <path
                    key={item.point.id}
                    d={barPath(x, y1, colW, y0 - y1, item.point.id === topId ? 4 : 0)}
                    fill={item.point.color}
                    stroke="var(--surface)"
                    strokeWidth={series.length > 1 ? 0.75 : 0}
                  />
                );
              })}
            </g>
          );
        })}
        {(() => {
          const maxLabels = Math.max(3, Math.floor(innerW / 46));
          const labelStep = Math.max(1, Math.ceil(visibleLen / maxLabels));
          const lastStepIdx = Math.floor(Math.max(0, visibleLen - 1) / labelStep) * labelStep;
          return Array.from({ length: visibleLen }, (_, i) => {
            const globalIndex = range.start + i;
            const point = base[globalIndex];
            if (!point) return null;
            const isStep = i % labelStep === 0;
            const isLast =
              i === visibleLen - 1 && innerW >= 90 && (visibleLen - 1 - lastStepIdx) * groupW >= 42;
            if (!isStep && !isLast) return null;
            return (
              <text
                key={`lbl-${point.minute}`}
                x={pad.l + i * groupW + groupW / 2}
                y={H - 10}
                textAnchor="middle"
                className="fill-muted"
                fontSize={W < 420 ? "10" : "11"}
              >
                {point.label}
              </text>
            );
          });
        })()}
        {hover != null && base[hover]
          ? (() => {
              const total = totalAt(hover);
              const colX = pad.l + (hover - range.start) * groupW;
              // Cột ở nửa phải thì đặt tooltip bên trái cột để không che/tràn khung.
              const tipX =
                colX + groupW / 2 > W / 2 ? Math.max(pad.l, colX - tipW - 8) : Math.min(colX + groupW + 8, W - tipW - 4);
              const shortName = (name: string) => (name.length > 16 ? `${name.slice(0, 15)}…` : name);
              return (
                <g transform={`translate(${tipX}, ${pad.t + 6})`} pointerEvents="none">
                  <rect
                    width={tipW}
                    height={44 + series.length * 17}
                    rx="10"
                    fill="var(--surface)"
                    stroke="var(--line-strong)"
                    style={{ filter: "drop-shadow(0 6px 14px rgb(15 40 30 / 0.14))" }}
                  />
                  <text x="10" y="17" className="fill-muted" fontSize="11" fontWeight="600">
                    {base[hover].label}
                  </text>
                  <text x="10" y="35" fill="var(--ink)" fontSize="12" fontWeight="700">
                    Tổng: {formatKwh(total)} {unit}
                  </text>
                  {series.map((item, i) => {
                    const value = valueAt(item, hover);
                    const pct = total > 0 ? (value / total) * 100 : 0;
                    const y = 54 + i * 17;
                    return (
                      <g key={item.point.id}>
                        <circle cx="14.5" cy={y - 4} r="4" fill={item.point.color} />
                        <text x="24" y={y} fontSize="11" fill="var(--ink-2)">
                          {shortName(item.point.name || item.point.code)}
                        </text>
                        <text x={tipW - 10} y={y} fontSize="11" fontWeight="600" textAnchor="end" fill="var(--ink)">
                          {formatKwh(value)} {unit} ({formatAppNumber(pct, { minDecimals: 1, maxDecimals: 1 })}%)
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

/** Cột có thể bo hai góc trên (r = 0: cột vuông). */
function barPath(x: number, y: number, w: number, h: number, r: number) {
  const c = Math.max(0, Math.min(r, w / 2, h));
  return `M${x} ${y + h}V${y + c}${c ? `Q${x} ${y} ${x + c} ${y}` : ""}H${x + w - c}${c ? `Q${x + w} ${y} ${x + w} ${y + c}` : ""}V${y + h}Z`;
}

function ConsumptionDonut({
  value,
  unit,
  segments,
  inside,
}: {
  value: number;
  unit: string;
  segments: { point: MeterPoint; total: number }[];
  /** Điểm con → điểm cha đã gồm nó: phần của cha trên vòng chỉ còn phần chưa có điểm con đo. */
  inside: Map<string, string>;
}) {
  const r = 58;
  const c = 2 * Math.PI * r;
  let offset = 0;
  const shares = ownShares(new Map(segments.map((item) => [item.point.id, item.total])), inside);
  const whole = Math.max(value, [...shares.values()].reduce((sum, share) => sum + share, 0));

  return (
    <div className="relative my-3 h-[168px] w-[168px] shrink-0">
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
      <div className="absolute inset-0 flex flex-col items-center justify-center px-2 text-center">
        <p
          className="leading-none font-semibold whitespace-nowrap text-ink"
          style={{ fontSize: fitTextSize(formatNum(value), 20, 90) }}
        >
          {formatNum(value)}
        </p>
        <p className="mt-1 text-xs text-muted">{unit}</p>
      </div>
    </div>
  );
}

function TouConsumptionChart({ items }: { items: { id: string; label: string; color: string; value: number }[] }) {
  const W = Math.max(400, items.length * 95);
  const H = 180;
  const pad = { l: 18, r: 18, t: 28, b: 38 };
  const innerW = W - pad.l - pad.r;
  const yMax = Math.max(1, ...items.map((item) => item.value));
  const yAt = (v: number) => pad.t + ((yMax - v) / yMax) * (H - pad.t - pad.b);
  const groupW = innerW / items.length;
  const barW = 40;

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="mt-2 h-[200px] w-full"
    >
      <line x1={pad.l} x2={W - pad.r} y1={H - pad.b} y2={H - pad.b} stroke="var(--line-strong)" />
      {items.map((item, i) => {
        const x = pad.l + i * groupW + (groupW - barW) / 2;
        const h = Math.max(item.value === 0 ? 3 : 0, yAt(0) - yAt(item.value));
        return (
          <g key={item.label}>
            <text
              x={x + barW / 2}
              y={item.value === 0 ? H - pad.b - 10 : yAt(item.value) - 8}
              textAnchor="middle"
              fill="var(--ink)"
              fontSize="11.5"
              fontWeight="600"
            >
              {formatNum(item.value)}
            </text>
            <path d={barPath(x, yAt(item.value) - (item.value === 0 ? 3 : 0), barW, h, 5)} fill={item.color} />
            <text x={x + barW / 2} y={H - 18} textAnchor="middle" fill="var(--ink-2)" fontSize="12">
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

function LineChart({
  values,
  colors,
  names,
  yMin,
  yMax,
  zoom,
  hover,
  onHover,
}: {
  values: number[][];
  colors: string[];
  names: string[];
  yMin: number;
  yMax: number;
  zoom: number;
  hover: number | null;
  onHover: (index: number | null) => void;
}) {
  const { ref, width: W, height: H } = useChartSize();
  const pad = { l: 44, r: 36, t: 18, b: 36 };
  const innerW = W - pad.l - pad.r;
  const innerH = H - pad.t - pad.b;
  const visible = 24 / zoom;
  const start = (24 - visible) / 2;
  const xAt = (h: number) => pad.l + ((h - start) / visible) * innerW;
  const yAt = (v: number) => pad.t + ((yMax - v) / (yMax - yMin || 1)) * innerH;

  const paths = values.map((row) => toSmoothPath(row.map((v, h) => [xAt(h), yAt(v)])));
  const ticks = [0, 4, 8, 12, 16, 20, 24];

  return (
    <div ref={ref} className="h-[240px] w-full min-w-0 sm:h-[340px] lg:h-[400px]">
    {W > 0 && H > 0 ? (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="h-full w-full"
      onMouseLeave={() => onHover(null)}
      onMouseMove={(e) => {
        const box = e.currentTarget.getBoundingClientRect();
        const x = ((e.clientX - box.left) / box.width) * W;
        const hour = start + ((x - pad.l) / innerW) * visible;
        onHover(Math.max(0, Math.min(24, Math.round(hour))));
      }}
    >
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const y = pad.t + innerH * (1 - t);
        return (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y} y2={y} stroke="var(--line)" />
            <text x={pad.l - 8} y={y + 4} textAnchor="end" className="fill-muted" fontSize="11">
              {Math.round(yMin + (yMax - yMin) * t)}
            </text>
          </g>
        );
      })}
      {ticks.map((h) => (
        <text
          key={h}
          x={xAt(h)}
          y={H - 12}
          textAnchor="middle"
          className="fill-muted"
          fontSize="11"
        >
          {h === 24 ? "23:59" : `${String(h).padStart(2, "0")}:00`}
        </text>
      ))}
      {paths.map((d, i) => (
        <path key={names[i]} d={d} fill="none" stroke={colors[i]} strokeWidth="2.4" />
      ))}
      {hover != null ? (
        <>
          <line
            x1={xAt(hover)}
            x2={xAt(hover)}
            y1={pad.t}
            y2={H - pad.b}
            stroke="#94a3b8"
            strokeDasharray="4 4"
          />
          {values.map((row, i) => (
            <circle key={names[i]} cx={xAt(hover)} cy={yAt(row[hover])} r="4" fill={colors[i]} />
          ))}
          <g transform={`translate(${Math.min(xAt(hover) + 12, W - 170)}, ${pad.t + 8})`}>
            <rect
              width="158"
              height={22 + Math.max(names.length, 1) * 14}
              rx="6"
              fill="var(--surface)"
              stroke="var(--line)"
            />
            <text x="10" y="18" className="fill-muted" fontSize="11">
              {hover === 24 ? "23:59" : `${String(hover).padStart(2, "0")}:00`}
            </text>
            {names.map((name, i) => (
              <text key={`${name}-${i}`} x="10" y={36 + i * 14} fontSize="11" fill={colors[i]}>
                {name}: {values[i][hover].toFixed(1)}
              </text>
            ))}
          </g>
        </>
      ) : null}
    </svg>
    ) : null}
    </div>
  );
}

function toSmoothPath(points: number[][]) {
  if (points.length < 2) return "";
  let d = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const cp1x = p1[0] + (p2[0] - p0[0]) / 6;
    const cp1y = p1[1] + (p2[1] - p0[1]) / 6;
    const cp2x = p2[0] - (p3[0] - p1[0]) / 6;
    const cp2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C ${cp1x} ${cp1y}, ${cp2x} ${cp2y}, ${p2[0]} ${p2[1]}`;
  }
  return d;
}

function StatCard({
  label,
  value,
  unit,
  color,
}: {
  label: string;
  value: string;
  unit: string;
  color: string;
}) {
  return (
    <article className={`px-5 py-4 ${CARD}`}>
      <p className="text-xs font-semibold tracking-[0.08em] text-muted">{label}</p>
      <p className={`mt-2 text-3xl font-bold ${color}`}>
        {value}
        <span className="ml-1.5 text-base font-medium text-muted">{unit}</span>
      </p>
    </article>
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
      className={`flex h-9 w-9 items-center justify-center rounded-control transition-colors ${
        busy || active ? "bg-ok-soft text-brand" : "text-ink-2 hover:bg-subtle hover:text-ink"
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
  type: "bolt" | "heat" | "air" | "water" | "steam";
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
  if (type === "water") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <path d="M12 4s6 7 6 11a6 6 0 1 1-12 0c0-4 6-11 6-11Z" stroke="currentColor" strokeWidth="1.7" />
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
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M13 2 4.5 13.5h6.2L9.2 22 19.5 10h-6.2L13 2Z" />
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

function RefreshIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M20 12a8 8 0 1 1-2.3-5.7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      <path d="M20 5v5h-5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function TableIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <rect x="4" y="5" width="16" height="14" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
      <path d="M4 10h16M10 5v14" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

function HomeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-5v-5H10v5H5a1 1 0 0 1-1-1v-8Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
    </svg>
  );
}

function ShieldIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M12 3 5 6v6c0 4.5 2.8 7.5 7 9 4.2-1.5 7-4.5 7-9V6l-7-3Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="m9 12 2 2 4-4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const SERIES_PALETTE = [
  "#5470c6",
  "#91cc75",
  "#fac858",
  "#ee6666",
  "#73c0de",
  "#3ba272",
  "#fc8452",
  "#9a60b4",
  "#ea7ccc",
];

type EnergyRegisterKind = "P" | "Q" | "S";
type EnergyRegisterDir = "in" | "out";

/** Chỉ số điện năng 2 chiều: P (tác dụng), Q (phản kháng), S (biểu kiến) × điện vào (nhận) / điện ra (phát). */
const ENERGY_REGISTERS: { key: string; kind: EnergyRegisterKind; dir: EnergyRegisterDir; unit: string; color: string }[] = [
  { key: "EPaed", kind: "P", dir: "in", unit: "kWh", color: "#5470c6" },
  { key: "EPaer", kind: "P", dir: "out", unit: "kWh", color: "#91cc75" },
  { key: "EQred", kind: "Q", dir: "in", unit: "kVARh", color: "#fac858" },
  { key: "EQrer", kind: "Q", dir: "out", unit: "kVARh", color: "#ee6666" },
  { key: "ESaed", kind: "S", dir: "in", unit: "kVAh", color: "#73c0de" },
  { key: "ESaer", kind: "S", dir: "out", unit: "kVAh", color: "#9a60b4" },
];

/** Bật/tắt một lựa chọn (cho phép bỏ chọn hết). */
function toggleItem<T>(list: T[], value: T) {
  if (list.includes(value)) return list.filter((item) => item !== value);
  return [...list, value];
}

const TREND_LAYOUT_KEY = "ems:trend-layout";
type TrendLayout = "overlay" | "split";

/** Cách xem khi chọn nhiều điểm đo, nhớ trong trình duyệt và dùng chung cho mọi biểu đồ đường. */
function useTrendLayout(): [TrendLayout, (next: TrendLayout) => void] {
  const [layout, setLayout] = useState<TrendLayout>("overlay");
  useEffect(() => {
    const saved = window.localStorage.getItem(TREND_LAYOUT_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- đọc lựa chọn đã lưu sau khi hydrate
    if (saved === "split" || saved === "overlay") setLayout(saved);
    const sync = (event: Event) => setLayout((event as CustomEvent<TrendLayout>).detail);
    window.addEventListener("ems-trend-layout", sync);
    return () => window.removeEventListener("ems-trend-layout", sync);
  }, []);
  const update = useCallback((next: TrendLayout) => {
    window.localStorage.setItem(TREND_LAYOUT_KEY, next);
    window.dispatchEvent(new CustomEvent("ems-trend-layout", { detail: next }));
  }, []);
  return [layout, update];
}

/**
 * Biểu đồ đường của các điểm đo đang chọn.
 * Nhiều điểm đo: mặc định gộp chung vào cùng một biểu đồ (mỗi điểm đo một màu) để so sánh;
 * có thể chuyển sang "Tách từng điểm đo" (mỗi điểm một bộ biểu đồ xếp lần lượt).
 * Chọn một điểm đo thì giống như trước, không thêm tiêu đề.
 */
function PointTrends({
  items,
  loading,
  render,
}: {
  /** Đang tải số liệu của các điểm đo vừa chọn / tab vừa mở. */
  loading?: boolean;
  items: { point: MeterPoint; samples: ProjectGatewaySample[] }[];
  render: (samples: ProjectGatewaySample[], point: MeterPoint) => React.ReactNode;
}) {
  const [layout, setLayout] = useTrendLayout();
  const withData = useMemo(() => items.filter((item) => item.samples.length > 0), [items]);
  const overlayPoints = useMemo<OverlayPoint[]>(
    () => withData.map(({ point }) => ({ id: point.id, name: point.name, color: point.color })),
    [withData],
  );
  const merged = useMemo(() => {
    if (items.length < 2 || layout !== "overlay" || !withData.length) return [];
    const step = Math.max(...withData.map((item) => typicalStepMs(item.samples)));
    return mergeOverlaySamples(
      withData.map((item) => ({ id: item.point.id, samples: item.samples })),
      step,
    ) as unknown as ProjectGatewaySample[];
  }, [items.length, layout, withData]);

  if (items.length === 0) {
    return (
      <section className={`p-8 text-center text-sm text-muted ${CARD}`}>
        {loading ? "Đang tải số liệu…" : "Chọn điểm đo bên trái để hiển thị"}
      </section>
    );
  }
  if (items.length === 1) return <>{render(items[0].samples, items[0].point)}</>;

  const toolbar = (
    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-2">
        {items.map(({ point, samples }) => (
          <span key={point.id} className={`inline-flex items-center gap-1.5 ${samples.length ? "" : "text-muted"}`}>
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: point.color }} />
            {point.name}
            {samples.length ? null : <span className="text-xs">(chưa có số liệu)</span>}
          </span>
        ))}
      </div>
      <div
        className={SEG_TRACK}
        role="group"
        aria-label="Cách hiển thị nhiều điểm đo"
      >
        {(
          [
            ["overlay", "Gộp chung biểu đồ"],
            ["split", "Tách từng điểm đo"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            data-trend-layout={id}
            aria-pressed={layout === id}
            onClick={() => setLayout(id)}
            className={segItem(layout === id, "sm")}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );

  if (layout === "overlay") {
    return (
      <div className="flex w-full min-w-0 flex-col gap-2" data-point-overlay={overlayPoints.map((p) => p.id).join(",")}>
        {toolbar}
        {withData.length ? (
          <TrendOverlayContext.Provider value={overlayPoints}>
            {render(merged, { ...withData[0].point, name: "" })}
          </TrendOverlayContext.Provider>
        ) : (
          <p className="rounded-card border border-dashed border-line bg-surface py-8 text-center text-sm text-muted">
            Các điểm đo đang chọn chưa có số liệu trong kỳ đang xem
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      {toolbar}
      {items.map(({ point, samples }) => (
        <div key={point.id} data-point-trend={point.id} className="min-w-0">
          <h3 className="mb-2 flex items-center gap-2 px-1 text-[15px] font-semibold text-ink">
            <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: point.color }} />
            <span className="min-w-0 truncate">{point.name}</span>
            {point.code ? <span className="shrink-0 text-xs font-normal text-muted">({point.code})</span> : null}
          </h3>
          {samples.length ? (
            render(samples, point)
          ) : (
            <p className="rounded-card border border-dashed border-line bg-surface py-8 text-center text-sm text-muted">
              Điểm đo này chưa có số liệu trong kỳ đang xem
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

function BidirectionalEnergyTrend({
  samples,
  nodeName,
  onRefresh,
  chartParams,
}: {
  samples?: ProjectGatewaySample[];
  /** Tên điểm đo (node) đang hiển thị — không dùng tên model đồng hồ. */
  nodeName?: string;
  onRefresh?: () => void;
  /** Cấu hình → Tham số biểu đồ → Điện năng: chỉ số nào được vẽ. */
  chartParams?: ChartParameterConfig;
}) {
  // Lựa chọn đã lưu (nút "Lưu lựa chọn"): khoá "energy-index", gồm loại (P/Q/S) và chiều ("dir:in"/"dir:out").
  const savedIndex = useChartSelections()?.selections?.sections["energy-index"];
  const [pickedKinds, setKinds] = useState<EnergyRegisterKind[] | null>(null);
  const [pickedDirs, setDirs] = useState<EnergyRegisterDir[] | null>(null);
  const kinds = useMemo<EnergyRegisterKind[]>(
    () =>
      pickedKinds ??
      (savedIndex ? (savedIndex.filter((item) => item === "P" || item === "Q" || item === "S") as EnergyRegisterKind[]) : ["P"]),
    [pickedKinds, savedIndex],
  );
  const dirs = useMemo<EnergyRegisterDir[]>(
    () =>
      pickedDirs ??
      (savedIndex
        ? (savedIndex.filter((item) => item === "dir:in" || item === "dir:out").map((item) => item.slice(4)) as EnergyRegisterDir[])
        : ["in", "out"]),
    [pickedDirs, savedIndex],
  );
  const allowedRegisters = useMemo(
    () => ENERGY_REGISTERS.filter((item) => isParamAllowed(chartParams, "energy", item.key)),
    [chartParams],
  );
  const allowedKinds = (["P", "Q", "S"] as EnergyRegisterKind[]).filter((kind) =>
    allowedRegisters.some((item) => item.kind === kind),
  );
  const allowedDirs = (["in", "out"] as EnergyRegisterDir[]).filter((dir) =>
    allowedRegisters.some((item) => item.dir === dir),
  );

  const series = useMemo<TrendSeriesConfig[]>(
    () =>
      allowedRegisters.filter((item) => kinds.includes(item.kind) && dirs.includes(item.dir)).map((item) => ({
        key: item.key,
        label: `${item.dir === "in" ? "Điện vào" : "Điện ra"} ${item.kind} - ${item.key} (${item.unit})`,
        tableLabel: `${item.dir === "in" ? "Vào" : "Ra"} ${item.kind} (${item.unit})`,
        color: item.color,
        unit: item.unit,
        digits: 3,
        extract: (sample) =>
          typeof sample.values[item.key] === "number" ? registerToKwh(sample.values[item.key]) : null,
      })),
    [kinds, dirs, allowedRegisters],
  );

  return (
    <SampleTrendChart
      title={nodeName ? `Chỉ số điện năng ${nodeName} theo thời gian thực` : "Chỉ số điện năng theo thời gian thực"}
      unitLabel="kWh / kVARh / kVAh"
      series={series}
      selectionKey="energy-index"
      selectedSections={[...kinds, ...dirs.map((dir) => `dir:${dir}`)]}
      samples={samples}
      onRefresh={onRefresh}
      headerControls={
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-medium text-ink-2">
          <div className="inline-flex items-center gap-3 rounded-control border border-line bg-subtle px-3 py-1.5">
            {allowedKinds.map((kind) => (
              <label key={kind} className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={kinds.includes(kind)}
                  onChange={() => setKinds(toggleItem(kinds, kind))}
                  className="check-box"
                />
                {kind === "P" ? "P (kWh)" : kind === "Q" ? "Q (kVARh)" : "S (kVAh)"}
              </label>
            ))}
          </div>
          <div className="inline-flex items-center gap-3 rounded-control border border-line bg-subtle px-3 py-1.5">
            {allowedDirs.map((dir) => (
              <label key={dir} className="inline-flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={dirs.includes(dir)}
                  onChange={() => setDirs(toggleItem(dirs, dir))}
                  className="check-box"
                />
                {dir === "in" ? "Điện vào" : "Điện ra"}
              </label>
            ))}
          </div>
        </div>
      }
    />
  );
}

/** Thông số không cộng dồn (nhiệt độ, áp suất, lưu lượng tức thời…): biểu đồ đường theo bản tin gateway. */
function UtilityParamTrend({
  param,
  nodeName,
  samples,
  onRefresh,
}: {
  param: DeclaredParam;
  nodeName?: string;
  samples?: ProjectGatewaySample[];
  onRefresh?: () => void;
}) {
  const series = useMemo<TrendSeriesConfig[]>(
    () => [
      {
        key: param.key,
        label: param.label && param.label !== param.key ? `${param.key} (${param.label})` : param.key,
        color: SERIES_PALETTE[0],
        unit: param.unit,
        digits: 2,
      },
    ],
    [param],
  );
  const title = paramTitle(param);
  return (
    <SampleTrendChart
      title={nodeName ? `${title} ${nodeName} theo thời gian thực` : `${title} theo thời gian thực`}
      unitLabel={param.unit}
      series={series}
      selectionKey={`utility:${param.key}`}
      samples={samples}
      onRefresh={onRefresh}
    />
  );
}

/** Khoá chỉ số nháy sáng (Pst / Plt, theo pha) trong các thông số đồng hồ gửi. */
function flickerKeys(names: string[]) {
  const found = new Set(names.filter((key) => /^p(st|lt)/i.test(key)));
  // Pst trước Plt, rồi theo tên (Psta, Pstb, Pstc...).
  return [...found].sort((a, b) => a.slice(0, 3).toLowerCase().localeCompare(b.slice(0, 3).toLowerCase()) * -1 || a.localeCompare(b));
}

const FLICKER_COLORS = ["#5470c6", "#91cc75", "#fac858", "#ee6666", "#73c0de", "#3ba272", "#fc8452", "#9a60b4"];

function PstTrend({
  keys,
  samples,
  onRefresh,
}: {
  keys: string[];
  samples: ProjectGatewaySample[];
  onRefresh?: () => void;
}) {
  const series = useMemo<TrendSeriesConfig[]>(
    () =>
      keys.map((key, index) => ({
        key,
        label: key,
        color: FLICKER_COLORS[index % FLICKER_COLORS.length],
        digits: 3,
      })),
    [keys],
  );
  return (
    <SampleTrendChart
      title="Nháy sáng Pst/Plt theo thời gian thực"
      unitLabel="Chỉ số"
      series={series}
      selectionKey="pst"
      samples={samples}
      onRefresh={onRefresh}
    />
  );
}
