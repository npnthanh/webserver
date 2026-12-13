"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  BaseEdge,
  Panel,
  ReactFlow,
  ReactFlowProvider,
  useEdgesState,
  useNodesState,
  useReactFlow,
  getSmoothStepPath,
  type EdgeProps,
  type EdgeTypes,
  type NodeTypes,
  type Viewport,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import {
  hydrateClientMeters,
  loadClientMeters,
  type ClientMeter,
} from "@/lib/client-meters";
import { hydrateProjects, resolveMeterTypes, type MeterType } from "@/lib/projects";
import { hydrateDevices, loadDevices, type CatalogDevice } from "@/lib/devices";
import {
  clearDiagramState,
  hydrateDiagramState,
  loadDiagramState,
  saveDiagramState,
  type SavedDiagramDisplay,
} from "@/lib/diagram-db";
import {
  loadProjectGatewayLatest,
  type ProjectGatewaySample,
} from "@/lib/gateway-series";
import { formatStoredVietnam } from "@/lib/vietnam-time";
import { DiagramActionsContext } from "./diagram/context";
import {
  buildLiveMetrics,
  DIAGRAM_ONLINE_MS,
  formatMetricReading,
  normalizeMetricKeys,
  parameterGroups,
  resolveMetricKeys,
} from "./diagram/metrics";
import { MeterNode, NodeGlyph, SourceNode } from "./diagram/nodes";
import type {
  DiagramEdge,
  DiagramNode,
  DiagramNodeDisplay,
  DiagramParamOption,
  EnergyKind,
  MeterFlowNode,
  MeterIcon,
  MeterNodeData,
  SourceNodeData,
} from "./diagram/types";

const ICON_OPTIONS: { id: MeterIcon; label: string }[] = [
  { id: "plant", label: "Nhà máy" },
  { id: "cabinet", label: "Tủ điện" },
  { id: "fan", label: "Quạt/Máy nén" },
  { id: "meter", label: "Đồng hồ" },
  { id: "pump", label: "Bơm" },
  { id: "valve", label: "Van" },
  { id: "solar", label: "Pin mặt trời" },
  { id: "boiler", label: "Lò hơi" },
];

const nodeTypes: NodeTypes = {
  meter: MeterNode,
  source: SourceNode,
};

/** Dây dẫn sơ đồ đơn tuyến: màu thật lấy từ CSS (.wire-live / .wire-dead trong globals.css) theo giao diện sáng / tối. */
const edgeStyle = { stroke: "#4be3a5", strokeWidth: 4 };
const offlineEdgeStyle = { stroke: "#9db1c6", strokeWidth: 2 };

/**
 * Dây dẫn vuông góc (như kiểu "step"). Dây tới điểm đo có dữ liệu: xanh, nét chạy theo chiều dòng điện (nguồn → điểm
 * đo). Dây mất kết nối / chưa gắn đồng hồ: xám nét đứt đứng yên.
 */
function WireEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, style }: EdgeProps) {
  const [path] = getSmoothStepPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, borderRadius: 0 });
  const live = style?.stroke === edgeStyle.stroke;
  return (
    <>
      <BaseEdge id={id} path={path} style={style} className={live ? "wire-live" : "wire-dead"} />
      {live ? <path d={path} className="wire-flow" fill="none" /> : null}
    </>
  );
}

const edgeTypes: EdgeTypes = { wire: WireEdge };

const SOURCE_NODE_ID = "__grid_source__";
const DEFAULT_GRID_LABEL = "LƯỚI ĐIỆN 22kV";
/** Khoá lưu nhãn thanh cái trong displays của sơ đồ. */
const BUSBAR_DISPLAY_ID = "__busbar__";
const DEFAULT_BUS_LABEL = "THANH CÁI";
const SOURCE_W = 440;
const NODE_W = 264;
const H_GAP = 56;
const V_GAP = 320;

function waitForViewportPaint() {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  });
}

// ---------------- Persistence System ----------------

function saveDiagramPositions(
  projectId: string,
  energy: string,
  patches: Record<string, { x: number; y: number }>,
) {
  if (typeof window === "undefined") return;
  const current = loadDiagramState(projectId, energy);
  saveDiagramState({
    projectId,
    utility: energy,
    positions: { ...(current?.positions ?? {}), ...patches },
    viewport: current?.viewport,
    displays: current?.displays,
  });
}

function saveDiagramViewport(
  projectId: string,
  energy: string,
  viewport: Viewport,
) {
  if (typeof window === "undefined") return;
  const current = loadDiagramState(projectId, energy);
  saveDiagramState({
    projectId,
    utility: energy,
    positions: current?.positions ?? {},
    viewport: {
      x: Math.round(viewport.x),
      y: Math.round(viewport.y),
      zoom: Number(viewport.zoom.toFixed(3)),
    },
    displays: current?.displays,
  });
}

function toSavedDisplays(displays: Record<string, DiagramNodeDisplay>) {
  const next: Record<string, SavedDiagramDisplay> = {};
  for (const [id, display] of Object.entries(displays)) {
    next[id] = {
      title: display.title,
      icon: display.icon,
      metricKeys: display.metricKeys,
    };
  }
  return next;
}

function fromSavedDisplays(raw: Record<string, SavedDiagramDisplay> | undefined) {
  const next: Record<string, DiagramNodeDisplay> = {};
  for (const [id, display] of Object.entries(raw ?? {})) {
    next[id] = {
      title: display.title,
      icon: display.icon as MeterIcon | undefined,
      metricKeys: display.metricKeys,
    };
  }
  return next;
}

function saveDiagramDisplays(
  projectId: string,
  energy: string,
  displays: Record<string, DiagramNodeDisplay>,
) {
  if (typeof window === "undefined") return;
  const current = loadDiagramState(projectId, energy);
  saveDiagramState({
    projectId,
    utility: energy,
    positions: current?.positions ?? {},
    viewport: current?.viewport,
    displays: toSavedDisplays(displays),
  });
}

/**
 * Đồng hồ không phải điện (Nước, Khí nén, Nhiệt, Hơi…): thông số là các dòng đã khai báo ở "Hàm nhận dữ liệu từ
 * gateway" của đồng hồ; chưa khai báo thì lấy các thông số có trong bản tin gần nhất. Đồng hồ điện: null (dùng danh
 * sách thông số điện chuẩn).
 */
