import "server-only";
import { createHash } from "node:crypto";
import type {
  DashBand,
  DashMonth,
  DashParam,
  DashPayload,
  DashPeak,
  DashPointMonth,
  DashQuery,
} from "@/lib/dashboard-data";
import { slotStoredAt, walkEnergySlots, walkIndexSamples } from "@/lib/energy-slots";
import {
  getProjectGatewayDailyRange,
  getProjectGatewayEnergySlots,
  getProjectMeterSegments,
  getProjectParamSeries,
  type GatewayEnergySlot,
} from "@/lib/gateway-store";
import { type SavedElectricityCostConfig, type VietnamClockParts } from "@/lib/industrial-electricity";
import { registerToKwh } from "@/lib/meter-parameters";
import { isElectricMeterType } from "@/lib/report-config";
import { jsonField, queryRows } from "@/lib/server-db";
import { addStat, isStatsReady, loadDayStats, type DayStat } from "@/lib/server-gateway-stats";
import { serverCache } from "@/lib/server-cache";
import { createElectricPricer, createUtilityPricer, electricBandMeta, utilityBandMeta } from "@/lib/tariff-engine";
import { vietnamFromStored, vietnamNow } from "@/lib/vietnam-time";

type Row = Record<string, unknown>;
type Point = { id: string; utility: string; indexKey: string };

const pad = (value: number) => String(value).padStart(2, "0");

/** Cache theo tiến trình (lib/server-cache.ts, có giới hạn dung lượng), gộp các lời gọi trùng đang chạy. */
const inFlight = new Map<string, Promise<unknown>>();
function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const cacheKey = `dash:${key}`;
  const hit = serverCache.get<{ value: T }>(cacheKey);
  if (hit) return Promise.resolve(hit.value);
  const running = inFlight.get(cacheKey);
  if (running) return running as Promise<T>;
  const job = load()
    .then((value) => {
      serverCache.set(cacheKey, { value }, ttlMs);
      return value;
    })
    .finally(() => inFlight.delete(cacheKey));
  inFlight.set(cacheKey, job);
  return job;
}

async function loadPoints(projectId: string): Promise<Point[]> {
  const rows = await queryRows<Row>(
    `SELECT mp.id, mp.utility, d.registers
       FROM meter_points mp LEFT JOIN devices d ON d.id = mp.device_id
      WHERE mp.project_id = ?`,
    [projectId],
  );
  return rows.map((row) => {
    const registers = jsonField<{ address?: string; cumulative?: boolean }[]>(row.registers, []);
    const index = Array.isArray(registers) ? registers.find((item) => item?.cumulative && item.address?.trim()) : undefined;
    return { id: String(row.id), utility: String(row.utility ?? ""), indexKey: index?.address?.trim() ?? "" };
  });
}

async function loadCostConfig(projectId: string) {
  const rows = await queryRows<Row>("SELECT payload FROM project_settings WHERE project_id = ? ORDER BY updated_at DESC LIMIT 1", [
    projectId,
  ]).catch(() => [] as Row[]);
  return jsonField<Row>(rows[0]?.payload, {}).costConfig as SavedElectricityCostConfig | undefined;
}

function monthRange(year: number, month: number) {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { from: `${year}-${pad(month)}-01`, to: `${year}-${pad(month)}-${pad(last)}` };
}

function emptyPoint(): DashPointMonth {
  return { amount: null, cost: null, bands: [], days: {}, ghgKwh: 0, params: {} };
}

