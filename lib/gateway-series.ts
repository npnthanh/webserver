import { unpackSeries, type PackedPoint } from "@/lib/chart-series";
import { notifySessionExpired } from "@/lib/db-client";
import { vietnamFromDate } from "@/lib/vietnam-time";

export type ProjectGatewaySample = {
  meterPointId: string;
  at: string;
  values: Record<string, number>;
  /** Trường RE của bản tin gốc: 1 = bản phát lại (lưu bù sau mất mạng), 0 = thời gian thực. Không có khi là số liệu gom nhóm. */
  re?: number;
  /** Trường PN (packet number) của bản tin gốc. Không có khi là số liệu gom nhóm. */
  pn?: number;
};

export type ChartSample = {
  at?: string;
  values: Record<string, number>;
  /** Trường RE (replay) của bản tin gốc, nếu có. */
  re?: number;
  /** Trường PN (packet number) của bản tin gốc, nếu có. */
  pn?: number;
};

export type ChartTimeKind = "full" | "min" | "sec" | "tooltip";

export type GatewayDailyPoint = {
  meterPointId: string;
  meterId?: string;
  day: string;
  firstWh: number;
  lastWh: number;
};

export type GatewayDailySummary = {
  days: GatewayDailyPoint[];
  latest: ProjectGatewaySample | null;
};

const lastGoodDaily = new Map<string, GatewayDailySummary>();
const lastGoodSlots = new Map<string, GatewayEnergySlotSummary>();
const lastGoodSamples = new Map<string, ProjectGatewaySample[]>();
const lastGoodLatest = new Map<string, ProjectGatewaySample[]>();

export async function loadProjectGatewayDaily(
  projectId: string,
  year: number,
  month: number,
): Promise<GatewayDailySummary> {
  const key = `${projectId}:${year}:${month}`;
  const fallback = lastGoodDaily.get(key) ?? { days: [], latest: null };
  try {
    const params = new URLSearchParams({
      projectId,
      year: String(year),
      month: String(month),
    });
    const response = await fetch(`/api/gateway/series?${params}`, { cache: "no-store" });
    if (response.status === 401) notifySessionExpired();
    if (!response.ok) return fallback;
    const body = (await response.json()) as Partial<GatewayDailySummary>;
    const result: GatewayDailySummary = {
      days: Array.isArray(body.days) ? body.days : [],
      latest: body.latest ?? null,
    };
    if (result.days.length > 0 || result.latest) {
      lastGoodDaily.set(key, result);
      return result;
    }
    return fallback.days.length > 0 ? fallback : result;
  } catch {
    return fallback;
  }
}

export async function loadProjectGatewayDailyRange(
  projectId: string,
  from: string,
  to: string,
): Promise<GatewayDailySummary> {
  const key = `${projectId}:${from}:${to}`;
  const fallback = lastGoodDaily.get(key) ?? { days: [], latest: null };
  try {
    const params = new URLSearchParams({ projectId, from, to, summary: "day" });
    const response = await fetch(`/api/gateway/series?${params}`, { cache: "no-store" });
    if (response.status === 401) notifySessionExpired();
    if (!response.ok) return fallback;
    const body = (await response.json()) as Partial<GatewayDailySummary>;
    const result: GatewayDailySummary = {
      days: Array.isArray(body.days) ? body.days : [],
      latest: body.latest ?? null,
    };
    if (result.days.length > 0 || result.latest) {
      lastGoodDaily.set(key, result);
      return result;
    }
    return fallback.days.length > 0 ? fallback : result;
  } catch {
    return fallback;
  }
}

export type GatewayEnergySlot = {
  meterPointId: string;
  meterId?: string;
  day: string;
  hour: number;
  minute: number;
  /** Chỉ số quy đổi (nối liên tục qua các lần thay đồng hồ) — dùng để tính điện năng. */
  firstWh: number;
  lastWh: number;
  /** Chỉ số thực trên mặt đồng hồ — dùng để hiển thị (báo cáo). */
  rawFirstWh?: number;
  rawLastWh?: number;
  /**
   * Chỉ khung ĐẦU TIÊN của điểm đo trong kỳ: chỉ số cuối cùng ngay trước kỳ (kWh) và khung chứa nó (giờ lưu UTC).
   * Nhờ đó phần điện năng dồn lại qua ranh giới kỳ (mất kết nối qua đêm…) không bị bỏ sót.
   */
  carryKwh?: number;
  /** Như carryKwh nhưng là chỉ số thực trên mặt đồng hồ; không có nếu giữa hai lần đọc đã thay đồng hồ. */
  carryRawKwh?: number;
  carryAt?: string;
};

