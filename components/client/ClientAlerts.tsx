"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Link from "next/link";
import { BTN_PRIMARY } from "@/components/ui/buttons";
import { BTN_WHITE, CARD, KPI_BAR, KPI_HUE, KPI_NUMBER } from "@/components/ui/surfaces";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { Pagination, usePagination } from "@/components/ui/Pagination";
import type { Project } from "@/lib/projects";
import {
  alertCategory,
  alertValueText,
  hydrateAlertEvents,
  isConnectivityEvent,
  loadAlertEvents,
  type AlertEvent,
} from "@/lib/alert-events";
import {
  normalizeAlertConfig,
  resolveConfiguredSeverity,
  type AlertConfig,
  ruleThresholdsForPoint,
} from "@/lib/alert-config";
import { hydrateClientMeters, loadClientMeters } from "@/lib/client-meters";
import { exportToExcel } from "@/lib/excel-export";
import { loadProjectGatewayLatest } from "@/lib/gateway-series";
import { METER_PARAMETERS, readMeterValue } from "@/lib/meter-parameters";
import { hydrateProjectSettings } from "@/lib/project-settings";
import { formatStoredVietnam, vietnamFromStored, vietnamNow } from "@/lib/vietnam-time";

export type AlertSeverity = "critical" | "warning" | "info";
export type AlertCategory =
  | "frequency"
  | "voltage"
  | "current"
  | "unbalance"
  | "harmonics"
  | "connectivity"
  | "power";

export type DeliveryChannelStatus = {
  channel: string;
  recipient: string;
  delivered: boolean;
  error?: string;
};

export interface AlertItem {
  id: string;
  code: string;
  rawOccurredAt: string;
  /** Tháng bắt đầu và tháng còn vượt gần nhất (cảnh báo kéo dài qua nhiều tháng). */
  monthKey: string;
  lastMonthKey: string;
  timestamp: string;
  pointCode: string;
  pointName: string;
  location: string;
  parameter: string;
  paramName: string;
  actualValue: string;
  thresholdValue: string;
  unit: string;
  severity: AlertSeverity;
  category: AlertCategory;
  message: string;
  deliveries: DeliveryChannelStatus[];
  /** Gateway báo hết vượt ngưỡng (dropout). */
  cleared?: boolean;
}


/** Trạng thái hiển thị của cảnh báo: chỉ "Bình thường" (đã trở lại, VD có kết nối lại) hoặc "Vượt ngưỡng". */
type AlertState = "normal" | "exceeded";

function alertState(item: Pick<AlertItem, "parameter" | "cleared">): AlertState {
  return item.parameter === "Kết nối trở lại" || item.cleared ? "normal" : "exceeded";
}

/** Dòng đang vượt ngưỡng chỉ phớt đỏ (nhiều dòng liền nhau, nền đậm nhìn bị chói); đã có nhãn và số màu đỏ. */
const ROW_BAD = "bg-bad-soft/20";

const FILTER_SELECT =
  "h-10 w-full rounded-control border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none hover:border-line-strong focus:border-brand sm:w-auto";

const ALERT_STATE_LABEL: Record<AlertState, string> = { normal: "Bình thường", exceeded: "Vượt ngưỡng" };

function AlertStateBadge({ item }: { item: Pick<AlertItem, "parameter" | "cleared"> }) {
  const state = alertState(item);
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
        state === "normal" ? "bg-ok-soft text-ok" : "bg-bad-soft text-bad"
      }`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {ALERT_STATE_LABEL[state]}
    </span>
  );
}

/** Nhãn trạng thái gửi qua từng kênh (Zalo, Telegram, Email). */
function DeliveryPills({ deliveries }: { deliveries: DeliveryChannelStatus[] }) {
  const pill = "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap";
  if (deliveries.length === 0) return <span className={`${pill} bg-subtle text-muted`}>Chưa cấu hình kênh gửi</span>;
  return deliveries.map((d, index) => (
    <span
      key={`${d.channel}-${d.recipient}-${index}`}
      title={`${d.channel}: ${d.recipient}${d.error ? ` – Lỗi: ${d.error}` : ""}`}
      className={`${pill} ${d.delivered ? "bg-ok-soft text-ok" : "bg-caution-soft text-caution"}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {d.channel}: {d.delivered ? "Đã gửi thành công" : "Gửi thất bại"}
    </span>
  ));
}