function electricMonth(slots: GatewayEnergySlot[], config: SavedElectricityCostConfig | undefined) {
  const result = emptyPoint();
  const power = new Map<string, number>();
  if (!slots.length) return { result, power };
  const bands = new Map<string, DashBand>(
    electricBandMeta(config, {
      from: slots.reduce((min, slot) => (slot.day < min ? slot.day : min), slots[0].day),
      to: slots.reduce((max, slot) => (slot.day > max ? slot.day : max), slots[0].day),
    }).map((meta) => [meta.id, { id: meta.id, label: meta.label, color: meta.color, amount: 0, cost: 0 }]),
  );
  const pricer = createElectricPricer(config);
  let amount = 0;
  let cost = 0;
  walkEnergySlots(slots, (parts: VietnamClockParts) => pricer.bandAt(parts), {
    energy: (at, kwh, unknownBand) => {
      const parts = kwh > 0 ? vietnamFromStored(at) : null;
      if (!parts) return;
      const day = (result.days[parts.date] ??= [0, 0]);
      for (const split of pricer.price(parts, kwh, unknownBand)) {
        const band = bands.get(split.band) ?? { id: split.band, label: split.band, amount: 0, cost: 0 };
        band.amount += split.amount;
        band.cost += split.cost;
        bands.set(split.band, band);
        day[0] += split.amount;
        day[1] += split.cost;
        amount += split.amount;
        cost += split.cost;
      }
    },
    slot: (at) => {
      const parts = vietnamFromStored(at);
      if (parts) result.days[parts.date] ??= [0, 0];
    },
    power: (at, kwh, slotMs) => power.set(at, kwh / (slotMs / 3600_000)),
  });
  result.amount = amount;
  result.cost = cost;
  result.bands = [...bands.values()];
  const daily = new Map<string, { first: number; last: number }>();
  for (const slot of [...slots].sort((a, b) => a.day.localeCompare(b.day) || a.hour - b.hour || a.minute - b.minute)) {
    const entry = daily.get(slot.day);
    if (entry) entry.last = registerToKwh(slot.lastWh);
    else daily.set(slot.day, { first: registerToKwh(slot.firstWh), last: registerToKwh(slot.lastWh) });
  }
  for (const { first, last } of daily.values()) result.ghgKwh += Math.max(0, last - first);
  return { result, power };
}

function utilityMonth(samples: { at: string; values: Record<string, number> }[], point: Point, costConfig: unknown) {
  const result = emptyPoint();
  if (!point.indexKey) return result;
  const byBand = new Map<string, DashBand>(
    utilityBandMeta(costConfig, point.utility)
      .filter((meta) => meta.id !== "none")
      .map((meta) => [meta.id, { id: meta.id, label: meta.label, color: meta.color, amount: 0, cost: 0 }]),
  );
  const pricer = createUtilityPricer(costConfig, point.utility);
  let amount = 0;
  let cost = 0;
  const last = walkIndexSamples(
    samples.map((sample) => ({ at: sample.at, value: sample.values[point.indexKey] })),
    {
      sample: (at) => {
        const parts = vietnamFromStored(at);
        if (parts) result.days[parts.date] ??= [0, 0];
      },
      increase: (at, delta) => {
        const parts = vietnamFromStored(at);
        if (!parts) return;
        const day = (result.days[parts.date] ??= [0, 0]);
        for (const split of pricer.price(parts, delta)) {
          const band = byBand.get(split.band) ?? { id: "none", label: "Ngoài khung giờ", amount: 0, cost: 0 };
          band.amount += split.amount;
          band.cost += split.cost;
          byBand.set(band.id, band);
          day[0] += split.amount;
          day[1] += split.cost;
          amount += split.amount;
          cost += split.cost;
        }
      },
    },
  );
  if (last === null) return result;
  result.amount = amount;
  result.cost = cost;
  result.bands = [...byBand.values()];
  return result;
}

const unixToStored = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 19);