/** Một lần thay đồng hồ / reset chỉ số trong kỳ (at: giờ tường UTC). */
export type GatewayMeterSwap = {
  meterPointId: string;
  at: string;
  oldSerial: string;
  newSerial: string;
  finalIndex: number | null;
  initialIndex: number | null;
  /** true: hệ thống tự phát hiện, chưa có biên bản. */
  auto: boolean;
};

export type GatewayEnergySlotSummary = {
  slots: GatewayEnergySlot[];
  latest: ProjectGatewaySample | null;
  swaps?: GatewayMeterSwap[];
};

export async function loadProjectGatewayEnergySlots(
  projectId: string,
  from: string,
  to: string,
  slotMinutes: 15 | 30 = 30,
): Promise<GatewayEnergySlotSummary> {
  const key = `${projectId}:${from}:${to}:${slotMinutes}`;
  const fallback = lastGoodSlots.get(key) ?? { slots: [], latest: null };
  try {
    const params = new URLSearchParams({ projectId, from, to, summary: "slot" });
    if (slotMinutes !== 30) params.set("slotMinutes", String(slotMinutes));
    const response = await fetch(`/api/gateway/series?${params}`, { cache: "no-store" });
    if (response.status === 401) notifySessionExpired();
    if (!response.ok) return fallback;
    const body = (await response.json()) as Partial<GatewayEnergySlotSummary>;
    const result: GatewayEnergySlotSummary = {
      slots: Array.isArray(body.slots) ? body.slots : [],
      latest: body.latest ?? null,
      swaps: Array.isArray(body.swaps) ? body.swaps : [],
    };
    if (result.slots.length > 0 || result.latest) {
      lastGoodSlots.set(key, result);
      return result;
    }
    return fallback.slots.length > 0 ? fallback : result;
  } catch {
    return fallback;
  }
}

/** Mẫu của các điểm đo + thông số cần dùng (không tải cả dự án). Xếp theo từng điểm đo, trong điểm đo theo thời gian. */
export async function loadProjectGatewaySamples(
  projectId: string,
  range: { from: string; to: string; limit?: number; points: string[]; keys: string[] },
): Promise<ProjectGatewaySample[]> {
  if (!range.points.length || !range.keys.length) return [];
  const points = range.points.join(",");
  const keys = range.keys.join(",");
  const key = `${projectId}:${range.from}:${range.to}:${range.limit ?? ""}:${points}:${keys}`;
  const fallback = lastGoodSamples.get(key) ?? [];
  try {
    const params = new URLSearchParams({
      projectId,
      from: range.from,
      to: range.to,
      points,
      keys,
      format: "columns",
    });
    if (range.limit) params.set("limit", String(range.limit));
    const response = await fetch(`/api/gateway/series?${params}`, { cache: "no-store" });
    if (response.status === 401) notifySessionExpired();
    if (!response.ok) return fallback;
    const body = (await response.json()) as PackedPoint[];
    const rows = Array.isArray(body) ? body.flatMap(unpackSeries) : [];
    if (rows.length > 0) {
      lastGoodSamples.set(key, rows);
      return rows;
    }
    return fallback.length > 0 ? fallback : rows;
  } catch {
    return fallback;
  }
}

export async function loadProjectGatewayLatest(projectId: string): Promise<ProjectGatewaySample[]> {
  const fallback = lastGoodLatest.get(projectId) ?? [];
  try {
    const params = new URLSearchParams({ projectId, summary: "latest" });
    const response = await fetch(`/api/gateway/series?${params}`, { cache: "no-store" });
    if (response.status === 401) notifySessionExpired();
    if (!response.ok) return fallback;
    const body = (await response.json()) as ProjectGatewaySample[];
    const rows = Array.isArray(body) ? body : [];
    if (rows.length > 0) {
      lastGoodLatest.set(projectId, rows);
      return rows;
    }
    return fallback.length > 0 ? fallback : rows;
  } catch {
    return fallback;
  }
}

