/**
 * Kỳ báo cáo và kỳ đối chiếu của trang Báo cáo. Mọi khoảng là [fromMs, untilMs) theo mili giây UTC,
 * ngày tháng tính theo giờ Việt Nam.
 */
import {
  getTimeFilterPeriods,
  timeFilterBounds,
  timeFilterSpan,
  type TimeFilterValue,
} from "@/components/client/TimeFilterBar";
import type { AlertEvent } from "@/lib/alert-events";
import { clipEnergySlots, slotStoredAt, walkEnergySlots, walkIndexSamples } from "@/lib/energy-slots";
import type { GatewayEnergySlot, ProjectGatewaySample } from "@/lib/gateway-series";
import type { SavedElectricityCostConfig, VietnamClockParts } from "@/lib/industrial-electricity";
import type { ReportChartBar } from "@/lib/report-render";
import { createElectricPricer } from "@/lib/tariff-engine";
import { vietnamFromDate, vietnamFromStored, type VietnamParts } from "@/lib/vietnam-time";

export type ComparisonBaseline = "prev_period" | "prev_month" | "prev_year" | "between_meters";
export type ReportPeriod = { fromMs: number; untilMs: number };

export const BASELINE_LABEL: Record<ComparisonBaseline, string> = {
  prev_period: "Kỳ liền kề trước",
  prev_month: "Cùng kỳ tháng trước",
  prev_year: "Cùng kỳ năm trước",
  between_meters: "Giữa các điểm đo",
};

const MINUTE = 60_000;
const SLOT = 30 * MINUTE;
const DAY = 24 * 60 * MINUTE;

const pad = (value: number) => String(value).padStart(2, "0");
const partsOf = (ms: number) => vietnamFromDate(new Date(ms));
/** Giờ lưu (UTC) như trong dữ liệu gateway. */
export const storedAt = (ms: number) => new Date(ms).toISOString().slice(0, 19);
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Lùi `months` tháng, giữ ngày và giờ; tháng đó không có ngày này thì lấy ngày cuối tháng (31/12 → 30/11). */
function monthsBack(at: VietnamParts, months: number, endOfMonth = false) {
  const index = at.year * 12 + at.month - 1 - months;
  const [year, month] = [Math.floor(index / 12), (index % 12) + 1];
  const last = daysInMonth(year, month);
  const day = endOfMonth ? last : Math.min(at.day, last);
  return Date.parse(`${year}-${pad(month)}-${pad(day)}T${pad(at.hour)}:${pad(at.minute)}:00+07:00`);
}

/**
 * Kỳ đối chiếu của Báo cáo so sánh.
 * - Kỳ trọn tháng (tháng, năm, khoảng từ mùng 1 tới cuối tháng) lùi theo tháng, nên tháng 2 so với đủ 31 ngày của tháng 1.
 * - Khoảng khác: "kỳ liền kề trước" lùi đủ số ngày của khoảng, giữ nguyên giờ trong ngày.
 * - Kỳ đang chạy: chỉ lấy phần tương ứng của kỳ đối chiếu, tới hết nửa giờ hiện tại (như Trang chủ).
 */
export function baselinePeriod(
  filter: TimeFilterValue,
  baseline: Exclude<ComparisonBaseline, "between_meters">,
  nowMs: number,
): ReportPeriod {
  const { fromMs, untilMs } = timeFilterBounds(filter);
  const from = partsOf(fromMs);
  const last = partsOf(untilMs - MINUTE);
  const wholeMonths =
    from.day === 1 &&
    from.hour === 0 &&
    from.minute === 0 &&
    last.day === daysInMonth(last.year, last.month) &&
    last.hour === 23 &&
    last.minute === 59;
  let start: number;
  let end: number;
  if (baseline === "prev_period" && !wholeMonths) {
    const shift = Math.ceil((untilMs - fromMs) / DAY) * DAY;
    start = fromMs - shift;
    end = untilMs - shift;
  } else {
    const months =
      baseline === "prev_month"
        ? 1
        : baseline === "prev_year"
          ? 12
          : (last.year - from.year) * 12 + last.month - from.month + 1;
    start = monthsBack(from, months);
    end = monthsBack(last, months, wholeMonths) + MINUTE;
  }
  const nowEnd = (Math.floor(nowMs / SLOT) + 1) * SLOT;
  if (nowEnd < untilMs) end = Math.min(end, start + Math.max(0, nowEnd - fromMs));
  return { fromMs: start, untilMs: end };
}