async function monthBlock(
  projectId: string,
  points: Point[],
  costConfig: SavedElectricityCostConfig | undefined,
  year: number,
  month: number,
  query: DashQuery,
  until: string | null,
): Promise<DashMonth> {
  const { from, to } = monthRange(year, month);
  const lastDay = until ? (vietnamFromStored(until)?.date ?? to) : to;
  const blocks: Record<string, DashPointMonth> = {};
  const power = new Map<string, Map<string, number>>();

  const electric = points.filter((point) => isElectricMeterType(point.utility));
  if (electric.length) {
    const { slots } = await getProjectGatewayEnergySlots(projectId, from, to);
    for (const point of electric) {
      const own = slots.filter(
        (slot) => slot.meterPointId === point.id && (!until || slotStoredAt(slot.day, slot.hour, slot.minute) < until),
      );
      const { result, power: series } = electricMonth(own, costConfig);
      blocks[point.id] = result;
      power.set(point.id, series);
    }
  }

  // Chỉ số cộng dồn của loại không phải điện + các thông số cần phần tăng trong kỳ.
  const wanted = points
    .map((point) => ({
      pointId: point.id,
      keys: Array.from(new Set([...(isElectricMeterType(point.utility) ? [] : [point.indexKey]), ...query.deltas])).filter(Boolean),
    }))
    .filter((item) => item.keys.length);
  const series = wanted.length ? await getProjectParamSeries(projectId, wanted, from, to) : new Map<string, never[]>();
  const seriesOf = (pointId: string) => (series.get(pointId) ?? []).filter((sample) => !until || sample.at.slice(0, 19) < until);
  for (const point of points) {
    if (!isElectricMeterType(point.utility)) blocks[point.id] = utilityMonth(seriesOf(point.id), point, costConfig);
  }

  const emptyParam = (): DashParam => ({ min: null, minAt: null, max: null, maxAt: null, avg: null, delta: null, days: {} });
  const emptyDay = () => ({ min: 0, max: 0, sum: 0, count: 0, delta: 0 });
  for (const point of points) {
    for (const key of query.deltas) {
      const param = (blocks[point.id].params[key] ??= emptyParam());
      let total = 0;
      const last = walkIndexSamples(
        seriesOf(point.id).map((sample) => ({ at: sample.at, value: sample.values[key] })),
        {
          increase: (at, delta) => {
            total += delta;
            const day = vietnamFromStored(at)?.date;
            if (day) (param.days[day] ??= emptyDay()).delta += delta;
          },
        },
      );
      param.delta = last === null ? null : total;
    }
  }

  if (query.stats.length) {
    const byPoint = new Map<string, Map<string, Record<string, DayStat>>>();
    const put = (pointId: string, day: string, key: string, stat: DayStat) => {
      const days = byPoint.get(pointId) ?? new Map<string, Record<string, DayStat>>();
      byPoint.set(pointId, days);
      const stats = days.get(day) ?? {};
      days.set(day, stats);
      addStat(stats, key, [...stat]);
    };
    if (await isStatsReady()) {
      for (const segment of await getProjectMeterSegments(projectId)) {
        const start = segment.validFrom ? vietnamFromStored(segment.validFrom)?.date : undefined;
        const end = segment.validTo ? vietnamFromStored(segment.validTo)?.date : undefined;
        const fromDay = start && start > from ? start : from;
        const toDay = end && end < lastDay ? end : lastDay;
        if (fromDay > toDay) continue;
        for (const { day, stats } of await loadDayStats(segment.meterId, fromDay, toDay, query.stats)) {
          for (const [key, stat] of Object.entries(stats)) put(segment.pointId, day, key, stat);
        }
      }
    } else {
      // Bảng thống kê ngày chưa xử lý xong dữ liệu cũ: tạm tính trên mẫu 30 phút.
      const samples = await getProjectParamSeries(
        projectId,
        points.map((point) => ({ pointId: point.id, keys: query.stats })),
        from,
        to,
      );
      for (const [pointId, list] of samples) {
        for (const sample of list) {
          if (until && sample.at.slice(0, 19) >= until) continue;
          const day = vietnamFromStored(sample.at)?.date;
          const unix = Math.floor(Date.parse(`${sample.at.slice(0, 19)}Z`) / 1000);
          if (!day) continue;
          for (const [key, value] of Object.entries(sample.values)) put(pointId, day, key, [value, unix, value, unix, value, 1]);
        }
      }
    }
    for (const [pointId, days] of byPoint) {
      const block = blocks[pointId];
      if (!block) continue;
      for (const [day, stats] of days) {
        for (const [key, [min, minAt, max, maxAt, sum, count]] of Object.entries(stats)) {
          const param = (block.params[key] ??= emptyParam());
          const entry = (param.days[day] ??= emptyDay());
          Object.assign(entry, { min, max, sum, count });
          if (param.min === null || min < param.min) [param.min, param.minAt] = [min, unixToStored(minAt)];
          if (param.max === null || max > param.max) [param.max, param.maxAt] = [max, unixToStored(maxAt)];
        }
      }
      for (const param of Object.values(block.params)) {
        const list = Object.values(param.days);
        const count = list.reduce((sum, item) => sum + item.count, 0);
        if (count) param.avg = list.reduce((sum, item) => sum + item.sum, 0) / count;
      }
    }
  }

  const peaks = query.peaks.map((group): DashPeak => {
    const sums = new Map<string, number>();
    for (const id of group) for (const [at, kw] of power.get(id) ?? []) sums.set(at, (sums.get(at) ?? 0) + kw);
    let best: DashPeak = null;
    for (const [at, kw] of sums) if (kw > 0 && (!best || kw > best.kw)) best = { kw, at };
    return best;
  });
  return { points: blocks, peaks };
}

