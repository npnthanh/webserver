import { readSession } from "@/lib/auth";
import { canEditCustomerConfig } from "@/lib/customer-accounts";
import { hasPermission } from "@/lib/permissions";
import { dbFetch, emitDbChange } from "@/lib/db-client";

export type SavedDiagramDisplay = {
  title?: string;
  icon?: string;
  metricKeys?: string[];
};

export type SavedDiagramState = {
  projectId: string;
  utility: string;
  positions: Record<string, { x: number; y: number }>;
  viewport?: { x: number; y: number; zoom: number };
  /** Tên / icon / thông số hiển thị trên từng thẻ điểm đo. */
  displays?: Record<string, SavedDiagramDisplay>;
};

const stateCache = new Map<string, SavedDiagramState>();
const hydration = new Map<string, Promise<SavedDiagramState | null>>();
const pendingSaves = new Map<string, Promise<void>>();

function key(projectId: string, utility: string) {
  return `${projectId}:${utility}`;
}

export function loadDiagramState(projectId: string, utility: string) {
  return stateCache.get(key(projectId, utility)) ?? null;
}

export function hydrateDiagramState(projectId: string, utility: string) {
  const cacheKey = key(projectId, utility);
  const active = hydration.get(cacheKey);
  if (active) return active;
  const request = dbFetch<SavedDiagramState[]>("diagram-states", {
    query: { projectId, utility },
  }).then((rows) => {
    const state = rows[0] ?? null;
    if (pendingSaves.has(cacheKey)) return stateCache.get(cacheKey) ?? state;
    if (state) stateCache.set(cacheKey, state);
    else stateCache.delete(cacheKey);
    return stateCache.get(cacheKey) ?? null;
  }).finally(() => hydration.delete(cacheKey));
  hydration.set(cacheKey, request);
  return request;
}

/** Người chỉ xem vẫn kéo / phóng sơ đồ trên máy mình nhưng không ghi vào dự án (server cũng từ chối). */
function canSaveDiagram(projectId: string) {
  const session = readSession();
  if (!session) return false;
  return session.portal === "admin" ? hasPermission(session, "projects.update") : canEditCustomerConfig(session, projectId);
}

export function saveDiagramState(state: SavedDiagramState): Promise<void> {
  const cacheKey = key(state.projectId, state.utility);
  stateCache.set(cacheKey, state);
  emitDbChange("diagram-states");
  if (!canSaveDiagram(state.projectId)) return Promise.resolve();
  const previous = pendingSaves.get(cacheKey) ?? Promise.resolve();
  const request = previous
    .catch(() => undefined)
    .then(() => dbFetch("diagram-states", {
      method: "POST",
      body: JSON.stringify(state),
      keepalive: true,
    }))
    .then(() => undefined);
  const tracked = request.finally(() => {
    if (pendingSaves.get(cacheKey) === tracked) pendingSaves.delete(cacheKey);
  });
  pendingSaves.set(cacheKey, tracked);
  void tracked.catch((error) => console.error("Không thể lưu sơ đồ", error));
  return tracked;
}

export function clearDiagramState(projectId: string, utility: string) {
  const cacheKey = key(projectId, utility);
  stateCache.delete(cacheKey);
  emitDbChange("diagram-states");
  const previous = pendingSaves.get(cacheKey) ?? Promise.resolve();
  const request = previous
    .catch(() => undefined)
    .then(() => dbFetch("diagram-states", {
      method: "DELETE",
      query: { projectId, utility, id: "diagram" },
      keepalive: true,
    }))
    .then(() => undefined);
  const tracked = request.finally(() => {
    if (pendingSaves.get(cacheKey) === tracked) pendingSaves.delete(cacheKey);
  });
  pendingSaves.set(cacheKey, tracked);
  void tracked.catch((error) => console.error("Không thể xóa sơ đồ", error));
  return tracked;
}