function AlertKpi({
  tone,
  label,
  value,
  unit,
  icon,
}: {
  tone: keyof typeof KPI_HUE;
  label: string;
  value: string;
  unit: string;
  icon: ReactNode;
}) {
  return (
    <div
      className={`flex min-w-0 items-center justify-between gap-3 kpi-tile ${KPI_HUE[tone]} p-3.5 sm:px-6 sm:py-5 ${CARD}`}
    >
      <div className="flex min-w-0 items-start gap-3 sm:gap-3.5">
        <span aria-hidden className={`mt-1 h-12 ${KPI_BAR}`} />
        <div className="min-w-0">
          <p className="text-[13px] leading-[18px] font-semibold text-ink sm:text-[15px]">{label}</p>
          <p className={`mt-1 text-2xl leading-8 sm:text-[38px] sm:leading-[44px] ${KPI_NUMBER}`}>
            {value} <span className="text-[13px] whitespace-nowrap sm:text-xl">{unit}</span>
          </p>
        </div>
      </div>
      <span aria-hidden className={"kpi-chip hidden h-12 w-12 shrink-0 items-center justify-center rounded-xl sm:flex"}>
        {icon}
      </span>
    </div>
  );
}

function extractMonthKey(rawAt: string): string {
  const vn = vietnamFromStored(rawAt);
  if (vn) return vn.monthKey;
  const match = rawAt.match(/^(\d{4}-\d{2})/);
  if (match) return match[1];
  return vietnamNow().monthKey;
}

function dbAlertToItem(event: AlertEvent, config: AlertConfig): AlertItem {
  const paramMeta = METER_PARAMETERS.find((p) => p.key === event.parameter);
  const parameterNames: Record<string, string> = {
    F_avg: "Tần số trung bình",
    U_unb: "Độ mất cân bằng điện áp",
    I_rms: "Dòng điện hiệu dụng",
    P_sum: "Công suất hữu công",
    "Mất kết nối": "Mất kết nối đồng hồ (Quá Timeout)",
    "Kết nối trở lại": "Đồng hồ có kết nối trở lại",
  };
  const category = alertCategory(event.parameter, event.category) as AlertCategory;
  const storedSeverity: AlertSeverity =
    event.severity === "critical" || event.severity === "info" ? event.severity : "warning";
  const unit = event.unit || paramMeta?.unit || "";

  // Tìm ngưỡng từ cấu hình người dùng nếu bản ghi chưa có thresholdValue
  const matchedRule = Object.values(config.rulesByGroup ?? {})
    .flat()
    .find((r) => r.parameterKey === event.parameter);
  const thresholdDisplay =
    event.thresholdValue != null
      ? String(event.thresholdValue)
      : matchedRule
        ? [
            matchedRule.minValue ? `Min ${matchedRule.minValue}` : "",
            matchedRule.maxValue ? `Max ${matchedRule.maxValue}` : "",
          ]
            .filter(Boolean)
            .join(" · ") || "--"
        : "--";

  return {
    id: event.id,
    code: event.parameter,
    rawOccurredAt: event.occurredAt,
    monthKey: extractMonthKey(event.occurredAt),
    lastMonthKey: extractMonthKey(event.lastAt ?? event.occurredAt),
    timestamp: formatStoredVietnam(event.occurredAt) ?? event.occurredAt,
    pointCode: event.pointCode ?? event.meterPointId ?? "--",
    pointName: event.pointName ?? "Điểm đo dự án",
    location: event.utility ?? "Điện",
    parameter: event.parameter,
    paramName: paramMeta?.name ?? parameterNames[event.parameter] ?? event.parameter,
    actualValue: isConnectivityEvent(event) ? alertValueText(event) : String(event.value),
    thresholdValue: thresholdDisplay,
    unit,
    severity: resolveConfiguredSeverity(category, storedSeverity, config, event.parameter),
    category,
    message:
      event.message ??
      `${paramMeta?.name ?? event.parameter}: giá trị đo ${event.value}${unit ? ` ${unit}` : ""}`,
    // Trạng thái gửi thật từ nhật ký gửi thông báo (không còn suy diễn từ cấu hình mẫu).
    deliveries: event.deliveries ?? [],
    cleared: event.cleared === true,
  };
}