/** kWh từng điểm đo từ 01/01 tới hết tháng liền trước (tính từng tháng để không quét cả năm một lần). */
async function yearKwhBefore(projectId: string, year: number, month: number) {
  const total: Record<string, number> = {};
  for (let m = 1; m < month; m += 1) {
    const { from, to } = monthRange(year, m);
    const days = await cached(`ghg:${projectId}:${from}`, m === month - 1 ? 10 * 60_000 : 60 * 60_000, async () => {
      const sums: Record<string, number> = {};
      for (const row of (await getProjectGatewayDailyRange(projectId, from, to)).days) {
        const kwh = registerToKwh(Number(row.lastWh)) - registerToKwh(Number(row.firstWh));
        if (kwh > 0) sums[row.meterPointId] = (sums[row.meterPointId] ?? 0) + kwh;
      }
      return sums;
    });
    for (const [id, kwh] of Object.entries(days)) total[id] = (total[id] ?? 0) + kwh;
  }
  return total;
}

export async function getProjectDashboard(projectId: string, year: number, month: number, query: DashQuery): Promise<DashPayload> {
  const [points, costConfig] = await Promise.all([loadPoints(projectId), loadCostConfig(projectId)]);
  const known = new Set(points.map((point) => point.id));
  const clean: DashQuery = { ...query, peaks: query.peaks.map((group) => group.filter((id) => known.has(id))) };

  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const now = vietnamNow();
  // Tháng đang chạy: chỉ so với đúng khoảng thời gian tương ứng của tháng trước (tới cùng ngày, cùng giờ).
  let prevUntil: string | null = null;
  if (clean.compare === "same" && now.year === year && now.month === month) {
    const start = Date.UTC(prevYear, prevMonth - 1, 1) - 7 * 3600_000;
    const halfHours = Math.floor(((now.day - 1) * 24 * 60 + now.hour * 60 + now.minute) / 30) + 1;
    const end = start + halfHours * 30 * 60_000;
    const monthEnd = Date.UTC(prevYear, prevMonth, 1) - 7 * 3600_000;
    if (end < monthEnd) prevUntil = new Date(end).toISOString().slice(0, 19);
  }

  const key = createHash("sha1")
    .update(JSON.stringify([projectId, points, costConfig ?? null, clean]))
    .digest("hex");
  const running = now.year === year && now.month === month;
  const cur = await cached(`cur:${key}:${year}-${month}`, running ? 10_000 : 60_000, () =>
    monthBlock(projectId, points, costConfig, year, month, clean, null),
  );
  const prev = await cached(`prev:${key}:${prevYear}-${prevMonth}:${prevUntil ?? ""}`, 5 * 60_000, () =>
    monthBlock(projectId, points, costConfig, prevYear, prevMonth, clean, prevUntil),
  );
  const yearKwh = clean.year ? await yearKwhBefore(projectId, year, month) : null;
  return { cur, prev, yearKwh, prevUntil };
}