/** Ngày đầu và ngày cuối (YYYY-MM-DD) để tải dữ liệu; null = khoảng rỗng (kỳ báo cáo chưa bắt đầu). */
export function periodDays({ fromMs, untilMs }: ReportPeriod) {
  return untilMs > fromMs ? { from: partsOf(fromMs).date, to: partsOf(untilMs - MINUTE).date } : null;
}

/** "Tháng 11/2026", "Năm 2025", "29/12/2026", "01/12/2026 → 15/12/2026"; lẻ giờ thì ghi cả giờ. */
export function periodText({ fromMs, untilMs }: ReportPeriod) {
  const from = partsOf(fromMs);
  const last = partsOf(Math.max(fromMs, untilMs - MINUTE));
  const day = (at: VietnamParts) => `${pad(at.day)}/${pad(at.month)}/${at.year}`;
  const wholeDays = from.hour === 0 && from.minute === 0 && last.hour === 23 && last.minute === 59;
  if (!wholeDays) return `${day(from)} ${pad(from.hour)}:${pad(from.minute)} → ${day(last)} ${pad(last.hour)}:${pad(last.minute)}`;
  if (from.day === 1 && last.day === daysInMonth(last.year, last.month)) {
    if (from.monthKey === last.monthKey) return `Tháng ${pad(from.month)}/${from.year}`;
    if (from.year === last.year && from.month === 1 && last.month === 12) return `Năm ${from.year}`;
  }
  return from.date === last.date ? day(from) : `${day(from)} → ${day(last)}`;
}

/**
 * Các thanh của biểu đồ theo kỳ: mỗi nửa giờ, ngày hoặc tháng trong kỳ một thanh. Khoảng tùy chọn dài thì gộp cho dễ
 * đọc: quá 24 giờ thì theo giờ, quá hai tháng thì theo tháng. `indexes`: các kỳ con (getTimeFilterPeriods) của thanh.
 */
export function chartPeriods(filter: TimeFilterValue): { label: string; indexes: number[] }[] {
  const periods = getTimeFilterPeriods(filter);
  const { hourly } = timeFilterSpan(filter);
  if (filter.mode !== "custom_date" || periods.length <= (hourly ? 48 : 62)) {
    return periods.map(({ label }, index) => ({ label, indexes: [index] }));
  }
  const { fromMs } = timeFilterBounds(filter);
  const at = (index: number) => partsOf(fromMs + index * (hourly ? SLOT : DAY));
  const groups = new Map<string, number[]>();
  periods.forEach((_, index) => {
    const { date, hour, monthKey } = at(index);
    const key = hourly ? `${date} ${hour}` : monthKey;
    groups.set(key, [...(groups.get(key) ?? []), index]);
  });
  return [...groups.values()].map((indexes) => {
    if (hourly) return { label: periods[indexes[0]].label, indexes };
    const { year, month, day } = at(indexes[0]);
    if (indexes.length === daysInMonth(year, month)) return { label: `${pad(month)}/${year}`, indexes };
    // Tháng chỉ có một phần trong khoảng: ghi rõ từ ngày nào tới ngày nào ("15–30/09").
    const days = indexes.length > 1 ? `${pad(day)}–${pad(at(indexes[indexes.length - 1]).day)}` : pad(day);
    return { label: `${days}/${pad(month)}`, indexes };
  });
}

/**
 * Bỏ các kỳ con chưa có số liệu ở hai đầu (chưa lắp đồng hồ, ngày chưa tới); kỳ con trống ở giữa vẫn giữ để thấy
 * chỗ thiếu. Cả kỳ không có số liệu thì danh sách rỗng.
 */
export function trimChartBars(bars: ReportChartBar[]) {
  const filled = bars.map((bar) => bar.value !== null);
  return bars.slice(Math.max(0, filled.indexOf(true)), filled.lastIndexOf(true) + 1);
}