export function ClientAlerts({ project }: { project: Project }) {
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [search, setSearch] = useState("");
  const [selectedMonth, setSelectedMonth] = useState<string>(() => vietnamNow().monthKey);
  const [monthAligned, setMonthAligned] = useState(false);
  const [selectedSeverity, setSelectedSeverity] = useState<string>("all");
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [selectedPoint, setSelectedPoint] = useState<string>("all");
  const [selectedDelivery, setSelectedDelivery] = useState<string>("all");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  // Nhật ký luôn tự cập nhật mỗi 8 giây.
  useEffect(() => {
    const timer = window.setInterval(() => {
      setReloadTick((v) => v + 1);
    }, 8000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([
      hydrateAlertEvents(project.id, { force: true }).catch(() => loadAlertEvents(project.id)),
      hydrateProjectSettings(project.id, { force: true }).catch(() => ({})),
      loadProjectGatewayLatest(project.id).catch(() => []),
      hydrateClientMeters(project.id).catch(() => loadClientMeters(project.id)),
    ])
      .then(([events, settings, latestList, meterList]) => {
        if (!active) return;
        const settingsRec = settings as Record<string, unknown>;
        const userConfig = normalizeAlertConfig(
          settingsRec.alertsConfig,
          settingsRec.alertConfig,
        );
        const source = events.length ? events : loadAlertEvents(project.id);
        const dbItems = source.map((event) => dbAlertToItem(event, userConfig));

        // Đối chiếu trực tiếp các quy tắc ngưỡng đã bật ở phần Cấu hình với mẫu đo mới nhất từ Gateway
        const liveItems: AlertItem[] = [];
        const allRules = Object.values(userConfig.rulesByGroup ?? {}).flat();
        for (const sample of latestList) {
          const meterPointId = sample.meterPointId;
          const meter = meterList.find((m) => m.id === meterPointId);
          for (const rule of allRules) {
            if (!rule.parameterKey) continue;
            // Ngưỡng riêng của điểm đo (hoặc ngưỡng mặc định); null = không áp cho điểm đo này.
            const limits = ruleThresholdsForPoint(rule, meterPointId);
            if (!limits) continue;
            const actual = readMeterValue(sample.values, rule.parameterKey);
            if (actual === null) continue;
            const minNum = limits.minValue.trim() !== "" ? Number(limits.minValue) : null;
            const maxNum = limits.maxValue.trim() !== "" ? Number(limits.maxValue) : null;
            const belowMin = minNum !== null && Number.isFinite(minNum) && actual < minNum;
            const aboveMax = maxNum !== null && Number.isFinite(maxNum) && actual > maxNum;
            if (!belowMin && !aboveMax) continue;

            const duplicate = dbItems.some(
              (item) =>
                item.parameter === rule.parameterKey &&
                (item.pointCode === (meter?.code ?? meterPointId) || item.pointName === meter?.name),
            );
            if (duplicate) continue;

            const paramMeta = METER_PARAMETERS.find((p) => p.key === rule.parameterKey);
            const cat = alertCategory(
              rule.parameterKey,
              rule.groupId === "imbalance"
                ? "unbalance"
                : rule.groupId === "harmonics"
                  ? "harmonics"
                  : undefined,
            ) as AlertCategory;
            const thresholdStr =
              belowMin && aboveMax
                ? `${minNum} – ${maxNum}`
                : belowMin
                  ? `< ${minNum}`
                  : `> ${maxNum}`;
            const unit = rule.unit || paramMeta?.unit || "";

            liveItems.push({
              id: `ALM-${meterPointId}-${rule.id}`,
              code: rule.parameterKey,
              rawOccurredAt: sample.at,
              monthKey: extractMonthKey(sample.at),
              lastMonthKey: extractMonthKey(sample.at),
              timestamp: formatStoredVietnam(sample.at) ?? sample.at,
              pointCode: meter?.code ?? meterPointId,
              pointName: meter?.name ?? "Điểm đo Gateway",
              location: meter?.utility ?? "Điện",
              parameter: rule.parameterKey,
              paramName: paramMeta?.name ?? rule.name,
              actualValue: String(actual),
              thresholdValue: thresholdStr,
              unit,
              severity: rule.severity,
              category: cat,
              message: `${rule.name}: giá trị đo ${actual}${unit ? ` ${unit}` : ""} vượt ngưỡng cài đặt (${thresholdStr}${unit ? ` ${unit}` : ""})`,
              // Cảnh báo tính tại trình duyệt chưa được lưu nên chưa có lần gửi nào.
              deliveries: [],
            });
          }
        }

        // Mới nhất lên đầu.
        const merged = [...liveItems, ...dbItems].sort((a, b) =>
          b.rawOccurredAt.replace("T", " ").localeCompare(a.rawOccurredAt.replace("T", " ")),
        );
        setAlerts(merged);
        if (!monthAligned && merged.length > 0) {
          const months = Array.from(new Set(merged.map((a) => a.lastMonthKey))).sort();
          const latestMonth = months[months.length - 1];
          if (latestMonth) setSelectedMonth(latestMonth);
          setMonthAligned(true);
        }
      })
      .catch(() => {
        // Giữ nguyên danh sách cảnh báo hiện có khi lỗi mạng tạm thời
      });
    return () => {
      active = false;
    };
  }, [project.id, reloadTick, monthAligned]);

  // Danh sách các tháng có dữ liệu + 6 tháng gần nhất
  const availableMonths = useMemo(() => {
    const now = vietnamNow();
    const set = new Set<string>();
    for (let offset = 0; offset < 6; offset += 1) {
      let y = now.year;
      let m = now.month - offset;
      while (m <= 0) {
        m += 12;
        y -= 1;
      }
      set.add(`${y}-${String(m).padStart(2, "0")}`);
    }
    for (const a of alerts) {
      if (a.monthKey) set.add(a.monthKey);
      if (a.lastMonthKey) set.add(a.lastMonthKey);
    }
    return Array.from(set).sort().reverse();
  }, [alerts]);

  // Điểm đo unique
  const points = useMemo(() => {
    const map = new Map<string, string>();
    alerts.forEach((a) => map.set(a.pointCode, a.pointName));
    return Array.from(map.entries()).map(([code, name]) => ({ code, name }));
  }, [alerts]);

  // Cảnh báo thuộc tháng đang chọn (dùng cho thống kê KPI trong tháng)
  const monthlyAlerts = useMemo(() => {
    if (selectedMonth === "all") return alerts;
    return alerts.filter((item) => item.monthKey <= selectedMonth && item.lastMonthKey >= selectedMonth);
  }, [alerts, selectedMonth]);

  // Thống kê số lượng cảnh báo trong tháng (vượt ngưỡng / bình thường) và trạng thái gửi
  const stats = useMemo(() => {
    const total = monthlyAlerts.length;
    const exceeded = monthlyAlerts.filter((a) => alertState(a) === "exceeded").length;
    const sentSuccess = monthlyAlerts.filter(
      (a) => a.deliveries.length > 0 && a.deliveries.every((d) => d.delivered),
    ).length;
    return { total, exceeded, normal: total - exceeded, sentSuccess };
  }, [monthlyAlerts]);

  // Bộ lọc chi tiết trên bảng
  const filteredAlerts = useMemo(() => {
    return monthlyAlerts.filter((item) => {
      if (selectedSeverity !== "all" && alertState(item) !== selectedSeverity) return false;
      if (selectedCategory !== "all" && item.category !== selectedCategory) return false;
      if (selectedPoint !== "all" && item.pointCode !== selectedPoint) return false;
      if (selectedDelivery === "sent") {
        if (item.deliveries.length === 0 || !item.deliveries.every((d) => d.delivered)) return false;
      } else if (selectedDelivery === "failed") {
        if (item.deliveries.length === 0 || item.deliveries.every((d) => d.delivered)) return false;
      } else if (selectedDelivery === "unconfigured") {
        if (item.deliveries.length > 0) return false;
      }
      if (search.trim()) {
        const q = search.toLowerCase();
        const match =
          item.id.toLowerCase().includes(q) ||
          item.pointName.toLowerCase().includes(q) ||
          item.pointCode.toLowerCase().includes(q) ||
          item.parameter.toLowerCase().includes(q) ||
          item.paramName.toLowerCase().includes(q) ||
          item.message.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [monthlyAlerts, selectedSeverity, selectedCategory, selectedPoint, selectedDelivery, search]);

  const activeFilterCount = [selectedSeverity, selectedCategory, selectedPoint, selectedDelivery].filter(
    (v) => v !== "all",
  ).length;

  const alertPaging = usePagination(filteredAlerts, "client-alerts", 20);
  const monthLabel =
    selectedMonth === "all"
      ? "Tất cả các tháng"
      : `Tháng ${selectedMonth.slice(5, 7)}/${selectedMonth.slice(0, 4)}`;

  // Xuất file Excel (.xlsx) nhật ký cảnh báo trong tháng
  const handleExportExcel = () => {
    exportToExcel({
      filename: `canh-bao-${project.id}-${selectedMonth}`,
      sheetName: `Cảnh báo ${monthLabel}`,
      title: `Nhật ký cảnh báo dự án ${project.name} — ${monthLabel}`,
      subtitle: `Tổng số: ${filteredAlerts.length} cảnh báo (Vượt ngưỡng: ${stats.exceeded}, Bình thường: ${stats.normal})`,
      columns: [
        { header: "Thời điểm xảy ra", width: 22 },
        { header: "Trạng thái", width: 16 },
        { header: "Mã điểm đo", width: 18 },
        { header: "Tên điểm đo", width: 24 },
        { header: "Thông số", width: 22 },
        { header: "Giá trị thực tế", width: 16 },
        { header: "Ngưỡng cài đặt", width: 18 },
        { header: "Đơn vị", width: 10 },
        { header: "Trạng thái gửi", width: 32 },
        { header: "Nội dung cảnh báo", width: 42 },
      ],
      rows: filteredAlerts.map((a) => {
        const deliverySummary =
          a.deliveries.length === 0
            ? "Chưa cấu hình kênh nhận"
            : a.deliveries
                .map((d) => `${d.channel}: ${d.delivered ? "Đã gửi thành công" : "Gửi thất bại"}`)
                .join(" | ");
        return [
          a.timestamp,
          ALERT_STATE_LABEL[alertState(a)],
          a.pointCode,
          a.pointName,
          `${a.parameter} (${a.paramName})`,
          a.actualValue,
          a.thresholdValue,
          a.unit,
          deliverySummary,
          a.message,
        ];
      }),
    });
  };

  return (
    <div className="min-h-full bg-canvas">
      <div className="mx-auto flex w-full max-w-[1920px] flex-col gap-4 px-3.5 py-4 sm:gap-5 sm:px-5 sm:py-5 lg:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="min-w-0">
            <h1 className="text-xl leading-7 font-semibold tracking-[-0.015em] text-ink sm:text-[26px] sm:leading-9">
              Nhật ký cảnh báo<span className="hidden sm:inline"> hệ thống</span>
            </h1>
            <p className="text-sm text-ink-2">{monthLabel}</p>
          </div>

          {/* Điện thoại: 2 nút chia đều một hàng, chữ ngắn */}
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center sm:gap-2.5 [&>*]:min-w-0">
            <Link href={`/du-an/${project.id}/cau-hinh?tab=alerts`} className={BTN_WHITE}>
              <GearIcon className="h-4 w-4 shrink-0 text-ink-2" />
              <span className="truncate sm:hidden">Cấu hình</span>
              <span className="hidden sm:inline">Cấu hình ngưỡng & kênh gửi</span>
            </Link>
            <button type="button" onClick={handleExportExcel} className={BTN_PRIMARY}>
              <DownloadIcon className="h-4 w-4 shrink-0" />
              <span className="truncate sm:hidden">Xuất Excel</span>
              <span className="hidden sm:inline">Xuất Excel (.xlsx)</span>
            </button>
          </div>
        </div>

        {/* Thống kê số lượng cảnh báo trong tháng & trạng thái gửi Zalo/Tele */}
        <div className="grid grid-cols-2 gap-2.5 sm:gap-4">
          <AlertKpi
            tone="info"
            label="Tổng cảnh báo"
            value={String(stats.total)}
            unit="lần"
            icon={<AlertBellIcon className="h-6 w-6" />}
          />
          <AlertKpi
            tone="violet"
            label="Đã gửi Zalo / Telegram"
            value={`${stats.sentSuccess}/${stats.total}`}
            unit="thành công"
            icon={<SendIcon className="h-6 w-6" />}
          />
        </div>

        <div className={`md:overflow-hidden ${CARD}`}>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 p-3 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5 sm:p-5">
            {/* Chọn Tháng */}
            <CustomSelect
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              aria-label="Chọn tháng"
              className={FILTER_SELECT}
            >
              <option value="all">Tất cả các tháng</option>
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  Tháng {m.slice(5, 7)}/{m.slice(0, 4)}
                </option>
              ))}
            </CustomSelect>

            {/* Điện thoại: nút mở / đóng các bộ lọc chi tiết */}
            <button
              type="button"
              onClick={() => setFiltersOpen((v) => !v)}
              aria-expanded={filtersOpen}
              className={`inline-flex h-10 items-center gap-1.5 rounded-control border px-3 text-[13px] font-medium transition-colors sm:hidden ${
                filtersOpen || activeFilterCount > 0
                  ? "border-brand bg-brand-soft text-brand"
                  : "border-line bg-surface text-ink-2"
              }`}
            >
              <FilterIcon className="h-3.5 w-3.5" />
              Bộ lọc{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
            </button>

            {/* Ô tìm kiếm (chữ 16px trên điện thoại để Safari iOS không tự phóng to) */}
            <div className="relative col-span-2 sm:min-w-[220px] sm:flex-1">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm điểm đo, thông số, nội dung..."
                aria-label="Tìm cảnh báo"
                className="h-10 w-full rounded-control border border-line bg-surface pr-8 pl-9 text-base text-ink transition-colors outline-none placeholder:text-muted focus:border-brand sm:text-[13px]"
              />
              <SearchIcon className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-muted hover:text-ink-2"
                >
                  ×
                </button>
              ) : null}
            </div>

            <div
              className={`${filtersOpen ? "grid" : "hidden"} col-span-2 grid-cols-2 gap-2 sm:contents [&>*]:min-w-0`}
            >
            {/* Lọc theo trạng thái (Vượt ngưỡng / Bình thường) */}
            <CustomSelect
              value={selectedSeverity}
              onChange={(e) => setSelectedSeverity(e.target.value)}
              className={FILTER_SELECT}
            >
              <option value="all">Tất cả trạng thái</option>
              <option value="exceeded">Vượt ngưỡng</option>
              <option value="normal">Bình thường</option>
            </CustomSelect>

            {/* Lọc theo Nhóm thông số */}
            <CustomSelect
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className={FILTER_SELECT}
            >
              <option value="all">Tất cả nhóm thông số</option>
              <option value="frequency">Tần số</option>
              <option value="voltage">Điện áp</option>
              <option value="current">Dòng điện</option>
              <option value="unbalance">Mất cân bằng pha</option>
              <option value="harmonics">Sóng hài</option>
              <option value="power">Công suất</option>
              <option value="connectivity">Kết nối Gateway</option>
            </CustomSelect>

            {/* Lọc theo Điểm đo */}
            <CustomSelect
              value={selectedPoint}
              onChange={(e) => setSelectedPoint(e.target.value)}
              className={FILTER_SELECT}
            >
              <option value="all">Tất cả điểm đo</option>
              {points.map((p) => (
                <option key={p.code} value={p.code}>
                  ({p.code}) {p.name}
                </option>
              ))}
            </CustomSelect>

            {/* Lọc theo Trạng thái gửi thông báo Zalo/Telegram */}
            <CustomSelect
              value={selectedDelivery}
              onChange={(e) => setSelectedDelivery(e.target.value)}
              className={FILTER_SELECT}
            >
              <option value="all">Tất cả trạng thái gửi</option>
              <option value="sent">Đã gửi Zalo / Telegram thành công</option>
              <option value="failed">Gửi thông báo thất bại</option>
              <option value="unconfigured">Chưa bật kênh gửi</option>
            </CustomSelect>
            </div>
          </div>

        {/* Danh sách thẻ dễ đọc trên Mobile (< md) */}
        <div className="divide-y divide-line border-t border-line md:hidden">
          {filteredAlerts.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
              <CheckCircleIcon className="mb-2 h-9 w-9 text-ok-bar" />
              <p className="text-sm font-semibold text-ink-2">
                Không có cảnh báo nào phát sinh trong {monthLabel.toLowerCase()}
              </p>
              <p className="mt-1 text-xs text-muted">
                Các thông số đo của dự án đều nằm trong ngưỡng cài đặt
              </p>
            </div>
          ) : (
            alertPaging.rows.map((item) => (
              <article
                key={item.id}
                title={item.message}
                className={`space-y-2 p-3.5 ${alertState(item) === "exceeded" ? ROW_BAD : ""}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="tabular-nums text-[13px] font-medium text-ink">
                    {item.timestamp}
                  </span>
                  <AlertStateBadge item={item} />
                </div>

                <div className="flex items-baseline justify-between gap-2 ">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-ink">
                      {item.pointName}{" "}
                      <span className="font-mono text-xs text-brand">
                        ({item.pointCode})
                      </span>
                    </p>
                    <p className="mt-0.5 text-xs text-muted">
                      <span className="font-medium text-ink-2">
                        {item.parameter}
                      </span>{" "}
                      {item.paramName}
                    </p>
                  </div>
                  <div className="max-w-[52%] shrink-0 text-right tabular-nums">
                    <span
                      className={`text-sm font-semibold ${alertState(item) === "exceeded" ? "text-bad" : "text-ok"}`}
                    >
                      {item.actualValue}
                    </span>
                    {" "}
                    <span className="text-xs whitespace-nowrap text-muted">/ {item.thresholdValue} {item.unit}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <DeliveryPills deliveries={item.deliveries} />
                </div>
              </article>
            ))
          )}
        </div>

        {/* Bảng đầy đủ trên Desktop / Tablet (≥ md) */}
        <div className="hidden md:block">
          <div className="overflow-x-auto">
            {/* Độ rộng cột theo lượng chữ: cột ngắn vừa đủ, Điểm đo / Thông số / Giá trị chia phần còn lại.
                Không có cột Nội dung cảnh báo: nội dung đã có ở các cột này (rê chuột vào dòng để xem nguyên văn). */}
            <table className="w-full min-w-[960px] table-fixed text-left text-sm">
              <colgroup>
                <col className="w-[186px]" />
                <col className="w-[146px]" />
                <col className="w-[20%]" />
                <col className="w-[24%]" />
                <col className="w-[24%]" />
                <col className="w-[210px]" />
              </colgroup>
              <thead>
                <tr className="border-y border-line bg-table-head text-xs font-semibold tracking-wide text-table-head-ink uppercase">
                  <th className="py-3.5 pr-3 pl-5">Thời điểm phát sinh</th>
                  <th className="px-3 py-3.5">Trạng thái</th>
                  <th className="px-3 py-3.5">Điểm đo</th>
                  <th className="px-3 py-3.5">Thông số vượt ngưỡng</th>
                  <th className="px-3 py-3.5">Giá trị đo / Ngưỡng</th>
                  <th className="px-4 py-3.5">Trạng thái gửi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {filteredAlerts.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-16 text-center text-muted">
                      <div className="flex flex-col items-center justify-center">
                        <CheckCircleIcon className="mb-2 h-10 w-10 text-ok-bar" />
                        <p className="text-sm font-semibold text-ink-2">
                          Không có cảnh báo nào phát sinh trong {monthLabel.toLowerCase()}
                        </p>
                        <p className="mt-1 text-xs text-muted">
                          Các thông số đo của dự án đều nằm trong ngưỡng cài đặt
                        </p>
                      </div>
                    </td>
                  </tr>
                ) : (
                  alertPaging.rows.map((item) => (
                    <tr key={item.id} title={item.message} className={`transition-colors ${
                        alertState(item) === "exceeded" ? `${ROW_BAD} hover:bg-bad-soft/40` : "hover:bg-canvas/80"
                      }`}>
                      {/* Thời điểm phát sinh */}
                      <td className="py-3.5 pr-3 pl-5 whitespace-nowrap text-ink tabular-nums">
                        {item.timestamp}
                      </td>

                      {/* Trạng thái: Vượt ngưỡng / Bình thường */}
                      <td className="px-3 py-3.5 whitespace-nowrap">
                        <AlertStateBadge item={item} />
                      </td>

                      {/* Điểm đo */}
                      <td className="px-3 py-3.5">
                        <p className="font-medium text-ink">{item.pointName}</p>
                        <div className="flex items-center gap-1 text-xs text-muted">
                          <span className="font-mono font-medium text-brand">
                            {item.pointCode}
                          </span>
                          <span>• {item.location}</span>
                        </div>
                      </td>

                      {/* Thông số vượt ngưỡng */}
                      <td className="px-3 py-3.5">
                        <span className="text-ink">
                          {item.parameter}
                        </span>
                        <span className="mt-0.5 block text-xs text-muted">
                          {item.paramName}
                        </span>
                      </td>

                      {/* Giá trị thực tế / Ngưỡng */}
                      <td className="px-3 py-3.5">
                        <div className="flex flex-wrap items-baseline gap-x-1 tabular-nums">
                          <span
                            className={`text-sm font-semibold ${alertState(item) === "exceeded" ? "text-bad" : "text-ok"}`}
                          >
                            {item.actualValue}
                          </span>
                          <span className="whitespace-nowrap text-ink-2">
                            / {item.thresholdValue} {item.unit}
                            </span>
                        </div>
                      </td>

                      {/* Trạng thái gửi thông báo qua Zalo / Telegram / Email */}
                      <td className="px-4 py-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <DeliveryPills deliveries={item.deliveries} />
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
        {filteredAlerts.length > 0 ? (
          <Pagination
            page={alertPaging.page}
            total={alertPaging.total}
            size={alertPaging.size}
            onPage={alertPaging.setPage}
            onSize={alertPaging.setSize}
            unit="cảnh báo"
            className="border-t border-line px-4 py-3.5 sm:px-5"
          />
        ) : null}
        </div>
      </div>
    </div>
  );
}

// Icons
function SendIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 5.5 20.5 12 4 18.5l2.4-6.5L4 5.5Z" />
      <path d="M6.4 12h6.6" />
    </svg>
  );
}

function AlertBellIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      <path d="M4 2C2.8 3.7 2 5.7 2 8" strokeWidth="1.5" />
      <path d="M22 8c0-2.3-.8-4.3-2-6" strokeWidth="1.5" />
    </svg>
  );
}

function SearchIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="11" cy="11" r="8" />
      <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
  );
}

function FilterIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 5h18M6 12h12M10 19h4" />
    </svg>
  );
}

function DownloadIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </svg>
  );
}

function GearIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
    </svg>
  );
}

function CheckCircleIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" />
      <polyline points="22 4 12 14.01 9 11.01" />
    </svg>
  );
}
