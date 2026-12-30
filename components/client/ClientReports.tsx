"use client";

import { ActionMenu } from "@/components/ui/ActionMenu";
import { useParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_TIME_FILTER,
  TimeFilterBar,
  getTimeFilterLabel,
  getTimeFilterPeriods,
  periodIndexForInstant,
  timeFilterBounds,
  timeFilterSpan,
  type TimeFilterValue,
} from "@/components/client/TimeFilterBar";
import { BTN_PRIMARY } from "@/components/ui/buttons";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { BTN_WHITE, CARD, pillTab } from "@/components/ui/surfaces";
import { normalizeAlertConfig, resolveConfiguredSeverity } from "@/lib/alert-config";
import {
  alertCategory,
  alertDeliveryText,
  alertValueText,
  hydrateAlertEvents,
  isConnectivityEvent,
  type AlertEvent,
} from "@/lib/alert-events";
import { countedMeters, hydrateClientMeters, type ClientMeter } from "@/lib/client-meters";
import { useAuth } from "@/components/auth/useAuth";
import { ReportDesigner } from "@/components/report-designer/ReportDesigner";
import { ReportPaper } from "@/components/report-designer/ReportPaper";
import { canEditCustomerConfig } from "@/lib/customer-accounts";
import { exportToExcel, type ExcelCellValue } from "@/lib/excel-export";
import { hasPermission } from "@/lib/permissions";
import type { ReportDesign } from "@/lib/report-design";
import {
  chartBarsHtml,
  chartLayout,
  escapeHtml,
  printReportHtml,
  renderReportHtml,
  resolveTableColumns,
  type ReportRenderData,
} from "@/lib/report-render";
import { exportTimeTokens, headerFooterTokens } from "@/lib/report-sample";
import { formatAppNumber, keepNumbers } from "@/lib/number-format";
import {
  DEFAULT_HEADER_FOOTER,
  BAND_FIELD_PREFIX,
  PARAM_FIELD_PREFIX,
  REPORTS,
  consumptionUnitWith,
  defaultSelectedFieldsByReport,
  isElectricMeterType,
  isReportFieldAllowed,
  copyTemplateIntoConfig,
  isReportConfigured,
  readReportConfig,
  reportFieldsFor,
  reportTitle,
  reportsForMeterType,
  type ReportConfig,
  type ReportFieldDef,
  type ReportHeaderFooterConfig,
  type ReportTemplate,
  type ReportTypeId,
} from "@/lib/report-config";
import { loadReportTemplates } from "@/lib/report-templates";
import {
  loadProjectGatewayEnergySlots,
  loadProjectGatewayLatest,
  loadProjectGatewaySamples,
  type GatewayEnergySlot,
  type GatewayMeterSwap,
  type ProjectGatewaySample,
} from "@/lib/gateway-series";
import {
  computeMeterSourceTons,
  hydrateGhgSources,
  manualSourceInRange,
  scopeLabel,
  type GhgEmissionSource,
} from "@/lib/ghg-sources";
import {
  resolveTouPrices,
  voltageLevelById,
  type SavedElectricityCostConfig,
  type VoltageLevelId,
  bandForGap,
  inferSlotMs,
} from "@/lib/industrial-electricity";
import { clipEnergySlots, walkEnergySlots } from "@/lib/energy-slots";
import { CHART_ORANGE } from "@/lib/chart-colors";
import { DEFAULT_SLOT_GROUPS, UNKNOWN_BAND_META, type BandMeta } from "@/lib/price-tiers";
import { createElectricPricer, electricBandMeta, electricTieredBetween, monthStartOf } from "@/lib/tariff-engine";
import { METER_PARAMETERS, readMeterValue, registerToKwh } from "@/lib/meter-parameters";
import { hydrateProjectSettings, saveProjectSettings } from "@/lib/project-settings";
import { hydrateProjects, loadProjects } from "@/lib/projects";
import { formatStoredVietnam, vietnamFromStored, vietnamNow } from "@/lib/vietnam-time";
import { hydrateDevices, loadDevices, type CatalogDevice } from "@/lib/devices";
import { configuredParamsForType, loadParamSources, type ParamSources } from "@/lib/utility-params";
import { buildUtilityReport, computeUtilityCalcs, indexKeyOf } from "@/components/client/utilityReport";
import {
  BASELINE_LABEL,
  alertInPeriod,
  baselinePeriod,
  changePercent,
  chartPeriods,
  electricBaseline,
  indexBaseline,
  missingBaselineText,
  periodDays,
  periodText,
  storedAt,
  trendText,
  trimChartBars,
  type BaselineAmount,
  type ComparisonBaseline,
} from "@/components/client/reportPeriod";

type YesNo = "Có" | "Không";
type Format = ".pdf" | ".xlsx";

/** Lựa chọn "không dùng mẫu thư viện": theo cấu hình báo cáo riêng của dự án. */
const PROJECT_TEMPLATE_LABEL = "Theo cấu hình dự án";

/**
 * Cấu hình hiển thị khi áp một mẫu thư viện lên cấu hình báo cáo của dự án (tpl = null: theo dự án).
 * Giới hạn của quản trị viên vẫn giữ: chỉ loại báo cáo được bật và trường dữ liệu được phép của dự án.
 */
function buildTemplateState(base: ReportConfig, tpl: ReportTemplate | null, currentReportId: ReportTypeId) {
  let config: ReportConfig;
  if (!tpl) {
    config = { ...base, templateId: undefined };
  } else {
    const enabled = tpl.enabledReports.filter((rid) => base.enabledReports.includes(rid));
    const fields = { ...base.fieldsByReport };
    for (const rid of REPORTS.map((item) => item.id)) {
      const allowed = base.allowedFields[rid];
      // Khách đã tự lưu lựa chọn trường cho loại báo cáo này: giữ lựa chọn đó, mẫu không ghi đè.
      if (base.customFields?.includes(rid) && base.fieldsByReport[rid]?.length) continue;
      const picked = (tpl.fieldsByReport[rid] ?? []).filter(
        (key) => allowed.includes(key) || key.startsWith(PARAM_FIELD_PREFIX),
      );
      fields[rid] = picked.length ? picked : allowed;
    }
    config = {
      ...base,
      enabledReports: enabled.length ? enabled : base.enabledReports,
      fieldsByReport: fields,
      titles: { ...tpl.titles },
      layout: { ...tpl.layout },
      designs: { ...tpl.designs },
      templateId: tpl.id,
    };
  }
  const openId = config.enabledReports.includes(currentReportId) ? currentReportId : config.enabledReports[0];
  const openReport = REPORTS.find((item) => item.id === openId) ?? REPORTS[0];
  const headerFooter = { ...(tpl ? tpl.headerFooter : base.headerFooter), formCode: openReport.formCode };
  return { config, openReport, headerFooter };
}


/**
 * Ghi chú thay đồng hồ cho báo cáo: thời điểm, chỉ số chốt đồng hồ cũ → chỉ số ban đầu đồng hồ mới.
 * VD "14/11/2026 03:15: SN 123 chốt 10 500 → SN 456 bắt đầu 0".
 */
function swapNote(swaps: GatewayMeterSwap[]) {
  return swaps
    .map((swap) => {
      const when = formatStoredVietnam(swap.at.replace(" ", "T"))?.slice(0, 16) ?? swap.at;
      const oldPart = `${swap.oldSerial !== swap.newSerial ? `SN ${swap.oldSerial} ` : ""}chốt ${
        swap.finalIndex == null ? "—" : formatNum(swap.finalIndex, 3)
      }`;
      const newPart = `${swap.oldSerial !== swap.newSerial ? `SN ${swap.newSerial} ` : ""}bắt đầu ${
        swap.initialIndex == null ? "—" : formatNum(swap.initialIndex, 3)
      }`;
      return `${when}: ${oldPart} → ${newPart}${swap.auto ? " (tự phát hiện, chưa có biên bản)" : ""}`;
    })
    .join("; ");
}

/** Ngày liền trước (YYYY-MM-DD). */
function previousDay(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
}

type BandSum = Record<string, { kwh: number; vnd: number }>;

function addBand(target: BandSum, band: string, kwh: number, vnd: number) {
  const item = target[band] ?? (target[band] = { kwh: 0, vnd: 0 });
  item.kwh += kwh;
  item.vnd += vnd;
}

/** Cột theo nhóm khung giờ / bậc: `band:<id>:kwh`, `band:<id>:vnd`. */
const bandFieldKey = (id: string, kind: "kwh" | "vnd") => `${BAND_FIELD_PREFIX}${id}:${kind}`;
const bandMarker = (kind: "kwh" | "vnd") => `${BAND_FIELD_PREFIX}*:${kind}`;
/** Biểu giá 3 khung giờ chuẩn: các cột con của báo cáo tổng hợp. */
const TOU_BAND_METAS: BandMeta[] = [
  { id: "normal", label: "Giờ bình thường", color: "#27ae60" },
  { id: "off", label: "Giờ thấp điểm", color: "#7ec8e3" },
  { id: "peak", label: "Giờ cao điểm", color: CHART_ORANGE },
  { ...UNKNOWN_BAND_META, label: "Không xác định khung giờ" },
];
/** Trường hiển thị ở ô chọn: trường chuẩn, hoặc cột con theo khung giờ / nhóm / bậc (parent = trường gốc). */
type ReportFieldOption = ReportFieldDef & { parent?: string; kind?: "kwh" | "vnd"; isUnknown?: boolean };

function bandCells(bands: BandSum, metas: BandMeta[]) {
  const cells: Record<string, { display: string; raw: ExcelCellValue }> = {};
  for (const meta of metas) {
    const item = bands[meta.id] ?? { kwh: 0, vnd: 0 };
    cells[bandFieldKey(meta.id, "kwh")] = { display: formatNum(item.kwh, 3), raw: Number(item.kwh.toFixed(3)) };
    cells[bandFieldKey(meta.id, "vnd")] = { display: `${formatVnd(item.vnd)} VNĐ`, raw: Math.round(item.vnd) };
  }
  return cells;
}

function formatNum(value: number, digits = 2) {
  if (!Number.isFinite(value)) return "0";
  return formatAppNumber(value, {
    minDecimals: digits,
    maxDecimals: digits,
  });
}

function formatVnd(value: number) {
  if (!Number.isFinite(value)) return "0";
  return formatAppNumber(Math.round(value), { maxDecimals: 0 });
}


/** Cụm nút nhỏ "Chọn tất cả / Mặc định" (cùng kiểu cụm "Chọn tất cả / Bỏ chọn" ở trang Biểu đồ, Chi phí). */
const SEG_GROUP =
  "inline-flex shrink-0 items-center gap-2.5 text-[13px] font-medium whitespace-nowrap";
const SEG_BTN =
  "rounded px-0.5 text-brand transition-colors hover:underline focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40";

const CHECK_LIST = "-mx-2 grid max-h-[340px] overflow-y-auto sm:max-xl:grid-cols-2";
const CHECK_ROW =
  "flex min-w-0 cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-sm text-ink transition-colors hover:bg-subtle";
/** Nút phụ đang bật (Xem trước, Đầu trang & chân trang). */
const BTN_ON = "border-brand/40! bg-ok-soft! text-brand!";