function paramOptionsForMeter(
  meter: ClientMeter,
  devices: CatalogDevice[],
  sample: ProjectGatewaySample | undefined,
): DiagramParamOption[] | null {
  if (meter.utility === "Điện") return null;
  const device = meter.deviceId ? devices.find((item) => item.id === meter.deviceId) : undefined;
  const fromRegisters: DiagramParamOption[] = [];
  for (const row of device?.registers ?? []) {
    const key = row.address?.trim();
    if (!key || fromRegisters.some((item) => item.key === key)) continue;
    fromRegisters.push({ key, label: row.name?.trim() || key, unit: row.unit?.trim() || undefined });
  }
  if (fromRegisters.length) return fromRegisters;
  const fromSample = Object.keys(sample?.values ?? {}).map((key) => ({ key, label: key }));
  return fromSample.length ? fromSample : null;
}

function iconForUtility(utility: string): MeterIcon {
  if (utility === "Nước") return "pump";
  if (utility === "Hơi") return "boiler";
  if (utility === "Nhiệt") return "boiler";
  return "meter";
}

function isSampleOnline(at: string | undefined) {
  if (!at) return false;
  const ms = Date.parse(at.endsWith("Z") ? at : `${at}Z`);
  if (!Number.isFinite(ms)) return false;
  return Date.now() - ms <= DIAGRAM_ONLINE_MS;
}

function nodeDataForMeter(
  meter: ClientMeter,
  display: DiagramNodeDisplay | undefined,
  sample: ProjectGatewaySample | undefined,
): MeterNodeData {
  const metricKeys = resolveMetricKeys(display);
  const live = buildLiveMetrics(metricKeys, sample?.values, {
    hasDevice: Boolean(meter.deviceId),
    online: isSampleOnline(sample?.at),
    code: meter.code,
    paramOptions: display?.paramOptions,
  });
  return {
    title: display?.title ?? meter.name,
    subtitle: meter.code,
    status: live.status,
    statusLabel: live.statusLabel,
    icon:
      display?.icon ??
      (meter.parentId === null && meter.utility === "Điện" ? "plant" : iconForUtility(meter.utility)),
    energy: meter.utility,
    listed: true,
    metricKeys,
    paramOptions: display?.paramOptions,
    metrics: live.metrics,
    sampleAt: sample?.at ? formatStoredVietnam(sample.at) ?? sample.at : undefined,
    lineLive: isSampleOnline(sample?.at),
  };
}

function buildSourceNodeData(
  projectName: string,
  energy: EnergyKind,
  meters: ClientMeter[],
  displays: Record<string, DiagramNodeDisplay>,
  liveById: Record<string, ProjectGatewaySample>,
): SourceNodeData {
  let normalCount = 0;
  let warningCount = 0;
  let offlineCount = 0;
  let totalPowerKw = 0;
  let hasPower = false;
  let sampleValues: Record<string, number> | undefined;

  const byParent = new Map<string | null, ClientMeter[]>();
  for (const meter of meters) {
    const key = meter.parentId && meters.some((m) => m.id === meter.parentId) ? meter.parentId : null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(meter);
  }
  const roots = byParent.get(null) ?? meters;

  for (const meter of meters) {
    const sample = liveById[meter.id];
    const live = buildLiveMetrics(resolveMetricKeys(displays[meter.id]), sample?.values, {
      hasDevice: Boolean(meter.deviceId),
      online: isSampleOnline(sample?.at),
      code: meter.code,
    });
    if (live.status === "normal") normalCount += 1;
    else if (live.status === "warning") warningCount += 1;
    else offlineCount += 1;

    if (!sampleValues && sample?.values) {
      sampleValues = sample.values;
    }
  }

  for (const root of roots) {
    const vals = liveById[root.id]?.values;
    if (vals && typeof vals.Papt === "number" && Number.isFinite(vals.Papt)) {
      totalPowerKw += vals.Papt;
      hasPower = true;
    }
  }

  const totalPowerText = hasPower
    ? formatMetricReading("Papt", { Papt: totalPowerKw })
    : sampleValues
      ? formatMetricReading("Papt", sampleValues)
      : "—";
  const voltageText = sampleValues
    ? sampleValues.VLLavg != null
      ? formatMetricReading("VLLavg", sampleValues)
      : formatMetricReading("Van", sampleValues)
    : "380 V";

  return {
    title: `Trạm biến áp & Tủ tổng ${projectName}`,
    gridLabel: displays[SOURCE_NODE_ID]?.title?.trim() || DEFAULT_GRID_LABEL,
    busLabel: displays[BUSBAR_DISPLAY_ID]?.title?.trim() || DEFAULT_BUS_LABEL,
    subtitle:
      energy === "Điện"
        ? "Sơ đồ đơn tuyến hệ thống phân phối & đo đếm điện năng"
        : `Hệ thống cấp & đo đếm ${energy.toLowerCase()}`,
    energy,
    totalPowerText,
    voltageText,
    normalCount,
    warningCount,
    offlineCount,
  };
}

