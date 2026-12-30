import { dbFetch, emitDbChange } from "@/lib/db-client";

/** Điểm đo khách hàng — cây cha-con + gán thiết bị (Cấu hình → Cụm điểm đo). */

export type MeterUtility = string;

export type MeterSerialHistoryItem = {
  serialNumber: string;
  category?: string;
  validFrom?: string;
  validTo?: string;
};

export type ClientMeter = {
  id: string;
  name: string;
  /** Mã ID điểm đo hiển thị */
  code: string;
  /** Loại / mô tả thiết bị (có thể lấy từ catalog) */
  type: string;
  parentId: string | null;
  utility: MeterUtility;
  /** ID thiết bị trong thư viện (`lib/devices`) — bắt buộc để điểm đo có dữ liệu */
  deviceId: string | null;
  /** Serial nhập tay khi chưa gán được thiết bị trong thư viện */
  serialNumber?: string | null;
  /** Lịch sử thay thế công tơ / đồng hồ tại điểm đo này */
  serialHistory?: MeterSerialHistoryItem[];
};

const meterCache: Store = {};
const meterHydration = new Map<string, Promise<ClientMeter[]>>();

type Store = Record<string, ClientMeter[]>;

export function defaultClientMeters(): ClientMeter[] {
  return [];
}

export function loadClientMeters(projectId: string): ClientMeter[] {
  if (!Object.prototype.hasOwnProperty.call(meterCache, projectId)) {
    return defaultClientMeters();
  }
  const rows = meterCache[projectId];
  return (rows ?? []).map((meter) => ({
    ...meter,
    deviceId: meter.deviceId ?? null,
    parentId: meter.parentId ?? null,
    serialNumber: meter.serialNumber ?? null,
  }));
}

export async function saveClientMeters(projectId: string, meters: ClientMeter[]) {
  // Chỉ cập nhật cache khi server chấp nhận (VD bị từ chối vì trùng serial với dự án khác).
  await dbFetch("client-meters", {
    method: "POST",
    body: JSON.stringify({ projectId, meters }),
  });
  meterCache[projectId] = meters;
  emitDbChange("client-meters");
}

export function hydrateClientMeters(projectId: string) {
  if (typeof window === "undefined") return Promise.resolve(loadClientMeters(projectId));
  const active = meterHydration.get(projectId);
  if (active) return active;
  const request = dbFetch<ClientMeter[]>("client-meters", { query: { projectId } })
    .then((meters) => {
      const prevJson = JSON.stringify(meterCache[projectId] ?? null);
      meterCache[projectId] = meters;
      if (prevJson !== JSON.stringify(meters)) {
        emitDbChange("client-meters");
      }
      return meterCache[projectId];
    })
    .catch(() => loadClientMeters(projectId))
    .finally(() => {
      meterHydration.delete(projectId);
    });
  meterHydration.set(projectId, request);
  return request;
}

export function orderMetersByTree(meters: ClientMeter[]): ClientMeter[] {
  const byParent = new Map<string | null, ClientMeter[]>();
  for (const meter of meters) {
    const key = meter.parentId;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(meter);
  }
  for (const group of byParent.values()) {
    group.sort((a, b) => meters.indexOf(a) - meters.indexOf(b));
  }

  const ordered: ClientMeter[] = [];
  function walk(parentId: string | null) {
    for (const meter of byParent.get(parentId) ?? []) {
      ordered.push(meter);
      walk(meter.id);
    }
  }
  walk(null);
  return ordered;
}

/**
 * Điểm đo đang chọn → điểm cha gần nhất cũng đang chọn mà số của cha đã gồm số của nó (cùng loại, cha có gắn đồng hồ).
 * Quy tắc cộng chung cho Trang chủ, Biểu đồ, Chi phí và Báo cáo: điểm đo có trong bảng này không cộng vào tổng nữa.
 */
export function containingMeters(meters: ClientMeter[], selectedIds: string[]): Map<string, string> {
  const byId = new Map(meters.map((meter) => [meter.id, meter]));
  const chosen = new Set(selectedIds);
  const inside = new Map<string, string>();
  for (const id of selectedIds) {
    const meter = byId.get(id);
    if (!meter) continue;
    const seen = new Set<string>([id]);
    let parent = meter.parentId ? byId.get(meter.parentId) : undefined;
    while (parent && !seen.has(parent.id)) {
      if (chosen.has(parent.id) && parent.utility === meter.utility && (parent.deviceId || parent.serialNumber)) {
        inside.set(id, parent.id);
        break;
      }
      seen.add(parent.id);
      parent = parent.parentId ? byId.get(parent.parentId) : undefined;
    }
  }
  return inside;
}

/** Điểm đo được cộng vào tổng: bỏ điểm con khi điểm cha đã gồm nó cũng được chọn. */
export function countedMeters<T extends { id: string }>(meters: ClientMeter[], selected: T[]): T[] {
  const inside = containingMeters(meters, selected.map((meter) => meter.id));
  return selected.filter((meter) => !inside.has(meter.id));
}

/**
 * Phần của từng điểm đo khi vẽ cột xếp chồng / vòng tròn: điểm cha chỉ còn phần chưa có điểm con nào đo, để cả cột
 * bằng đúng số của điểm cha mà vẫn thấy từng điểm con bên trong.
 */
export function ownShares(values: Map<string, number>, inside: Map<string, string>): Map<string, number> {
  const shares = new Map(values);
  for (const [child, parent] of inside) shares.set(parent, (shares.get(parent) ?? 0) - (values.get(child) ?? 0));
  for (const [id, value] of shares) shares.set(id, Math.max(0, value));
  return shares;
}

export function buildMeterDepthMap(meters: ClientMeter[]) {
  const map = new Map(meters.map((meter) => [meter.id, meter]));
  const depths = new Map<string, number>();

  function depthFor(id: string): number {
    if (depths.has(id)) return depths.get(id)!;
    const meter = map.get(id);
    if (!meter?.parentId || !map.has(meter.parentId)) {
      depths.set(id, 0);
      return 0;
    }
    const next = depthFor(meter.parentId) + 1;
    depths.set(id, next);
    return next;
  }

  for (const meter of meters) depthFor(meter.id);
  return depths;
}

export function isMeterDescendant(
  meters: ClientMeter[],
  ancestorId: string,
  nodeId: string,
) {
  const map = new Map(meters.map((meter) => [meter.id, meter]));
  let current = map.get(nodeId);
  while (current?.parentId) {
    if (current.parentId === ancestorId) return true;
    current = map.get(current.parentId);
  }
  return false;
}