export function ClientReports({
  initialId = "overview",
}: {
  initialId?: ReportTypeId;
}) {
  const params = useParams<{ id: string }>();
  const projectId = params?.id ?? "default";

  const [projectName, setProjectName] = useState<string>("Dự án EMS");
  // Mẫu trong Thư viện báo cáo (Cấu hình → Thư viện báo cáo); "" = theo cấu hình riêng của dự án.
  const [libraryTemplates, setLibraryTemplates] = useState<ReportTemplate[]>([]);
  const [templateId, setTemplateId] = useState("");
  /** Cấu hình báo cáo của dự án như đã lưu (trước khi áp mẫu) — để quay lại và để lưu không ghi đè phần quản trị. */
  const [baseConfig, setBaseConfig] = useState<ReportConfig | null>(null);
  /** Quản trị viên đã chọn mẫu / cấu hình báo cáo cho dự án chưa (null = đang tải). */
  const [reportConfigured, setReportConfigured] = useState<boolean | null>(null);
  const { session } = useAuth();
  /** Thiết kế mẫu riêng của dự án: khách có quyền chỉnh sửa, hoặc tài khoản quản trị có quyền sửa dự án. */
  const canDesign =
    session?.portal === "admin" ? hasPermission(session, "projects.update") : Boolean(session) && canEditCustomerConfig(session, projectId);
  const [designing, setDesigning] = useState(false);
  const [projectMeterTypes, setProjectMeterTypes] = useState<string[]>([]);
  const [reportIdState, setReportId] = useState<ReportTypeId>(
    REPORTS.some((r) => r.id === initialId) ? initialId : "overview",
  );
  /** Loại điểm đo của báo cáo (Điện / Nước / …): quyết định điểm đo, loại báo cáo và trường dữ liệu. */
  const [reportUtility, setReportUtility] = useState("Điện");
  const electricReport = isElectricMeterType(reportUtility);

  // Cấu hình báo cáo của dự án (Quản lý dự án → Cấu hình báo cáo): loại báo cáo được dùng, tiêu đề, bố cục mặc định.
  const [reportConfig, setReportConfig] = useState<ReportConfig>(() => readReportConfig(null));
  // Chi phí 3 giá / khí nhà kính chỉ có ở Điện: loại khác chỉ hiện các báo cáo dùng được.
  const visibleReports = useMemo(
    () =>
      REPORTS.filter(
        (item) => reportConfig.enabledReports.includes(item.id) && reportsForMeterType(reportUtility).includes(item.id),
      ),
    [reportConfig, reportUtility],
  );
  const reportId: ReportTypeId = visibleReports.some((item) => item.id === reportIdState)
    ? reportIdState
    : visibleReports[0]?.id ?? reportIdState;
  const report = REPORTS.find((item) => item.id === reportId) ?? REPORTS[0];
  const [titleState, setTitle] = useState<string>(report.title);
  const title = reportId === reportIdState ? titleState : reportTitle(reportConfig, reportId);
  const [chart, setChart] = useState<YesNo>("Có");
  const [summary, setSummary] = useState<YesNo>("Có");
  const [detail, setDetail] = useState<YesNo>("Có");
  const [format, setFormat] = useState<Format>(".pdf");
  const [timeFilter, setTimeFilter] = useState<TimeFilterValue>(DEFAULT_TIME_FILTER);
  const [comparisonBaseline, setComparisonBaseline] = useState<ComparisonBaseline>("prev_period");

  const [meters, setMeters] = useState<ClientMeter[]>([]);
  const [selectedMeterIds, setSelectedMeterIds] = useState<string[]>([]);

  const [fieldsByReport, setFieldsByReport] = useState<Record<ReportTypeId, string[]>>(
    defaultSelectedFieldsByReport,
  );
  const [headerFooter, setHeaderFooter] = useState<ReportHeaderFooterConfig>(DEFAULT_HEADER_FOOTER);
  const [showHeaderFooterEditor, setShowHeaderFooterEditor] = useState(false);
  const [showPreview, setShowPreview] = useState(true);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [saveNotice, setSaveNotice] = useState("");
  const [savingFields, setSavingFields] = useState(false);
  const [fieldsNotice, setFieldsNotice] = useState<{ ok: boolean; text: string } | null>(null);

  // Dữ liệu thực của dự án
  const [slots, setSlots] = useState<GatewayEnergySlot[]>([]);
  /** Bậc thang: dữ liệu từ đầu tháng tới trước kỳ báo cáo (chỉ để đếm sản lượng đã dùng trong tháng). */
  const [leadSlots, setLeadSlots] = useState<GatewayEnergySlot[]>([]);
  const [meterSwaps, setMeterSwaps] = useState<GatewayMeterSwap[]>([]);
  /** Lúc tải số liệu của kỳ báo cáo: kỳ đang chạy chỉ so với phần tương ứng của kỳ đối chiếu tới lúc này. */
  const [loadedAt, setLoadedAt] = useState(() => Date.now());
  const [latestSamples, setLatestSamples] = useState<ProjectGatewaySample[]>([]);
  const [ghgSources, setGhgSources] = useState<GhgEmissionSource[]>([]);
  const [alertEvents, setAlertEvents] = useState<AlertEvent[]>([]);
  const [voltageLevel, setVoltageLevel] = useState<VoltageLevelId>("kv-under-6");
  /** Cấu hình chi phí điện của dự án (khung giờ tự đặt, mốc áp dụng, giá "Không xác định"): tra giá như trang Chi phí. */
  const [electricCost, setElectricCost] = useState<SavedElectricityCostConfig | undefined>(undefined);
  const [userAlertSettings, setUserAlertSettings] = useState<unknown>(null);
  const [devices, setDevices] = useState<CatalogDevice[]>(loadDevices);
  /** Mẫu cảnh báo / chi phí trong thư viện: gom thêm thông số đã cấu hình ở đó (VD Vm3). */
  const [paramSources, setParamSources] = useState<ParamSources>({ alerts: [], costs: [] });

  useEffect(() => {
    void loadParamSources().then(setParamSources);
  }, []);
  /** Mẫu gateway trong kỳ (chỉ tải cho loại điểm đo không phải điện). */
  const [utilitySamples, setUtilitySamples] = useState<ProjectGatewaySample[]>([]);

  useEffect(() => {
    const reloadDevices = () => void hydrateDevices().then(setDevices);
    reloadDevices();
    window.addEventListener("ems-devices-changed", reloadDevices);
    return () => window.removeEventListener("ems-devices-changed", reloadDevices);
  }, []);

  const monthAligned = useRef(false);
  const filterTouched = useRef(false);

  useEffect(() => {
    monthAligned.current = false;
    filterTouched.current = false;
  }, [projectId]);

  // Tải cấu hình dự án, điểm đo, GHG, cảnh báo và mẫu báo cáo đã lưu
  useEffect(() => {
    let active = true;
    const foundProject = loadProjects().find((p) => p.id === projectId);
    if (foundProject) setProjectName(foundProject.name);

    void Promise.all([
      hydrateProjects().catch(() => loadProjects()),
      hydrateClientMeters(projectId).catch(() => []),
      hydrateGhgSources(projectId).catch(() => []),
      hydrateAlertEvents(projectId).catch(() => []),
      hydrateProjectSettings(projectId, { force: true }).catch(() => ({})),
      loadProjectGatewayLatest(projectId).catch(() => []),
      loadReportTemplates().catch(() => [] as ReportTemplate[]),
    ]).then(([projects, meterRows, ghgList, alertsList, settings, latestList, templateList]) => {
      if (!active) return;
      const proj = projects.find((p) => p.id === projectId);
      if (proj) setProjectName(proj.name);

      setMeters(meterRows);
      const meterTypes = Array.from(
        new Set([...(proj?.meterTypes ?? []), ...meterRows.map((m) => m.utility)].filter(Boolean) as string[]),
      );
      setProjectMeterTypes(meterTypes);
      setSelectedMeterIds((current) => {
        const valid = current.filter((id) => meterRows.some((m) => m.id === id));
        if (valid.length > 0) return valid;
        return meterRows.map((m) => m.id);
      });
      setGhgSources(ghgList);
      setAlertEvents(alertsList);
      setLatestSamples(latestList);

      const settingsObj = settings as Record<string, unknown>;
      setUserAlertSettings(settingsObj.alertsConfig);

      const savedCost = settingsObj.costConfig as SavedElectricityCostConfig | undefined;
      setVoltageLevel(resolveTouPrices(savedCost?.electricity?.voltageLevel, savedCost?.electricity?.prices).levelId);
      setElectricCost(savedCost);

      const base = readReportConfig(settingsObj);
      setBaseConfig(base);
      setLibraryTemplates(templateList);
      // Dự án đã lưu mẫu thư viện → mở lại trang tự áp mẫu đó. Loại báo cáo mở ban đầu không được bật
      // cho dự án thì chuyển sang loại đầu tiên được bật.
      const savedTemplate = templateList.find((item) => item.id === base.templateId) ?? null;
      setReportConfigured(isReportConfigured(settingsObj) || Boolean(savedTemplate));
      setReportUtility(
        savedTemplate && meterTypes.includes(savedTemplate.meterType)
          ? savedTemplate.meterType
          : meterTypes.find((type) => isElectricMeterType(type)) ?? meterTypes[0] ?? "Điện",
      );
      const startId = REPORTS.some((r) => r.id === initialId) ? initialId : "overview";
      const state = buildTemplateState(base, savedTemplate, startId);
      const config = state.config;
      setTemplateId(savedTemplate?.id ?? "");
      setReportConfig(config);
      setFieldsByReport(config.fieldsByReport);
      setChart(config.layout.chart ? "Có" : "Không");
      setSummary(config.layout.summary ? "Có" : "Không");
      setDetail(config.layout.detail ? "Có" : "Không");
      setFormat(config.layout.format);
      setReportId(state.openReport.id);
      setTitle(reportTitle(config, state.openReport.id));
      setHeaderFooter(state.headerFooter);
    });

    return () => {
      active = false;
    };
  }, [projectId, initialId]);

  const { leadFrom, leadTo } = useMemo(() => {
    const span = timeFilterSpan(timeFilter);
    const from = monthStartOf(span.from);
    const tiered = electricTieredBetween(electricCost, span.from, span.to);
    return { leadFrom: from, leadTo: tiered && span.from > from ? previousDay(span.from) : "" };
  }, [timeFilter, electricCost]);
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

  const bounds = useMemo(() => timeFilterBounds(timeFilter), [timeFilter]);
  /**
   * Dữ liệu tải về theo cả ngày. Khoảng tùy chọn có chọn giờ thì chỉ giữ các khung trong giờ đó, để số tổng khớp
   * với trang Chi phí; `earlier` = các khung cùng ngày nhưng trước giờ bắt đầu (bậc thang cần để đếm).
   */
  const { periodSlots, earlierSlots } = useMemo(() => {
    const [from, until] = [storedAt(bounds.fromMs), storedAt(bounds.untilMs)];
    // Nửa đêm giờ Việt Nam = 17:00 giờ lưu: kỳ trọn ngày thì không phải cắt.
    if (from.endsWith("T17:00:00") && until.endsWith("T17:00:00")) return { periodSlots: slots, earlierSlots: [] };
    const parts = [...new Set(slots.map((slot) => slot.meterPointId))].map((id) =>
      clipEnergySlots(slots.filter((slot) => slot.meterPointId === id), from, until),
    );
    return {
      periodSlots: parts.flatMap((part) => part.inside),
      earlierSlots: parts.flatMap((part) => part.before),
    };
  }, [slots, bounds]);

  // Tải dữ liệu điện năng theo kỳ thời gian đã chọn
  useEffect(() => {
    let active = true;
    const span = timeFilterSpan(timeFilter);
    void loadProjectGatewayEnergySlots(projectId, span.from, span.to).then((summary) => {
      if (!active) return;
      setSlots(summary.slots);
      setLoadedAt(Date.now());
      setMeterSwaps(summary.swaps ?? []);
      if (filterTouched.current) return;
      const days = [...new Set(summary.slots.map((s) => s.day))].sort();
      if (days.length > 0) {
        if (monthAligned.current) return;
        monthAligned.current = true;
        const first = days[0];
        const last = days[days.length - 1];
        setTimeFilter((current) => ({
          ...current,
          mode: "custom_date",
          customDateMode: "range",
          startDate: `${first}T00:00`,
          endDate: `${last}T23:59`,
          date: last,
          month: last.slice(0, 7),
          year: Number(last.slice(0, 4)),
        }));
        return;
      }
      if (!monthAligned.current && summary.latest) {
        const parts = vietnamFromStored(summary.latest.at);
        if (parts) {
          monthAligned.current = true;
          setTimeFilter((current) => ({
            ...current,
            mode: "month",
            month: parts.monthKey,
            year: parts.year,
          }));
        }
      }
    });
    return () => {
      active = false;
    };
  }, [projectId, timeFilter]);

  /** Mẫu thư viện dùng được cho dự án: đúng loại điểm đo của dự án (chưa biết loại thì hiện tất cả). */
  const availableTemplates = useMemo(
    () =>
      projectMeterTypes.length
        ? libraryTemplates.filter((item) => projectMeterTypes.includes(item.meterType))
        : libraryTemplates,
    [libraryTemplates, projectMeterTypes],
  );
  const selectedTemplate = availableTemplates.find((item) => item.id === templateId) ?? null;
  const templateLabel = selectedTemplate?.name ?? reportConfig.sourceTemplateName ?? PROJECT_TEMPLATE_LABEL;

  const pickReport = (id: ReportTypeId) => {
    const next = REPORTS.find((item) => item.id === id) ?? REPORTS[0];
    setReportId(next.id);
    setTitle(reportTitle(reportConfig, next.id));
    setHeaderFooter((prev) => ({
      ...prev,
      formCode: next.formCode,
    }));
  };

  /** Điểm đo thuộc loại điểm đo đang báo cáo. */
  const utilityMeters = useMemo(
    () =>
      meters.filter((meter) =>
        electricReport ? isElectricMeterType(meter.utility || "") : meter.utility === reportUtility,
      ),
    [meters, electricReport, reportUtility],
  );

  const toggleMeter = (id: string) => {
    setSelectedMeterIds((list) => {
      if (list.includes(id)) {
        // Giữ ít nhất một điểm đo của loại đang báo cáo.
        const selectedInType = utilityMeters.filter((meter) => list.includes(meter.id)).length;
        return selectedInType <= 1 ? list : list.filter((item) => item !== id);
      }
      return [...list, id];
    });
  };

  const changeUtility = (utility: string) => {
    setReportUtility(utility);
    const nextReports = REPORTS.filter(
      (item) => reportConfig.enabledReports.includes(item.id) && reportsForMeterType(utility).includes(item.id),
    );
    if (!nextReports.some((item) => item.id === reportIdState) && nextReports[0]) pickReport(nextReports[0].id);
  };

  /** Thông số khai báo của đồng hồ cùng loại (loại không phải điện). */
  const declaredParams = useMemo(
    () => (electricReport ? [] : configuredParamsForType(devices, reportUtility, paramSources)),
    [devices, electricReport, reportUtility, paramSources],
  );
  const utilityUnit = consumptionUnitWith(reportUtility, declaredParams);

  /** Loại không phải điện: chỉ tải điểm đo của loại đang báo cáo, đúng thông số khai báo + chỉ số cộng dồn của đồng hồ. */
  const utilityPointIds = electricReport ? "" : utilityMeters.map((meter) => meter.id).join(",");
  const utilityIndexKeys = electricReport
    ? ""
    : [...new Set(utilityMeters.flatMap((meter) => indexKeyOf(meter, devices) ?? []))].join(",");
  const utilityKeys = electricReport
    ? ""
    : [...new Set([...declaredParams.map((param) => param.key), ...utilityIndexKeys.split(",").filter(Boolean)])].join(",");
  useEffect(() => {
    if (electricReport) return;
    let active = true;
    const span = timeFilterSpan(timeFilter);
    void loadProjectGatewaySamples(projectId, {
      from: span.from,
      to: span.to,
      points: utilityPointIds.split(",").filter(Boolean),
      keys: utilityKeys.split(",").filter(Boolean),
    }).then((rows) => {
      if (!active) return;
      setUtilitySamples(rows);
      setLoadedAt(Date.now());
    });
    return () => {
      active = false;
    };
  }, [projectId, timeFilter, electricReport, utilityPointIds, utilityKeys]);

  /** Kỳ đối chiếu của Báo cáo so sánh (null: loại báo cáo khác, hoặc đang so giữa các điểm đo). */
  const basePeriod = useMemo(
    () =>
      reportId === "comparison" && comparisonBaseline !== "between_meters"
        ? baselinePeriod(timeFilter, comparisonBaseline, loadedAt)
        : null,
    [reportId, comparisonBaseline, timeFilter, loadedAt],
  );
  const baseDays = basePeriod ? periodDays(basePeriod) : null;
  const baseTo = baseDays?.to ?? "";
  // Biểu giá bậc thang: tải thêm từ đầu tháng để biết trước kỳ đã dùng bao nhiêu.
  const baseFrom =
    baseDays && electricReport && electricTieredBetween(electricCost, baseDays.from, baseDays.to)
      ? monthStartOf(baseDays.from)
      : baseDays?.from ?? "";
  const baseKey = `${projectId}|${baseFrom}|${baseTo}|${utilityPointIds}|${utilityIndexKeys}`;
  const [baseData, setBaseData] = useState<{
    key: string;
    slots: GatewayEnergySlot[];
    samples: ProjectGatewaySample[];
  } | null>(null);
  useEffect(() => {
    if (!baseFrom) return;
    let active = true;
    const load = electricReport
      ? loadProjectGatewayEnergySlots(projectId, baseFrom, baseTo).then((summary) => ({ slots: summary.slots, samples: [] }))
      : loadProjectGatewaySamples(projectId, {
          from: baseFrom,
          to: baseTo,
          points: utilityPointIds.split(",").filter(Boolean),
          keys: utilityIndexKeys.split(",").filter(Boolean),
        }).then((samples) => ({ slots: [], samples }));
    void load.then((data) => {
      if (active) setBaseData({ key: baseKey, ...data });
    });
    return () => {
      active = false;
    };
  }, [projectId, electricReport, baseFrom, baseTo, baseKey, utilityPointIds, utilityIndexKeys]);

  /**
   * Nhóm khung giờ tự đặt / bậc thang: thay các cột Bình thường – Thấp điểm – Cao điểm – Không xác định
   * bằng cột theo từng nhóm / bậc của biểu giá đang dùng.
   */
  const customBands = useMemo<BandMeta[] | null>(() => {
    if (!electricReport) return null;
    const metas = electricBandMeta(electricCost, timeFilterSpan(timeFilter));
    const defaults = [...DEFAULT_SLOT_GROUPS.map((g) => ({ id: g.id, label: g.name })), UNKNOWN_BAND_META];
    const same =
      metas.length === defaults.length &&
      metas.every((meta) => defaults.some((d) => d.id === meta.id && d.label === meta.label));
    return same ? null : metas;
  }, [electricReport, electricCost, timeFilter]);
  const handleSaveTemplateConfig = async () => {
    setSavingTemplate(true);
    setSaveNotice("");
    try {
      // Giữ phần quản trị viên cấu hình (loại báo cáo, tiêu đề, bố cục), chỉ cập nhật Header/Footer, trường
      // dữ liệu và mẫu thư viện đang chọn (mở lại trang sẽ tự áp mẫu này).
      const base = baseConfig ?? reportConfig;
      const savedConfig: ReportConfig = {
        ...base,
        headerFooter,
        fieldsByReport,
        templateId: templateId || undefined,
      };
      await saveProjectSettings(projectId, { reportConfig: savedConfig });
      setBaseConfig(savedConfig);
      setReportConfig((current) => ({ ...current, headerFooter, fieldsByReport, templateId: templateId || undefined }));
      setSaveNotice("Đã lưu mẫu Header / Footer và trường dữ liệu báo cáo");
      window.setTimeout(() => setSaveNotice(""), 2500);
    } catch {
      setSaveNotice("Không thể lưu mẫu báo cáo");
    } finally {
      setSavingTemplate(false);
    }
  };

  const selectedMeters = useMemo(
    () => utilityMeters.filter((m) => selectedMeterIds.includes(m.id)),
    [utilityMeters, selectedMeterIds],
  );
  /** Điểm đo được cộng vào các số tổng: chọn cả điểm cha lẫn điểm con thì chỉ cộng điểm cha (như Trang chủ). */
  const countedIds = useMemo(
    () => new Set(countedMeters(meters, selectedMeters).map((m) => m.id)),
    [meters, selectedMeters],
  );

  const periodLabel = useMemo(() => getTimeFilterLabel(timeFilter), [timeFilter]);
  /** Dòng "Kỳ dữ liệu": Báo cáo so sánh ghi thêm đang so với khoảng thời gian nào. */
  const dataPeriodLabel = basePeriod && baseDays ? `${periodLabel} (so với ${periodText(basePeriod)})` : periodLabel;

  // Tính toán dữ liệu thực tế cho từng điểm đo theo kỳ
  const meterCalculations = useMemo(() => {
    const periods = getTimeFilterPeriods(timeFilter);
    return selectedMeters.map((meter) => {
      const meterSlots = periodSlots
        .filter((s) => s.meterPointId === meter.id)
        .map((s) => ({
          ...s,
          stamp: `${s.day} ${String(s.hour).padStart(2, "0")}:${String(s.minute).padStart(2, "0")}`,
          firstKwh: registerToKwh(s.firstWh),
          lastKwh: registerToKwh(s.lastWh),
          rawFirstKwh: registerToKwh(s.rawFirstWh ?? s.firstWh),
          rawLastKwh: registerToKwh(s.rawLastWh ?? s.lastWh),
        }))
        .filter((s) => Number.isFinite(s.firstKwh) && Number.isFinite(s.lastKwh))
        .sort((a, b) => a.stamp.localeCompare(b.stamp));

      let normalKwh = 0;
      let offKwh = 0;
      let peakKwh = 0;
      let normalVnd = 0;
      let offVnd = 0;
      let peakVnd = 0;
      let noneKwh = 0;
      let noneVnd = 0;
      let totalKwhAll = 0;
      let totalVndAll = 0;

      const byPeriod = periods.map((p) => ({
        key: p.key,
        label: p.label,
        firstKwh: null as number | null,
        lastKwh: null as number | null,
        /** Chỉ số thực trên mặt đồng hồ (đầu / cuối kỳ) — có thể nhỏ hơn đầu kỳ nếu trong kỳ có thay đồng hồ. */
        rawFirstKwh: null as number | null,
        rawLastKwh: null as number | null,
        deltaKwh: 0,
        normalKwh: 0,
        offKwh: 0,
        peakKwh: 0,
        normalVnd: 0,
        offVnd: 0,
        peakVnd: 0,
        noneKwh: 0,
        noneVnd: 0,
        totalVnd: 0,
        bands: {} as BandSum,
      }));

      const slotAt = (slot: (typeof meterSlots)[number]) => {
        const [y, m, d] = slot.day.split("-").map(Number);
        return new Date(Date.UTC(y, m - 1, d, slot.hour, slot.minute) - 7 * 60 * 60 * 1000)
          .toISOString()
          .slice(0, 19);
      };
      const slotMs = inferSlotMs(meterSlots.map(slotAt));
      // Một bộ tính giá cho mỗi điểm đo (bậc thang đếm sản lượng tháng riêng từng điểm đo).
      const pricer = createElectricPricer(electricCost);
      const bandAt = (parts: { year: number; month: number; day: number; hour: number; minute: number }) =>
        pricer.bandAt(parts);
      const lead = [...(leadTo ? leadSlots : []), ...earlierSlots].filter((s) => s.meterPointId === meter.id);
      if (lead.length) {
        // Sản lượng từ đầu tháng tới trước kỳ: chỉ để biết đã dùng bao nhiêu trong tháng (không cộng vào báo cáo).
        walkEnergySlots(
          lead,
          bandAt,
          {
            energy: (at, kwh, unknownBand) => {
              const parts = vietnamFromStored(at);
              if (parts) pricer.price(parts, kwh, unknownBand);
            },
          },
        );
      }
      const bands: BandSum = {};
      // Nối tiếp từ số đọc cuối cùng trước kỳ (nếu có) để không sót phần điện năng dồn lại qua ranh giới kỳ.
      const opening = meterSlots[0];
      let previousKwh: number | null = opening?.carryAt ? opening.carryKwh ?? null : null;
      let prevAt: string | null = opening?.carryAt ?? null;
      // Chỉ số thực của số đọc ngay trước khung đang xét (undefined = không có / vừa thay đồng hồ).
      let prevRawKwh = opening?.carryRawKwh;
      let prevMeterId = opening?.meterId;
      for (const slot of meterSlots) {
        const startKwh = previousKwh ?? slot.firstKwh;
        const delta = Math.max(0, slot.lastKwh - startKwh);
        // Phần tích lại giữa khung trước và khung này (sau khoảng mất dữ liệu có thể lớn).
        const gap = previousKwh == null ? 0 : Math.min(delta, Math.max(0, slot.firstKwh - previousKwh));
        previousKwh = slot.lastKwh;

        const [y, m, d] = slot.day.split("-").map(Number);
        const at = slotAt(slot);
        const gapFrom = prevAt;
        prevAt = at;
        const pIdx = periodIndexForInstant(timeFilter, at, periods.length);
        const parts = { year: y, month: m, day: d, hour: slot.hour, minute: slot.minute };
        // Khoảng mất dữ liệu vắt qua nhiều khung giờ: phần tích lại tính vào "Không xác định".
        const unknownKwh = gap > 0 && bandForGap(gapFrom, at, slotMs, bandAt) === "none" ? gap : 0;
        const splits = [
          ...pricer.price(parts, delta - unknownKwh),
          ...pricer.price(parts, unknownKwh, true),
        ];
        const bucket = pIdx >= 0 ? byPeriod[pIdx] : undefined;
        for (const split of splits) {
          addBand(bands, split.band, split.amount, split.cost);
          if (bucket) addBand(bucket.bands, split.band, split.amount, split.cost);
          if (split.band === "normal") {
            normalKwh += split.amount;
            normalVnd += split.cost;
            if (bucket) {
              bucket.normalKwh += split.amount;
              bucket.normalVnd += split.cost;
            }
          } else if (split.band === "off") {
            offKwh += split.amount;
            offVnd += split.cost;
            if (bucket) {
              bucket.offKwh += split.amount;
              bucket.offVnd += split.cost;
            }
          } else if (split.band === "peak") {
            peakKwh += split.amount;
            peakVnd += split.cost;
            if (bucket) {
              bucket.peakKwh += split.amount;
              bucket.peakVnd += split.cost;
            }
          } else if (split.band === "none") {
            noneKwh += split.amount;
            noneVnd += split.cost;
            if (bucket) {
              bucket.noneKwh += split.amount;
              bucket.noneVnd += split.cost;
            }
          }
          if (bucket) bucket.totalVnd += split.cost;
          totalVndAll += split.cost;
          totalKwhAll += split.amount;
        }

        if (bucket) {
          if (bucket.firstKwh === null) {
            bucket.firstKwh = startKwh;
            // Chỉ số đầu kỳ = số đọc cuối cùng trước kỳ (cùng đồng hồ), để "cuối − đầu" khớp sản lượng.
            bucket.rawFirstKwh =
              prevRawKwh != null && prevMeterId === slot.meterId && prevRawKwh <= slot.rawFirstKwh
                ? prevRawKwh
                : slot.rawFirstKwh;
          }
          bucket.lastKwh = slot.lastKwh;
          bucket.rawLastKwh = slot.rawLastKwh;
          bucket.deltaKwh += delta;
        }
        prevRawKwh = slot.rawLastKwh;
        prevMeterId = slot.meterId;
      }

      // Hiển thị chỉ số thực trên mặt đồng hồ (sản lượng vẫn tính theo chỉ số quy đổi liên tục).
      const firstKwh = opening?.carryRawKwh ?? opening?.rawFirstKwh ?? 0;
      const lastKwh = meterSlots[meterSlots.length - 1]?.rawLastKwh ?? 0;
      const swaps = meterSwaps.filter((swap) => {
        const at = swap.at.replace(" ", "T");
        return swap.meterPointId === meter.id && at >= storedAt(bounds.fromMs) && at < storedAt(bounds.untilMs);
      });
      const swapsByPeriod = new Map<number, GatewayMeterSwap[]>();
      for (const swap of swaps) {
        const pIdx = periodIndexForInstant(timeFilter, swap.at.replace(" ", "T"), periods.length);
        if (pIdx < 0) continue;
        swapsByPeriod.set(pIdx, [...(swapsByPeriod.get(pIdx) ?? []), swap]);
      }
      const totalKwh = totalKwhAll;
      const totalVnd = totalVndAll;

      const latestSample = latestSamples.find((s) => s.meterPointId === meter.id);
      const liveValues = latestSample?.values ?? {};
      const uAvg =
        readMeterValue(liveValues, "VLNavg") ??
        readMeterValue(liveValues, "Van") ??
        readMeterValue(liveValues, "VLLavg") ??
        0;
      const iAvg =
        readMeterValue(liveValues, "Iavg") ??
        readMeterValue(liveValues, "Ia") ??
        0;
      const pNow =
        readMeterValue(liveValues, "Papt") ??
        readMeterValue(liveValues, "Papa") ??
        0;

      return {
        meter,
        firstKwh,
        lastKwh,
        totalKwh,
        normalKwh,
        offKwh,
        peakKwh,
        normalVnd,
        offVnd,
        peakVnd,
        noneKwh,
        noneVnd,
        totalVnd,
        bands,
        uAvg,
        iAvg,
        pNow,
        swapNote: swapNote(swaps),
        byPeriod: byPeriod
          .map((b, index) => ({ ...b, swapNote: swapNote(swapsByPeriod.get(index) ?? []) }))
          .filter((b) => b.deltaKwh > 0 || b.lastKwh !== null || b.swapNote),
        allPeriods: byPeriod.map((b, index) => ({ ...b, swapNote: swapNote(swapsByPeriod.get(index) ?? []) })),
      };
    });
  }, [
    selectedMeters,
    periodSlots,
    earlierSlots,
    leadSlots,
    leadTo,
    meterSwaps,
    timeFilter,
    bounds,
    electricCost,
    latestSamples,
  ]);

  /**
   * Cột khung giờ / nhóm / bậc dùng trong báo cáo: biểu giá đổi giữa kỳ (VD khung giờ → bậc thang) thì nhóm cũ
   * không có sản lượng nào trong kỳ bị bỏ, để dự án tính bậc thang không còn cột giờ cao điểm toàn số 0.
   * Bậc thang luôn đủ các bậc (kể cả bậc chưa dùng tới).
   */
  const reportBands = useMemo(() => {
    if (!customBands) return null;
    const used = (id: string) => meterCalculations.some((m) => Math.abs(m.bands[id]?.kwh ?? 0) > 0.0005);
    const tiered = customBands.some((meta) => meta.id.startsWith("tier-"));
    return customBands.filter((meta) => (tiered && meta.id.startsWith("tier-")) || used(meta.id) || (!tiered && meta.id !== UNKNOWN_BAND_META.id));
  }, [customBands, meterCalculations]);

  // Chỉ các trường quản trị viên cho phép xem (Quản lý dự án → Cấu hình báo cáo); trường theo loại điểm đo.
  // Cột theo khung giờ / nhóm / bậc: mỗi khung giờ / nhóm / bậc là một ô tích riêng (band:<id>:<kwh|vnd>),
  // theo đúng biểu giá của dự án (bậc thang thì không còn giờ cao điểm). Trường gốc được phép thì các cột con được phép.
  const activeFields = useMemo<ReportFieldOption[]>(() => {
    const fields = reportFieldsFor(reportId, reportUtility, declaredParams).filter((field) =>
      isReportFieldAllowed(reportConfig, reportId, field.key),
    );
    const out: ReportFieldOption[] = [];
    const bandChildren = (field: ReportFieldDef, kind: "kwh" | "vnd", metas: BandMeta[]) =>
      metas.map((meta) => ({
        ...field,
        key: bandFieldKey(meta.id, kind),
        label: kind === "kwh" ? `${meta.label} (kWh)` : `Tiền ${meta.label} (VNĐ)`,
        parent: field.key,
        kind,
        isUnknown: meta.id === UNKNOWN_BAND_META.id,
      }));
    for (const field of fields) {
      if (field.key === "kwhPeak") {
        // Báo cáo tổng hợp: sản lượng theo khung giờ (hoặc theo nhóm / bậc của biểu giá).
        out.push(...bandChildren(field, "kwh", reportBands ?? TOU_BAND_METAS));
        continue;
      }
      if (reportBands) {
        if (["offKwh", "peakKwh", "noneKwh", "offVnd", "peakVnd", "noneVnd"].includes(field.key)) continue;
        if (field.key === "normalKwh") {
          out.push(...bandChildren(field, "kwh", reportBands));
          continue;
        }
        if (field.key === "normalVnd") {
          out.push(...bandChildren(field, "vnd", reportBands));
          continue;
        }
      }
      out.push(field);
    }
    return out;
  }, [reportId, reportUtility, declaredParams, reportConfig, reportBands]);
  const savedFieldKeys = fieldsByReport[reportId];
  const selectedFieldKeys = useMemo(() => {
    const keys = activeFields.map((f) => f.key);
    const saved = savedFieldKeys ?? keys;
    // Cột khung giờ / bậc chưa từng tự chọn từng cột (lựa chọn cũ chỉ có trường gốc): theo trường gốc.
    // Báo cáo tổng hợp: cột "Không xác định" mặc định không tích.
    const inherited = activeFields
      .filter(
        (field) =>
          field.parent &&
          !saved.includes(field.key) &&
          !saved.includes(bandMarker(field.kind ?? "kwh")) &&
          (saved.includes(field.parent) || (!savedFieldKeys && field.defaultChecked !== false)) &&
          !(field.parent === "kwhPeak" && field.isUnknown),
      )
      .map((field) => field.key);
    let picked = [...saved.filter((key) => keys.includes(key)), ...inherited];
    // Chưa từng chọn trường thông số đo (VD thông số mới khai báo): tích sẵn các trường mặc định.
    if (!saved.some((key) => key.startsWith(PARAM_FIELD_PREFIX))) {
      picked = [
        ...picked,
        ...activeFields
          .filter((f) => f.key.startsWith(PARAM_FIELD_PREFIX) && f.defaultChecked !== false)
          .map((f) => f.key),
      ];
    }
    if (picked.length === 0) picked = activeFields.filter((f) => f.defaultChecked !== false).map((f) => f.key);
    return picked.length ? picked : keys;
  }, [activeFields, savedFieldKeys]);

  /** Ghi lựa chọn trường của loại điểm đo đang xem, giữ nguyên trường của loại khác trong cùng báo cáo. */
  const setCurrentFields = (next: string[], keepParamMarker = true) => {
    setFieldsByReport((prev) => {
      const activeKeys = new Set(activeFields.map((f) => f.key));
      const others = (prev[reportId] ?? []).filter(
        (key) => !activeKeys.has(key) && key !== PARAM_FIELD_PREFIX,
      );
      // Dấu "param:" = đã tự chọn trường thông số đo (kể cả bỏ hết), không tích lại mặc định.
      const marker = keepParamMarker && !electricReport ? [PARAM_FIELD_PREFIX] : [];
      // Dấu "band:*:<kwh|vnd>" = đã tự chọn từng cột khung giờ / bậc (kể cả bỏ hết).
      const kinds = Array.from(new Set(activeFields.filter((f) => f.parent).map((f) => f.kind ?? "kwh")));
      const bandMarkers = kinds.map(bandMarker).filter((m) => !others.includes(m));
      return { ...prev, [reportId]: [...others, ...next, ...marker, ...bandMarkers] };
    });
  };

  const toggleField = (fieldKey: string) => {
    const current = selectedFieldKeys;
    if (current.includes(fieldKey)) {
      if (current.length <= 1) return;
      setCurrentFields(current.filter((k) => k !== fieldKey));
      return;
    }
    setCurrentFields(activeFields.map((f) => f.key).filter((k) => current.includes(k) || k === fieldKey));
  };

  const selectAllFields = () => {
    setCurrentFields(activeFields.map((f) => f.key));
  };

  const resetDefaultFields = () => {
    const defaults = activeFields.filter((f) => f.defaultChecked !== false).map((f) => f.key);
    setCurrentFields(defaults.length ? defaults : activeFields.map((f) => f.key), false);
  };

  /** Lưu lựa chọn trường của loại báo cáo đang xem: lần sau mở trang dùng lại, mẫu thư viện không ghi đè. */
  const handleSaveFields = async () => {
    setSavingFields(true);
    setFieldsNotice(null);
    try {
      const base = baseConfig ?? reportConfig;
      const picked = [...(fieldsByReport[reportId] ?? selectedFieldKeys)];
      const savedConfig: ReportConfig = {
        ...base,
        fieldsByReport: { ...base.fieldsByReport, [reportId]: picked },
        customFields: Array.from(new Set([...(base.customFields ?? []), reportId])),
      };
      await saveProjectSettings(projectId, { reportConfig: savedConfig });
      setBaseConfig(savedConfig);
      setReportConfig((current) => ({
        ...current,
        fieldsByReport: { ...current.fieldsByReport, [reportId]: picked },
        customFields: savedConfig.customFields,
      }));
      setFieldsNotice({ ok: true, text: "Đã lưu lựa chọn" });
      window.setTimeout(() => setFieldsNotice(null), 2500);
    } catch {
      setFieldsNotice({ ok: false, text: "Không lưu được lựa chọn" });
    } finally {
      setSavingFields(false);
    }
  };

  const visibleColumns = useMemo(
    () => activeFields.filter((f) => selectedFieldKeys.includes(f.key)),
    [activeFields, selectedFieldKeys],
  );

  // Loại không phải điện: thống kê từ mẫu gateway theo thông số khai báo của đồng hồ.
  const utilityCalcs = useMemo(() => {
    if (electricReport) return [];
    const periods = getTimeFilterPeriods(timeFilter);
    return computeUtilityCalcs({
      meters: selectedMeters,
      devices,
      samples: utilitySamples,
      params: declaredParams,
      periods,
      periodIndex: (at) => periodIndexForInstant(timeFilter, at, periods.length),
      from: storedAt(bounds.fromMs),
      until: storedAt(bounds.untilMs),
    });
  }, [electricReport, timeFilter, bounds, selectedMeters, devices, utilitySamples, declaredParams]);

  /** Số của kỳ đối chiếu theo điểm đo; điểm đo không có số liệu trong kỳ đó thì không có trong danh sách. */
  const baseline = useMemo(() => {
    if (!basePeriod) return null;
    const amounts = new Map<string, BaselineAmount>();
    // Kỳ báo cáo chưa bắt đầu thì không có gì để tải.
    if (!baseFrom) return { loading: false, amounts };
    if (baseData?.key !== baseKey) return { loading: true, amounts };
    for (const meter of selectedMeters) {
      const own = <T extends { meterPointId: string }>(rows: T[]) => rows.filter((row) => row.meterPointId === meter.id);
      const amount = electricReport
        ? electricBaseline(own(baseData.slots), basePeriod, electricCost)
        : indexBaseline(own(baseData.samples), indexKeyOf(meter, devices), basePeriod);
      if (amount) amounts.set(meter.id, amount);
    }
    return { loading: false, amounts };
  }, [basePeriod, baseFrom, baseKey, baseData, selectedMeters, electricReport, electricCost, devices]);

  /**
   * Cảnh báo trong kỳ báo cáo của các điểm đo đang chọn. Cảnh báo không còn gắn điểm đo (điểm đo đã xoá) chỉ tính vào
   * báo cáo Điện khi chọn đủ mọi điểm đo.
   */
  const periodAlerts = useMemo(() => {
    const ids = new Set(selectedMeters.map((m) => m.id));
    const codes = new Set(selectedMeters.map((m) => m.code));
    const everyMeter = selectedMeters.length === utilityMeters.length;
    return alertEvents.filter(
      (ev) =>
        alertInPeriod(ev, bounds) &&
        (ev.meterPointId || ev.pointCode
          ? ids.has(ev.meterPointId ?? "") || codes.has(ev.pointCode ?? "")
          : electricReport && everyMeter),
    );
  }, [alertEvents, bounds, selectedMeters, utilityMeters, electricReport]);

  // Xây dựng dữ liệu Bảng tổng hợp & Bảng chi tiết theo loại báo cáo đang chọn
  const builtReportData = useMemo(() => {
    if (!electricReport && reportId !== "alerts") {
      return buildUtilityReport({
        reportId,
        utility: reportUtility,
        unit: utilityUnit,
        params: declaredParams,
        calcs: utilityCalcs,
        countedIds,
        periodLabel,
        chartPeriods: chartPeriods(timeFilter),
        alertCountFor: (meter) =>
          periodAlerts.filter((a) => a.meterPointId === meter.id || a.pointCode === meter.code).length,
        totalAlerts: periodAlerts.length,
        baselineLabel: BASELINE_LABEL[comparisonBaseline],
        baseline,
      });
    }
    const counted = meterCalculations.filter((m) => countedIds.has(m.meter.id));
    const grandTotalKwh = counted.reduce((s, m) => s + m.totalKwh, 0);
    const grandTotalVnd = counted.reduce((s, m) => s + m.totalVnd, 0);
    const voltageLabel = voltageLevelById(voltageLevel).label;
    /** Nhóm / bậc tự đặt: đủ mọi nhóm / bậc theo thứ tự đã đặt ("Không xác định" chỉ hiện khi có số liệu). */
    const bandKpis = (kind: "kwh" | "vnd") =>
      (reportBands ?? [])
        .map((meta) => ({
          meta,
          value: counted.reduce((sum, m) => sum + (m.bands[meta.id]?.[kind] ?? 0), 0),
        }))
        .filter(({ meta, value }) => meta.id !== UNKNOWN_BAND_META.id || value > 0)
        .map(({ meta, value }) =>
          kind === "kwh"
            ? { label: meta.label, value: `${formatNum(value, 3)} kWh` }
            : { label: `Chi phí ${meta.label}`, value: `${formatVnd(value)} VNĐ` },
        );
    const alertCfg = normalizeAlertConfig(userAlertSettings);
    // Nguồn phát thải lấy từ điểm đo: tính từ điện năng của chính điểm đo đó trong kỳ báo cáo (như trang Khí nhà kính).
    const ghgKwhByPoint: Record<string, number> = {};
    if (reportId === "overview" || reportId === "ghg") {
      for (const id of new Set(ghgSources.map((src) => (src.method === "meter" ? src.meterPointId : undefined)))) {
        if (!id) continue;
        let kwh = 0;
        walkEnergySlots(periodSlots.filter((slot) => slot.meterPointId === id), () => "all", { energy: (_at, value) => (kwh += value) });
        ghgKwhByPoint[id] = kwh;
      }
    }
    // Nguồn nhập số liệu: theo đúng các tháng của kỳ báo cáo.
    const reportSpan = timeFilterSpan(timeFilter);
    const manualOf = (src: GhgEmissionSource) => manualSourceInRange(src, reportSpan.from, reportSpan.to);
    const sourceTons = (src: GhgEmissionSource) => computeMeterSourceTons(src, ghgKwhByPoint) ?? manualOf(src).tons;

    if (reportId === "overview") {
      const summaryRows: Record<string, { display: string; raw: ExcelCellValue }>[] =
        meterCalculations.map((item) => {
          const meterAlerts = periodAlerts.filter(
            (a) => a.meterPointId === item.meter.id || a.pointCode === item.meter.code,
          ).length;
          // Quy đổi phát thải điện lưới (0.6592 kgCO2e/kWh = 0.0006592 tCO2e/kWh)
          const ghgTons = item.totalKwh * 0.0006592;
          return {
            point: {
              display: `(${item.meter.code}) ${item.meter.name}`,
              raw: `(${item.meter.code}) ${item.meter.name}`,
            },
            utility: { display: item.meter.utility || "Điện", raw: item.meter.utility || "Điện" },
            kwhTotal: { display: `${formatNum(item.totalKwh, 3)} kWh`, raw: Number(item.totalKwh.toFixed(3)) },
            ...Object.fromEntries(
              (customBands ?? TOU_BAND_METAS).map((meta) => {
                const kwh = customBands
                  ? (item.bands[meta.id]?.kwh ?? 0)
                  : { normal: item.normalKwh, off: item.offKwh, peak: item.peakKwh }[meta.id] ?? item.noneKwh;
                return [bandFieldKey(meta.id, "kwh"), { display: `${formatNum(kwh, 3)} kWh`, raw: Number(kwh.toFixed(3)) }];
              }),
            ),
            powerAvg: { display: `${formatNum(item.pNow, 2)} kW`, raw: Number(item.pNow.toFixed(2)) },
            costVnd: { display: `${formatVnd(item.totalVnd)} VNĐ`, raw: Math.round(item.totalVnd) },
            ghgTons: { display: `${formatNum(ghgTons, 4)} tCO₂e`, raw: Number(ghgTons.toFixed(4)) },
            alertCount: { display: `${meterAlerts} sự kiện`, raw: meterAlerts },
          };
        });

      return {
        kpis: [
          { label: "Tổng điện năng tiêu thụ", value: `${formatNum(grandTotalKwh, 3)} kWh` },
          { label: "Tổng chi phí năng lượng", value: `${formatVnd(grandTotalVnd)} VNĐ` },
          {
            label: "Tổng phát thải GHG",
            value: `${formatNum(
              ghgSources.reduce((s, g) => s + sourceTons(g), 0) ||
                grandTotalKwh * 0.0006592,
              3,
            )} tCO₂e`,
          },
          { label: "Tổng cảnh báo ghi nhận", value: `${periodAlerts.length} sự kiện` },
        ],
        chartBars: meterCalculations.map((m) => ({
          label: m.meter.name,
          value: Number(m.totalKwh.toFixed(3)),
          unit: "kWh",
        })),
        summaryRows,
        detailRows: summaryRows,
      };
    }

    if (reportId === "energy") {
      const summaryRows: Record<string, { display: string; raw: ExcelCellValue }>[] =
        meterCalculations.map((item) => ({
          period: { display: periodLabel, raw: periodLabel },
          point: {
            display: `(${item.meter.code}) ${item.meter.name}`,
            raw: `(${item.meter.code}) ${item.meter.name}`,
          },
          firstKwh: { display: formatNum(item.firstKwh, 3), raw: Number(item.firstKwh.toFixed(3)) },
          lastKwh: { display: formatNum(item.lastKwh, 3), raw: Number(item.lastKwh.toFixed(3)) },
          deltaKwh: { display: formatNum(item.totalKwh, 3), raw: Number(item.totalKwh.toFixed(3)) },
          normalKwh: { display: formatNum(item.normalKwh, 3), raw: Number(item.normalKwh.toFixed(3)) },
          offKwh: { display: formatNum(item.offKwh, 3), raw: Number(item.offKwh.toFixed(3)) },
          peakKwh: { display: formatNum(item.peakKwh, 3), raw: Number(item.peakKwh.toFixed(3)) },
          noneKwh: { display: formatNum(item.noneKwh, 3), raw: Number(item.noneKwh.toFixed(3)) },
          ...bandCells(item.bands, customBands ?? []),
          meterSwap: { display: item.swapNote || "—", raw: item.swapNote },
          uAvg: { display: `${formatNum(item.uAvg, 1)} V`, raw: Number(item.uAvg.toFixed(1)) },
          iAvg: { display: `${formatNum(item.iAvg, 2)} A`, raw: Number(item.iAvg.toFixed(2)) },
        }));

      const detailRows: Record<string, { display: string; raw: ExcelCellValue }>[] =
        meterCalculations.flatMap((item) =>
          (item.byPeriod.length > 0 ? item.byPeriod : item.allPeriods.slice(0, 12)).map((b) => ({
            period: { display: b.label, raw: b.label },
            point: {
              display: `(${item.meter.code}) ${item.meter.name}`,
              raw: `(${item.meter.code}) ${item.meter.name}`,
            },
            firstKwh: {
              display: formatNum(b.rawFirstKwh ?? item.firstKwh, 3),
              raw: Number((b.rawFirstKwh ?? item.firstKwh).toFixed(3)),
            },
            lastKwh: {
              display: formatNum(b.rawLastKwh ?? item.lastKwh, 3),
              raw: Number((b.rawLastKwh ?? item.lastKwh).toFixed(3)),
            },
            deltaKwh: { display: formatNum(b.deltaKwh, 3), raw: Number(b.deltaKwh.toFixed(3)) },
            normalKwh: { display: formatNum(b.normalKwh, 3), raw: Number(b.normalKwh.toFixed(3)) },
            offKwh: { display: formatNum(b.offKwh, 3), raw: Number(b.offKwh.toFixed(3)) },
            peakKwh: { display: formatNum(b.peakKwh, 3), raw: Number(b.peakKwh.toFixed(3)) },
            noneKwh: { display: formatNum(b.noneKwh, 3), raw: Number(b.noneKwh.toFixed(3)) },
            ...bandCells(b.bands, customBands ?? []),
            meterSwap: { display: b.swapNote || "—", raw: b.swapNote },
            uAvg: { display: `${formatNum(item.uAvg, 1)} V`, raw: Number(item.uAvg.toFixed(1)) },
            iAvg: { display: `${formatNum(item.iAvg, 2)} A`, raw: Number(item.iAvg.toFixed(2)) },
          })),
        );

      // Biểu đồ: tổng của các điểm đo được cộng theo từng kỳ con, khớp với tổng điện năng ở trên.
      const chartBars = trimChartBars(
        chartPeriods(timeFilter).map(({ label, indexes }) => {
          const own = counted.flatMap((m) => indexes.map((index) => m.allPeriods[index]));
          const kwh = own.reduce((sum, period) => sum + period.deltaKwh, 0);
          const hasData = own.some((period) => period.lastKwh !== null);
          return { label, value: hasData ? Number(kwh.toFixed(3)) : null, unit: "kWh" };
        }),
      );

      return {
        kpis: [
          { label: "Tổng điện năng tiêu hao", value: `${formatNum(grandTotalKwh, 3)} kWh` },
          ...(customBands
            ? bandKpis("kwh")
            : [
          {
            label: "Giờ bình thường",
            value: `${formatNum(
              counted.reduce((s, m) => s + m.normalKwh, 0),
              3,
            )} kWh`,
          },
          {
            label: "Giờ thấp điểm",
            value: `${formatNum(
              counted.reduce((s, m) => s + m.offKwh, 0),
              3,
            )} kWh`,
          },
          {
            label: "Giờ cao điểm",
            value: `${formatNum(
              counted.reduce((s, m) => s + m.peakKwh, 0),
              3,
            )} kWh`,
          },
              ]),
        ],
        chartBars,
        summaryRows,
        detailRows,
      };
    }

    if (reportId === "cost") {
      const summaryRows: Record<string, { display: string; raw: ExcelCellValue }>[] =
        meterCalculations.map((item) => {
          const share = grandTotalVnd > 0 ? (item.totalVnd / grandTotalVnd) * 100 : 0;
          return {
            period: { display: periodLabel, raw: periodLabel },
            point: {
              display: `(${item.meter.code}) ${item.meter.name}`,
              raw: `(${item.meter.code}) ${item.meter.name}`,
            },
            kwhTotal: { display: formatNum(item.totalKwh, 3), raw: Number(item.totalKwh.toFixed(3)) },
            voltageLevel: { display: voltageLabel, raw: voltageLabel },
            normalVnd: { display: `${formatVnd(item.normalVnd)} VNĐ`, raw: Math.round(item.normalVnd) },
            offVnd: { display: `${formatVnd(item.offVnd)} VNĐ`, raw: Math.round(item.offVnd) },
            peakVnd: { display: `${formatVnd(item.peakVnd)} VNĐ`, raw: Math.round(item.peakVnd) },
            noneVnd: { display: `${formatVnd(item.noneVnd)} VNĐ`, raw: Math.round(item.noneVnd) },
            ...bandCells(item.bands, customBands ?? []),
            totalVnd: { display: `${formatVnd(item.totalVnd)} VNĐ`, raw: Math.round(item.totalVnd) },
            sharePct: { display: `${formatNum(share, 1)}%`, raw: Number(share.toFixed(1)) },
          };
        });

      const detailRows: Record<string, { display: string; raw: ExcelCellValue }>[] =
        meterCalculations.flatMap((item) =>
          (item.byPeriod.length > 0 ? item.byPeriod : item.allPeriods.slice(0, 12)).map((b) => {
            const rowTotal = b.totalVnd;
            const share = grandTotalVnd > 0 ? (rowTotal / grandTotalVnd) * 100 : 0;
            return {
              period: { display: b.label, raw: b.label },
              point: {
                display: `(${item.meter.code}) ${item.meter.name}`,
                raw: `(${item.meter.code}) ${item.meter.name}`,
              },
              kwhTotal: { display: formatNum(b.deltaKwh, 3), raw: Number(b.deltaKwh.toFixed(3)) },
              voltageLevel: { display: voltageLabel, raw: voltageLabel },
              normalVnd: { display: `${formatVnd(b.normalVnd)} VNĐ`, raw: Math.round(b.normalVnd) },
              offVnd: { display: `${formatVnd(b.offVnd)} VNĐ`, raw: Math.round(b.offVnd) },
              peakVnd: { display: `${formatVnd(b.peakVnd)} VNĐ`, raw: Math.round(b.peakVnd) },
              noneVnd: { display: `${formatVnd(b.noneVnd)} VNĐ`, raw: Math.round(b.noneVnd) },
              ...bandCells(b.bands, customBands ?? []),
              totalVnd: { display: `${formatVnd(rowTotal)} VNĐ`, raw: Math.round(rowTotal) },
              sharePct: { display: `${formatNum(share, 1)}%`, raw: Number(share.toFixed(1)) },
            };
          }),
        );

      return {
        kpis: [
          { label: "Tổng chi phí năng lượng", value: `${formatVnd(grandTotalVnd)} VNĐ` },
          ...(customBands
            ? bandKpis("vnd")
            : [
          {
            label: "Chi phí giờ bình thường",
            value: `${formatVnd(
              counted.reduce((s, m) => s + m.normalVnd, 0),
            )} VNĐ`,
          },
          {
            label: "Chi phí giờ thấp điểm",
            value: `${formatVnd(
              counted.reduce((s, m) => s + m.offVnd, 0),
            )} VNĐ`,
          },
          {
            label: "Chi phí giờ cao điểm",
            value: `${formatVnd(
              counted.reduce((s, m) => s + m.peakVnd, 0),
            )} VNĐ`,
          },
              ]),
        ],
        chartBars: meterCalculations.map((m) => ({
          label: m.meter.name,
          value: Math.round(m.totalVnd),
          unit: "VNĐ",
        })),
        summaryRows,
        detailRows,
      };
    }

    if (reportId === "ghg") {
      const totalTons = ghgSources.reduce(
        (sum, src) => sum + sourceTons(src),
        0,
      );
      const rows: Record<string, { display: string; raw: ExcelCellValue }>[] = ghgSources.map(
        (src) => {
          const tons = sourceTons(src);
          const share = totalTons > 0 ? (tons / totalTons) * 100 : 0;
          const methodLabel =
            src.method === "meter"
              ? "Từ đồng hồ đo"
              : src.method === "manual"
                ? "Nhập thủ công"
                : "Tệp dữ liệu";
          const manual = manualOf(src);
          const activityText =
            src.method === "meter"
              ? `${formatNum(ghgKwhByPoint[src.meterPointId ?? ""] ?? 0, 3)} kWh`
              : [formatNum(manual.activity, 3), src.manualUnit, manual.partial ? "(chia đều theo ngày)" : ""]
                  .filter(Boolean)
                  .join(" ");
          const factorText =
            src.factorId && !src.factorId.startsWith("none:")
              ? `${src.factorId.split(":")[1] ?? "EF"} = ${src.factorValue}`
              : "Không dùng hệ số phát thải";
          const mulText =
            src.multipliers && src.multipliers.length > 0
              ? src.multipliers.map((m) => `${m.symbol}=${m.value} ${m.unit}`).join(", ")
              : "—";

          return {
            scope: { display: scopeLabel(src.scope), raw: scopeLabel(src.scope) },
            sourceName: { display: src.name, raw: src.name },
            method: { display: methodLabel, raw: methodLabel },
            activityVal: { display: activityText, raw: activityText },
            factorStr: { display: factorText, raw: factorText },
            multiplierStr: { display: mulText, raw: mulText },
            formula: { display: src.formula || "—", raw: src.formula || "" },
            tonsCo2e: { display: `${formatNum(tons, 4)} tCO₂e`, raw: Number(tons.toFixed(4)) },
            sharePct: { display: `${formatNum(share, 1)}%`, raw: Number(share.toFixed(1)) },
          };
        },
      );

      const s1 = ghgSources
        .filter((s) => s.scope === 1)
        .reduce((sum, s) => sum + sourceTons(s), 0);
      const s2 = ghgSources
        .filter((s) => s.scope === 2)
        .reduce((sum, s) => sum + sourceTons(s), 0);
      const s3 = ghgSources
        .filter((s) => s.scope === 3)
        .reduce((sum, s) => sum + sourceTons(s), 0);

      return {
        kpis: [
          { label: "Tổng phát thải các nguồn", value: `${formatNum(totalTons, 3)} tCO₂e` },
          { label: "Phạm vi 1 (Scope 1)", value: `${formatNum(s1, 3)} tCO₂e` },
          { label: "Phạm vi 2 (Scope 2)", value: `${formatNum(s2, 3)} tCO₂e` },
          { label: "Phạm vi 3 (Scope 3)", value: `${formatNum(s3, 3)} tCO₂e` },
        ],
        chartBars: [
          { label: "Phạm vi 1", value: Number(s1.toFixed(3)), unit: "tCO₂e" },
          { label: "Phạm vi 2", value: Number(s2.toFixed(3)), unit: "tCO₂e" },
          { label: "Phạm vi 3", value: Number(s3.toFixed(3)), unit: "tCO₂e" },
        ],
        summaryRows: rows,
        detailRows: rows,
      };
    }

    if (reportId === "alerts") {
      const rows: Record<string, { display: string; raw: ExcelCellValue }>[] = periodAlerts.map(
        (ev) => {
          const deliveryText = alertDeliveryText(ev);
          const cat = alertCategory(ev.parameter, ev.category);
          const storedSev =
            ev.severity === "critical" || ev.severity === "info" ? ev.severity : "warning";
          const sev = resolveConfiguredSeverity(cat, storedSev, alertCfg, ev.parameter);
          const sevLabel =
            sev === "critical" ? "Nghiêm trọng" : sev === "warning" ? "Cảnh báo" : "Thông tin";
          const declared = declaredParams.find((p) => p.key === ev.parameter);
          const paramMeta = METER_PARAMETERS.find((p) => p.key === ev.parameter) ?? (declared
            ? { name: declared.label, unit: declared.unit }
            : undefined);
          const unit = ev.unit || paramMeta?.unit || "";
          const timeText = formatStoredVietnam(ev.occurredAt) ?? ev.occurredAt;

          return {
            timestamp: { display: timeText, raw: timeText },
            severity: { display: sevLabel, raw: sevLabel },
            point: {
              display: ev.pointName ?? ev.pointCode ?? ev.meterPointId ?? "--",
              raw: ev.pointName ?? ev.pointCode ?? ev.meterPointId ?? "--",
            },
            parameter: {
              display: paramMeta ? `${ev.parameter} (${paramMeta.name})` : ev.parameter,
              raw: ev.parameter,
            },
            value: {
              display: isConnectivityEvent(ev) ? alertValueText(ev) : `${ev.value}${unit ? ` ${unit}` : ""}`,
              raw: ev.value,
            },
            threshold: {
              display: ev.thresholdValue != null ? `${ev.thresholdValue}${unit ? ` ${unit}` : ""}` : "--",
              raw: ev.thresholdValue ?? "--",
            },
            delivery: { display: deliveryText, raw: deliveryText },
            message: {
              display: ev.message ?? `Cảnh báo thông số ${ev.parameter}`,
              raw: ev.message ?? `Cảnh báo thông số ${ev.parameter}`,
            },
          };
        },
      );

      const critCount = rows.filter((r) => r.severity.raw === "Nghiêm trọng").length;
      const warnCount = rows.filter((r) => r.severity.raw === "Cảnh báo").length;
      const infoCount = rows.filter((r) => r.severity.raw === "Thông tin").length;

      return {
        kpis: [
          { label: "Tổng cảnh báo trong kỳ", value: `${rows.length} lần` },
          { label: "Mức độ Nghiêm trọng", value: `${critCount} lần` },
          { label: "Mức độ Cảnh báo", value: `${warnCount} lần` },
          { label: "Mức độ Thông tin", value: `${infoCount} lần` },
        ],
        chartBars: [
          { label: "Nghiêm trọng", value: critCount, unit: "lần" },
          { label: "Cảnh báo", value: warnCount, unit: "lần" },
          { label: "Thông tin", value: infoCount, unit: "lần" },
        ],
        summaryRows: rows,
        detailRows: rows,
      };
    }

    // reportId === "comparison"
    // Mức trung bình để so giữa các điểm đo: tính trên mọi điểm đang chọn, kể cả điểm con.
    const averageOf = (read: (m: (typeof meterCalculations)[number]) => number) =>
      meterCalculations.length > 0 ? meterCalculations.reduce((s, m) => s + read(m), 0) / meterCalculations.length : 0;
    const avgKwh = averageOf((m) => m.totalKwh);
    const avgCost = averageOf((m) => m.totalVnd);

    const comparisonRows: Record<string, { display: string; raw: ExcelCellValue }>[] =
      meterCalculations.map((item) => {
        const currentKwh = item.totalKwh;
        const currentCost = item.totalVnd;
        const current = {
          target: {
            display: `(${item.meter.code}) ${item.meter.name}`,
            raw: `(${item.meter.code}) ${item.meter.name}`,
          },
          currentKwh: {
            display: `${formatNum(currentKwh, 3)} kWh`,
            raw: Number(currentKwh.toFixed(3)),
          },
          currentCost: {
            display: `${formatVnd(currentCost)} VNĐ`,
            raw: Math.round(currentCost),
          },
        };
        const base = baseline ? baseline.amounts.get(item.meter.id) : { amount: avgKwh, cost: avgCost };
        if (!base) {
          const empty = { display: "—", raw: "" };
          const note = missingBaselineText(Boolean(baseline?.loading));
          return {
            ...current,
            baseKwh: empty,
            diffKwh: empty,
            diffPct: empty,
            baseCost: empty,
            diffCost: empty,
            trend: { display: note, raw: note },
          };
        }
        const { amount: baseKwh, cost: baseCost } = base;
        const diffKwh = currentKwh - baseKwh;
        const diffPct = changePercent(currentKwh, baseKwh);
        const diffCost = currentCost - baseCost;
        const trendLabel = trendText(diffPct, base.since, (value) => formatNum(value, 1));

        return {
          ...current,
          baseKwh: {
            display: `${formatNum(baseKwh, 3)} kWh`,
            raw: Number(baseKwh.toFixed(3)),
          },
          diffKwh: {
            display: `${diffKwh >= 0 ? "+" : ""}${formatNum(diffKwh, 3)} kWh`,
            raw: Number(diffKwh.toFixed(3)),
          },
          diffPct:
            diffPct === null
              ? { display: "—", raw: "" }
              : { display: `${diffPct >= 0 ? "+" : ""}${formatNum(diffPct, 1)}%`, raw: Number(diffPct.toFixed(1)) },
          baseCost: {
            display: `${formatVnd(baseCost)} VNĐ`,
            raw: Math.round(baseCost),
          },
          diffCost: {
            display: `${diffCost >= 0 ? "+" : ""}${formatVnd(diffCost)} VNĐ`,
            raw: Math.round(diffCost),
          },
          trend: { display: trendLabel, raw: trendLabel },
        };
      });

    return {
      kpis: [
        { label: "Sản lượng kỳ báo cáo", value: `${formatNum(grandTotalKwh, 3)} kWh` },
        { label: "Chi phí kỳ báo cáo", value: `${formatVnd(grandTotalVnd)} VNĐ` },
        {
          label: "Số điểm đo đối chiếu",
          value: `${meterCalculations.length} điểm đo`,
        },
        { label: "Chế độ đối chiếu", value: BASELINE_LABEL[comparisonBaseline] },
      ],
      chartBars: meterCalculations.map((m) => ({
        label: m.meter.name,
        value: Number(m.totalKwh.toFixed(3)),
        unit: "kWh",
      })),
      summaryRows: comparisonRows,
      detailRows: comparisonRows,
    };
  }, [
    baseline,
    comparisonBaseline,
    countedIds,
    ghgSources,
    meterCalculations,
    periodSlots,
    timeFilter,
    periodLabel,
    reportId,
    userAlertSettings,
    voltageLevel,
    electricReport,
    reportUtility,
    utilityUnit,
    declaredParams,
    utilityCalcs,
    periodAlerts,
    customBands,
    reportBands,
  ]);

  /** Mẫu kéo thả riêng của loại báo cáo đang xem (không có = bố cục chuẩn). */
  const design: ReportDesign | undefined = reportConfig.designs?.[reportId];
  const renderData = useMemo<ReportRenderData>(() => {
    const tokens: Record<string, string> = {
      ...headerFooterTokens(headerFooter),
      ...exportTimeTokens(),
      project: projectName,
      reportTitle: title,
      formCode: headerFooter.formCode,
      templateName: templateLabel,
      period: dataPeriodLabel,
      utility: reportUtility,
      meters: selectedMeters.map((m) => `(${m.code}) ${m.name}`).join(", ") || "Tất cả điểm đo",
      meterCount: String(selectedMeters.length),
    };
    builtReportData.kpis.slice(0, 4).forEach((kpi, index) => {
      tokens[`kpi${index + 1}`] = kpi.value;
    });
    return {
      title: `${title} - ${projectName}`,
      tokens,
      kpis: builtReportData.kpis,
      chartBars: builtReportData.chartBars,
      summaryRows: builtReportData.summaryRows,
      detailRows: builtReportData.detailRows,
      visibleFields: visibleColumns,
      allowedFields: activeFields,
      hide: { chart: chart !== "Có", summary: summary !== "Có", detail: detail !== "Có" },
    };
  }, [
    activeFields,
    builtReportData,
    chart,
    dataPeriodLabel,
    detail,
    headerFooter,
    projectName,
    reportUtility,
    selectedMeters,
    summary,
    templateLabel,
    title,
    visibleColumns,
  ]);

  /** Lưu mẫu tự thiết kế vào cấu hình riêng của dự án (đọc lại bản mới nhất để không ghi đè phần khác). */
  const saveDesigns = async (designs: Partial<Record<ReportTypeId, ReportDesign>>) => {
    try {
      const settings = await hydrateProjectSettings(projectId, { force: true });
      let latest = readReportConfig(settings as Record<string, unknown>);
      // Dự án cũ còn liên kết trực tiếp với mẫu thư viện: chép mẫu vào dự án trước, nếu không lần mở sau mẫu thư viện
      // sẽ đè lên bản vừa thiết kế.
      const linked = libraryTemplates.find((item) => item.id === latest.templateId);
      if (linked) latest = copyTemplateIntoConfig(latest, linked);
      const saved: ReportConfig = { ...latest, designs, templateId: undefined };
      await saveProjectSettings(projectId, { reportConfig: saved });
      setTemplateId("");
      setBaseConfig(saved);
      setReportConfig((current) => ({ ...current, designs }));
      return true;
    } catch {
      return false;
    }
  };

  // Xuất file Excel (.xlsx) theo đúng mẫu và các trường dữ liệu đã chọn
  const handleExportExcel = () => {
    const activeRows =
      detail === "Có" && builtReportData.detailRows.length > 0
        ? builtReportData.detailRows
        : builtReportData.summaryRows;

    // Mẫu tự thiết kế: Excel theo cột (thứ tự, tên) của bảng tương ứng trong mẫu.
    const source = activeRows === builtReportData.detailRows ? "detail" : "summary";
    const designTable = design?.blocks.find((item) => item.type === "table" && item.source === source);
    const excelColumns =
      designTable?.type === "table" ? resolveTableColumns(designTable.columns, renderData) : visibleColumns;

    exportToExcel({
      filename: `${report.id}-${projectId}-${periodLabel}`,
      sheetName: report.name,
      title: `${headerFooter.companyName} — ${title}`,
      subtitle: `Dự án: ${projectName} | Mã biểu mẫu: ${headerFooter.formCode} | Kỳ báo cáo: ${dataPeriodLabel} | Bộ phận: ${headerFooter.department}`,
      columns: excelColumns.map((col) => ({
        header: col.label,
        width: Math.max(18, col.label.length + 6),
      })),
      rows: activeRows.map((row) =>
        excelColumns.map((col) => row[col.key]?.raw ?? ""),
      ),
    });
  };

  // Xuất / In PDF chuẩn A4 có Header, Biểu đồ, Bảng theo trường dữ liệu đã chọn và Footer chữ ký.
  // Trang in ghép từ chuỗi HTML: tên, tiêu đề, nội dung… đều phải qua escapeHtml.
  const handleExportPdf = () => {
    if (design) {
      printReportHtml(
        renderReportHtml(design, { ...renderData, tokens: { ...renderData.tokens, ...exportTimeTokens() } }),
      );
      return;
    }
    const now = vietnamNow();
    const exportedAt = `${String(now.day).padStart(2, "0")}/${String(now.month).padStart(2, "0")}/${now.year}`;
    const selectedMeterNames =
      selectedMeters.map((m) => `(${m.code}) ${m.name}`).join(", ") || "Tất cả điểm đo";

    const renderTableHtml = (
      sectionTitle: string,
      rows: Record<string, { display: string; raw: ExcelCellValue }>[],
    ) => {
      if (rows.length === 0) {
        return `<div style="margin-top:18px"><h3 style="font-size:13px;margin:0 0 8px;color:#0f172a;text-transform:uppercase">${sectionTitle}</h3><p style="font-size:12px;color:#64748b">Không có bản ghi dữ liệu trong kỳ đã chọn.</p></div>`;
      }
      const thHtml = visibleColumns
        .map(
          (col) =>
            `<th style="border:1px solid #cbd5e1;background:#f1f5f9;padding:7px 9px;font-size:11px;text-align:${col.align === "right" ? "right" : "left"};color:#1e293b">${escapeHtml(col.label)}</th>`,
        )
        .join("");
      const trHtml = rows
        .map(
          (r) =>
            `<tr>${visibleColumns
              .map(
                (col) =>
                  `<td style="border:1px solid #e2e8f0;padding:6px 9px;font-size:11.5px;text-align:${col.align === "right" ? "right" : "left"};color:#334155">${escapeHtml(cellText(r, col.key))}</td>`,
              )
              .join("")}</tr>`,
        )
        .join("");
      return `<div style="margin-top:18px">
        <h3 style="font-size:13px;margin:0 0 8px;color:#0f172a;text-transform:uppercase;break-after:avoid">${sectionTitle}</h3>
        <table style="width:100%;border-collapse:collapse">${`<thead><tr>${thHtml}</tr></thead><tbody>${trHtml}</tbody>`}</table>
      </div>`;
    };

    const kpiHtml = builtReportData.kpis
      .map(
        (k) =>
          `<div style="flex:1;min-width:140px;border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;background:#f8fafc">
            <div style="font-size:10px;color:#64748b;text-transform:uppercase;font-weight:600">${escapeHtml(k.label)}</div>
            <div style="font-size:15px;font-weight:700;color:#059669;margin-top:4px">${escapeHtml(keepNumbers(k.value))}</div>
          </div>`,
      )
      .join("");

    const chartHtml =
      chart === "Có" && builtReportData.chartBars.length > 0
        ? `<div style="margin-top:18px;border:1px solid #e2e8f0;border-radius:8px;padding:14px;font-size:11px">
            <div style="font-size:12px;font-weight:700;color:#0f172a;margin-bottom:10px;text-transform:uppercase;break-after:avoid">Biểu đồ trực quan theo kỳ báo cáo</div>
            ${chartBarsHtml(builtReportData.chartBars)}
          </div>`
        : "";

    // print-color-adjust: không có thì trình duyệt bỏ màu nền khi in, biểu đồ mất hết các thanh.
    const html = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(title)} - ${escapeHtml(projectName)}</title>
  <style>
    @page { size: A4 landscape; margin: 14mm; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body { font-family: Inter, "Segoe UI", Arial, sans-serif; color: #0f172a; margin: 0; padding: 0; }
  </style>
</head>
<body>
  <!-- HEADER BÁO CÁO -->
  <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #059669;padding-bottom:12px;margin-bottom:16px">
    <div>
      <div style="font-size:13px;font-weight:700;color:#059669">${escapeHtml(headerFooter.companyName)}</div>
      <div style="font-size:12px;font-weight:600;color:#334155;margin-top:2px">Cơ sở / Dự án: ${escapeHtml(projectName)}</div>
      <div style="font-size:11px;color:#64748b;margin-top:2px">Bộ phận: ${escapeHtml(headerFooter.department)}</div>
    </div>
    <div style="text-align:right;font-size:11px;color:#475569">
      <div><strong>Mã biểu mẫu:</strong> ${escapeHtml(headerFooter.formCode)}</div>
      <div style="margin-top:2px"><strong>Mẫu áp dụng:</strong> ${escapeHtml(templateLabel)}</div>
      <div style="margin-top:2px"><strong>Ngày trích xuất:</strong> ${exportedAt}</div>
    </div>
  </div>

  <!-- TIÊU ĐỀ BÁO CÁO -->
  <div style="text-align:center;margin-bottom:16px">
    <h1 style="font-size:20px;font-weight:800;margin:0;color:#0f172a;text-transform:uppercase">${escapeHtml(title)}</h1>
    <div style="font-size:12px;color:#475569;margin-top:4px">Kỳ dữ liệu: <strong>${escapeHtml(dataPeriodLabel)}</strong> · Điểm đo: <strong>${escapeHtml(selectedMeterNames)}</strong></div>
  </div>

  <!-- KPI TỔNG QUAN -->
  <div style="display:flex;gap:10px;flex-wrap:wrap">${kpiHtml}</div>

  ${chartHtml}
  ${summary === "Có" ? renderTableHtml("I. Bảng dữ liệu tổng hợp", builtReportData.summaryRows) : ""}
  ${detail === "Có" ? renderTableHtml("II. Bảng dữ liệu chi tiết", builtReportData.detailRows) : ""}

  <!-- FOOTER CHỮ KÝ & GHI CHÚ -->
  <div style="margin-top:28px;border-top:1px solid #cbd5e1;padding-top:14px;page-break-inside:avoid">
    <div style="display:grid;grid-template-columns:repeat(3,1fr);text-align:center;font-size:12px;color:#1e293b">
      <div>
        <div style="font-weight:700">${escapeHtml(headerFooter.preparedByTitle)}</div>
        <div style="font-size:10.5px;color:#64748b;margin-top:2px">(Ký, ghi rõ họ tên)</div>
        <div style="height:56px"></div>
      </div>
      <div>
        <div style="font-weight:700">${escapeHtml(headerFooter.reviewedByTitle)}</div>
        <div style="font-size:10.5px;color:#64748b;margin-top:2px">(Ký, ghi rõ họ tên)</div>
        <div style="height:56px"></div>
      </div>
      <div>
        <div style="font-weight:700">${escapeHtml(headerFooter.approvedByTitle)}</div>
        <div style="font-size:10.5px;color:#64748b;margin-top:2px">(Ký, đóng dấu)</div>
        <div style="height:56px"></div>
      </div>
    </div>
    <div style="margin-top:10px;font-size:10.5px;color:#64748b;display:flex;justify-content:space-between;border-top:1px dashed #e2e8f0;padding-top:6px">
      <span>${escapeHtml(headerFooter.footerNote)}</span>
      <span>${escapeHtml(headerFooter.formCode)} · ${exportedAt}</span>
    </div>
  </div>
</body>
</html>`;

    const win = window.open("", "_blank");
    if (win) {
      win.document.write(html);
      win.document.close();
      win.focus();
      win.print();
    }
  };

  const handlePrimaryExport = () => {
    if (format === ".xlsx") {
      handleExportExcel();
    } else {
      handleExportPdf();
    }
  };

  const previewChart = chartLayout(builtReportData.chartBars);

  // Dự án mới: quản trị viên chưa chọn mẫu báo cáo → chưa có loại báo cáo / trường dữ liệu nào.
  if (reportConfigured === false) {
    return (
      <div className="flex h-full min-h-0 items-center justify-center bg-canvas p-6">
        <div className="max-w-md rounded-card border border-line/70 bg-surface px-6 py-8 text-center shadow-card">
          <h1 className="text-[17px] leading-6 font-semibold text-ink">Dự án chưa có mẫu báo cáo</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            Quản trị viên chưa chọn mẫu báo cáo cho dự án này. Vui lòng liên hệ quản trị viên để được cấu hình
            (Sửa dự án → Cấu hình báo cáo → chọn mẫu từ Thư viện báo cáo).
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="h-full min-h-0 bg-canvas">
      <div className="mx-auto flex h-full min-h-0 w-full max-w-[1920px] flex-col md:flex-row md:gap-4 md:p-4 lg:px-8 lg:py-5">
      {/* Thanh chọn loại báo cáo & mẫu trên Mobile */}
      <div className="flex shrink-0 flex-col gap-2 border-b border-line bg-surface px-3 py-2.5 md:hidden">
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-ink">Danh sách báo cáo</span>
          <span className="max-w-[210px] truncate text-xs text-muted" title={templateLabel}>
            Mẫu: {templateLabel}
          </span>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5 scrollbar-none">
          {visibleReports.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={item.id === reportId}
              onClick={() => pickReport(item.id)}
              className={pillTab(item.id === reportId)}
            >
              {item.name}
            </button>
          ))}
        </div>
      </div>

      {/* Danh sách loại báo cáo trên Desktop / Tablet */}
      <aside className={`hidden max-h-full w-[232px] shrink-0 flex-col self-start overflow-y-auto p-4 md:flex lg:w-[272px] lg:p-5 ${CARD}`}>
        <h1 className="text-[17px] leading-6 font-semibold text-ink">Danh sách báo cáo</h1>
        {/* Mẫu do quản trị viên chọn (Sửa dự án → Cấu hình báo cáo), đã chép vào cấu hình của dự án. */}
        <p className="mt-1 text-xs leading-5 text-muted">
          {visibleReports.length} loại báo cáo · Mẫu báo cáo áp dụng:{" "}
          <span className="font-medium text-ink-2">{templateLabel}</span>
        </p>
        <nav className="mt-3 space-y-1">
          {visibleReports.map((item) => {
            const active = item.id === reportId;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? "page" : undefined}
                onClick={() => pickReport(item.id)}
                className={`flex w-full items-center gap-3 rounded-xl p-2.5 text-left transition-colors ${
                  active ? "bg-ok-soft" : "hover:bg-subtle"
                }`}
              >
                <ReportTypeIcon id={item.id} active={active} />
                <span className="min-w-0">
                  <span className={`block text-sm leading-5 ${active ? "font-semibold text-brand" : "font-medium text-ink"}`}>
                    {item.name}
                  </span>
                  <span className="block text-xs text-ink-2">
                    {item.id === reportId
                      ? visibleColumns.length
                      : (fieldsByReport[item.id] ?? reportConfig.allowedFields[item.id]).filter(
                          (key) => key !== PARAM_FIELD_PREFIX && !key.startsWith(`${BAND_FIELD_PREFIX}*`),
                        ).length}{" "}
                    trường
                  </span>
                </span>
              </button>
            );
          })}
        </nav>
      </aside>

      {/* Nội dung chính; lề âm để bóng của thẻ không bị cắt khi cuộn */}
      <div className="min-w-0 flex-1 space-y-4 overflow-y-auto p-3 card-scroll md:-mt-2 md:-mr-3 md:-ml-3 md:pt-2 md:pr-0 md:pb-4 md:pl-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <h2 className="text-xl leading-8 font-semibold tracking-[-0.015em] text-ink sm:text-[26px] sm:leading-9">{report.name}</h2>
            <span className="rounded-full border border-line bg-surface px-3 py-1 text-xs font-medium text-ink-2">
              Mã mẫu: {headerFooter.formCode}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
            {canDesign ? (
              <button type="button" onClick={() => setDesigning(true)} className={BTN_WHITE}>
                <DesignIcon />
                Thiết kế mẫu
              </button>
            ) : null}
            <button
              type="button"
              aria-pressed={showHeaderFooterEditor}
              onClick={() => setShowHeaderFooterEditor((v) => !v)}
              className={`${BTN_WHITE} ${showHeaderFooterEditor ? BTN_ON : ""}`}
            >
              <HeaderFooterIcon />
              Đầu trang & chân trang
            </button>
            <button
              type="button"
              aria-pressed={showPreview}
              onClick={() => setShowPreview((v) => !v)}
              className={`${BTN_WHITE} ${showPreview ? BTN_ON : ""}`}
            >
              <EyeIcon />
              Xem trước
            </button>
            <ActionMenu
              label="Xuất báo cáo"
              icon={<DownloadIcon />}
              items={[
                { label: "Excel (.xlsx)", hint: "Bảng tính để xử lý tiếp", icon: <DownloadIcon />, onClick: handleExportExcel },
                { label: "PDF (.pdf)", hint: "Bản in theo mẫu báo cáo", icon: <FileIcon />, onClick: handleExportPdf },
              ]}
            />
          </div>
        </div>

        {/* Kỳ báo cáo (Ngày, Tháng, Năm, Tùy chọn từ giờ đến ngày/năm) */}
        <section aria-label="Khoảng thời gian trích xuất báo cáo" className={`relative z-10 flex flex-wrap items-center gap-3 p-3 sm:px-5 sm:py-4 ${CARD}`}>
                <TimeFilterBar
                  value={timeFilter}
                  onChange={(next) => {
                    filterTouched.current = true;
                    setTimeFilter(next);
                  }}
                />
                {reportId === "comparison" ? (
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] text-ink-2">Kỳ đối chiếu:</span>
                    <CustomSelect
                      value={comparisonBaseline}
                      onChange={(e) =>
                        setComparisonBaseline(e.target.value as ComparisonBaseline)
                      }
                      className="h-10 rounded-control border border-line bg-surface px-3 text-[13px] font-medium text-ink outline-none focus:border-brand"
                    >
                      <option value="prev_period">Kỳ liền kề trước đó</option>
                      <option value="prev_month">Cùng kỳ tháng trước</option>
                      <option value="prev_year">Cùng kỳ năm trước</option>
                      <option value="between_meters">So sánh với trung bình các điểm đo</option>
                    </CustomSelect>
                  </div>
                ) : null}
        </section>

        {/* Khung Thiết lập Header & Footer của mẫu báo cáo (mở khi bấm nút) */}
          {showHeaderFooterEditor ? (
            <div className={`relative p-4 sm:p-5 ${CARD}`}>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[17px] leading-6 font-semibold text-ink">
                    Đầu trang & chân trang mẫu báo cáo
                  </p>
                  <p className="text-xs text-ink-2">
                    Dùng cho bản xem trước và file PDF/Excel. Tùy chỉnh tên đơn vị, mã biểu mẫu, bộ phận lập và các chức danh ký duyệt ở chân báo cáo.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveTemplateConfig()}
                  disabled={savingTemplate}
                  className={BTN_PRIMARY}
                >
                  {savingTemplate ? "Đang lưu..." : "Lưu đầu trang & chân trang"}
                </button>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <label className="block">
                  <span className="mb-1.5 block text-[13px] font-medium text-ink-2">
                    Tên đơn vị / Header trên
                  </span>
                  <input
                    value={headerFooter.companyName}
                    onChange={(e) =>
                      setHeaderFooter((prev) => ({ ...prev, companyName: e.target.value }))
                    }
                    className="h-10 w-full rounded-control border border-line bg-surface px-3 text-sm font-semibold text-ink outline-none focus:border-brand"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[13px] font-medium text-ink-2">
                    Bộ phận / Phòng ban lập
                  </span>
                  <input
                    value={headerFooter.department}
                    onChange={(e) =>
                      setHeaderFooter((prev) => ({ ...prev, department: e.target.value }))
                    }
                    className="h-10 w-full rounded-control border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-brand"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[13px] font-medium text-ink-2">
                    Mã biểu mẫu (Header phải)
                  </span>
                  <input
                    value={headerFooter.formCode}
                    onChange={(e) =>
                      setHeaderFooter((prev) => ({ ...prev, formCode: e.target.value }))
                    }
                    className="h-10 w-full rounded-control border border-line bg-surface px-3 text-sm tabular-nums font-semibold text-ink outline-none focus:border-brand"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[13px] font-medium text-ink-2">
                    Chức danh cột ký 1 (Footer)
                  </span>
                  <input
                    value={headerFooter.preparedByTitle}
                    onChange={(e) =>
                      setHeaderFooter((prev) => ({ ...prev, preparedByTitle: e.target.value }))
                    }
                    className="h-10 w-full rounded-control border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-brand"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[13px] font-medium text-ink-2">
                    Chức danh cột ký 2 (Footer)
                  </span>
                  <input
                    value={headerFooter.reviewedByTitle}
                    onChange={(e) =>
                      setHeaderFooter((prev) => ({ ...prev, reviewedByTitle: e.target.value }))
                    }
                    className="h-10 w-full rounded-control border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-brand"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-[13px] font-medium text-ink-2">
                    Chức danh cột ký 3 (Footer)
                  </span>
                  <input
                    value={headerFooter.approvedByTitle}
                    onChange={(e) =>
                      setHeaderFooter((prev) => ({ ...prev, approvedByTitle: e.target.value }))
                    }
                    className="h-10 w-full rounded-control border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-brand"
                  />
                </label>
                <label className="block sm:col-span-2 lg:col-span-3">
                  <span className="mb-1.5 block text-[13px] font-medium text-ink-2">
                    Ghi chú chân trang (Footer Note)
                  </span>
                  <input
                    value={headerFooter.footerNote}
                    onChange={(e) =>
                      setHeaderFooter((prev) => ({ ...prev, footerNote: e.target.value }))
                    }
                    className="h-10 w-full rounded-control border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-brand"
                  />
                </label>
              </div>
            </div>
          ) : null}

          {saveNotice ? (
            <p className="mt-2 text-right text-xs font-semibold text-brand">{saveNotice}</p>
          ) : null}

        <div className={showPreview ? "grid items-start gap-4 xl:grid-cols-[320px_minmax(0,1fr)]" : ""}>
          <div className={`grid gap-4 ${showPreview ? "lg:max-xl:grid-cols-2" : "lg:grid-cols-2"} items-start`}>
          {/* Chọn điểm đo: hiển thị sẵn để tích chọn (không cần mở ô chọn) */}
          <section className={`min-w-0 p-4 sm:p-5 ${CARD}`}>
            {projectMeterTypes.length > 1 ? (
              <div className="mb-3 flex flex-wrap items-center gap-2 border-b border-line pb-3">
                <span className="text-[13px] font-medium text-ink-2">Loại điểm đo</span>
                {projectMeterTypes.map((type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => changeUtility(type)}
                    aria-pressed={type === reportUtility}
                    className={pillTab(type === reportUtility)}
                  >
                    {type}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[17px] leading-6 font-semibold text-ink">
                Điểm đo{" "}
                <span className="text-[13px] font-normal text-ink-2 tabular-nums">
                  {selectedMeters.length}/{utilityMeters.length}
                </span>
              </h3>
              <div className={SEG_GROUP}>
                <button
                  type="button"
                  onClick={() =>
                    setSelectedMeterIds((list) => Array.from(new Set([...list, ...utilityMeters.map((m) => m.id)])))
                  }
                  disabled={utilityMeters.length === 0 || selectedMeters.length >= utilityMeters.length}
                  className={SEG_BTN}
                >
                  Chọn tất cả
                </button>
              </div>
            </div>
            {utilityMeters.length === 0 ? (
              <p className="py-2 text-xs text-muted">Dự án chưa có điểm đo loại {reportUtility}.</p>
            ) : (
              <div className={CHECK_LIST}>
                {utilityMeters.map((item) => {
                  const checked = selectedMeterIds.includes(item.id);
                  return (
                    <label
                      key={item.id}
                      title={`(${item.code}) ${item.name}`}
                      className={CHECK_ROW}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleMeter(item.id)}
                        className="check-box"
                      />
                      <span className="truncate">
                        <span className="font-normal text-muted">({item.code})</span> {item.name}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </section>

          {/* Chọn các trường dữ liệu (cột) xuất vào file mẫu, và bố cục báo cáo */}
          <section className={`min-w-0 p-4 sm:p-5 ${CARD}`}>
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[17px] leading-6 font-semibold text-ink">
                Trường dữ liệu{" "}
                <span className="text-[13px] font-normal text-ink-2 tabular-nums">
                  {activeFields.filter((f) => selectedFieldKeys.includes(f.key)).length}/{activeFields.length}
                </span>
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {fieldsNotice ? (
                  <span className={`font-semibold ${fieldsNotice.ok ? "text-ok" : "text-bad"}`} role="status">
                    {fieldsNotice.text}
                  </span>
                ) : null}
                <div className={SEG_GROUP}>
                  <button
                    type="button"
                    onClick={selectAllFields}
                    disabled={activeFields.every((f) => selectedFieldKeys.includes(f.key))}
                    className={SEG_BTN}
                  >
                    Chọn tất cả
                  </button>
                  <button type="button" onClick={resetDefaultFields} className={SEG_BTN}>
                    Mặc định
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSaveFields()}
                  disabled={savingFields}
                  title="Lưu các trường đang tích để lần sau mở báo cáo không phải chọn lại"
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 font-medium text-ink transition-colors hover:bg-subtle disabled:opacity-70"
                >
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                    <path d="M5 4h11l3 3v13H5z" />
                    <path d="M8 4v5h7V4M8 20v-6h8v6" />
                  </svg>
                  {savingFields ? "Đang lưu..." : "Lưu lựa chọn"}
                </button>
              </div>
            </div>
            {!electricReport && (declaredParams.length === 0 || !declaredParams.some((p) => p.cumulative)) ? (
              <p className="mb-2.5 rounded-xl bg-caution-soft px-3 py-2 text-[13px] leading-relaxed text-caution">
                {declaredParams.length === 0
                  ? `Đồng hồ loại ${reportUtility} chưa khai báo thông số đo nào. `
                  : `Đồng hồ loại ${reportUtility} chưa có thông số đánh dấu "Cộng dồn" nên chưa tính được sản lượng tiêu thụ. `}
                Khai báo ở Danh sách đồng hồ → đồng hồ loại {reportUtility} → Hàm nhận dữ liệu từ gateway.
              </p>
            ) : null}
            <div className={CHECK_LIST}>
              {activeFields.map((field) => {
                const checked = selectedFieldKeys.includes(field.key);
                return (
                  <label
                    key={field.key}
                    className={CHECK_ROW}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleField(field.key)}
                      className="check-box"
                    />
                    <span className="truncate">{field.label}</span>
                  </label>
                );
              })}
            </div>
            <div className="mt-4 space-y-3.5 border-t border-line pt-4">
              <label className="block">
                <span className="mb-1.5 block text-sm text-ink">Tiêu đề báo cáo</span>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="h-10 w-full rounded-control border border-line bg-surface px-3 text-sm font-medium text-ink outline-none focus:border-brand"
                />
              </label>
              <YesNoSwitch label="Hiển thị biểu đồ" value={chart} onChange={setChart} />
              <YesNoSwitch label="Bảng dữ liệu tổng hợp" value={summary} onChange={setSummary} />
              <YesNoSwitch label="Bảng dữ liệu chi tiết" value={detail} onChange={setDetail} />
              <div>
                <span className="mb-1.5 block text-sm text-ink">Định dạng xuất mặc định</span>
                <div className="flex flex-wrap items-center gap-2 [&>*]:flex-1">
                  <CustomSelect
                    value={format}
                    onChange={(e) => setFormat(e.target.value as Format)}
                    aria-label="Định dạng xuất mặc định"
                    className="h-10 min-w-[190px] rounded-control border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-brand"
                  >
                    <option value=".pdf">.pdf (Bản in chuẩn A4)</option>
                    <option value=".xlsx">.xlsx (Bảng tính Excel)</option>
                  </CustomSelect>
                  <button type="button" onClick={handlePrimaryExport} className={`${BTN_PRIMARY} whitespace-nowrap`}>
                    <DownloadIcon />
                    Xuất báo cáo ({format})
                  </button>
                </div>
              </div>
            </div>
          </section>
          </div>

          {/* Bản xem trước báo cáo trước khi xuất */}
          {showPreview ? (
            <section className="min-w-0 rounded-card border border-line bg-subtle/70 p-3 sm:p-5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 sm:mb-4">
                <h3 className="text-[17px] leading-6 font-semibold text-ink">
                  Xem trước <span className="text-[13px] font-normal text-muted">({templateLabel})</span>
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportExcel}
                    className="h-8 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-subtle transition-colors"
                  >
                    Tải file .xlsx
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPdf}
                    className="h-8 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-subtle transition-colors"
                  >
                    In / Xuất .pdf
                  </button>
                </div>
              </div>

            {design ? (
              <div className="overflow-auto">
                <ReportPaper html={renderReportHtml(design, renderData, { screen: true })} design={design} zoom={80} />
              </div>
            ) : (
            <div className="rounded-xl border border-line/70 bg-surface p-4 shadow-card sm:p-7">
            {/* Đầu trang mẫu báo cáo */}
            <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
              <div className="min-w-0 flex-[1_1_240px]">
                <p className="text-sm font-semibold text-brand">
                  {headerFooter.companyName}
                </p>
                <p className="mt-0.5 text-xs font-semibold text-ink-2">
                  Cơ sở / Dự án: <span className="font-semibold text-ink">{projectName}</span>
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  Bộ phận lập: {headerFooter.department}
                </p>
              </div>
              <div className="text-left sm:text-right text-xs text-ink-2">
                <p>
                  <span className="font-semibold text-ink">Mã biểu mẫu:</span>{" "}
                  <span className="tabular-nums font-semibold text-brand">
                    {headerFooter.formCode}
                  </span>
                </p>
                <p className="mt-0.5">
                  <span className="font-semibold text-ink">Mẫu báo cáo:</span> {templateLabel}
                </p>
                <p className="mt-0.5">
                  <span className="font-semibold text-ink">Kỳ báo cáo:</span> {periodLabel}
                </p>
              </div>
            </header>

            {/* TIÊU ĐỀ CHÍNH */}
            <div className="my-4 sm:my-5 text-center">
              <h3 className="text-base sm:text-xl font-semibold text-ink">
                {title}
              </h3>
              <p className="mt-1 text-xs text-muted">
                Kỳ dữ liệu: <strong className="text-ink-2">{dataPeriodLabel}</strong> · Điểm đo:{" "}
                <strong className="text-ink-2">
                  {selectedMeters.map((m) => m.name).join(", ") || "Tất cả điểm đo"}
                </strong>
              </p>
            </div>

            {/* KPI TỔNG QUAN */}
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3 2xl:grid-cols-4">
              {builtReportData.kpis.map((kpi) => (
                <div
                  key={kpi.label}
                  className="rounded-xl border border-line bg-subtle/60 px-3 py-2 sm:px-3.5 sm:py-2.5"
                >
                  <p className="text-xs font-medium text-ink-2">
                    {kpi.label}
                  </p>
                  <p className="mt-1 text-sm font-semibold text-ink tabular-nums sm:text-base">{keepNumbers(kpi.value)}</p>
                </div>
              ))}
            </div>

            {/* BIỂU ĐỒ TRONG BẢN XEM TRƯỚC */}
            {chart === "Có" && previewChart.rows.length > 0 ? (
              <div className="mt-5 rounded-xl border border-line bg-ok-soft/25 p-3 sm:p-4">
                <p className="mb-3 text-[17px] leading-6 font-semibold text-ink">
                  Biểu đồ trực quan theo kỳ báo cáo
                </p>
                <div className="text-xs" style={{ columns: previewChart.columns, columnGap: 28 }}>
                  {previewChart.rows.map((row, idx) => (
                    <div
                      key={`${row.label}-${idx}`}
                      className="flex items-center gap-2 py-1 sm:gap-3"
                      style={{ breakInside: "avoid" }}
                    >
                      <span className="shrink-0 truncate font-medium text-ink-2" style={{ width: previewChart.labelWidth }}>
                        {row.label}
                      </span>
                      <div className="h-3.5 flex-1 overflow-hidden rounded-md bg-meter-track">
                        <div className="h-full rounded-md bg-brand transition-all" style={{ width: `${row.pct}%` }} />
                      </div>
                      <span
                        className="shrink-0 whitespace-nowrap text-right font-semibold tabular-nums text-ink"
                        style={{ width: previewChart.valueWidth }}
                      >
                        {row.text}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* BẢNG DỮ LIỆU TỔNG HỢP */}
            {summary === "Có" ? (
              <div className="mt-5">
                <h4 className="mb-2 text-[17px] leading-6 font-semibold text-ink">
                  I. Bảng dữ liệu tổng hợp ({builtReportData.summaryRows.length} dòng)
                </h4>
                <PreviewDataTable
                  columns={visibleColumns}
                  rows={builtReportData.summaryRows}
                />
              </div>
            ) : null}

            {/* BẢNG DỮ LIỆU CHI TIẾT */}
            {detail === "Có" ? (
              <div className="mt-5">
                <h4 className="mb-2 text-[17px] leading-6 font-semibold text-ink">
                  II. Bảng dữ liệu chi tiết ({builtReportData.detailRows.length} dòng)
                </h4>
                <PreviewDataTable
                  columns={visibleColumns}
                  rows={builtReportData.detailRows}
                />
              </div>
            ) : null}

            {/* FOOTER MẪU BÁO CÁO (CHỮ KÝ & GHI CHÚ CHÂN TRANG) */}
            <footer className="mt-8 border-t border-line pt-5">
              <div className="grid grid-cols-3 gap-4 text-center text-xs text-ink">
                <div>
                  <p className="font-bold">{headerFooter.preparedByTitle}</p>
                  <p className="mt-0.5 text-xs text-muted">(Ký, ghi rõ họ tên)</p>
                  <div className="h-14" />
                </div>
                <div>
                  <p className="font-bold">{headerFooter.reviewedByTitle}</p>
                  <p className="mt-0.5 text-xs text-muted">(Ký, ghi rõ họ tên)</p>
                  <div className="h-14" />
                </div>
                <div>
                  <p className="font-bold">{headerFooter.approvedByTitle}</p>
                  <p className="mt-0.5 text-xs text-muted">(Ký, đóng dấu)</p>
                  <div className="h-14" />
                </div>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-line pt-3 text-xs text-muted">
                <span>{headerFooter.footerNote}</span>
                <span className="tabular-nums">{headerFooter.formCode}</span>
              </div>
            </footer>
            </div>
            )}
            </section>
          ) : null}
        </div>
      </div>
      </div>
      {designing ? (
        <ReportDesigner
          title="Thiết kế mẫu báo cáo"
          name={report.name}
          reports={[{ id: reportId, name: report.name, fields: activeFields, data: renderData }]}
          initialReport={reportId}
          designs={reportConfig.designs ?? {}}
          previewNote="Số liệu thật của kỳ đang chọn"
          onSave={saveDesigns}
          onClose={() => setDesigning(false)}
        />
      ) : null}
    </div>
  );
}

/** Cột thời điểm cảnh báo: được xuống dòng giữa ngày và giờ, nhường chỗ cho nội dung cảnh báo. */
const ALERT_TIME = "timestamp";

/** Chữ trong một ô của mẫu chuẩn (khung xem trước và bản in): con số không bị gãy dòng. */
function cellText(row: Record<string, { display: string }>, key: string) {
  const text = row[key]?.display ?? "—";
  return key === ALERT_TIME ? text : keepNumbers(text);
}

/**
 * Bề ngang tối thiểu của một cột (px): tiêu đề gọn trong khoảng ba dòng; cột chữ đủ một dòng cho tên ngắn, tên dài và
 * cả câu thì xuống vài dòng. Ô số không xuống dòng nên tự giữ đủ chỗ.
 */
function columnMinWidth({ label, align, key }: ReportFieldDef, rows: Record<string, { display: string }>[]) {
  const longest = align === "right" ? 0 : rows.reduce((max, row) => Math.max(max, row[key]?.display.length ?? 0), 0);
  const text = Math.min(longest, key === ALERT_TIME ? "31/12/2026".length : longest > 60 ? 36 : 22);
  return Math.max((label.length / 3) * 7, text * 6.5 + 13) + 20;
}

function PreviewDataTable({
  columns,
  rows,
}: {
  columns: ReportFieldDef[];
  rows: Record<string, { display: string; raw: ExcelCellValue }>[];
}) {
  if (rows.length === 0) {
    return (
      <p className="rounded-lg border border-line bg-subtle py-8 text-center text-xs text-muted">
        Chưa có dữ liệu trong khoảng thời gian đã chọn.
      </p>
    );
  }
  return (
    <div className="max-h-[380px] overflow-auto rounded-xl border border-line">
      {/* Khung hẹp thì bảng trượt ngang, số với đơn vị luôn nằm trên một dòng. */}
      <table className="w-full text-left text-[13px]">
        <thead className="sticky top-0 bg-table-head text-xs font-semibold text-table-head-ink">
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                className={`border-b border-line px-2.5 py-2.5 ${
                  col.align === "right" ? "text-right" : "text-left"
                }`}
                style={{ minWidth: columnMinWidth(col, rows) }}
              >
                {col.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.map((row, idx) => (
            <tr key={idx} className="hover:bg-subtle/60">
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={`px-2.5 py-2 text-ink-2 ${
                    col.align === "right" ? "text-right whitespace-nowrap tabular-nums" : ""
                  }`}
                >
                  {cellText(row, col.key)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Công tắc Có / Không của một phần trong báo cáo. */
function YesNoSwitch({ label, value, onChange }: { label: string; value: YesNo; onChange: (value: YesNo) => void }) {
  const on = value === "Có";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(on ? "Không" : "Có")}
      className="flex w-full items-center justify-between gap-3 rounded text-left text-sm text-ink focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
    >
      {label}
      <span aria-hidden className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${on ? "bg-brand" : "bg-line-strong"}`}>
        <span className={`absolute top-0.5 left-0.5 h-5 w-5 rounded-full bg-white shadow-xs transition-transform ${on ? "translate-x-5" : ""}`} />
      </span>
    </button>
  );
}