function buildFlowFromMeters(
  meters: ClientMeter[],
  displays: Record<string, DiagramNodeDisplay>,
  liveById: Record<string, ProjectGatewaySample>,
  projectName = "Dự án",
  energy: EnergyKind = "Điện",
): {
  nodes: DiagramNode[];
  edges: DiagramEdge[];
} {
  const byParent = new Map<string | null, ClientMeter[]>();
  for (const meter of meters) {
    const key = meter.parentId && meters.some((m) => m.id === meter.parentId) ? meter.parentId : null;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key)!.push(meter);
  }

  function subtreeWidth(id: string): number {
    const kids = byParent.get(id) ?? [];
    if (!kids.length) return NODE_W;
    return kids.reduce((sum, child) => sum + subtreeWidth(child.id), 0) + (kids.length - 1) * H_GAP;
  }

  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];

  function place(meter: ClientMeter, centerX: number, y: number) {
    const nodeData = nodeDataForMeter(meter, displays[meter.id], liveById[meter.id]);
    nodes.push({
      id: meter.id,
      type: "meter",
      position: { x: centerX - NODE_W / 2, y },
      data: nodeData,
    });

    const kids = byParent.get(meter.id) ?? [];
    if (!kids.length) return;

    const totalW =
      kids.reduce((sum, child) => sum + subtreeWidth(child.id), 0) + (kids.length - 1) * H_GAP;
    let cursor = centerX - totalW / 2;
    for (const child of kids) {
      const w = subtreeWidth(child.id);
      const childCenter = cursor + w / 2;
      const childOnline = isSampleOnline(liveById[child.id]?.at);
      place(child, childCenter, y + V_GAP);
      edges.push({
        id: `e-${meter.id}-${child.id}`,
        source: meter.id,
        sourceHandle: "child",
        target: child.id,
        targetHandle: "parent",
        type: "wire",
        animated: false,
        style: childOnline
          ? edgeStyle
          : offlineEdgeStyle,
      });
      cursor += w + H_GAP;
    }
  }

  const roots = byParent.get(null) ?? [];
  if (roots.length) {
    const totalRootsW =
      roots.reduce((sum, r) => sum + subtreeWidth(r.id), 0) + (roots.length - 1) * H_GAP;
    const busWidth = Math.max(totalRootsW + 80, SOURCE_W);
    const busCenterX = 80 + busWidth / 2;
    const busLeft = busCenterX - busWidth / 2;

    // Mỗi nhánh cấp 1 thả thẳng từ thanh cái xuống đúng vị trí của nó.
    const feeders: { id: string; x: number }[] = [];
    {
      let feederCursor = busCenterX - totalRootsW / 2;
      for (const root of roots) {
        const w = subtreeWidth(root.id);
        feeders.push({ id: root.id, x: feederCursor + w / 2 - busLeft });
        feederCursor += w + H_GAP;
      }
    }

    nodes.push({
      id: SOURCE_NODE_ID,
      type: "source",
      position: { x: busLeft, y: 16 },
      data: { ...buildSourceNodeData(projectName, energy, meters, displays, liveById), busWidth, feeders },
      draggable: false,
      selectable: false,
    });

    let cursor = busCenterX - totalRootsW / 2;
    const rootY = energy === "Điện" ? 276 : 168;
    for (const root of roots) {
      const w = subtreeWidth(root.id);
      const rootCenter = cursor + w / 2;
      const rootOnline = isSampleOnline(liveById[root.id]?.at);
      place(root, rootCenter, rootY);
      edges.push({
        id: `e-bus-${root.id}`,
        source: SOURCE_NODE_ID,
        sourceHandle: `bus-${root.id}`,
        target: root.id,
        targetHandle: "parent",
        type: "wire",
        animated: false,
        style: rootOnline
          ? edgeStyle
          : offlineEdgeStyle,
      });
      cursor += w + H_GAP;
    }
  }

  return { nodes, edges };
}

export function SystemDiagram() {
  return (
    <ReactFlowProvider>
      <SystemDiagramInner />
    </ReactFlowProvider>
  );
}