/** Cảnh báo thuộc kỳ: bắt đầu trong kỳ, hoặc bắt đầu trước đó và còn vượt ngưỡng sang kỳ này (như trang Cảnh báo). */
export function alertInPeriod(event: Pick<AlertEvent, "occurredAt" | "lastAt">, { fromMs, untilMs }: ReportPeriod) {
  const time = (value: string) => Date.parse(`${value.replace(" ", "T").slice(0, 19)}Z`);
  const start = time(event.occurredAt);
  return start < untilMs && Math.max(start, event.lastAt ? time(event.lastAt) : start) >= fromMs;
}

/** Sản lượng và tiền của một điểm đo trong kỳ đối chiếu; `since`: số liệu chỉ có từ ngày này (điểm đo lắp giữa kỳ). */
export type BaselineAmount = { amount: number; cost: number; since?: string };

/** Kỳ đối chiếu bắt đầu trước số đọc đầu tiên quá một ngày = thiếu số liệu đầu kỳ. */
function lateStart(first: string, fromMs: number) {
  return Date.parse(`${first}Z`) - fromMs > DAY ? vietnamFromStored(first)?.label.slice(0, 10) : undefined;
}

/** Điện: `slots` của MỘT điểm đo, có thể gồm cả các khung từ đầu tháng (bậc thang cần để biết đã dùng bao nhiêu). */
export function electricBaseline(
  slots: GatewayEnergySlot[],
  period: ReportPeriod,
  config: SavedElectricityCostConfig | undefined,
): BaselineAmount | null {
  const { before, inside } = clipEnergySlots(slots, storedAt(period.fromMs), storedAt(period.untilMs));
  const first = inside[0];
  if (!first) return null;
  const pricer = createElectricPricer(config);
  const bandAt = (parts: VietnamClockParts) => pricer.bandAt(parts);
  const price = (at: string, kwh: number, unknownBand: boolean) => {
    const parts = vietnamFromStored(at);
    return parts ? pricer.price(parts, kwh, unknownBand) : [];
  };
  walkEnergySlots(before, bandAt, { energy: (at, kwh, unknownBand) => void price(at, kwh, unknownBand) });
  let amount = 0;
  let cost = 0;
  walkEnergySlots(inside, bandAt, {
    energy: (at, kwh, unknownBand) => {
      for (const split of price(at, kwh, unknownBand)) {
        amount += split.amount;
        cost += split.cost;
      }
    },
  });
  const since = first.carryAt ? undefined : lateStart(slotStoredAt(first.day, first.hour, first.minute), period.fromMs);
  return { amount, cost, since };
}

/** Loại không phải điện: phần tăng của chỉ số cộng dồn. `samples` của MỘT điểm đo, đã xếp theo thời gian. */
export function indexBaseline(
  samples: ProjectGatewaySample[],
  indexKey: string | undefined,
  period: ReportPeriod,
): BaselineAmount | null {
  if (!indexKey) return null;
  const [from, until] = [storedAt(period.fromMs), storedAt(period.untilMs)];
  let amount = 0;
  let first: string | undefined;
  let carried = false;
  walkIndexSamples(
    samples.filter((sample) => sample.at < until).map((sample) => ({ at: sample.at, value: sample.values[indexKey] })),
    {
      sample: (at) => {
        if (at >= from) first ??= at;
        else carried = true;
      },
      increase: (at, delta) => {
        if (at >= from) amount += delta;
      },
    },
  );
  if (!first) return null;
  return { amount, cost: 0, since: carried ? undefined : lateStart(first, period.fromMs) };
}

/** Phần trăm thay đổi; null = kỳ đối chiếu không tiêu thụ nên không tính được. */
export function changePercent(current: number, base: number) {
  if (base > 0) return ((current - base) / base) * 100;
  return current > 0 ? null : 0;
}

/** Cột "Đánh giá xu hướng". */
export function trendText(percent: number | null, since: string | undefined, format: (value: number) => string) {
  const text =
    percent === null
      ? "Kỳ đối chiếu không tiêu thụ"
      : Math.abs(percent) < 1
        ? "Ổn định (~0%)"
        : percent > 0
          ? `Tăng +${format(percent)}%`
          : `Giảm ${format(percent)}%`;
  return since ? `${text} (kỳ đối chiếu chỉ có số liệu từ ${since})` : text;
}

/** Điểm đo không có số đối chiếu: đang tải, hoặc kỳ đó không có số liệu. */
export const missingBaselineText = (loading: boolean) => (loading ? "Đang tải" : "Chưa có số liệu kỳ đối chiếu");