const REPORT_ICON: Record<ReportTypeId, { chip: string; path: string }> = {
  overview: { chip: "bg-ok-soft text-ok", path: "M6 3.5h8l4 4v13H6zM14 3.5v4h4M9 12h6M9 16h6" },
  energy: { chip: "bg-caution-soft text-caution", path: "M13 3 5.5 13.5H11L10 21l8-11h-5.5z" },
  cost: { chip: "bg-info-soft text-info", path: "M6 3.5h12v17l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6" },
  ghg: { chip: "bg-ok-soft text-ok", path: "M5 19c0-9 5-14 14-14 0 9-4.5 13.5-11 13.5M5 19c2-4 5-7 9-8.5" },
  alerts: { chip: "bg-bad-soft text-bad", path: "M6.5 9.5a5.5 5.5 0 0 1 11 0c0 5.5 2 7 2 7h-15s2-1.5 2-7M10 19.5a2 2 0 0 0 4 0" },
  comparison: { chip: "bg-info-soft text-info", path: "M4 8h13M13.5 4.5 17 8l-3.5 3.5M20 16H7M10.5 12.5 7 16l3.5 3.5" },
};

function ReportTypeIcon({ id, active }: { id: ReportTypeId; active: boolean }) {
  const { chip, path } = REPORT_ICON[id];
  return (
    <span aria-hidden className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${active ? "bg-surface text-brand" : chip}`}>
      <LineIcon path={path} className="h-5 w-5" />
    </span>
  );
}

function LineIcon({ path, className = "h-4 w-4 shrink-0 text-ink-2" }: { path: string; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={path} />
    </svg>
  );
}

const DesignIcon = () => <LineIcon path="M4 20h4L19 9l-4-4L4 16zM13 7l4 4" />;
const HeaderFooterIcon = () => <LineIcon path="M5 4h14v5H5zM5 15h14v5H5z" />;
const EyeIcon = () => <LineIcon path="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z" />;

function DownloadIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" aria-hidden>
      <path
        d="M12 4v11M7.5 11.5 12 16l4.5-4.5M5 19h14"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function FileIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" aria-hidden>
      <path
        d="M7 3.5h7l5 5V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path
        d="M14 3.5V9h5.5M9 13h6M9 16.5h4"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

