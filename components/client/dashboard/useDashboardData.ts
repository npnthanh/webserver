"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { alertDelayMinutes } from "@/lib/alert-delay";
import { normalizeAlertConfig, ruleThresholdsForPoint } from "@/lib/alert-config";
import { alertStatus, hydrateAlertEvents, type AlertEvent } from "@/lib/alert-events";
import { hydrateClientMeters, orderMetersByTree, type ClientMeter } from "@/lib/client-meters";
import { defaultDashboardConfig, readDashboardConfig, type DashboardConfig } from "@/lib/dashboard-config";
import type { DashPayload } from "@/lib/dashboard-data";
import { dashboardQuery, type DashContext, type PointStatus } from "@/lib/dashboard-eval";
import { notifySessionExpired } from "@/lib/db-client";
import { hydrateDevices, type CatalogDevice } from "@/lib/devices";
import { loadProjectGatewayLatest, type ProjectGatewaySample } from "@/lib/gateway-series";
import { hydrateGhgSources, type GhgEmissionSource } from "@/lib/ghg-sources";
import { readMeterValue } from "@/lib/meter-parameters";
import { hydrateProjectSettings } from "@/lib/project-settings";
import { resolveMeterTypes, type Project } from "@/lib/projects";

export type LiveAlert = { id: string; at: string; point: string; pointId: string; param: string; value: string };
export type DashboardBase = {
  meters: ClientMeter[];
  devices: CatalogDevice[];
  alerts: AlertEvent[];
  ghgSources: GhgEmissionSource[];
  latest: Record<string, ProjectGatewaySample>;
  status: Record<string, PointStatus>;
  /** Đang vượt ngưỡng nhưng chưa có trong nhật ký. */
  live: LiveAlert[];
  /** Cấu hình đã lưu; chưa lưu gì thì là bố cục mặc định. */
  config: DashboardConfig;
  configured: boolean;
  utilities: string[];
};

const POLL_MS = 15_000;

/** Lần cuối còn thấy cảnh báo này: cảnh báo kéo dài thì lấy lần đo vượt gần nhất, không phải lúc bắt đầu. */
const lastSeenMs = (event: AlertEvent) => Date.parse(`${(event.lastAt ?? event.occurredAt).replace(" ", "T")}Z`);

function buildBase(
  project: Project,
  meters: ClientMeter[],
  devices: CatalogDevice[],
  alerts: AlertEvent[],
  ghgSources: GhgEmissionSource[],
  settings: Record<string, unknown>,
  samples: ProjectGatewaySample[],
): DashboardBase {
  const { delayMinutes, timeoutMinutes } = alertDelayMinutes(settings);
  const timeoutMs = timeoutMinutes * 60_000;
  const rules = Object.values(normalizeAlertConfig(settings.alertsConfig, settings.alertConfig).rulesByGroup ?? {})
    .flat()
    .filter((rule) => rule.enabled && rule.parameterKey);

  const warning = new Set<string>();
  const live: LiveAlert[] = [];
  for (const sample of samples) {
    const meter = meters.find((item) => item.id === sample.meterPointId);
    if (!meter) continue;
    for (const rule of rules) {
      const limits = ruleThresholdsForPoint(rule, sample.meterPointId);
      const actual = limits ? readMeterValue(sample.values, rule.parameterKey) : null;
      if (!limits || actual === null) continue;
      const min = limits.minValue.trim() !== "" ? Number(limits.minValue) : Number.NaN;
      const max = limits.maxValue.trim() !== "" ? Number(limits.maxValue) : Number.NaN;
      if (!(Number.isFinite(min) && actual < min) && !(Number.isFinite(max) && actual > max)) continue;
      const logs = alerts.filter(
        (event) =>
          event.parameter === rule.parameterKey && (event.meterPointId === sample.meterPointId || event.pointName === meter.name),
      );
      // Dự án có "Thời gian chờ cảnh báo": chỉ tính là cảnh báo khi máy chủ đã ghi nhận (vượt ngưỡng đủ lâu).
      if (
        delayMinutes > 0 &&
        !logs.some((event) => Date.now() - lastSeenMs(event) <= timeoutMs)
      ) {
        continue;
      }
      warning.add(sample.meterPointId);
      const logged = logs.length > 0;
      if (!logged) {
        live.push({
          id: `LIVE-${sample.meterPointId}-${rule.id}`,
          at: sample.at,
          point: meter.name,
          pointId: meter.id,
          param: rule.parameterKey,
          value: `${actual}${rule.unit ? ` ${rule.unit}` : ""}`,
        });
      }
    }
  }

  // Cảnh báo ngưỡng chưa xác nhận / xử lý, xảy ra trong khoảng timeout gần đây: vẫn tính là "Cảnh báo"
  // (giá trị dao động quanh ngưỡng thì bản tin mới nhất có thể vừa về bình thường, nhật ký vẫn đang báo).
  const nowMs = Date.now();
  for (const event of alerts) {
    if (!event.meterPointId || alertStatus(event.status) !== "active") continue;
    if (event.category === "connectivity" || event.parameter === "Mất kết nối" || event.parameter === "Kết nối trở lại") continue;
    const at = lastSeenMs(event);
    if (Number.isFinite(at) && nowMs - at <= timeoutMs) warning.add(event.meterPointId);
  }

  // Điểm đo chưa có bản tin nào (chưa gán đồng hồ / gateway chưa gửi) = ngoại tuyến.
  const latest = Object.fromEntries(samples.map((sample) => [sample.meterPointId, sample]));
  const status: Record<string, PointStatus> = {};
  const now = nowMs;
  for (const meter of meters) {
    const at = latest[meter.id]?.at;
    const ms = at ? Date.parse(`${at.replace(" ", "T")}Z`) : Number.NaN;
    const device = meter.deviceId ? devices.find((item) => item.id === meter.deviceId) : undefined;
    if (!Number.isFinite(ms) || now - ms > timeoutMs || device?.status === "offline") status[meter.id] = "offline";
    else status[meter.id] = warning.has(meter.id) || device?.status === "maintenance" ? "warning" : "normal";
  }

  const used = Array.from(new Set(meters.map((meter) => meter.utility).filter(Boolean)));
  const utilities = used.length ? used : resolveMeterTypes(project);
  const ordered = orderMetersByTree(meters);
  // Điểm đo mồ côi (cha đã bị xoá) không nằm trong cây: vẫn giữ.
  const rest = meters.filter((meter) => !ordered.includes(meter));
  const fallback = defaultDashboardConfig(utilities, meters);
  const saved = readDashboardConfig(settings, fallback);
  return {
    meters: [...ordered, ...rest],
    devices,
    alerts,
    ghgSources,
    latest,
    status,
    live,
    config: saved ?? fallback,
    configured: Boolean(saved),
    utilities,
  };
}