export function valuesForKey(samples: ChartSample[] | undefined, key: string, length: number): number[] | null {
  if (!samples?.length || length < 1) return null;
  const nums = samples
    .map((sample) => sample.values[key])
    .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
  if (!nums.length) return null;
  if (nums.length === 1) return Array.from({ length }, () => nums[0]);
  return Array.from({ length }, (_, index) => {
    const pos = (index / Math.max(length - 1, 1)) * (nums.length - 1);
    const low = Math.floor(pos);
    const high = Math.min(nums.length - 1, low + 1);
    const blend = pos - low;
    return nums[low] * (1 - blend) + nums[high] * blend;
  });
}

export function valuesForKeysAverage(
  samples: ChartSample[] | undefined,
  keys: string[],
  length: number,
): number[] | null {
  if (!samples?.length) return null;
  const series = keys
    .map((key) => valuesForKey(samples, key, length))
    .filter((item): item is number[] => item != null);
  if (!series.length) return null;
  return Array.from({ length }, (_, index) => {
    const nums = series.map((item) => item[index]);
    return nums.reduce((sum, value) => sum + value, 0) / nums.length;
  });
}

function sampleTimes(samples: ChartSample[] | undefined) {
  const times: number[] = [];
  for (const sample of samples ?? []) {
    const match = sample.at?.match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})/);
    if (!match) continue;
    times.push(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), Number(match[6])));
  }
  return times;
}

function timeAtIndex(times: number[], index: number, length: number) {
  if (!times.length || length < 1) return null;
  if (times.length === 1) return times[0];
  const pos = (index / Math.max(length - 1, 1)) * (times.length - 1);
  const low = Math.floor(pos);
  const high = Math.min(times.length - 1, low + 1);
  const blend = pos - low;
  return times[low] * (1 - blend) + times[high] * blend;
}

export function chartTimeLabel(
  samples: ChartSample[] | undefined,
  index: number,
  length: number,
  kind: ChartTimeKind,
) {
  const time = timeAtIndex(sampleTimes(samples), index, length);
  if (time == null) return "";
  const parts = vietnamFromDate(new Date(time));
  const month = String(parts.month).padStart(2, "0");
  const day = String(parts.day).padStart(2, "0");
  const hour = String(parts.hour).padStart(2, "0");
  const minute = String(parts.minute).padStart(2, "0");
  const second = String(parts.second).padStart(2, "0");
  if (kind === "tooltip") return `${day}/${month}/${parts.year} ${hour}:${minute}:${second}`;
  if (kind === "sec") return `${hour}:${minute}:${second}`;
  return `${day}/${month} ${hour}:${minute}`;
}

export function chartTimeTicks(start: number, end: number, count = 6) {
  const span = Math.max(0, end - start);
  const steps = Math.min(count, span + 1);
  if (steps <= 1) return [{ i: start, kind: "full" as const }];
  const ticks: { i: number; kind: "full" | "min" }[] = [];
  for (let step = 0; step < steps; step += 1) {
    ticks.push({
      i: Math.round(start + (span * step) / (steps - 1)),
      kind: step === 0 ? "full" : "min",
    });
  }
  return ticks;
}

export function latestValue(samples: ChartSample[] | undefined, key: string): number | null {
  if (!samples?.length) return null;
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const value = samples[index].values[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

export function paddedDomain(series: { values: number[] }[], fallback: [number, number]): [number, number] {
  const nums = series.flatMap((item) => item.values).filter((value) => Number.isFinite(value));
  if (!nums.length) return fallback;
  let min = Math.min(...nums);
  let max = Math.max(...nums);
  if (min === max) {
    const pad = Math.max(Math.abs(min) * 0.01, 0.05);
    return [min - pad, max + pad];
  }
  const pad = (max - min) * 0.12;
  return [min - pad, max + pad];
}

export function domainTicks(domain: [number, number], count = 5): number[] {
  const [min, max] = domain;
  const span = max - min;
  const digits = span >= 100 ? 0 : span >= 10 ? 1 : span >= 1 ? 2 : 3;
  const factor = 10 ** digits;
  const round = (value: number) => Math.round(value * factor) / factor;
  if (!(max > min)) return [round(min)];
  const steps = Math.max(count, 2);
  return Array.from({ length: steps }, (_, index) => round(min + (span * index) / (steps - 1)));
}