function SystemDiagramInner() {
  const params = useParams<{ id: string }>();
  const projectId = params?.id ?? "default";
  const wrapperRef = useRef<HTMLDivElement>(null);
  const saveTimerRef = useRef<NodeJS.Timeout | null>(null);

  const [energyFilters, setEnergyFilters] = useState<MeterType[]>(() => resolveMeterTypes(null));
  const [energy, setEnergy] = useState<EnergyKind>("Điện");
  const [projectName, setProjectName] = useState(projectId);
  const [meters, setMeters] = useState<ClientMeter[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [diagramVersion, setDiagramVersion] = useState(0);
  const [diagramStateReady, setDiagramStateReady] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileListOpen, setMobileListOpen] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [displays, setDisplays] = useState<Record<string, DiagramNodeDisplay>>({});
  const [devices, setDevices] = useState<CatalogDevice[]>(loadDevices);
  const [liveById, setLiveById] = useState<Record<string, ProjectGatewaySample>>({});
  const [liveTick, setLiveTick] = useState(0);
  const [nodes, setNodes, onNodesChange] = useNodesState<DiagramNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<DiagramEdge>([]);
  const { fitView, setCenter, getNode, getViewport, setViewport } = useReactFlow();
  /** Hiển thị đã lưu + danh sách thông số riêng của đồng hồ không phải điện (chỉ lúc chạy, không lưu). */
  const effectiveDisplays = useMemo(() => {
    const next: Record<string, DiagramNodeDisplay> = { ...displays };
    for (const meter of meters) {
      const options = paramOptionsForMeter(meter, devices, liveById[meter.id]);
      if (options) next[meter.id] = { ...displays[meter.id], paramOptions: options };
    }
    return next;
  }, [displays, meters, devices, liveById]);
  const displaysRef = useRef(effectiveDisplays);
  const liveByIdRef = useRef(liveById);
  displaysRef.current = effectiveDisplays;
  liveByIdRef.current = liveById;

  const refreshLive = useCallback(() => {
    setLiveTick((value) => value + 1);
  }, []);

  const saveCurrentViewport = useCallback(() => {
    if (isCompactScreen()) return;
    saveDiagramViewport(projectId, energy, getViewport());
  }, [projectId, energy, getViewport]);

  const fitAndSaveViewport = useCallback(async () => {
    await fitView({ padding: 0.28, duration: 220 });
    await waitForViewportPaint();
    saveCurrentViewport();
  }, [fitView, saveCurrentViewport]);

  const reloadMeters = useCallback(() => {
    void hydrateClientMeters(projectId).then((rows) => setMeters(rows.length ? rows : loadClientMeters(projectId)));
  }, [projectId]);

  useEffect(() => {
    void hydrateProjects().then((projects) => {
      const project = projects.find((item) => item.id === projectId);
      setProjectName(project?.name ?? projectId);
      const types = resolveMeterTypes(project);
      setEnergyFilters(types);
      setEnergy((current) => (types.includes(current) ? current : types[0] ?? "Điện"));
    });
    reloadMeters();
  }, [projectId, reloadMeters]);

  useEffect(() => {
    const reloadDevices = () => void hydrateDevices().then(setDevices);
    reloadDevices();
    window.addEventListener("ems-devices-changed", reloadDevices);
    return () => window.removeEventListener("ems-devices-changed", reloadDevices);
  }, []);

  useEffect(() => {
    const onCustom = () => reloadMeters();
    window.addEventListener("ems-client-meters-changed", onCustom);
    return () => {
      window.removeEventListener("ems-client-meters-changed", onCustom);
    };
  }, [reloadMeters]);

  useEffect(() => {
    let active = true;
    setDiagramStateReady(false);
    setNodes([]);
    setEdges([]);
    setDisplays({});
    void hydrateDiagramState(projectId, energy)
      .catch(() => null)
      .then((state) => {
        if (!active) return;
        setDisplays(
          fromSavedDisplays(state?.displays ?? loadDiagramState(projectId, energy)?.displays),
        );
        setDiagramStateReady(true);
        setDiagramVersion((value) => value + 1);
      });
    return () => {
      active = false;
    };
  }, [projectId, energy, setNodes, setEdges]);

  useEffect(() => {
    let active = true;
    const load = () => {
      void loadProjectGatewayLatest(projectId).then((samples) => {
        if (!active) return;
        const next: Record<string, ProjectGatewaySample> = {};
        for (const sample of samples) next[sample.meterPointId] = sample;
        setLiveById(next);
      });
    };
    load();
    const timer = window.setInterval(load, 12_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [projectId, liveTick]);

  // Build tree layout once meters / utility / saved state change
  useEffect(() => {
    if (!diagramStateReady) return;
    const filtered = meters.filter((meter) => meter.utility === energy);
    const built = buildFlowFromMeters(
      filtered,
      displaysRef.current,
      liveByIdRef.current,
      projectName,
      energy,
    );
    const savedState = loadDiagramState(projectId, energy);
    const savedPositions = savedState?.positions ?? {};
    const hasSavedSource = Boolean(savedPositions[SOURCE_NODE_ID]);

    const restoredNodes: DiagramNode[] = built.nodes.map((node) => {
      // Thanh cái tổng luôn theo bố cục tự động để các nhánh thả thẳng xuống đúng điểm đấu.
      const savedPos = node.type === "source" ? undefined : savedPositions[node.id];
      if (!savedPos) {
        return {
          ...node,
          selected: node.id === selectedId,
        };
      }
      // Nếu vị trí lưu từ bản cũ chưa có Thanh cái tổng ở trên (y < 180), tự động dịch xuống để không đè lên Trạm biến áp
      const adjustedY =
        !hasSavedSource && node.type === "meter" && savedPos.y < 180
          ? savedPos.y + 252
          : savedPos.y;
      return {
        ...node,
        position: { x: savedPos.x, y: adjustedY },
        selected: node.id === selectedId,
      };
    });

    setNodes(restoredNodes);
    setEdges(built.edges);

    const ids = new Set(filtered.map((meter) => meter.id));
    if (selectedId && !ids.has(selectedId)) {
      setSelectedId(filtered[0]?.id ?? null);
      setSettingsOpen(false);
    } else if (!selectedId && filtered[0]) {
      setSelectedId(filtered[0].id);
    }

    if (savedState?.viewport && hasSavedSource && !isCompactScreen()) {
      const vp = savedState.viewport;
      const frame = requestAnimationFrame(() => {
        setViewport({ x: vp.x, y: vp.y, zoom: vp.zoom });
      });
      return () => cancelAnimationFrame(frame);
    }
    const frame = requestAnimationFrame(() => fitView({ padding: 0.22, duration: 200 }));
    return () => cancelAnimationFrame(frame);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [meters, energy, projectName, setNodes, setEdges, fitView, setViewport, diagramVersion, diagramStateReady]);

  // Cập nhật giá trị realtime / lựa chọn thông số mà không reset vị trí / viewport
  useEffect(() => {
    if (!diagramStateReady) return;
    const filtered = meters.filter((meter) => meter.utility === energy);
    setNodes((current) =>
      current.map((item) => {
        if (item.type === "source") {
          const prev = item.data as SourceNodeData;
          return {
            ...item,
            data: {
              ...buildSourceNodeData(projectName, energy, filtered, effectiveDisplays, liveById),
              busWidth: prev.busWidth,
              feeders: prev.feeders,
            },
          };
        }
        if (item.type !== "meter") return item;
        const meter = meters.find((row) => row.id === item.id);
        if (!meter) return item;
        const nextData = nodeDataForMeter(meter, effectiveDisplays[item.id], liveById[item.id]);
        const prev = item.data as MeterNodeData;
        return {
          ...item,
          data: {
            ...nextData,
            iconImage: prev.iconImage,
          },
          selected: item.id === selectedId,
        };
      }),
    );
    setEdges((current) =>
      current.map((edge) => {
        const targetOnline = isSampleOnline(liveById[edge.target]?.at);
        return {
          ...edge,
          animated: false,
          style: targetOnline
            ? edgeStyle
            : offlineEdgeStyle,
        };
      }),
    );
  }, [liveById, effectiveDisplays, meters, energy, projectName, selectedId, diagramStateReady, setNodes, setEdges]);

  useEffect(() => {
    setNodes((current) =>
      current.map((item) => ({ ...item, selected: item.id === selectedId })),
    );
  }, [selectedId, setNodes]);

  const selectedNode = useMemo(
    () => nodes.find((node) => node.id === selectedId && node.type === "meter") ?? null,
    [nodes, selectedId],
  );

  const selectedData = selectedNode?.data as MeterNodeData | undefined;
  const selectedMeter = useMemo(
    () => meters.find((meter) => meter.id === selectedId) ?? null,
    [meters, selectedId],
  );

  /** Đổi nhãn nguồn cấp / thanh cái (nhiều dòng); rỗng hoặc trùng mặc định thì xoá bản lưu. */
  const renameLabel = useCallback(
    (displayId: string, fallback: string, label: string) => {
      const title = label
        .split("\n")
        .map((line) => line.trim())
        .join("\n")
        .trim();
      setDisplays((current) => {
        const next = { ...current };
        if (title && title !== fallback) next[displayId] = { ...current[displayId], title };
        else delete next[displayId];
        saveDiagramDisplays(projectId, energy, next);
        return next;
      });
    },
    [projectId, energy],
  );

  const diagramActions = useMemo(
    () => ({
      openSettings: (nodeId: string) => {
        setSelectedId(nodeId);
        setSettingsOpen(true);
        setNodes((current) =>
          current.map((item) => ({ ...item, selected: item.id === nodeId })),
        );
      },
      refreshLive,
      renameSource: (label: string) => renameLabel(SOURCE_NODE_ID, DEFAULT_GRID_LABEL, label),
      renameBusbar: (label: string) => renameLabel(BUSBAR_DISPLAY_ID, DEFAULT_BUS_LABEL, label),
    }),
    [setNodes, refreshLive, renameLabel],
  );

  const updateSelectedDisplay = useCallback(
    (patch: DiagramNodeDisplay & { iconImage?: string }) => {
      if (!selectedId) return;
      const { iconImage: _ignored, ...persisted } = patch;
      setDisplays((current) => {
        const next = {
          ...current,
          [selectedId]: {
            ...current[selectedId],
            ...persisted,
            metricKeys: persisted.metricKeys
              ? normalizeMetricKeys(persisted.metricKeys)
              : current[selectedId]?.metricKeys,
          },
        };
        saveDiagramDisplays(projectId, energy, next);
        return next;
      });
      if ("iconImage" in patch) {
        setNodes((current) =>
          current.map((item) => {
            if (item.id !== selectedId || item.type !== "meter") return item;
            const data = item.data as MeterNodeData;
            return {
              ...item,
              data: { ...data, iconImage: patch.iconImage },
            };
          }),
        );
      }
    },
    [selectedId, projectId, energy, setNodes],
  );

  const listedPoints = useMemo(() => {
    return meters
      .filter((meter) => meter.utility === energy)
      .map((meter) => {
        const display = effectiveDisplays[meter.id];
        const live = buildLiveMetrics(
          resolveMetricKeys(display),
          liveById[meter.id]?.values,
          {
            hasDevice: Boolean(meter.deviceId),
            online: isSampleOnline(liveById[meter.id]?.at),
            code: meter.code,
          },
        );
        return {
          id: meter.id,
          name: display?.title ?? meter.name,
          status: live.status,
          energy: meter.utility,
          code: meter.code,
          deviceId: meter.deviceId,
          serialNumber: meter.serialNumber,
        };
      });
  }, [meters, energy, effectiveDisplays, liveById]);

  const selectPoint = (id: string) => {
    setSelectedId(id);
    setSettingsOpen(false);
    setMobileListOpen(false);
    setNodes((current) =>
      current.map((item) => ({ ...item, selected: item.id === id })),
    );
    const node = getNode(id);
    if (!node) return;
    const width = node.measured?.width ?? NODE_W;
    const height = node.measured?.height ?? 160;
    setCenter(node.position.x + width / 2, node.position.y + height / 2, {
      zoom: 1,
      duration: 280,
    });
  };

  // Reset layout back to default tree calculation (giữ lựa chọn thông số hiển thị)
  const handleResetLayout = useCallback(() => {
    clearDiagramState(projectId, energy);
    saveDiagramDisplays(projectId, energy, displays);
    const filtered = meters.filter((meter) => meter.utility === energy);
    const built = buildFlowFromMeters(filtered, effectiveDisplays, liveById, projectName, energy);
    setNodes(
      built.nodes.map((node) => ({
        ...node,
        selected: node.id === selectedId,
      })),
    );
    setEdges(built.edges);
    fitView({ padding: 0.22, duration: 250 });
    setSavedNotice(true);
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => setSavedNotice(false), 2000);
  }, [projectId, projectName, energy, meters, displays, effectiveDisplays, liveById, selectedId, setNodes, setEdges, fitView]);

  const configHref = `/du-an/${projectId}/cau-hinh`;

  return (
    <DiagramActionsContext.Provider value={diagramActions}>
      <div className="relative flex h-full min-h-0 bg-surface font-sans">
        {mobileListOpen ? (
          <button
            type="button"
            aria-label="Đóng danh sách điểm đo"
            className="fixed inset-0 z-30 bg-ink/40 md:hidden"
            onClick={() => setMobileListOpen(false)}
          />
        ) : null}

        {/* Left Sidebar: Points List (Mobile Drawer / Desktop Static) */}
        <aside
          className={`${
            mobileListOpen ? "fixed inset-y-0 left-0 z-40 flex" : "hidden"
          } w-[min(290px,85vw)] shrink-0 flex-col border-r border-line bg-surface shadow-2xl md:relative md:z-0 md:flex md:w-[250px] md:bg-canvas/70 md:shadow-none lg:w-[280px]`}
        >
          <div className="flex items-center justify-between px-4 pt-4 pb-3 border-b border-line bg-surface">
            <div>
              <h2 className="text-xs font-bold tracking-wider uppercase text-ink-2">
                Danh sách điểm đo
              </h2>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                className="flex h-7 w-7 items-center justify-center rounded-lg border border-line text-muted hover:bg-canvas hover:text-ink disabled:opacity-40 transition-colors"
                aria-label="Cài đặt điểm đo"
                disabled={!selectedNode}
                onClick={() => {
                  if (selectedNode) {
                    setMobileListOpen(false);
                    setSettingsOpen(true);
                  }
                }}
                title="Tùy chỉnh hiển thị & thông số"
              >
                <GearIcon className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setMobileListOpen(false)}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-subtle md:hidden"
                aria-label="Đóng"
              >
                ✕
              </button>
            </div>
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto p-2 space-y-1">
            {listedPoints.length === 0 ? (
              <li className="px-3 py-8 text-center text-xs text-muted">
                Chưa có điểm đo nào cho loại {energy}.
              </li>
            ) : (
              listedPoints.map((point, index) => {
                const active = selectedId === point.id;
                return (
                  <li key={point.id}>
                    <button
                      type="button"
                      onClick={() => selectPoint(point.id)}
                      className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs transition-colors ${
                        active
                          ? "bg-brand font-semibold text-white shadow-xs"
                          : "text-ink-2 hover:bg-slate-200/60"
                      }`}
                    >
                      <span className="min-w-0 truncate pr-2">
                        <span className="block truncate font-medium">
                          {index + 1}. {point.name}
                        </span>
                        <span
                          className={`block font-mono text-xs ${
                            active ? "text-slate-300" : "text-muted"
                          }`}
                        >
                          {point.code}
                          {point.serialNumber
                            ? ` • SN: ${point.serialNumber}`
                            : !point.deviceId
                              ? " • Chưa gán TB"
                              : ""}
                        </span>
                      </span>
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          point.status === "warning"
                            ? "bg-amber-500 ring-2 ring-amber-200"
                            : point.status === "normal"
                              ? "bg-emerald-500"
                              : "bg-slate-300"
                        }`}
                      />
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </aside>

        {/* Center: SCADA Canvas */}
        <section className="flex min-w-0 flex-1 flex-col">
          {/* Top Canvas Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-surface px-3 py-2 sm:px-6 sm:py-3">
            <div className="flex items-center gap-2 overflow-x-auto scrollbar-none">
              <button
                type="button"
                onClick={() => setMobileListOpen(true)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-xs font-semibold text-ink-2 shadow-xs md:hidden"
              >
                <span>Điểm đo ({listedPoints.length})</span>
              </button>

              {/* Energy Utility Selector */}
              <div className="flex shrink-0 items-center gap-1 rounded-xl border border-line bg-canvas/60 p-1">
                {energyFilters.map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setEnergy(item)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition-colors sm:px-3 ${
                      energy === item
                        ? "bg-brand text-white shadow-xs"
                        : "text-ink-2 hover:bg-surface hover:text-ink"
                    }`}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>

            {selectedNode ? (
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-brand/30 bg-brand-soft px-2.5 text-xs font-semibold text-brand md:hidden"
              >
                <GearIcon className="h-3.5 w-3.5" />
                <span>Tùy chỉnh</span>
              </button>
            ) : null}
          </div>

          {/* React Flow Area */}
          <div ref={wrapperRef} className="relative flex min-h-0 flex-1">
            <div className="sld relative min-h-0 min-w-0 flex-1" style={{ background: "var(--sld-bg)" }}>
              <CircuitDecor />
              <ReactFlow
                className="diagram-flow"
                // Nền nằm ở khung ngoài (có hoạ tiết mạch điện); CSS gốc của React Flow đè class bg-* nên đặt qua style.
                style={{ background: "transparent" }}
                colorMode="dark"
                nodes={nodes}
                edges={edges}
                nodeTypes={nodeTypes}
                edgeTypes={edgeTypes}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onNodeClick={(_, node) => {
                  if (node.type === "meter") {
                    setSelectedId(node.id);
                    setSettingsOpen(true);
                  }
                }}
                onPaneClick={() => setSettingsOpen(false)}
                onNodeDragStop={(_, node, draggedNodes) => {
                  const patches: Record<string, { x: number; y: number }> = {};
                  const list = draggedNodes && draggedNodes.length > 0 ? draggedNodes : [node];
                  for (const n of list) {
                    patches[n.id] = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
                  }
                  saveDiagramPositions(projectId, energy, patches);
                  setSavedNotice(true);
                  if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
                  saveTimerRef.current = setTimeout(() => setSavedNotice(false), 2000);
                }}
                onMoveEnd={(_, viewport) => {
                  if (!isCompactScreen()) saveDiagramViewport(projectId, energy, viewport);
                }}
                nodesConnectable={false}
                edgesFocusable={false}
                elementsSelectable
                nodesDraggable
                minZoom={0.1}
                maxZoom={2.0}
                proOptions={{ hideAttribution: true }}
              >
                {savedNotice && (
                  <Panel position="top-right" className="m-2 sm:m-3">
                    <div className="flex items-center gap-2 rounded-xl bg-ink/90 px-3 py-1.5 text-xs font-medium text-white shadow-lg backdrop-blur-md animate-fadeIn">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
                      <span>Đã lưu vị trí sơ đồ tự động</span>
                    </div>
                  </Panel>
                )}

                {/* Tên sơ đồ: tab treo ở mép trên, vạch sáng xanh phía trên. */}
                <Panel position="top-center" className="!m-0 max-w-[calc(100vw-24px)]">
                  <span className="absolute inset-x-[-24px] top-0 h-[3px] bg-[linear-gradient(90deg,transparent,#4be3a5_30%,#4be3a5_70%,transparent)]" />
                  <p className="sld-tab flex h-10 items-center gap-2 truncate bg-[#123150] px-9 text-xs font-semibold text-white sm:h-11 sm:px-10 sm:text-[14px]">
                    <span className="h-2 w-2 shrink-0 rounded-full bg-[#4be3a5] shadow-[0_0_8px_#4be3a5]" />
                    <span className="truncate">Sơ đồ đơn tuyến · {projectName}</span>
                  </p>
                </Panel>

                <Panel position="bottom-left" className="m-2 hidden sm:m-4 md:block">
                  <DiagramLegend />
                </Panel>

                <CanvasControls
                  onFit={fitAndSaveViewport}
                  onZoomChange={saveCurrentViewport}
                  onResetLayout={handleResetLayout}
                  onFullscreen={() => {
                    const el = wrapperRef.current;
                    if (!el) return;
                    if (document.fullscreenElement) {
                      void document.exitFullscreen();
                    } else {
                      void el.requestFullscreen();
                    }
                  }}
                />
              </ReactFlow>

              {listedPoints.length === 0 ? (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="rounded-card border border-line bg-surface/95 px-6 py-5 text-center shadow-xs">
                    <CloudIcon className="mx-auto mb-2 h-8 w-8 text-slate-300" />
                    <p className="text-xs font-medium text-muted">
                      Chưa có điểm đo nào cho loại {energy}.
                    </p>
                    <Link
                      href={configHref}
                      className="mt-3 inline-block rounded-lg bg-brand px-3 py-1.5 text-xs font-semibold text-white pointer-events-auto hover:bg-brand-hover"
                    >
                      Thêm điểm đo ngay
                    </Link>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Right Panel: Display Customization */}
            {settingsOpen && selectedData && selectedMeter ? (
              <>
                <button
                  type="button"
                  aria-label="Đóng tùy chỉnh điểm đo"
                  className="fixed inset-0 z-30 bg-ink/35 md:hidden"
                  onClick={() => setSettingsOpen(false)}
                />
                <NodeSettingsPanel
                  data={selectedData}
                  onClose={() => setSettingsOpen(false)}
                  onChange={updateSelectedDisplay}
                  onRefresh={refreshLive}
                />
              </>
            ) : null}
          </div>
        </section>
      </div>
    </DiagramActionsContext.Provider>
  );
}

// ---------------- Settings Panel ----------------

function NodeSettingsPanel({
  data,
  onClose,
  onChange,
  onRefresh,
}: {
  data: MeterNodeData;
  onClose: () => void;
  onChange: (patch: DiagramNodeDisplay & { iconImage?: string }) => void;
  onRefresh: () => void;
}) {
  const customParams = data.paramOptions?.length ? data.paramOptions : null;
  const currentKeys = customParams ? data.metricKeys : normalizeMetricKeys(data.metricKeys);
  const selectedKeys = new Set(currentKeys);
  // Đồng hồ không phải điện: chỉ liệt kê thông số đã khai báo cho đồng hồ; đồng hồ điện: danh sách thông số điện chuẩn.
  const groups = customParams
    ? [["Thông số khai báo của đồng hồ", customParams.map((item) => ({ key: item.key, name: item.label, unit: item.unit ?? "" }))] as const]
    : parameterGroups();

  const toggleKey = (key: string) => {
    const next = currentKeys.includes(key)
      ? currentKeys.filter((item) => item !== key)
      : [...currentKeys, key];
    const fallback = customParams ? resolveMetricKeys({ paramOptions: customParams }) : normalizeMetricKeys(null);
    onChange({ metricKeys: next.length ? next : [...fallback] });
  };

  return (
    <aside className="fixed inset-y-0 right-0 z-40 flex w-[min(320px,88vw)] shrink-0 flex-col border-l border-line bg-surface font-sans shadow-2xl md:relative md:z-0 md:w-[320px] md:shadow-lg">
      <div className="flex items-center justify-between border-b border-line px-4 py-3.5">
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wide text-ink">Tùy chỉnh điểm đo</h2>
          <p className="text-xs text-muted">Chọn thông số thực hiển thị trên sơ đồ</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-7 w-7 items-center justify-center rounded-lg text-muted transition-colors hover:bg-subtle hover:text-ink-2"
          aria-label="Đóng cài đặt"
        >
          ×
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 text-xs">
        <div className="flex items-center justify-between gap-2 rounded-xl border border-brand/15 bg-brand-soft/60 px-3 py-2">
          <div className="min-w-0">
            <p className="font-semibold text-brand">Số liệu realtime</p>
            <p className="truncate text-xs text-brand/80">
              {data.sampleAt ? `Cập nhật ${data.sampleAt}` : "Chưa có bản tin gateway"}
            </p>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="shrink-0 rounded-lg bg-surface px-2.5 py-1.5 text-xs font-semibold text-brand shadow-xs ring-1 ring-brand/30 hover:bg-brand-soft"
          >
            Làm mới
          </button>
        </div>

        <SettingsField label="TÊN HIỂN THỊ">
          <input
            value={data.title}
            onChange={(e) => onChange({ title: e.target.value })}
            className="w-full rounded-xl border border-line bg-canvas px-3 py-2 text-xs text-ink outline-none focus:border-brand focus:bg-surface focus:ring-1 focus:ring-brand"
          />
        </SettingsField>

        <SettingsField label="GIÁ TRỊ HIỂN THỊ TRÊN THẺ">
          <p className="mb-2 text-xs leading-relaxed text-muted">
            {customParams
              ? "Tick các thông số đã khai báo ở Hàm nhận dữ liệu của đồng hồ. Thẻ sơ đồ sẽ hiện giá trị gateway thực."
              : "Tick các thông số (dòng điện, điện áp, công suất…). Thẻ sơ đồ sẽ hiện giá trị gateway thực."}
          </p>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {currentKeys.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => toggleKey(key)}
                className="rounded-full bg-brand px-2 py-0.5 text-xs font-semibold text-white"
                title="Bỏ chọn"
              >
                {key} ×
              </button>
            ))}
          </div>
          <div className="max-h-[280px] space-y-3 overflow-y-auto rounded-xl border border-line bg-canvas/80 p-2">
            {groups.map(([group, params]) => (
              <div key={group}>
                <p className="mb-1 px-1 text-xs font-bold uppercase tracking-wider text-muted">
                  {group}
                </p>
                <ul className="space-y-0.5">
                  {params.map((param) => {
                    const active = selectedKeys.has(param.key);
                    return (
                      <li key={param.key}>
                        <label
                          className={`flex cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 transition-colors ${
                            active ? "bg-surface shadow-xs ring-1 ring-brand/30" : "hover:bg-surface/80"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={active}
                            onChange={() => toggleKey(param.key)}
                            className="mt-0.5 h-3.5 w-3.5 rounded border-line-strong text-brand focus:ring-brand"
                          />
                          <span className="min-w-0">
                            <span className="block font-medium text-ink-2">{param.name}</span>
                            <span className="block text-xs text-muted">
                              {param.key}
                              {param.unit ? ` · ${param.unit}` : ""}
                            </span>
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        </SettingsField>

        <SettingsField label="BIỂU TƯỢNG HỆ THỐNG">
          <div className="grid grid-cols-4 gap-2">
            {ICON_OPTIONS.map((option) => {
              const active = data.icon === option.id && !data.iconImage;
              return (
                <button
                  key={option.id}
                  type="button"
                  title={option.label}
                  onClick={() => onChange({ icon: option.id, iconImage: undefined })}
                  className={`flex flex-col items-center gap-1 rounded-xl border px-1.5 py-2 text-xs transition-colors ${
                    active
                      ? "border-brand bg-brand-soft/70 font-semibold text-brand"
                      : "border-line bg-canvas text-ink-2 hover:border-line-strong hover:bg-surface"
                  }`}
                >
                  <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-surface shadow-xs">
                    <NodeGlyph type={option.id} className="h-4 w-4" />
                  </span>
                  <span className="truncate">{option.label}</span>
                </button>
              );
            })}
          </div>
        </SettingsField>

        <SettingsField label="ẢNH MINH HỌA TÙY CHỈNH">
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-line bg-canvas px-4 py-5 text-center transition-colors hover:border-brand hover:bg-brand-soft/30">
            {data.iconImage ? (
              <img
                src={data.iconImage}
                alt="Biểu tượng tùy chỉnh"
                className="mb-2 h-14 w-14 rounded-xl object-cover shadow-xs"
              />
            ) : (
              <ImageIcon className="mb-2 h-6 w-6 text-muted" />
            )}
            <span className="text-xs font-medium text-ink-2">
              {data.iconImage ? "Chọn ảnh khác" : "Tải ảnh thiết bị lên"}
            </span>
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                onChange({ iconImage: URL.createObjectURL(file) });
              }}
            />
          </label>
          {data.iconImage ? (
            <button
              type="button"
              onClick={() => onChange({ iconImage: undefined })}
              className="mt-2 text-xs font-medium text-rose-500 hover:underline"
            >
              Xóa ảnh, dùng icon mặc định
            </button>
          ) : null}
        </SettingsField>
      </div>
    </aside>
  );
}

function SettingsField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-muted">
        {label}
      </span>
      {children}
    </label>
  );
}

// ---------------- Hoạ tiết & chú thích ----------------

/** Đường mạch điện cách điệu ở góc phải trên và góc trái dưới (chỉ trang trí, không bắt chuột). */
function CircuitDecor() {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden opacity-50 sm:opacity-100" aria-hidden>
      <svg
        className="absolute top-0 right-0 h-[260px] w-[300px] sm:h-[380px] sm:w-[440px]"
        viewBox="0 0 440 380"
        fill="none"
        stroke="var(--sld-circuit)"
        strokeOpacity=".45"
        strokeWidth="1.5"
      >
        <path d="M440 70H330l-26 26h-90" /><circle cx="210" cy="96" r="5" />
        <path d="M440 110H350l-20 20v50l-24 24h-70" /><circle cx="232" cy="204" r="5" />
        <path d="M440 150h-50l-14 14v110l22 22h42" /><circle cx="440" cy="296" r="4" fill="var(--sld-circuit)" />
        <path d="M440 190h-26v150" /><circle cx="414" cy="344" r="5" />
        <path d="M290 0v40l-30 30h-40" /><circle cx="216" cy="70" r="4" fill="var(--sld-circuit)" />
        <path d="M380 0v30l20 20h40" />
        <path d="M300 230v60l30 30h50" /><circle cx="300" cy="226" r="4" fill="var(--sld-circuit)" />
        <rect x="236" y="130" width="18" height="12" rx="2" />
        <rect x="260" y="130" width="18" height="12" rx="2" />
        <rect x="284" y="130" width="18" height="12" rx="2" />
        <g fill="var(--sld-circuit)" stroke="none" fillOpacity=".6">
          {[210, 220, 230].flatMap((y) => [340, 350, 360].map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="2" />))}
          <circle cx="350" cy="240" r="2" />
        </g>
        <circle cx="300" cy="190" r="22" strokeOpacity=".35" />
        <circle cx="300" cy="190" r="14" strokeOpacity=".6" />
        <circle cx="300" cy="190" r="6" fill="var(--sld-circuit)" fillOpacity=".5" stroke="none" />
        <rect x="352" y="260" width="64" height="56" rx="6" strokeOpacity=".35" />
        <path d="M366 300v-22M376 300v-30M386 300v-16M396 300v-26" strokeWidth="3" strokeOpacity=".55" />
        <path d="M250 380 440 210" strokeOpacity=".18" />
        <path d="M180 0l70 70" strokeOpacity=".18" />
      </svg>
      <svg
        className="absolute bottom-20 left-0 hidden h-[260px] w-[300px] sm:block"
        viewBox="0 0 300 260"
        fill="none"
        stroke="var(--sld-circuit)"
        strokeOpacity=".3"
        strokeWidth="1.5"
      >
        <path d="M0 60h90l30 30v70" />
        <path d="M0 120h50l20 20v80h80" />
        <path d="M0 200h30" />
        <path d="M190 40h-40l-20-20" />
        <circle cx="120" cy="160" r="4" fill="var(--sld-circuit)" />
        <circle cx="150" cy="220" r="4" fill="var(--sld-circuit)" />
        <circle cx="30" cy="200" r="4" fill="var(--sld-circuit)" />
        <circle cx="130" cy="20" r="4" fill="var(--sld-circuit)" />
        <path d="M220 150v40M232 140v50M244 160v30M256 130v60" strokeOpacity=".45" strokeWidth="4" />
      </svg>
    </div>
  );
}

/** Chú thích màu dây. */
function DiagramLegend() {
  return (
    <div className="flex items-center gap-4 rounded-xl border border-[var(--sld-panel-border)] bg-[var(--sld-panel)] px-3.5 py-2.5 text-[11.5px] text-[var(--sld-muted)] shadow-[0_8px_20px_-12px_rgba(0,0,0,0.5)] backdrop-blur-md">
      <span className="flex items-center gap-2">
        <span className="h-1 w-5 rounded-full bg-[var(--sld-amber)]" />
        Lưới / thanh cái
      </span>
      <span className="flex items-center gap-2">
        <span className="h-1 w-5 rounded-full bg-[var(--sld-green)]" />
        Đang đo (dòng chạy)
      </span>
      <span className="flex items-center gap-2">
        <span className="w-5 border-t-2 border-dashed border-[var(--sld-dead)]" />
        Chưa gắn / mất kết nối
      </span>
    </div>
  );
}

// ---------------- Canvas Controls ----------------

function CanvasControls({
  onFit,
  onZoomChange,
  onResetLayout,
  onFullscreen,
}: {
  onFit: () => void | Promise<void>;
  onZoomChange: () => void;
  onResetLayout: () => void;
  onFullscreen: () => void;
}) {
  const { zoomIn, zoomOut } = useReactFlow();

  return (
    <Panel position="bottom-right" className="m-2 flex flex-row gap-1.5 font-sans sm:m-4 sm:flex-col sm:gap-2">
      <ControlButton
        label="Phóng to (+)"
        onClick={async () => {
          await zoomIn({ duration: 160 });
          await waitForViewportPaint();
          onZoomChange();
        }}
      >
        +
      </ControlButton>
      <ControlButton
        label="Thu nhỏ (-)"
        onClick={async () => {
          await zoomOut({ duration: 160 });
          await waitForViewportPaint();
          onZoomChange();
        }}
      >
        −
      </ControlButton>
      <ControlButton label="Vừa khung hình" onClick={() => void onFit()}>
        <FitIcon className="h-4 w-4" />
      </ControlButton>
      <ControlButton label="Đặt lại vị trí mặc định" onClick={onResetLayout}>
        <ResetIcon className="h-4 w-4" />
      </ControlButton>
      {/* iPhone không hỗ trợ toàn màn hình cho một phần trang: ẩn trên điện thoại */}
      <ControlButton label="Toàn màn hình" onClick={onFullscreen} className="hidden sm:flex">
        <ExpandIcon className="h-4 w-4" />
      </ControlButton>
    </Panel>
  );
}

function ControlButton({
  children,
  label,
  onClick,
  className = "flex",
}: {
  children: React.ReactNode;
  label: string;
  onClick: () => void;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={`${className} h-9 w-9 items-center justify-center rounded-xl border border-[var(--sld-panel-border)] bg-[var(--sld-panel)] text-base text-[var(--sld-text)] shadow-[0_8px_20px_-12px_rgba(0,0,0,0.5)] backdrop-blur-md transition-colors hover:border-[var(--sld-amber)] hover:text-[var(--sld-amber-text)] focus-visible:outline-2 focus-visible:outline-[var(--sld-amber)]`}
    >
      {children}
    </button>
  );
}

/**
 * Màn hình nhỏ (điện thoại, máy tính bảng dọc): góc nhìn đã lưu (zoom / vị trí) lấy từ màn hình rộng nên áp vào
 * sẽ chỉ thấy một góc sơ đồ. Trên màn hình nhỏ luôn thu vừa khung và không ghi đè góc nhìn đã lưu.
 */
function isCompactScreen() {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches;
}

// ---------------- SVG Icons ----------------

function GearIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="3" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}

function FitIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 4H4v5M15 4h5v5M9 20H4v-5M20 15v5h-5" />
    </svg>
  );
}

function ResetIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

function ExpandIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 5h5v5M10 19H5v-5M19 9l-6 6M5 15l6-6" />
    </svg>
  );
}

function ImageIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect width="18" height="18" x="3" y="3" rx="2" ry="2" />
      <circle cx="9" cy="9" r="2" />
      <path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21" />
    </svg>
  );
}

function CloudIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" />
    </svg>
  );
}