/** Dữ liệu nền của trang chủ: điểm đo, cảnh báo, trạng thái, cấu hình (tự làm mới). */
export function useDashboardBase(project: Project) {
  const [base, setBase] = useState<DashboardBase | null>(null);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const next = () => {
      if (document.visibilityState === "visible") setTick((value) => value + 1);
    };
    const timer = window.setInterval(next, POLL_MS);
    document.addEventListener("visibilitychange", next);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", next);
    };
  }, []);

  useEffect(() => {
    let active = true;
    const reload = () => {
      void Promise.all([
        hydrateClientMeters(project.id),
        hydrateDevices(),
        hydrateAlertEvents(project.id).catch(() => [] as AlertEvent[]),
        hydrateGhgSources(project.id).catch(() => [] as GhgEmissionSource[]),
        hydrateProjectSettings(project.id),
        loadProjectGatewayLatest(project.id),
      ])
        .then(([meters, devices, alerts, ghg, settings, samples]) => {
          if (!active) return;
          setBase(buildBase(project, meters, devices, alerts, ghg, settings as Record<string, unknown>, samples));
          setFailed(false);
        })
        .catch(() => {
          if (active) setFailed(true);
        });
    };
    reload();
    window.addEventListener("ems-project-settings-changed", reload);
    return () => {
      active = false;
      window.removeEventListener("ems-project-settings-changed", reload);
    };
  }, [project, tick]);

  return { base, failed, tick };
}

type Loaded = { key: string; payload: DashPayload; peakGroups: string[][]; year: number; month: number };

/** Số liệu tháng (server tính) cho đúng cấu hình đang xem; gộp thành ngữ cảnh để tính các con số. */
export function useDashboardContext(
  projectId: string,
  base: DashboardBase | null,
  config: DashboardConfig | null,
  year: number,
  month: number,
  tick: number,
) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState(false);
  const request = useMemo(() => (base && config ? dashboardQuery(config, base.meters) : null), [base, config]);
  const body = request ? JSON.stringify(request.query) : "";
  const key = `${projectId}|${year}-${month}|${body}`;
  const latestKey = useRef("");

  useEffect(() => {
    if (!body) return;
    latestKey.current = key;
    const query = JSON.parse(body) as { peaks: string[][] };
    const controller = new AbortController();
    void fetch("/api/gateway/series", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ projectId, year, month, query }),
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (response.status === 401) notifySessionExpired();
        if (!response.ok) throw new Error(String(response.status));
        const payload = (await response.json()) as DashPayload;
        if (latestKey.current !== key) return;
        setLoaded({ key, payload, peakGroups: query.peaks, year, month });
        setError(false);
      })
      .catch(() => {
        if (!controller.signal.aborted && latestKey.current === key) setError(true);
      });
    return () => controller.abort();
  }, [projectId, year, month, body, key, tick]);

  const context = useMemo<DashContext | null>(() => {
    // Đổi cấu hình trong lúc chờ tải: vẫn hiện số cũ của đúng tháng đó; đổi tháng thì chờ số mới.
    if (!base || !loaded || loaded.year !== year || loaded.month !== month) return null;
    return {
      meters: base.meters,
      devices: base.devices,
      payload: loaded.payload,
      peakGroups: loaded.peakGroups,
      latest: base.latest,
      alerts: base.alerts,
      ghgSources: base.ghgSources,
      status: base.status,
      year,
      month,
    };
  }, [base, loaded, year, month]);

  return { context, error, stale: Boolean(loaded && loaded.key !== key) };
}
