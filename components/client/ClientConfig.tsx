"use client";

import { SelectChevron } from "@/components/ui/SelectChevron";

import { BTN_ADD_SM, BTN_PRIMARY } from "@/components/ui/buttons";
import { DatePicker } from "@/components/ui/DatePicker";
import { DeleteButton } from "@/components/ui/DeleteButton";
import { useParams } from "next/navigation";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormModal, modalButton } from "@/components/ui/FormModal";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { DeviceForm } from "@/components/AddCustomDeviceForm";
import { AddMeterPointForm } from "@/components/AddMeterPointForm";
import { Pagination, usePagination } from "@/components/ui/Pagination";
import { useEffect, useMemo, useState, type DragEvent, type ReactNode } from "react";
import {
  buildMeterDepthMap,
  hydrateClientMeters,
  isMeterDescendant,
  loadClientMeters,
  orderMetersByTree,
  saveClientMeters,
  type ClientMeter,
} from "@/lib/client-meters";
import { useAuth } from "@/components/auth/useAuth";
import {
  CUSTOMER_BRANCH_ROLES,
  customerAccountLevel,
  canEditCustomerConfig,
  defaultCustomerAccount,
  ensureCustomerAccount,
  hydrateCustomerAccounts,
  loadCustomerAccounts,
  normalizeCustomerRole,
  removeCustomerAccount,
  upsertCustomerAccount,
  type CustomerAccount,
  type CustomerBranchRole,
} from "@/lib/customer-accounts";
import {
  declaredParamsForType,
  hydrateDevices,
  loadDevices,
  updateDeviceRegisters,
  type CatalogDevice,
} from "@/lib/devices";
import { vietnamNow } from "@/lib/vietnam-time";
import { bandIssues, defaultUtilityBands, readUtilityBands, type UtilityBand } from "@/lib/utility-tariff";
import {
  DEFAULT_PRICING,
  PricingModeToggle,
  SlotGroupEditor,
  TierEditor,
  type PricingState,
} from "@/components/client/PricingEditors";
import {
  DEFAULT_SLOT_GROUPS,
  defaultTiers,
  normalizeGroups,
  normalizeTiers,
  readPricingMode,
  type SlotGroup,
} from "@/lib/price-tiers";
import { readUtilityPricing, type UtilityPricing } from "@/lib/tariff-engine";
import { hasPermission, isAdminRole } from "@/lib/permissions";
import { hydrateProjects, loadProjects, resolveMeterTypes, type Project } from "@/lib/projects";
import {
  DEFAULT_VOLTAGE_LEVEL,
  SLOT_GROUP_COLORS,
  evnTouSlots,
  formatTariffPrice,
  parseTariffPrice,
  INDUSTRIAL_SCHEDULE_DECISION,
  INDUSTRIAL_TARIFF_DECISION,
  INDUSTRIAL_VOLTAGE_LEVELS,
  pricesForLevel,
  resolveTouPrices,
  slotDays,
  slotsForWeekday,
  WEEKDAY_LABELS,
  WEEKDAY_ORDER,
  type CustomTariffSlot,
  type TariffHistoryEntry,
  type TouBand,
  type VoltageLevelId,
} from "@/lib/industrial-electricity";
import {
  ALERT_CATEGORY_OPTIONS,
  DEFAULT_NOTIFICATION_CHANNELS,
  DEFAULT_SEVERITY_BY_CATEGORY,
  DEFAULT_USER_ALERT_CATEGORIES,
  buildRuleOverrides,
  cloneDefaultRulesByGroup,
  normalizeAlertConfig,
  ruleThresholdsForPoint,
  type AlertCategoryId,
  type AlertPointSetting,
  type AlertSeverityLevel,
  type NotificationChannelsConfig,
  type UserAlertCategoryTab,
  type UserAlertGroupId,
  type UserAlertRule,
} from "@/lib/alert-config";
import { hydrateAlertEvents } from "@/lib/alert-events";
import { alertGroupIdsForUtility, utilityForAlertGroup } from "@/lib/alert-library";
import { loadProjectGatewayLatest } from "@/lib/gateway-series";
import { METER_PARAMETERS, readMeterValue, type MeterChartId } from "@/lib/meter-parameters";
import { hydrateProjectSettings, saveProjectSettings, type ProjectSettingsPayload } from "@/lib/project-settings";
import { readChartShowMarkers } from "@/lib/chart-display";
import {
  CHART_PARAMETER_TABS,
  allTabKeys,
  chartParametersForSave,
  readChartParameterConfig,
  readUtilityChartHidden,
  type UtilityChartHidden,
  type ChartParameterConfig,
  type ChartParamTabId,
} from "@/lib/chart-parameters";

type TabId = "project" | "meters" | "cost" | "alerts" | "accounts" | "charts";
type Utility = string;
type DropPosition = "before" | "after" | "child";
type Meter = ClientMeter;

const NAV: { id: TabId; n: number; label: string; icon: NavIconType }[] = [
  { id: "project", n: 1, label: "Dự án", icon: "doc" },
  { id: "meters", n: 2, label: "Cụm điểm đo", icon: "nodes" },
  { id: "cost", n: 3, label: "Chi phí", icon: "cash" },
  { id: "alerts", n: 4, label: "Cảnh báo", icon: "warn" },
  { id: "accounts", n: 5, label: "Quản lý tài khoản", icon: "user" },
  { id: "charts", n: 6, label: "Tham số biểu đồ", icon: "chart" },
];

const FALLBACK_UTILITIES = ["Điện", "Nước", "Nhiệt", "Hơi"];

export type Slot = CustomTariffSlot;
/** `none`: đơn giá phần điện năng "Không xác định" khung giờ; bỏ trống = theo giá giờ bình thường. */
export type TouPriceInputs = Record<TouBand, string> & { none: string };
type SavedProjectConfig = {
  classify?: string;
  startTime?: string;
  warnCount?: string;
  warnTimeout?: number;
  onlineTimeout?: number;
  gmail?: string;
  password?: string;
  language?: string;
  theme?: "Sáng" | "Tối" | "Hệ thống";
};

type SavedAlertsConfig = {
  classify?: string;
  categories?: UserAlertCategoryTab[];
  tags?: string[];
  activeGroupId?: UserAlertGroupId;
  activeTag?: string;
  rulesByGroup?: Record<string, UserAlertRule[]>;
  notifications?: Partial<NotificationChannelsConfig>;
  severityByCategory?: Partial<Record<AlertCategoryId, AlertSeverityLevel>>;
  overConsumptionKwh?: string;
  threshold?: string;
  dailyLimit?: number;
  peakWarn?: boolean;
  peakHourWarning?: boolean;
};

type SavedCostConfig = {
  utility?: string;
  applyDate?: string;
  slots?: Slot[];
  tariffHistory?: TariffHistoryEntry[];
  flatPrices?: Record<string, string>;
  utilityBands?: Record<string, UtilityBand[]>;
  utilityPricing?: Record<string, UtilityPricing>;
  /** Mẫu Thư viện chi phí đã chọn cho từng loại điểm đo. */
  templateByUtility?: Record<string, string>;
  electricity?: {
    voltageLevel?: VoltageLevelId;
    prices?: Partial<TouPriceInputs>;
    groups?: SlotGroup[];
    pricingMode?: string;
    tiers?: unknown;
  };
};

/** Trường cách tính giá điện để lưu (electricity / mốc lịch sử). */
export function pricingFields(pricing: PricingState) {
  return {
    groups: pricing.groups.map((group) => ({ ...group })),
    pricingMode: pricing.mode,
    tiers: pricing.tiers.map((tier) => ({ ...tier })),
  };
}

/** Trường cách tính giá đã lưu (để làm mốc "biểu giá cũ"). */
function savedPricingFields(electricity: { groups?: SlotGroup[]; pricingMode?: string; tiers?: unknown } | undefined) {
  const groups = normalizeGroups(electricity?.groups);
  return {
    ...(groups.length ? { groups } : {}),
    pricingMode: readPricingMode(electricity?.pricingMode),
    tiers: normalizeTiers(electricity?.tiers),
  };
}

export function tariffInputs(levelId: string | undefined): TouPriceInputs {
  const prices = pricesForLevel(levelId);
  return {
    normal: formatTariffPrice(prices.normal),
    off: formatTariffPrice(prices.off),
    peak: formatTariffPrice(prices.peak),
    none: "",
  };
}
/** Nhóm cảnh báo điện theo biểu đồ của tham số. */
const CHART_ALERT_GROUP: Record<MeterChartId, string> = {
  energy: "energy",
  ui: "ui",
  freq: "frequency",
  power: "power",
  harm: "harmonics",
  unbalance: "imbalance",
};

function newRuleId(groupId: string) {
  return `${groupId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

const EXTRA_ALERT_GROUP_LABELS: Record<string, string> = { water: "Nước", temperature: "Nhiệt độ", steam: "Hơi" };

/** Danh sách ngưỡng (đang sửa) → dòng alertConfig.alarmsByCategory của dự án (giữ các trường cũ theo id). */
function libraryRowsFromRules(rulesByGroup: Record<string, UserAlertRule[]>, previous: unknown) {
  const prev =
    previous && typeof previous === "object" && !Array.isArray(previous) ? (previous as Record<string, unknown>) : {};
  const result: Record<string, unknown> = { ...prev };
  for (const [groupId, rules] of Object.entries(rulesByGroup)) {
    const oldRows = Array.isArray(prev[groupId]) ? (prev[groupId] as Array<Record<string, unknown>>) : [];
    result[groupId] = rules.map((rule) => {
      const old = oldRows.find((row) => row && row.id === rule.id) ?? {};
      const param = METER_PARAMETERS.find((item) => item.key === rule.parameterKey);
      return {
        ...old,
        id: rule.id,
        parameterKey: rule.parameterKey,
        alarmId: typeof old.alarmId === "string" && old.alarmId ? old.alarmId : String(param?.id ?? ""),
        name: rule.name,
        description: rule.description ?? `Tham số gateway: ${rule.parameterKey}`,
        minValue: rule.minValue,
        threshold: rule.maxValue,
        unit: rule.unit,
        current: "",
      };
    });
  }
  return result;
}

/** Ngưỡng Min/Max từng đồng hồ (theo số serial) cần đặt ở bộ kiểm tra tức thời của gateway. */
function meterThresholdJobs(
  rulesByGroup: Record<string, UserAlertRule[]>,
  meters: ClientMeter[],
  serialOf: (meter: ClientMeter) => string,
) {
  const jobs: { meterId: string; parameterName: string; minNum: number | null; maxNum: number | null }[] = [];
  for (const rule of Object.values(rulesByGroup).flat()) {
    if (!rule.parameterKey) continue;
    for (const meter of meters) {
      const limits = ruleThresholdsForPoint(rule, meter.id);
      if (!limits) continue;
      const toNum = (value: string) => {
        const n = value.trim() ? Number(value.replace(",", ".")) : NaN;
        return Number.isFinite(n) ? n : null;
      };
      const minNum = toNum(limits.minValue);
      const maxNum = toNum(limits.maxValue);
      if (minNum === null && maxNum === null) continue;
      const meterId = serialOf(meter);
      if (!meterId) continue;
      if (jobs.some((job) => job.meterId === meterId && job.parameterName === rule.parameterKey)) continue;
      jobs.push({ meterId, parameterName: rule.parameterKey, minNum, maxNum });
    }
  }
  return jobs;
}

export function ClientConfig() {
  const params = useParams<{ id: string }>();
  const projectId = params?.id ?? "default";
  const { session } = useAuth();
  const [tab, setTab] = useState<TabId>("meters");
  const [chartConfig, setChartConfig] = useState<ChartParameterConfig>({});
  const [chartShowMarkers, setChartShowMarkers] = useState(false);
  const [chartUtilityHidden, setChartUtilityHidden] = useState<UtilityChartHidden>({});
  const [openParams, setOpenParams] = useState(true);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [utilities, setUtilities] = useState<string[]>(FALLBACK_UTILITIES);
  const [utility, setUtility] = useState<Utility>("Điện");
  const [meters, setMeters] = useState<ClientMeter[]>([]);
  const [devices, setDevices] = useState<CatalogDevice[]>([]);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [tariffHistory, setTariffHistory] = useState<TariffHistoryEntry[]>([]);
  /** Biểu giá điện đang lưu trước lần sửa này: dùng làm "biểu giá cũ" cho các ngày trước ngày áp dụng mới. */
  const [savedTariffBaseline, setSavedTariffBaseline] = useState<TariffHistoryEntry | null>(null);
  const [applyDate, setApplyDate] = useState("");
  const [flatPrices, setFlatPrices] = useState<Record<string, string>>({});
  /** Khung giờ tính chi phí theo loại không phải điện (chưa cấu hình = 1 khung cả ngày theo đơn giá cũ). */
  const [utilityBands, setUtilityBands] = useState<Record<string, UtilityBand[]>>({});
  /** Cách tính giá điện (khung giờ + nhóm tự đặt / bậc thang) và của các loại khác. */
  const [electricPricing, setElectricPricing] = useState<PricingState>(DEFAULT_PRICING);
  const [utilityPricing, setUtilityPricing] = useState<Record<string, UtilityPricing>>({});
  /** Mẫu Thư viện chi phí quản trị viên đã áp (trang Sửa dự án → Cấu hình chi phí): giữ nguyên khi lưu. */
  const [costTemplateByUtility, setCostTemplateByUtility] = useState<Record<string, string>>({});
  const [voltageLevel, setVoltageLevel] = useState<VoltageLevelId>(DEFAULT_VOLTAGE_LEVEL);
  const [touPrices, setTouPrices] = useState<TouPriceInputs>(() => tariffInputs(DEFAULT_VOLTAGE_LEVEL));
  const [accounts, setAccounts] = useState<CustomerAccount[]>(() =>
    loadCustomerAccounts().filter((item) => item.projectId === projectId),
  );
  const [adding, setAdding] = useState(false);
  const [accountActionError, setAccountActionError] = useState("");

  /**
   * Cấp của người đang đăng nhập với tài khoản khách hàng: quản trị nội bộ / Admin = 3, Xem và chỉnh sửa = 2,
   * Chỉ xem = 1. Chỉ quản lý (thêm / sửa / xoá) tài khoản cùng cấp hoặc thấp hơn, không thấy tài khoản cấp cao hơn.
   */
  const myAccountLevel = useMemo(() => {
    if (!session || session.portal === "admin") return 3;
    return customerAccountLevel(session.role || "Chỉ xem", session.userId === `cus-${projectId}`);
  }, [session, projectId]);

  const canEditConfig = useMemo(
    () => canEditCustomerConfig(session, projectId),
    [session, projectId],
  );

  /** Thêm điểm đo dùng form quản trị (hộp thoại): chỉ hiện với tài khoản quản trị có quyền quản lý dự án. */
  const canAddMeter = hasPermission(session, "projects.update");
  const [addingMeter, setAddingMeter] = useState(false);

  const [classify, setClassify] = useState("Thông tin chung (Info)");
  const [startTime, setStartTime] = useState("");
  const [warnCount, setWarnCount] = useState("");
  const [warnTimeout, setWarnTimeout] = useState(1);
  const [onlineTimeout, setOnlineTimeout] = useState(10);
  const [gmail, setGmail] = useState("");
  const [password, setPassword] = useState("");
  const [language, setLanguage] = useState("Tiếng Việt");
  const [theme, setTheme] = useState<"Sáng" | "Tối" | "Hệ thống">("Sáng");

  const [threshold, setThreshold] = useState("1500");
  const [dailyLimit, setDailyLimit] = useState(5000);
  const [peakWarn, setPeakWarn] = useState(true);
  const [alertClassify, setAlertClassify] = useState("Cấu hình ngưỡng theo thông số đo");
  const [alertCategories, setAlertCategories] = useState<UserAlertCategoryTab[]>(() =>
    DEFAULT_USER_ALERT_CATEGORIES.map((item) => ({ ...item })),
  );
  const [activeAlertGroupId, setActiveAlertGroupId] = useState<UserAlertGroupId>("energy");
  /** Thư viện cảnh báo của dự án (alertConfig do quản trị viên / mẫu thư viện) — để chọn mẫu theo loại điểm đo. */
  const [adminAlertConfig, setAdminAlertConfig] = useState<Record<string, unknown>>({});
  const [alertUtility, setAlertUtility] = useState("Điện");
  const [alertRulesByGroup, setAlertRulesByGroup] = useState<Record<string, UserAlertRule[]>>(() =>
    cloneDefaultRulesByGroup(),
  );
  /** Ngưỡng đã lưu gần nhất: để gỡ ngưỡng đồng hồ của các ngưỡng khách đã xoá / tắt khi lưu. */
  const [savedAlertRules, setSavedAlertRules] = useState<Record<string, UserAlertRule[]>>({});

  const [alertNotifications, setAlertNotifications] = useState<NotificationChannelsConfig>(() => ({
    ...DEFAULT_NOTIFICATION_CHANNELS,
  }));
  const [severityByCategory, setSeverityByCategory] = useState<Record<AlertCategoryId, AlertSeverityLevel>>(
    DEFAULT_SEVERITY_BY_CATEGORY,
  );
  const [liveMeterValues, setLiveMeterValues] = useState<
    Record<string, { at: string; values: Record<string, number> }>
  >({});

  useEffect(() => {
    if (typeof window === "undefined") return;
    const search = new URLSearchParams(window.location.search);
    const requestedTab = search.get("tab");
    if (
      requestedTab === "project" ||
      requestedTab === "meters" ||
      requestedTab === "cost" ||
      requestedTab === "alerts" ||
      requestedTab === "accounts"
    ) {
      setTab(requestedTab);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const poll = () => {
      void loadProjectGatewayLatest(projectId)
        .then((latestList) => {
          if (!active) return;
          const map: Record<string, { at: string; values: Record<string, number> }> = {};
          for (const sample of latestList) {
            map[sample.meterPointId] = { at: sample.at, values: sample.values };
          }
          setLiveMeterValues(map);
        })
        .catch(() => undefined);
    };
    poll();
    const timer = window.setInterval(poll, 10000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [projectId]);

  function applyCostSettings(settings: ProjectSettingsPayload, types: string[] = utilities) {
    setChartConfig(readChartParameterConfig(settings));
    setChartUtilityHidden(readUtilityChartHidden(settings as Record<string, unknown>));
    setChartShowMarkers(readChartShowMarkers(settings));
    const savedProject = settings.projectConfig as SavedProjectConfig | undefined;
    if (savedProject) {
      if (savedProject.classify !== undefined) setClassify(savedProject.classify);
      if (savedProject.startTime !== undefined) setStartTime(savedProject.startTime);
      if (savedProject.warnCount !== undefined) setWarnCount(savedProject.warnCount);
      if (typeof savedProject.warnTimeout === "number") setWarnTimeout(savedProject.warnTimeout);
      if (typeof savedProject.onlineTimeout === "number") setOnlineTimeout(savedProject.onlineTimeout);
      if (savedProject.gmail !== undefined) setGmail(savedProject.gmail);
      if (savedProject.password !== undefined) setPassword(savedProject.password);
      if (savedProject.language !== undefined) setLanguage(savedProject.language);
      if (savedProject.theme) setTheme(savedProject.theme);
    }

    const savedAlerts = settings.alertsConfig as SavedAlertsConfig | undefined;
    const rawAdminAlert = (settings as Record<string, unknown>).alertConfig;
    setAdminAlertConfig(
      rawAdminAlert && typeof rawAdminAlert === "object" && !Array.isArray(rawAdminAlert)
        ? (rawAdminAlert as Record<string, unknown>)
        : {},
    );
    const normalized = normalizeAlertConfig(savedAlerts, rawAdminAlert);
    setSavedAlertRules(normalized.rulesByGroup);
    setAlertClassify(normalized.classify ?? "Cấu hình ngưỡng theo thông số đo");
    setAlertCategories(normalized.categories);
    setActiveAlertGroupId((current) =>
      normalized.categories.some((c) => c.id === current) ? current : normalized.activeGroupId,
    );
    setAlertRulesByGroup(normalized.rulesByGroup);
    setAlertNotifications(normalized.notifications);
    setSeverityByCategory(normalized.severityByCategory);
    setThreshold(normalized.overConsumptionKwh ?? "1500");
    setDailyLimit(normalized.dailyLimit ?? 5000);
    setPeakWarn(normalized.peakHourWarning ?? true);

    const savedCost = settings.costConfig as SavedCostConfig | undefined;
    if (!savedCost) {
      setApplyDate("");
      setSlots([]);
      setTariffHistory([]);
      setSavedTariffBaseline(null);
      setFlatPrices({});
      setUtilityBands({});
      setElectricPricing(DEFAULT_PRICING);
      setUtilityPricing({});
      setCostTemplateByUtility({});
      setVoltageLevel(DEFAULT_VOLTAGE_LEVEL);
      setTouPrices(tariffInputs(DEFAULT_VOLTAGE_LEVEL));
      return;
    }
    setApplyDate(savedCost.applyDate ?? "");
    // Mốc "biểu giá cũ" chỉ có nghĩa khi dự án đã từng lưu biểu giá điện; chưa từng lưu thì biểu giá đầu tiên
    // áp cho toàn bộ số liệu (không tự chèn biểu giá EVN mặc định cho các ngày trước ngày áp dụng).
    if (!savedCost.electricity && !savedCost.slots?.length && !savedCost.tariffHistory?.length) {
      setSavedTariffBaseline(null);
    } else {
      const baseTariff = resolveTouPrices(savedCost.electricity?.voltageLevel, savedCost.electricity?.prices);
      const baseUnknown = parseTariffPrice(savedCost.electricity?.prices?.none);
      setSavedTariffBaseline({
        applyDate: "",
        voltageLevel: baseTariff.levelId,
        prices: {
          normal: formatTariffPrice(baseTariff.prices.normal),
          off: formatTariffPrice(baseTariff.prices.off),
          peak: formatTariffPrice(baseTariff.prices.peak),
          ...(baseUnknown > 0 ? { none: formatTariffPrice(baseUnknown) } : {}),
        },
        ...(savedCost.slots?.length ? { slots: savedCost.slots.map((slot) => ({ ...slot })) } : {}),
        ...savedPricingFields(savedCost.electricity),
      });
    }
    {
      const groups = normalizeGroups(savedCost.electricity?.groups);
      setElectricPricing({
        mode: readPricingMode(savedCost.electricity?.pricingMode),
        tiers: normalizeTiers(savedCost.electricity?.tiers),
        groups: groups.length ? groups : DEFAULT_SLOT_GROUPS.map((group) => ({ ...group })),
      });
      const rawPricing = (savedCost as { utilityPricing?: Record<string, unknown> }).utilityPricing;
      setUtilityPricing(
        Object.fromEntries(
          Object.keys(rawPricing && typeof rawPricing === "object" ? rawPricing : {}).map((name) => [
            name,
            readUtilityPricing(savedCost, name),
          ]),
        ),
      );
    }
    setSlots(savedCost.slots?.length ? savedCost.slots.map((slot) => ({ ...slot })) : []);
    setTariffHistory(savedCost.tariffHistory?.length ? savedCost.tariffHistory.map((h) => ({ ...h })) : []);
    setFlatPrices(savedCost.flatPrices ? { ...savedCost.flatPrices } : {});
    setUtilityBands(
      Object.fromEntries(
        Object.keys(savedCost.utilityBands ?? {}).map((name) => [name, readUtilityBands(savedCost, name)]),
      ),
    );
    setCostTemplateByUtility(savedCost.templateByUtility ? { ...savedCost.templateByUtility } : {});
    const tariff = resolveTouPrices(savedCost.electricity?.voltageLevel, savedCost.electricity?.prices);
    setVoltageLevel(tariff.levelId);
    const savedUnknown = parseTariffPrice(savedCost.electricity?.prices?.none);
    setTouPrices({
      normal: formatTariffPrice(tariff.prices.normal),
      off: formatTariffPrice(tariff.prices.off),
      peak: formatTariffPrice(tariff.prices.peak),
      none: savedUnknown > 0 ? formatTariffPrice(savedUnknown) : "",
    });
    if (savedCost.utility && types.includes(savedCost.utility)) setUtility(savedCost.utility);
  }

  useEffect(() => {
    const applyProject = (project = loadProjects().find((item) => item.id === projectId)) => {
      const types = resolveMeterTypes(project);
      setUtilities(types.length ? types : FALLBACK_UTILITIES);
      setUtility((current) => (types.includes(current) ? current : types[0] ?? "Điện"));
      return project;
    };
    const initialProject = applyProject();
    void hydrateProjects()
      .then((projects) => {
        const found = projects.find((item) => item.id === projectId) ?? initialProject;
        applyProject(found);
        return hydrateCustomerAccounts(projectId).then((loaded) => {
          if (!loaded.some((item) => item.id === `cus-${projectId}`) && found) {
            const primary = ensureCustomerAccount(found);
            setAccounts([primary, ...loaded.filter((item) => item.id !== primary.id)]);
          } else {
            setAccounts(loaded);
          }
        });
      })
      .catch(() => {
        void hydrateCustomerAccounts(projectId)
          .then(setAccounts)
          .catch(() => setAccounts(loadCustomerAccounts().filter((item) => item.projectId === projectId)));
      });
    void hydrateClientMeters(projectId)
      .then(setMeters)
      .catch(() => setMeters(loadClientMeters(projectId)));
    void hydrateProjectSettings(projectId, { force: true })
      .then((settings) => applyCostSettings(settings))
      .catch(() => undefined);
    setDevices(loadDevices());
    void hydrateDevices().then(setDevices);
  }, [projectId]);

  useEffect(() => {
    const reloadDevices = () => setDevices(loadDevices());
    window.addEventListener("ems-devices-changed", reloadDevices);
    return () => window.removeEventListener("ems-devices-changed", reloadDevices);
  }, []);

  const markSaved = async () => {
    setSaveError("");
    setSaving(true);
    try {
      if (tab === "project") {
        const stored = await saveProjectSettings(projectId, {
          projectConfig: {
            classify,
            startTime,
            warnCount,
            warnTimeout,
            onlineTimeout,
            gmail,
            password,
            language,
            theme,
          },
        });
        applyCostSettings(stored);
        void hydrateAlertEvents(projectId, { force: true }).catch(() => undefined);
      } else if (tab === "alerts") {
        // Danh sách ngưỡng của dự án (bản chép từ mẫu thư viện) = alertConfig.alarmsByCategory: khách sửa / thêm /
        // xoá ngưỡng ghi thẳng vào đây (không đụng mẫu trong thư viện). alertsConfig chỉ giữ bật/tắt, mức độ,
        // ngưỡng riêng từng điểm đo.
        for (const rule of Object.values(alertRulesByGroup).flat()) {
          const label = rule.name || rule.parameterKey;
          const nums = [rule.minValue, rule.maxValue].map((value) => (value.trim() ? Number(value.replace(",", ".")) : null));
          if (nums.some((value) => value !== null && !Number.isFinite(value))) {
            throw new Error(`Ngưỡng "${label}": Min / Max phải là số.`);
          }
          if (nums[0] !== null && nums[1] !== null && nums[0] > nums[1]) {
            throw new Error(`Ngưỡng "${label}": Min không được lớn hơn Max.`);
          }
        }
        const rulesForSave = Object.fromEntries(
          Object.entries(alertRulesByGroup).map(([groupId, rules]) => [
            groupId,
            rules.map((rule) => ({ ...rule, libraryMin: rule.minValue, libraryMax: rule.maxValue })),
          ]),
        );
        const stored = await saveProjectSettings(projectId, {
          alertConfig: {
            ...adminAlertConfig,
            alarmsByCategory: libraryRowsFromRules(rulesForSave, adminAlertConfig.alarmsByCategory),
          },
          alertsConfig: {
            classify: alertClassify,
            activeGroupId: activeAlertGroupId,
            ruleOverrides: buildRuleOverrides(rulesForSave),
            notifications: alertNotifications,
            severityByCategory,
            overConsumptionKwh: threshold,
            threshold,
            dailyLimit,
            peakWarn,
            peakHourWarning: peakWarn,
          },
        });
        // Đồng bộ ngưỡng từng đồng hồ xuống bộ kiểm tra tức thời của gateway; gỡ ngưỡng không còn dùng.
        const serialOf = (meter: ClientMeter) => {
          const assigned = meter.deviceId ? devices.find((d) => d.id === meter.deviceId) : undefined;
          return assigned?.sn || meter.serialNumber || "";
        };
        const nowJobs = meterThresholdJobs(alertRulesByGroup, meters, serialOf);
        const staleJobs = meterThresholdJobs(savedAlertRules, meters, serialOf).filter(
          (job) => !nowJobs.some((item) => item.meterId === job.meterId && item.parameterName === job.parameterName),
        );
        const post = (body: Record<string, unknown>) =>
          fetch("/api/gateway/console", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }).catch(() => undefined);
        await Promise.all([
          ...nowJobs.map((job) =>
            post({
              action: "threshold",
              gatewayId: "",
              meterModel: "",
              meterId: job.meterId,
              parameterName: job.parameterName,
              minValue: job.minNum,
              maxValue: job.maxNum,
            }),
          ),
          ...staleJobs.map((job) =>
            post({ action: "clear-threshold", meterId: job.meterId, parameterName: job.parameterName }),
          ),
        ]);
        applyCostSettings(stored);
        void hydrateAlertEvents(projectId, { force: true }).catch(() => undefined);
      } else if (tab === "charts") {
        const stored = await saveProjectSettings(projectId, {
          chartParameters: chartParametersForSave(chartConfig),
          chartShowMarkers,
          chartUtilityHidden,
        });
        applyCostSettings(stored);
      } else if (tab === "cost") {
        // Ghi mốc lịch sử biểu giá theo ngày bắt đầu áp dụng để các ngày TRƯỚC mốc vẫn tính theo biểu giá cũ.
        // Bỏ trống ngày => áp dụng từ hôm nay (giờ Việt Nam), không áp ngược cho dữ liệu cũ.
        const effectiveDate = applyDate || vietnamNow().date.slice(0, 10);
        let nextHistory = [...tariffHistory];
        const hasEarlier = nextHistory.some((item) => (item.applyDate || "0000-01-01") < effectiveDate);
        if (!hasEarlier && savedTariffBaseline) {
          // Chưa có mốc nào trước ngày áp dụng: thêm mốc "biểu giá cũ" (không ngày) = biểu giá đã lưu trước lần sửa
          // này, để các ngày trước mốc vẫn tính như cũ. Dự án chưa từng lưu biểu giá điện thì không thêm: biểu giá
          // đầu tiên áp cho toàn bộ số liệu.
          nextHistory.push(savedTariffBaseline);
        }
        const entry: TariffHistoryEntry = {
          applyDate: effectiveDate,
          voltageLevel,
          prices: { ...touPrices },
          slots: slots.map((s) => ({ ...s })),
          ...pricingFields(electricPricing),
        };
        const existingIdx = nextHistory.findIndex((item) => item.applyDate === effectiveDate);
        if (existingIdx >= 0) {
          nextHistory[existingIdx] = entry;
        } else {
          nextHistory.push(entry);
        }
        nextHistory = nextHistory.sort((a, b) => (a.applyDate || "").localeCompare(b.applyDate || ""));
        const stored = await saveProjectSettings(projectId, {
          costConfig: {
            utility,
            applyDate: effectiveDate,
            slots,
            tariffHistory: nextHistory,
            // Đơn giá cố định cũ = giá khung đầu tiên (các trang chưa tính theo khung giờ vẫn dùng được).
            flatPrices: {
              ...flatPrices,
              ...Object.fromEntries(Object.entries(utilityBands).map(([name, bands]) => [name, bands[0]?.price ?? ""])),
            },
            utilityBands,
            utilityPricing,
            templateByUtility: costTemplateByUtility,
            electricity: {
              voltageLevel,
              prices: touPrices,
              ...pricingFields(electricPricing),
            },
          },
        });
        applyCostSettings(stored);
      } else {
        await saveClientMeters(projectId, meters);
        const refreshed = await hydrateClientMeters(projectId);
        if (refreshed.length) setMeters(refreshed);
      }
      setSaved(true);
      window.setTimeout(() => setSaved(false), 1600);
    } catch (error) {
      setSaved(false);
      setSaveError(error instanceof Error ? error.message : "Không thể lưu cấu hình. Vui lòng thử lại.");
    } finally {
      setSaving(false);
    }
  };

  const visibleMeters = useMemo(
    () => orderMetersByTree(meters.filter((item) => item.utility === utility)),
    [meters, utility],
  );

  const meta = {
    project: { title: "Thông tin dự án", hint: "Quản lý các thiết lập cơ bản cho dự án EMS" },
    meters: {
      title: "Cụm điểm đo",
      hint: "",
    },
    cost: { title: "Cấu hình chi phí", hint: "" },
    alerts: {
      title: "Cấu hình cảnh báo người dùng",
      hint: "",
    },
    accounts: { title: "Quản lý tài khoản", hint: "" },
    charts: {
      title: "Tham số biểu đồ",
      hint: "",
    },
  }[tab];

  return (
    <div className="flex h-full min-h-0 flex-col md:flex-row bg-canvas">
      {/* Thanh tab cấu hình ngang trên Mobile */}
      <div className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line bg-surface px-3 py-2 scrollbar-none md:hidden">
        {NAV.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                active
                  ? "bg-brand text-white shadow-xs"
                  : "bg-subtle/80 text-ink-2 hover:bg-slate-200/70"
              }`}
            >
              <NavIcon type={item.icon} className="h-3.5 w-3.5 shrink-0" />
              <span>
                {item.n}. {item.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* Sidebar tĩnh trên Desktop / Tablet */}
      <aside className="hidden md:flex w-[248px] shrink-0 flex-col border-r border-line bg-surface">
        <div className="border-b border-line px-5 py-4">
          <h1 className="text-base font-bold text-ink">Danh sách cấu hình</h1>
        </div>
        <div className="px-3 py-3">
          <button
            type="button"
            onClick={() => setOpenParams((v) => !v)}
            className="mb-2 flex w-full items-center justify-between px-2 text-xs font-semibold tracking-[0.08em] text-muted"
          >
            CẤU HÌNH THÔNG SỐ
            <SelectChevron className={`!h-4 !w-4 transition-transform ${openParams ? "" : "-rotate-90"}`} />
          </button>
          {openParams
            ? NAV.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`mb-1 flex h-10 w-full items-center gap-2.5 rounded-md px-3 text-left text-[13px] font-medium transition-colors ${
                    tab === item.id ? "bg-brand text-white shadow-xs" : "text-ink-2 hover:bg-canvas"
                  }`}
                >
                  <NavIcon type={item.icon} className="h-4 w-4" />
                  {item.n}. {item.label}
                </button>
              ))
            : null}
        </div>
      </aside>

      <div className="min-w-0 flex-1 overflow-y-auto p-3 sm:p-4 lg:p-5">
        <section className="rounded-lg border border-line bg-surface p-3.5 shadow-[0_1px_2px_rgba(16,24,40,0.04)] sm:p-5 lg:p-6">
          {/* Chỉ còn nút "Lưu cấu hình" ở cuối khung (nút lưu nhỏ ở góc trên trùng chức năng nên đã bỏ). */}
          <div className="mb-4 sm:mb-5">
            <h2 className="text-xl font-bold text-ink">{meta.title}</h2>
            {meta.hint ? <p className="mt-1 text-xs sm:text-sm text-muted">{meta.hint}</p> : null}
          </div>

          {tab !== "accounts" && !canEditConfig ? (
            <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50/80 px-4 py-2.5 text-xs font-medium text-amber-800">
              Tài khoản nhánh của bạn đang có quyền <strong>Chỉ xem</strong> — chỉ được phép xem các thông số cấu hình, không thể chỉnh sửa hoặc lưu thay đổi.
            </div>
          ) : null}

          <fieldset disabled={tab !== "accounts" && !canEditConfig} className="m-0 min-w-0 border-0 p-0">
            {tab === "project" ? (
              <ProjectForm
                classify={classify}
                onClassify={setClassify}
                startTime={startTime}
                onStartTime={setStartTime}
                warnCount={warnCount}
                onWarnCount={setWarnCount}
                warnTimeout={warnTimeout}
                onWarnTimeout={setWarnTimeout}
                onlineTimeout={onlineTimeout}
                onOnlineTimeout={setOnlineTimeout}
                gmail={gmail}
                onGmail={setGmail}
                password={password}
                onPassword={setPassword}
                language={language}
                onLanguage={setLanguage}
                theme={theme}
                onTheme={setTheme}
              />
            ) : null}

            {tab === "meters" ? (
              <MetersPanel
                utility={utility}
                utilities={utilities}
                onUtility={setUtility}
                meters={visibleMeters}
                allMeters={meters}
                projectId={projectId}
                devices={devices}
                onAddMeter={canAddMeter ? () => setAddingMeter(true) : undefined}
                canRemoveDevice={canEditConfig && isAdminRole(session)}
                onMetersChange={(nextVisible) => {
                  if (!canEditConfig) return;
                  setMeters((current) => {
                    const other = current.filter((item) => item.utility !== utility);
                    return [...other, ...nextVisible];
                  });
                }}
              />
            ) : null}

            <FormModal open={addingMeter} title="Thêm mới điểm đo" size="lg" onClose={() => setAddingMeter(false)}>
              {addingMeter ? (
                <AddMeterPointForm
                  projectId={projectId}
                  configuredMeterTypes={utilities}
                  onClose={(saved) => {
                    setAddingMeter(false);
                    if (saved) void hydrateClientMeters(projectId).then(setMeters).catch(() => undefined);
                  }}
                />
              ) : null}
            </FormModal>

            {tab === "cost" ? (
              <CostPanel
                utility={utility}
                utilities={utilities}
                onUtility={setUtility}
                applyDate={applyDate}
                onApplyDate={setApplyDate}
                voltageLevel={voltageLevel}
                touPrices={touPrices}
                slots={slots}
                onSlotsChange={setSlots}
                tariffHistory={tariffHistory}
                onTariffHistoryChange={setTariffHistory}
                onVoltageLevel={(levelId) => {
                  setVoltageLevel(levelId);
                  setTouPrices((current) => ({ ...tariffInputs(levelId), none: current.none }));
                }}
                onTouPrice={(band, value) => setTouPrices((current) => ({ ...current, [band]: value }))}
                bands={utilityBands[utility] ?? defaultUtilityBands(flatPrices[utility] ?? "")}
                onBands={(next) => setUtilityBands((current) => ({ ...current, [utility]: next }))}
                pricing={
                  utility === "Điện"
                    ? electricPricing
                    : { ...(utilityPricing[utility] ?? { mode: "tou", tiers: [] }), groups: DEFAULT_SLOT_GROUPS }
                }
                onPricing={(next) =>
                  utility === "Điện"
                    ? setElectricPricing(next)
                    : setUtilityPricing((current) => ({ ...current, [utility]: { mode: next.mode, tiers: next.tiers } }))
                }
                indexSources={meters
                  .filter((meter) => meter.utility === utility)
                  .map((meter) => ({
                    meter,
                    device: meter.deviceId ? devices.find((item) => item.id === meter.deviceId) : undefined,
                  }))}
                onPickIndex={async (device, key) => {
                  // Đánh dấu "Cộng dồn" cho đúng một thông số của đồng hồ (lưu ngay vào Hàm nhận dữ liệu).
                  const registers = (device.registers ?? []).map((row) => ({
                    ...row,
                    cumulative: key !== "" && row.address.trim() === key,
                  }));
                  setDevices(await updateDeviceRegisters(device.id, registers));
                }}
              />
            ) : null}

            {tab === "charts" ? (
              <ChartParamsPanel
                config={chartConfig}
                onChange={setChartConfig}
                utilities={utilities}
                devices={devices}
                utilityHidden={chartUtilityHidden}
                onUtilityHidden={setChartUtilityHidden}
                showMarkers={chartShowMarkers}
                onShowMarkers={setChartShowMarkers}
              />
            ) : null}

            {tab === "alerts" ? (
              <AlertsPanel
                classify={alertClassify}
                onClassify={setAlertClassify}
                categories={alertCategories}
                activeGroupId={activeAlertGroupId}
                onActiveGroup={setActiveAlertGroupId}
                rulesByGroup={alertRulesByGroup}
                onRulesByGroupChange={setAlertRulesByGroup}
                utilities={utilities}
                alertUtility={utilities.includes(alertUtility) ? alertUtility : utilities[0] ?? "Điện"}
                onAlertUtility={setAlertUtility}
                adminAlertConfig={adminAlertConfig}
                devices={devices}
                meters={meters}
                liveMeterValues={liveMeterValues}
                severityByCategory={severityByCategory}
                onSeverity={(category, level) =>
                  setSeverityByCategory((current) => ({ ...current, [category]: level }))
                }
                threshold={threshold}
                onThreshold={setThreshold}
                dailyLimit={dailyLimit}
                onDailyLimit={setDailyLimit}
                peakWarn={peakWarn}
                onPeakWarn={setPeakWarn}
              />
            ) : null}
          </fieldset>

          {tab === "accounts" ? (
            <AccountsPanel
              projectId={projectId}
              accounts={accounts}
              myLevel={myAccountLevel}
              myId={session?.portal === "admin" ? null : (session?.userId ?? null)}
              errorMessage={accountActionError}
              adding={adding}
              onAdding={(v) => {
                setAccountActionError("");
                setAdding(v);
              }}
              onSaveAccount={async (row) => {
                setAccountActionError("");
                try {
                  const saved = await upsertCustomerAccount(row);
                  setAccounts(saved.filter((item) => item.projectId === projectId));
                  setAdding(false);
                } catch (error) {
                  setAccountActionError(
                    error instanceof Error ? error.message : "Không thể lưu tài khoản khách hàng.",
                  );
                }
              }}
              onRemove={async (id) => {
                if (id === `cus-${projectId}`) {
                  setAccountActionError("Không thể xóa tài khoản Admin gốc của dự án.");
                  return;
                }
                setAccountActionError("");
                try {
                  const remaining = await removeCustomerAccount(id);
                  setAccounts(remaining.filter((item) => item.projectId === projectId));
                } catch (error) {
                  setAccountActionError(
                    error instanceof Error ? error.message : "Không thể xóa tài khoản khách hàng.",
                  );
                }
              }}
            />
          ) : null}

          {tab !== "accounts" && canEditConfig ? (
            <div className="mt-8 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => {
                  setMeters(loadClientMeters(projectId));
                  void hydrateProjectSettings(projectId, { force: true }).then((settings) => {
                    applyCostSettings(settings);
                  });
                }}
                className="h-10 rounded-md border border-line bg-surface px-4 text-sm font-medium text-ink-2 hover:bg-canvas"
              >
                Hủy bỏ
              </button>
              <button
                type="button"
                onClick={() => void markSaved()}
                disabled={saving}
                className="h-10 rounded-md bg-brand px-4 text-sm font-medium text-white hover:bg-brand-hover shadow-xs transition-colors disabled:opacity-60"
              >
                {saving ? "Đang lưu..." : "Lưu cấu hình"}
              </button>
            </div>
          ) : null}
          {saveError ? (
            <p className="mt-3 text-right text-xs font-medium text-red-600">{saveError}</p>
          ) : saved ? (
            <p className="mt-3 text-right text-xs font-medium text-brand">Đã lưu cấu hình vào database</p>
          ) : null}
        </section>
      </div>
    </div>
  );
}

function ProjectForm({
  classify,
  onClassify,
  startTime,
  onStartTime,
  warnCount,
  onWarnCount,
  warnTimeout,
  onWarnTimeout,
  onlineTimeout,
  onOnlineTimeout,
  gmail,
  onGmail,
  password,
  onPassword,
  language,
  onLanguage,
  theme,
  onTheme,
}: {
  classify: string;
  onClassify: (v: string) => void;
  startTime: string;
  onStartTime: (v: string) => void;
  warnCount: string;
  onWarnCount: (v: string) => void;
  warnTimeout: number;
  onWarnTimeout: (v: number) => void;
  onlineTimeout: number;
  onOnlineTimeout: (v: number) => void;
  gmail: string;
  onGmail: (v: string) => void;
  password: string;
  onPassword: (v: string) => void;
  language: string;
  onLanguage: (v: string) => void;
  theme: "Sáng" | "Tối" | "Hệ thống";
  onTheme: (v: "Sáng" | "Tối" | "Hệ thống") => void;
}) {
  return (
    <div>
      <p className="mb-2 text-xs font-semibold tracking-[0.08em] text-muted">PHÂN LOẠI</p>
      <CustomSelect
        value={classify}
        onChange={(e) => onClassify(e.target.value)}
        className="h-10 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink-2 outline-none focus:border-brand"
      >
        <option value="Thông tin chung (Info)">Thông tin chung</option>
        <option>Thông tin kỹ thuật</option>
      </CustomSelect>
      <div className="mt-2 divide-y divide-line">
        <Field n={1} title="Thời gian bắt đầu" hint="Thời gian bắt đầu chu kỳ dữ liệu hệ thống">
          <DateInput value={startTime} onChange={onStartTime} />
        </Field>
        <Field n={2} title="Số lượng cảnh báo" hint="Số lượng cảnh báo tối đa cho phép trong hàng đợi">
          <input
            value={warnCount}
            onChange={(e) => onWarnCount(e.target.value)}
            placeholder="Nhập số lượng (ví dụ: 50)..."
            className="h-10 w-full max-w-xs rounded-md border border-line px-3 text-sm outline-none focus:border-brand"
          />
        </Field>
        <Field n={3} title="Thời gian chờ cảnh báo" hint="Thời gian chờ phản hồi cảnh báo (tối thiểu 1 phút)">
          <Stepper value={warnTimeout} min={1} onChange={onWarnTimeout} />
        </Field>
        <Field n={4} title="Thời gian xác định ngoại tuyến" hint="Thời gian xác định trạng thái ngoại tuyến (tối thiểu 2 phút)">
          <Stepper value={onlineTimeout} min={2} onChange={onOnlineTimeout} />
        </Field>
        <Field n={7} title="Gmail đăng nhập" hint="Email hệ thống dùng để gửi thông báo và báo cáo tự động">
          <input
            type="email"
            value={gmail}
            onChange={(e) => onGmail(e.target.value)}
            placeholder="example@ems-project.com"
            className="h-10 w-full max-w-sm rounded-md border border-line px-3 text-sm outline-none focus:border-brand"
          />
        </Field>
        <Field n={8} title="Mật khẩu" hint="Mật khẩu bảo mật cho tài khoản hệ thống (đã mã hóa)">
          <input
            type="password"
            value={password}
            onChange={(e) => onPassword(e.target.value)}
            className="h-10 w-full max-w-sm rounded-md border border-line px-3 text-sm outline-none focus:border-brand"
          />
        </Field>
        <Field n={5} title="Ngôn ngữ hệ thống" hint="Ngôn ngữ hiển thị trên toàn bộ giao diện quản trị">
          <CustomSelect
            value={language}
            onChange={(e) => onLanguage(e.target.value)}
            className="h-10 min-w-[180px] rounded-md border border-line bg-surface px-3 text-sm outline-none focus:border-brand"
          >
            <option>Tiếng Việt</option>
            <option>English</option>
          </CustomSelect>
        </Field>
        <Field n={6} title="Màu sắc giao diện" hint="Lựa chọn chủ đề sáng hoặc tối để phù hợp với môi trường làm việc">
          <div className="inline-flex overflow-hidden rounded-md border border-line">
            {(["Sáng", "Tối", "Hệ thống"] as const).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => onTheme(item)}
                className={`h-9 px-4 text-[13px] font-medium transition-colors ${
                  theme === item ? "bg-brand text-white" : "bg-surface text-muted hover:bg-canvas"
                }`}
              >
                {item}
              </button>
            ))}
          </div>
        </Field>
      </div>
    </div>
  );
}

function MetersPanel({
  utility,
  utilities,
  onUtility,
  meters,
  allMeters,
  projectId,
  devices,
  onAddMeter,
  canRemoveDevice,
  onMetersChange,
}: {
  utility: Utility;
  utilities: string[];
  onUtility: (v: Utility) => void;
  meters: Meter[];
  /** Mọi điểm đo của dự án (mọi loại năng lượng) — để biết đồng hồ nào đã gắn cho điểm đo khác. */
  allMeters: Meter[];
  projectId: string;
  devices: CatalogDevice[];
  /** Mở hộp thoại thêm điểm đo (chỉ tài khoản quản trị có quyền sửa dự án). */
  onAddMeter?: () => void;
  /** Chỉ Admin: được gỡ đồng hồ khỏi điểm đo (server cũng chặn tài khoản khác). */
  canRemoveDevice: boolean;
  onMetersChange: (rows: Meter[]) => void;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  /** Điểm đo đang chờ xác nhận gỡ đồng hồ. */
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  /** Điểm đo vừa gỡ đồng hồ trong phiên sửa này (chưa lưu). */
  const [removedIds, setRemovedIds] = useState<string[]>([]);

  function removeDevice(pointId: string) {
    onMetersChange(
      meters.map((m) => (m.id === pointId ? { ...m, deviceId: "", serialNumber: "" } : m)),
    );
    setRemovedIds((current) => (current.includes(pointId) ? current : [...current, pointId]));
    setConfirmRemoveId(null);
  }
  const [dropHint, setDropHint] = useState<{ id: string; position: DropPosition } | null>(null);
  /** Đang sửa tên điểm đo: tắt kéo thả của dòng đó để bôi chọn chữ không kéo cả dòng. */
  const [editingName, setEditingName] = useState<{ id: string; original: string } | null>(null);

  function renameMeter(pointId: string, name: string) {
    onMetersChange(meters.map((m) => (m.id === pointId ? { ...m, name } : m)));
  }

  const depthMap = useMemo(() => buildMeterDepthMap(meters), [meters]);

  const cleanSerial = (value: string | null | undefined) => (value ?? "").trim().replace(/^SN:\s*/i, "").toLowerCase();
  const serialOf = (meter: Meter) =>
    cleanSerial(meter.serialNumber) || cleanSerial(devices.find((device) => device.id === meter.deviceId)?.sn);

  /** Đồng hồ đang gắn cho điểm đo / dự án khác thì không chọn được (mỗi đồng hồ chỉ gắn một điểm đo). */
  function deviceUsedBy(device: CatalogDevice, pointId: string) {
    const sn = cleanSerial(device.sn);
    const otherPoint = allMeters.find(
      (meter) => meter.id !== pointId && (meter.deviceId === device.id || (sn && serialOf(meter) === sn)),
    );
    if (otherPoint) return `đang gắn ở điểm đo ${otherPoint.name}`;
    const otherProject = (device.projects ?? []).find((link) => link.projectId !== projectId);
    return otherProject ? `đang gắn ở dự án ${otherProject.projectName}` : "";
  }

  /** Điểm đo khác trong dự án đang dùng cùng đồng hồ với điểm đo này. */
  function duplicateOf(meter: Meter) {
    const sn = serialOf(meter);
    if (!sn) return [];
    return allMeters.filter((other) => other.id !== meter.id && serialOf(other) === sn);
  }

  function resolveDropPosition(event: DragEvent<HTMLTableRowElement>): DropPosition {
    const rect = event.currentTarget.getBoundingClientRect();
    const offsetY = event.clientY - rect.top;
    const ratio = offsetY / rect.height;
    if (ratio < 0.28) return "before";
    if (ratio > 0.72) return "after";
    return "child";
  }

  function handleDrop(targetId: string, position: DropPosition) {
    if (!dragId) return;
    const next = applyMeterDrop(meters, dragId, targetId, position);
    if (next) onMetersChange(next);
    setDragId(null);
    setDropHint(null);
  }

  function changeParent(id: string, parentId: string | null) {
    if (parentId === id) return;
    if (parentId && isMeterDescendant(meters, id, parentId)) return;
    const ordered = orderMetersByTree(meters);
    const drag = ordered.find((meter) => meter.id === id);
    if (!drag) return;
    const without = ordered.filter((meter) => meter.id !== id);
    const moved: Meter = { ...drag, parentId };
    if (!parentId) {
      onMetersChange([...without, moved]);
      return;
    }
    const insertAt = findChildInsertIndex(without, parentId);
    const next = [...without.slice(0, insertAt), moved, ...without.slice(insertAt)];
    const depth = buildMeterDepthMap(next).get(id) ?? 0;
    if (depth > 2) return;
    onMetersChange(next);
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <UtilityTabs value={utility} options={utilities} onChange={onUtility} />
        <div className="flex flex-wrap items-center gap-2">
          {onAddMeter ? (
            <button
              type="button"
              onClick={onAddMeter}
              className={BTN_PRIMARY}
            >
              <span className="text-base leading-none font-bold">+</span>
              Thêm điểm đo
            </button>
          ) : null}
        </div>
      </div>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[980px] table-fixed text-left text-[13px]">
          {/* Cố định độ rộng cột để tên dài / mã dài không tràn sang cột bên cạnh. */}
          <colgroup>
            <col className="w-[22%]" />
            <col className="w-[120px]" />
            <col className="w-[240px]" />
            <col />
            <col className="w-[150px]" />
          </colgroup>
          <thead>
            <tr className="border-b border-line text-xs font-semibold tracking-wide whitespace-nowrap text-muted">
              <th className="py-2.5 pr-3 font-semibold">TÊN ĐIỂM ĐO</th>
              <th className="py-2.5 pr-3 font-semibold">MÃ ID</th>
              <th className="py-2.5 pr-3 font-semibold">ĐIỂM CHA</th>
              <th className="py-2.5 pr-3 font-semibold">THIẾT BỊ ĐÃ GÁN</th>
              <th className="py-2.5 font-semibold">LOẠI THIẾT BỊ</th>
            </tr>
          </thead>
          <tbody>
            {meters.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-8 text-center text-sm text-muted">
                  Chưa có điểm đo loại {utility}.
                </td>
              </tr>
            ) : (
              meters.map((item) => {
                const depth = depthMap.get(item.id) ?? 0;
                const isDragging = dragId === item.id;
                const hint = dropHint?.id === item.id ? dropHint.position : null;
                const assigned = devices.find((device) => device.id === item.deviceId);
                return (
                  <tr
                    key={item.id}
                    draggable={editingName?.id !== item.id}
                    onDragStart={(event) => {
                      setDragId(item.id);
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("text/plain", item.id);
                    }}
                    onDragOver={(event) => {
                      event.preventDefault();
                      if (!dragId || dragId === item.id) return;
                      if (isMeterDescendant(meters, dragId, item.id)) return;
                      event.dataTransfer.dropEffect = "move";
                      setDropHint({ id: item.id, position: resolveDropPosition(event) });
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      if (!dragId || dragId === item.id) return;
                      handleDrop(item.id, resolveDropPosition(event));
                    }}
                    onDragEnd={() => {
                      setDragId(null);
                      setDropHint(null);
                    }}
                    className={`border-b border-subtle text-ink-2 transition-colors ${
                      isDragging ? "opacity-40" : ""
                    } ${
                      hint === "child"
                        ? "bg-brand-soft ring-1 ring-inset ring-brand/30"
                        : hint
                          ? "bg-canvas"
                          : "hover:bg-canvas/70"
                    }`}
                  >
                    <td className="relative py-3 pr-3 align-top">
                      {hint === "before" ? (
                        <span className="absolute inset-x-0 top-0 h-0.5 bg-brand" />
                      ) : null}
                      {hint === "after" ? (
                        <span className="absolute inset-x-0 bottom-0 h-0.5 bg-brand" />
                      ) : null}
                      <span
                        className="flex w-full min-w-0 items-center gap-2"
                        style={{ paddingLeft: depth * 22 }}
                      >
                        <span
                          className="shrink-0 cursor-grab text-slate-300 hover:text-muted active:cursor-grabbing"
                          title="Kéo thả để sắp xếp phân cấp"
                        >
                          <DragHandle />
                        </span>
                        {depth > 0 ? <span className="shrink-0 font-bold text-slate-300">↳</span> : null}
                        <input
                          value={item.name}
                          onChange={(e) => renameMeter(item.id, e.target.value)}
                          onFocus={() => setEditingName({ id: item.id, original: item.name })}
                          onBlur={() => {
                            // Không để trống tên: bỏ trống thì trả lại tên trước khi sửa.
                            const trimmed = item.name.trim();
                            if (!trimmed) renameMeter(item.id, editingName?.original || item.code || item.id);
                            else if (trimmed !== item.name) renameMeter(item.id, trimmed);
                            setEditingName(null);
                          }}
                          aria-label="Tên điểm đo"
                          title={`${item.name} — bấm để sửa tên điểm đo`}
                          className="h-8 w-full min-w-0 flex-1 truncate rounded-md border border-transparent bg-transparent px-1.5 text-[13px] font-semibold text-ink outline-none hover:border-line focus:border-brand focus:bg-surface"
                        />
                        {hint === "child" ? (
                          <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 text-xs font-semibold text-brand">
                            Làm con
                          </span>
                        ) : null}
                      </span>
                    </td>
                    <td className="py-3 pr-3 align-top">
                      <div className="flex h-8 items-center">
                        <span
                          className="max-w-full truncate rounded-md bg-subtle px-2 py-1 font-mono text-xs font-semibold whitespace-nowrap text-ink-2"
                          title={item.code}
                        >
                          {item.code}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 pr-3 align-top">
                      <CustomSelect
                        value={item.parentId ?? ""}
                        onChange={(e) => changeParent(item.id, e.target.value || null)}
                        className="h-8 w-full rounded-md border border-line bg-surface px-2 text-xs font-medium text-ink-2 outline-none focus:border-brand shadow-2xs cursor-pointer"
                      >
                        <option value="">Không có điểm đo cha (Gốc)</option>
                        {meters
                          .filter((meter) => meter.id !== item.id && !isMeterDescendant(meters, item.id, meter.id))
                          .map((meter) => (
                            <option key={meter.id} value={meter.id}>
                              Con của: {meter.name}
                            </option>
                          ))}
                      </CustomSelect>
                    </td>
                    <td className="py-3 pr-3 align-top">
                      <div className="space-y-1.5">
                        {assigned ? (
                          <div>
                            <span className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md border border-brand/30 bg-brand-soft px-2 py-1 text-xs font-medium text-brand">
                              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                              {assigned.name} · {assigned.sn}
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-muted">
                              ID: {assigned.id}
                            </span>
                          </div>
                        ) : item.serialNumber ? (
                          <div>
                            <span className="inline-flex min-h-8 items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-700">
                              Serial: {item.serialNumber}
                            </span>
                          </div>
                        ) : (
                          <span className="inline-flex min-h-8 items-center rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-700">
                            Chưa gán thiết bị
                          </span>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <CustomSelect
                            value={item.deviceId ?? ""}
                            onChange={(e) => {
                              const nextDevId = e.target.value;
                              // Dòng "-- Đổi / Gán đồng hồ --" chỉ là nhãn; gỡ đồng hồ dùng nút "Gỡ đồng hồ" (chỉ Admin).
                              if (!nextDevId) return;
                              const dev = devices.find((d) => d.id === nextDevId);
                              onMetersChange(
                                meters.map((m) =>
                                  m.id === item.id
                                    ? {
                                        ...m,
                                        deviceId: nextDevId,
                                        serialNumber: dev?.sn ?? m.serialNumber ?? "",
                                      }
                                    : m,
                                ),
                              );
                            }}
                            className="h-7 max-w-[280px] rounded border border-line bg-surface px-2 text-xs font-medium text-ink-2 outline-none focus:border-brand"
                          >
                            <option value="">-- Đổi / Gán đồng hồ --</option>
                            {devices.map((dev) => {
                              const usedBy = dev.id === item.deviceId ? "" : deviceUsedBy(dev, item.id);
                              return (
                                <option key={dev.id} value={dev.id} disabled={Boolean(usedBy)}>
                                  {dev.name} ({dev.sn}){usedBy ? ` — ${usedBy}` : ""}
                                </option>
                              );
                            })}
                          </CustomSelect>
                          {/* Serial lấy theo đồng hồ đã chọn (khai báo ở Danh sách đồng hồ); không cho gõ tay
                              để serial trên điểm đo không lệch với đồng hồ được gắn. */}
                          {canRemoveDevice && (item.deviceId || item.serialNumber) && confirmRemoveId !== item.id ? (
                            <button
                              type="button"
                              onClick={() => setConfirmRemoveId(item.id)}
                              className="h-7 rounded border border-rose-200 bg-surface px-2 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                              title="Gỡ đồng hồ khỏi điểm đo này (chỉ Admin)"
                            >
                              Gỡ đồng hồ
                            </button>
                          ) : null}
                        </div>
                        {confirmRemoveId === item.id ? (
                          <div className="rounded border border-rose-200 bg-rose-50 px-2 py-1.5 text-xs text-rose-800">
                            <p>
                              Gỡ đồng hồ <span className="font-mono font-semibold">{assigned?.sn ?? item.serialNumber}</span> khỏi
                              điểm đo {item.name}? Dữ liệu đã đo được giữ lại; từ lúc lưu, dữ liệu của đồng hồ này không còn
                              tính cho điểm đo nữa.
                            </p>
                            <div className="mt-1.5 flex gap-1.5">
                              <button
                                type="button"
                                onClick={() => removeDevice(item.id)}
                                className="rounded bg-rose-600 px-2 py-0.5 text-xs font-semibold text-white hover:bg-rose-700"
                              >
                                Gỡ đồng hồ
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveId(null)}
                                className="rounded border border-line bg-surface px-2 py-0.5 text-xs font-semibold text-ink-2 hover:bg-canvas"
                              >
                                Huỷ
                              </button>
                            </div>
                          </div>
                        ) : null}
                        {removedIds.includes(item.id) && !item.deviceId && !item.serialNumber ? (
                          <p className="text-xs font-medium text-amber-700">
                            Đã gỡ đồng hồ — bấm &quot;Lưu cấu hình&quot; để áp dụng.
                          </p>
                        ) : null}
                        {duplicateOf(item).length ? (
                          <p className="rounded border border-rose-200 bg-rose-50 px-2 py-1 text-xs font-medium text-rose-700">
                            Trùng đồng hồ với điểm đo {duplicateOf(item).map((other) => other.name).join(", ")}. Mỗi đồng hồ chỉ
                            được gắn cho một điểm đo — hãy đổi hoặc bỏ gán ở một điểm đo.
                          </p>
                        ) : null}
                        {item.serialHistory && item.serialHistory.length > 1 ? (
                          /* Gọn mặc định: chỉ một dòng "Lịch sử thay đồng hồ (N)", bấm để xem từng đồng hồ theo thứ tự. */
                          <details className="group w-fit max-w-full text-xs">
                            <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-md px-1.5 py-1 font-medium text-muted select-none hover:bg-canvas hover:text-ink-2 [&::-webkit-details-marker]:hidden">
                              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                                <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                                <path d="M3 3v5h5M12 7v5l3 2" />
                              </svg>
                              Lịch sử thay đồng hồ ({item.serialHistory.length})
                              <SelectChevron className="!h-3.5 !w-3.5 transition-transform group-open:rotate-180" />
                            </summary>
                            <ol className="mt-1 space-y-1 border-l-2 border-line pl-3">
                              {[...item.serialHistory]
                                .sort((x, y) => (x.validTo ?? "9999").localeCompare(y.validTo ?? "9999"))
                                .map((h, idx) => (
                                <li key={`${h.serialNumber}-${idx}`} className="flex flex-wrap items-baseline gap-x-1.5 text-ink-2">
                                  <span className="font-mono font-semibold">{h.serialNumber}</span>
                                  <span className={h.validTo ? "text-muted" : "font-medium text-brand"}>
                                    {h.validTo ? `đến ${h.validTo.slice(0, 16).replace("T", " ")}` : "đang đo"}
                                  </span>
                                </li>
                              ))}
                            </ol>
                          </details>
                        ) : null}
                      </div>
                    </td>
                    <td className="py-3 align-top text-xs text-ink-2">
                      <div className="flex min-h-8 items-center">{item.type}</div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function findChildInsertIndex(ordered: Meter[], parentId: string) {
  const parentIndex = ordered.findIndex((meter) => meter.id === parentId);
  if (parentIndex < 0) return ordered.length;

  const parentDepth = buildMeterDepthMap(ordered).get(parentId) ?? 0;
  let index = parentIndex + 1;
  const depths = buildMeterDepthMap(ordered);
  while (index < ordered.length && (depths.get(ordered[index].id) ?? 0) > parentDepth) {
    index += 1;
  }
  return index;
}

function applyMeterDrop(
  meters: Meter[],
  dragId: string,
  targetId: string,
  position: DropPosition,
): Meter[] | null {
  if (dragId === targetId) return null;
  if (isMeterDescendant(meters, dragId, targetId)) return null;

  const drag = meters.find((meter) => meter.id === dragId);
  const target = meters.find((meter) => meter.id === targetId);
  if (!drag || !target) return null;

  const ordered = orderMetersByTree(meters);
  const without = ordered.filter((meter) => meter.id !== dragId);
  const depths = buildMeterDepthMap(without);
  const targetDepth = depths.get(targetId) ?? 0;

  let parentId: string | null;
  let insertAt: number;

  if (position === "child") {
    if (targetDepth >= 2) return null;
    parentId = targetId;
    insertAt = findChildInsertIndex(without, targetId);
  } else {
    parentId = target.parentId;
    const targetIndex = without.findIndex((meter) => meter.id === targetId);
    insertAt = position === "before" ? targetIndex : targetIndex + 1;
  }

  const moved: Meter = { ...drag, parentId };
  const next = [...without.slice(0, insertAt), moved, ...without.slice(insertAt)];

  for (const meter of next) {
    const depth = buildMeterDepthMap(next).get(meter.id) ?? 0;
    if (depth > 2) return null;
  }

  return next;
}

export function CostPanel({
  utility,
  utilities,
  onUtility,
  applyDate,
  onApplyDate,
  touPrices,
  slots,
  onSlotsChange,
  tariffHistory,
  onTariffHistoryChange,
  onVoltageLevel,
  onTouPrice,
  bands,
  onBands,
  indexSources,
  onPickIndex,
  libraryMode = false,
  templatePicker,
  indexOptions = [],
  indexKey = "",
  onIndexKey,
  pricing = DEFAULT_PRICING,
  onPricing,
}: {
  utility: Utility;
  utilities: string[];
  onUtility: (v: Utility) => void;
  applyDate: string;
  onApplyDate: (v: string) => void;
  voltageLevel: VoltageLevelId;
  touPrices: TouPriceInputs;
  slots: Slot[];
  onSlotsChange: (next: Slot[]) => void;
  tariffHistory: TariffHistoryEntry[];
  onTariffHistoryChange: (next: TariffHistoryEntry[]) => void;
  onVoltageLevel: (levelId: VoltageLevelId) => void;
  onTouPrice: (band: TouBand | "none", value: string) => void;
  /** Khung giờ tính chi phí (loại không phải điện). */
  bands: UtilityBand[];
  onBands: (next: UtilityBand[]) => void;
  /** Điểm đo của loại đang cấu hình + đồng hồ gắn vào (để chọn chỉ số tính sản lượng). */
  indexSources: { meter: ClientMeter; device?: CatalogDevice }[];
  onPickIndex: (device: CatalogDevice, key: string) => Promise<void>;
  /** Trang Thư viện chi phí: chỉ sửa biểu giá (ẩn tab loại, ngày áp dụng, lịch sử mốc, chỉ số tính sản lượng). */
  libraryMode?: boolean;
  /** Ô chọn mẫu thư viện (trang Chi phí của dự án). */
  templatePicker?: ReactNode;
  /** Thư viện chi phí: thông số đo khai báo của loại này (chọn chỉ số tính sản lượng). */
  indexOptions?: { key: string; label: string; unit: string; cumulative?: boolean }[];
  indexKey?: string;
  onIndexKey?: (key: string) => void;
  /** Cách tính giá của loại đang sửa (khung giờ / bậc thang; nhóm khung giờ của Điện). */
  pricing?: PricingState;
  onPricing?: (next: PricingState) => void;
}) {
  const isElectric = utility === "Điện";
  const setMode = (mode: PricingState["mode"]) =>
    onPricing?.({ ...pricing, mode, tiers: mode === "tiered" && !pricing.tiers.length ? defaultTiers() : pricing.tiers });
  const [indexError, setIndexError] = useState("");
  /** Đồng hồ đang mở hộp thoại khai báo Hàm nhận dữ liệu. */
  const [deviceEditId, setDeviceEditId] = useState<string | null>(null);
  const unitMeta: Record<string, { title: string; hint: string; unit: string; defaultPrice: string }> = {
    Điện: {
      title: "Giá điện sản xuất theo khung giờ",
      hint: `Đơn giá chưa gồm VAT theo ${INDUSTRIAL_TARIFF_DECISION}. Khung giờ theo ${INDUSTRIAL_SCHEDULE_DECISION}.`,
      unit: "đồng/kWh",
      defaultPrice: "0",
    },
    Nước: {
      title: "Đơn giá nước",
      hint: "Cấu hình đơn giá tiêu thụ nước (VNĐ/m³)",
      unit: "VNĐ/m³",
      defaultPrice: "12,500",
    },
    Nhiệt: {
      title: "Đơn giá nhiệt",
      hint: "Cấu hình đơn giá năng lượng nhiệt (VNĐ/kWh)",
      unit: "VNĐ/kWh",
      defaultPrice: "2,100",
    },
    Hơi: {
      title: "Đơn giá hơi",
      hint: "Cấu hình đơn giá hơi công nghệ (VNĐ/tấn)",
      unit: "VNĐ/tấn",
      defaultPrice: "850,000",
    },
  };
  const meta = unitMeta[utility] ?? {
    title: `Đơn giá ${utility}`,
    hint: `Cấu hình đơn giá cho ${utility}`,
    unit: "VNĐ",
    defaultPrice: "0",
  };
  const issues = bandIssues(bands);
  // Đơn vị đơn giá theo chỉ số tính sản lượng đã chọn (VD Vm3 tính theo m³ → VNĐ/m³).
  const indexParam = indexOptions.find((item) => item.key === indexKey);
  const priceUnit = indexParam?.unit ? `VNĐ/${indexParam.unit}` : meta.unit;
  const missingPrice = bands.some((band) => !band.price.trim());
  const patchBand = (id: string, patch: Partial<UtilityBand>) =>
    onBands(bands.map((band) => (band.id === id ? { ...band, ...patch } : band)));

  return (
    <div>
      {libraryMode ? null : <UtilityTabs value={utility} options={utilities} onChange={onUtility} />}
      {templatePicker}
      {libraryMode ? null : (
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-5">
        <p className="text-[15px] font-semibold text-ink">Ngày bắt đầu áp dụng</p>
        <DateInput value={applyDate} onChange={onApplyDate} />
      </div>
      )}

      {isElectric ? (
        <div className="mt-5 space-y-5">
          <PricingModeToggle mode={pricing.mode} onMode={setMode} unit="kWh" />
          {pricing.mode === "tiered" ? (
            <div>
              <p className="text-[15px] font-semibold text-ink">Biểu giá điện bậc thang</p>
              <div className="mt-2">
                <TierEditor
                  tiers={pricing.tiers}
                  onTiers={(tiers) => onPricing?.({ ...pricing, tiers })}
                  unit="kWh"
                  priceUnit="đ/kWh"
                />
              </div>
            </div>
          ) : (
          <ElectricSlotEditor
            groups={pricing.groups}
            onGroups={(groups) => onPricing?.({ ...pricing, groups })}
            slots={slots}
            onSlotsChange={onSlotsChange}
            touPrices={touPrices}
            onTouPrice={onTouPrice}
            onVoltageLevel={onVoltageLevel}
            applyDate={libraryMode ? "" : applyDate}
          />
          )}
          {/* Lịch sử các mốc thay đổi biểu giá theo ngày áp dụng */}
          {tariffHistory.length > 0 && !libraryMode ? (
            <div className="rounded-lg border border-line bg-surface p-4">
              <p className="text-xs font-bold tracking-wide text-ink-2 uppercase">
                Lịch sử các mốc áp dụng biểu giá điện ({tariffHistory.length} mốc)
              </p>
              <div className="mt-2 space-y-1.5 text-xs text-ink-2">
                {tariffHistory.map((h, i) => (
                  <div
                    key={`${h.applyDate}-${i}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-line bg-canvas px-3 py-2"
                  >
                    <div>
                      <span className="font-semibold text-ink">
                        {h.applyDate ? `Từ ngày ${formatIsoDate(h.applyDate)}:` : "Biểu giá cũ (trước các mốc bên dưới):"}
                      </span>{" "}
                      {h.pricingMode === "tiered" ? (
                        <span>
                          Bậc thang {h.tiers?.length ?? 0} bậc (
                          {(h.tiers ?? []).map((t, idx) => `Bậc ${idx + 1}: ${t.price || 0} đ`).join(", ")})
                        </span>
                      ) : h.slots && h.slots.length > 0 ? (
                        <span>
                          {h.slots.length} khung giá tùy chỉnh (
                          {h.slots.map((s) => `${s.name}: ${s.price} đ`).join(", ")})
                        </span>
                      ) : (
                        <span>
                          3 khung EVN (BT: {h.prices?.normal} · TĐ: {h.prices?.off} · CĐ: {h.prices?.peak} đ/kWh)
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => onTariffHistoryChange(tariffHistory.filter((_, idx) => idx !== i))}
                      className="text-xs font-medium text-rose-600 hover:underline"
                    >
                      Xóa mốc
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="mt-5">
          <p className="text-[15px] font-semibold text-ink">{meta.title}</p>
          {meta.hint ? <p className="mt-1 text-xs text-muted">{meta.hint}</p> : null}
          {libraryMode ? (
            <div className="mt-4 max-w-xl rounded-md border border-line p-4">
              <p className="text-[13px] font-semibold text-ink">Chỉ số tính sản lượng</p>
              <p className="mt-0.5 text-xs text-muted">
                Thông số gateway gửi lên là chỉ số cộng dồn (VD tổng m³). Chi phí = phần chỉ số tăng thêm × đơn giá. Khi áp
                mẫu cho dự án, đồng hồ {utility.toLowerCase()} của dự án tính sản lượng theo chỉ số này.
              </p>
              {indexOptions.length === 0 ? (
                <p className="mt-2 text-xs text-amber-700">
                  Chưa có thông số đo nào cho loại {utility}: khai báo ở Danh sách đồng hồ → đồng hồ loại {utility} → Hàm
                  nhận dữ liệu từ gateway.
                </p>
              ) : (
                <CustomSelect
                  value={indexKey}
                  onChange={(e) => onIndexKey?.(e.target.value)}
                  className="mt-2 h-10 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-brand"
                >
                  <option value="">-- Chưa chọn (không tính được tiền) --</option>
                  {indexOptions.map((item) => (
                    <option key={item.key} value={item.key}>
                      {item.key}
                      {item.label && item.label !== item.key ? ` — ${item.label}` : ""}
                      {item.unit ? ` (${item.unit})` : ""}
                      {item.cumulative ? " · cộng dồn" : ""}
                    </option>
                  ))}
                </CustomSelect>
              )}
            </div>
          ) : null}
          <div className="mt-4">
            <PricingModeToggle mode={pricing.mode} onMode={setMode} unit={indexParam?.unit || meta.unit.replace(/^VNĐ\//, "")} />
          </div>
          {pricing.mode === "tiered" ? (
            <div className="mt-4">
              <TierEditor
                tiers={pricing.tiers}
                onTiers={(tiers) => onPricing?.({ ...pricing, tiers })}
                unit={indexParam?.unit || meta.unit.replace(/^VNĐ\//, "")}
                priceUnit={priceUnit}
              />
            </div>
          ) : (
          <>
          <div className="mt-4 overflow-x-auto rounded-md border border-line">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-canvas text-xs font-semibold tracking-wide text-muted">
                <tr>
                  <th className="px-3 py-2">TÊN KHUNG GIỜ</th>
                  <th className="w-44 px-3 py-2">TỪ (GIỜ : PHÚT)</th>
                  <th className="w-44 px-3 py-2">ĐẾN (GIỜ : PHÚT)</th>
                  <th className="w-48 px-3 py-2">ĐƠN GIÁ ({priceUnit})</th>
                  <th className="w-12 px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {bands.map((band) => (
                  <tr key={band.id}>
                    <td className="px-3 py-2">
                      <input
                        value={band.label}
                        onChange={(e) => patchBand(band.id, { label: e.target.value })}
                        placeholder="VD: Giờ cao điểm"
                        className="h-9 w-full rounded-md border border-line px-2.5 text-sm text-ink outline-none focus:border-brand"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <TimeSelect value={band.from} onChange={(value) => patchBand(band.id, { from: value })} end={false} />
                    </td>
                    <td className="px-3 py-2">
                      <TimeSelect value={band.to} onChange={(value) => patchBand(band.id, { to: value })} end />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        value={band.price}
                        onChange={(e) => patchBand(band.id, { price: e.target.value })}
                        placeholder={`VD: ${meta.defaultPrice}`}
                        className="h-9 w-full rounded-md border border-line px-2.5 text-right text-sm font-semibold text-ink outline-none placeholder:font-normal placeholder:text-muted focus:border-brand"
                      />
                    </td>
                    <td className="px-3 py-2 text-right">
                      {bands.length > 1 ? (
                        <DeleteButton
                          label="Xóa khung giờ"
                          onClick={() => onBands(bands.filter((item) => item.id !== band.id))}
                        />
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <div className="space-y-0.5 text-xs">
              {issues.invalid.length ? (
                <p className="text-rose-600">Giờ không hợp lệ ở: {issues.invalid.join(", ")} (định dạng HH:MM, VD 06:30).</p>
              ) : null}
              {issues.gaps.length ? (
                <p className="text-amber-700">
                  Chưa có khung giờ cho: {issues.gaps.join(", ")} — lượng {utility.toLowerCase()} trong khoảng này tính đơn giá 0.
                </p>
              ) : null}
              {issues.overlaps.length ? (
                <p className="text-amber-700">Các khung trùng nhau ở: {issues.overlaps.join(", ")} — tính theo khung đứng trước.</p>
              ) : null}
              {missingPrice ? <p className="text-amber-700">Có khung chưa đặt đơn giá (tính 0).</p> : null}
            </div>
            <button
              type="button"
              onClick={() =>
                onBands([
                  ...bands,
                  { id: `band-${Date.now()}`, label: `Khung ${bands.length + 1}`, from: "", to: "", price: "" },
                ])
              }
              className={BTN_ADD_SM}
            >
              <span className="text-sm leading-none font-bold">+</span>
              Thêm khung giờ
            </button>
          </div>
          </>
          )}

          {/* Gateway gửi thông số nào là chỉ số tích lũy (VD tổng m³) → server tính sản lượng × đơn giá */}
          {libraryMode ? null : (
          <div className="mt-6 border-t border-line pt-5">
            <p className="text-[15px] font-semibold text-ink">Chỉ số tính sản lượng</p>
            <p className="mt-1 text-xs text-muted">
              Chọn thông số gateway gửi lên là <strong>chỉ số cộng dồn</strong> (VD tổng m³ đã qua đồng hồ) của từng điểm đo.
              Chi phí = phần chỉ số tăng thêm trong kỳ × đơn giá. Thông số lưu lượng tức thời (VD m³/s) không dùng để tính
              tiền.
            </p>
            {indexError ? <p className="mt-2 text-xs font-medium text-rose-600">{indexError}</p> : null}
            {indexSources.length === 0 ? (
              <p className="mt-3 rounded-md bg-canvas px-3 py-2 text-xs text-muted">
                Dự án chưa có điểm đo loại {utility}.
              </p>
            ) : (
              <div className="mt-3 divide-y divide-line rounded-md border border-line">
                {indexSources.map(({ meter, device }) => {
                  const registers = (device?.registers ?? []).filter((row) => row.address?.trim());
                  const current = registers.find((row) => row.cumulative)?.address.trim() ?? "";
                  return (
                    <div
                      key={meter.id}
                      className="grid gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_minmax(240px,320px)] sm:items-center"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">
                          {meter.name} <span className="font-mono text-xs font-normal text-muted">({meter.code})</span>
                        </p>
                        <p className="truncate text-xs text-muted">
                          {device ? `${device.brandModel || device.name} · SN ${device.sn}` : "Chưa gán đồng hồ"}
                        </p>
                      </div>
                      {!device ? (
                        <p className="text-xs text-muted">Gán đồng hồ cho điểm đo ở mục Cụm điểm đo.</p>
                      ) : registers.length === 0 ? (
                        <p className="text-xs text-amber-700">
                          Đồng hồ chưa khai báo Hàm nhận dữ liệu.{" "}
                          <button
                            type="button"
                            onClick={() => setDeviceEditId(device.id)}
                            className="font-semibold underline-offset-2 hover:underline"
                          >
                            Khai báo
                          </button>
                        </p>
                      ) : (
                        <CustomSelect
                          value={current}
                          onChange={(e) => {
                            setIndexError("");
                            void onPickIndex(device, e.target.value).catch(() =>
                              setIndexError("Không lưu được chỉ số tính sản lượng. Hãy thử lại."),
                            );
                          }}
                          className="h-10 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink outline-none focus:border-brand"
                        >
                          <option value="">-- Chưa chọn (không tính được tiền) --</option>
                          {registers.map((row) => (
                            <option key={row.id} value={row.address.trim()}>
                              {row.address.trim()}
                              {row.name ? ` — ${row.name}` : ""}
                              {row.unit ? ` (${row.unit})` : ""}
                            </option>
                          ))}
                        </CustomSelect>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          )}
        </div>
      )}
      <FormModal open={deviceEditId !== null} title="Khai báo đồng hồ" size="full" onClose={() => setDeviceEditId(null)}>
        {deviceEditId ? (
          <DeviceForm key={deviceEditId} editId={deviceEditId} onClose={() => setDeviceEditId(null)} />
        ) : null}
      </FormModal>
    </div>
  );
}

/**
 * Biểu giá điện theo khung giờ tự đặt (giống bảng khung giờ của nước / khí): mỗi khung có tên, giờ, nhóm quy đổi
 * (Bình thường / Thấp điểm / Cao điểm, dùng cho thống kê) và đơn giá; bảng "Lịch áp dụng" chọn mỗi ngày (Thứ 2 … Chủ nhật)
 * dùng những khung nào (VD Thứ 2–6 dùng 3 khung, Thứ 7 / Chủ nhật dùng 2 khung).
 * Chưa đặt khung nào thì hiển thị 4 khung theo lịch EVN với đơn giá hiện tại; sửa một ô là lưu thành khung riêng.
 * Giờ không thuộc khung nào của ngày đó tính theo khung Bình thường đầu tiên.
 */
function ElectricSlotEditor({
  groups,
  onGroups,
  slots,
  onSlotsChange,
  touPrices,
  onTouPrice,
  onVoltageLevel,
  applyDate,
}: {
  groups: SlotGroup[];
  onGroups: (next: SlotGroup[]) => void;
  slots: Slot[];
  onSlotsChange: (next: Slot[]) => void;
  touPrices: TouPriceInputs;
  onTouPrice: (band: TouBand | "none", value: string) => void;
  onVoltageLevel: (levelId: VoltageLevelId) => void;
  applyDate: string;
}) {
  const rows: Slot[] = slots.length ? slots : evnTouSlots(touPrices);
  const groupOf = (slot: Slot) => {
    const id = slot.bandGroup ?? (/cao/i.test(slot.name) ? "peak" : /thấp/i.test(slot.name) ? "off" : "normal");
    return groups.some((group) => group.id === id) ? id : (groups[0]?.id ?? "normal");
  };
  const colorOf = (id: string) => groups.find((group) => group.id === id)?.color ?? "#27ae60";
  const firstGroup = groups[0]?.id ?? "normal";
  const patch = (index: number, change: Partial<Slot>) =>
    onSlotsChange(rows.map((slot, i) => (i === index ? { ...slot, ...change } : slot)));
  const toBands = (list: Slot[]) =>
    list.map((slot) => ({ id: slot.id, label: slot.name, from: slot.from, to: slot.to, price: slot.price }));
  const issues = bandIssues(toBands(rows));
  const normalRow = rows.find((slot) => (slot.bandGroup ?? "normal") === "normal" && parseTariffPrice(slot.price) > 0);
  const missingPrice = rows.some((slot) => !(parseTariffPrice(slot.price) > 0));
  /** Mỗi ngày: các khung áp dụng, giờ còn trống, giờ trùng (giờ sai định dạng đã báo riêng). */
  const dayChecks = WEEKDAY_ORDER.map((day) => {
    const list = slotsForWeekday(rows, day);
    const check = bandIssues(toBands(list));
    return { day, count: list.length, gaps: check.gaps, overlaps: check.overlaps };
  });
  const unusedSlots = rows.filter((slot) => slotDays(slot).length === 0).map((slot) => slot.name || "(chưa đặt tên)");
  const setDays = (index: number, days: number[]) => {
    const ordered = WEEKDAY_ORDER.filter((day) => days.includes(day));
    patch(index, { days: ordered, applySunday: ordered.includes(0) });
  };
  const toggleDay = (index: number, day: number, on: boolean) => {
    const current = slotDays(rows[index]);
    setDays(index, on ? [...current, day] : current.filter((item) => item !== day));
  };
  /** Ngày `day` dùng đúng các khung như Thứ 2. */
  const copyMonday = (day: number) =>
    onSlotsChange(
      rows.map((slot) => {
        const current = slotDays(slot);
        const want = current.includes(1);
        const next = want ? [...current.filter((item) => item !== day), day] : current.filter((item) => item !== day);
        const ordered = WEEKDAY_ORDER.filter((item) => next.includes(item));
        return { ...slot, days: ordered, applySunday: ordered.includes(0) };
      }),
    );
  return (
    <div className="space-y-4" data-electric-slots>
      <div>
        <p className="text-[15px] font-semibold text-ink">Biểu giá điện theo khung giờ</p>
        {applyDate ? (
          <p className="mt-1 text-xs leading-relaxed text-muted">
            Áp dụng từ <strong>{formatIsoDate(applyDate)}</strong>.
          </p>
        ) : null}
      </div>

      <SlotGroupEditor groups={groups} onGroups={onGroups} usedIds={[...new Set(rows.map(groupOf))]} />

      <div className="@container overflow-x-auto rounded-md border border-line">
        {/* Cột chia theo tỷ lệ, không đặt bề rộng tối thiểu: bảng luôn vừa khung, không có thanh cuộn ngang.
            Khung hẹp (< 640px) thì mỗi khung giờ xếp thành một thẻ: Tên + nút xoá / Từ – Đến / Nhóm – Đơn giá. */}
        <table className="w-full table-fixed text-left text-sm @max-[640px]:block" data-slot-table>
          <colgroup className="@max-[640px]:hidden">
            <col />
            <col className="w-[20%]" />
            <col className="w-[20%]" />
            <col className="w-[18%]" />
            <col className="w-[14%]" />
            <col className="w-14" />
          </colgroup>
          <thead className="bg-canvas text-xs font-semibold tracking-wide text-muted @max-[640px]:hidden">
            <tr>
              <th className="px-2 py-2 first:pl-3">TÊN KHUNG GIỜ</th>
              <th className="px-2 py-2">TỪ (GIỜ : PHÚT)</th>
              <th className="px-2 py-2">ĐẾN (GIỜ : PHÚT)</th>
              <th className="px-2 py-2">NHÓM</th>
              <th className="px-2 py-2">ĐƠN GIÁ (đ/kWh)</th>
              <th className="px-2 py-2 pr-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line @max-[640px]:block">
            {rows.map((slot, index) => {
              const group = groupOf(slot);
              return (
                <tr key={slot.id} data-slot-row className="@max-[640px]:grid @max-[640px]:grid-cols-[1fr_1fr_auto] @max-[640px]:gap-x-2 @max-[640px]:gap-y-2 @max-[640px]:p-3">
                  <td className="py-2 pr-2 pl-3 @max-[640px]:col-span-2 @max-[640px]:block @max-[640px]:p-0">
                    <div className="flex items-center gap-2">
                      <span className="h-6 w-1 shrink-0 rounded-full" style={{ backgroundColor: colorOf(group) }} />
                      <input
                        value={slot.name}
                        aria-label="Tên khung giờ"
                        onChange={(e) => patch(index, { name: e.target.value })}
                        placeholder="VD: Cao điểm tối"
                        className="h-9 w-full rounded-md border border-line px-2.5 text-sm text-ink outline-none focus:border-brand"
                      />
                    </div>
                  </td>
                  <td data-label="Từ (giờ : phút)" className="px-2 py-2 @max-[640px]:col-start-1 @max-[640px]:block @max-[640px]:p-0 @max-[640px]:before:mb-1 @max-[640px]:before:block @max-[640px]:before:text-xs @max-[640px]:before:font-semibold @max-[640px]:before:text-muted @max-[640px]:before:content-[attr(data-label)]">
                    <TimeSelect value={slot.from} onChange={(value) => patch(index, { from: value })} end={false} />
                  </td>
                  <td data-label="Đến (giờ : phút)" className="px-2 py-2 @max-[640px]:col-start-2 @max-[640px]:block @max-[640px]:p-0 @max-[640px]:before:mb-1 @max-[640px]:before:block @max-[640px]:before:text-xs @max-[640px]:before:font-semibold @max-[640px]:before:text-muted @max-[640px]:before:content-[attr(data-label)]">
                    <TimeSelect value={slot.to} onChange={(value) => patch(index, { to: value })} end />
                  </td>
                  <td data-label="Nhóm" className="px-2 py-2 @max-[640px]:col-start-1 @max-[640px]:block @max-[640px]:p-0 @max-[640px]:before:mb-1 @max-[640px]:before:block @max-[640px]:before:text-xs @max-[640px]:before:font-semibold @max-[640px]:before:text-muted @max-[640px]:before:content-[attr(data-label)]">
                    <CustomSelect
                      value={group}
                      aria-label="Nhóm khung giờ"
                      onChange={(e) => {
                        const next = e.target.value;
                        patch(index, { bandGroup: next, color: colorOf(next) });
                      }}
                      className="h-9 w-full rounded-md border border-line bg-surface px-2 text-sm text-ink outline-none focus:border-brand"
                    >
                      {groups.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name || "(chưa đặt tên)"}
                        </option>
                      ))}
                    </CustomSelect>
                  </td>
                  <td data-label="Đơn giá (đ/kWh)" className="px-2 py-2 @max-[640px]:col-start-2 @max-[640px]:block @max-[640px]:p-0 @max-[640px]:before:mb-1 @max-[640px]:before:block @max-[640px]:before:text-xs @max-[640px]:before:font-semibold @max-[640px]:before:text-muted @max-[640px]:before:content-[attr(data-label)]">
                    <input
                      value={slot.price}
                      aria-label="Đơn giá khung giờ"
                      inputMode="decimal"
                      onChange={(e) => patch(index, { price: e.target.value })}
                      placeholder="VD: 1.987"
                      className="h-9 w-full rounded-md border border-line px-2.5 text-right text-sm font-semibold text-ink outline-none placeholder:font-normal placeholder:text-muted focus:border-brand"
                    />
                  </td>
                  <td className="py-2 pr-3 pl-2 text-right @max-[640px]:col-start-3 @max-[640px]:row-start-1 @max-[640px]:block @max-[640px]:p-0">
                    {rows.length > 1 ? (
                      <DeleteButton
                        label="Xóa khung giờ"
                        onClick={() => onSlotsChange(rows.filter((_, i) => i !== index))}
                      />
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 text-xs">
          {issues.invalid.length ? (
            <p className="text-rose-600">Giờ không hợp lệ ở: {issues.invalid.join(", ")} (định dạng HH:MM, VD 06:30).</p>
          ) : null}
          {missingPrice ? <p className="text-amber-700">Có khung chưa đặt đơn giá (khung đó tính theo khung Bình thường).</p> : null}
        </div>
        <button
          type="button"
          onClick={() =>
            onSlotsChange([
              ...rows,
              {
                id: `slot-${Date.now()}`,
                name: `Khung ${rows.length + 1}`,
                color: colorOf(firstGroup),
                from: "",
                to: "",
                price: "",
                bandGroup: firstGroup,
                applySunday: true,
                days: [...WEEKDAY_ORDER],
              },
            ])
          }
          className={BTN_ADD_SM}
        >
          <span className="text-sm leading-none font-bold">+</span>
          Thêm khung giờ
        </button>
      </div>

      <div className="space-y-2" data-slot-schedule>
        <div>
          <p className="text-xs font-semibold tracking-wide text-muted">LỊCH ÁP DỤNG THEO NGÀY</p>
        </div>
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full text-left text-sm" style={{ minWidth: `${260 + rows.length * 120}px` }}>
            <thead className="bg-canvas text-xs font-semibold tracking-wide text-muted">
              <tr>
                <th className="w-24 px-3 py-2">NGÀY</th>
                {rows.map((slot) => (
                  <th key={slot.id} className="px-2 py-2 text-center font-semibold normal-case">
                    <span className="flex items-center justify-center gap-1.5">
                      <span className="h-3 w-1 shrink-0 rounded-full" style={{ backgroundColor: colorOf(groupOf(slot)) }} />
                      <span className="max-w-[140px] truncate text-xs text-ink-2">{slot.name || "(chưa đặt tên)"}</span>
                    </span>
                    <span className="block tabular-nums text-xs font-normal text-muted">
                      {slot.from || "--:--"}–{slot.to || "--:--"}
                    </span>
                  </th>
                ))}
                <th className="min-w-[200px] px-3 py-2">KIỂM TRA</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {dayChecks.map((check) => (
                <tr key={check.day} data-day-row={check.day}>
                  <td className="px-3 py-2">
                    <span className="block font-semibold text-ink-2">{WEEKDAY_LABELS[check.day]}</span>
                    {check.day !== 1 ? (
                      <button
                        type="button"
                        onClick={() => copyMonday(check.day)}
                        className="text-xs font-semibold text-brand hover:underline"
                      >
                        Giống Thứ 2
                      </button>
                    ) : null}
                  </td>
                  {rows.map((slot, index) => (
                    <td key={slot.id} className="px-2 py-2 text-center">
                      <input
                        type="checkbox"
                        aria-label={`${WEEKDAY_LABELS[check.day]} dùng ${slot.name || "khung chưa đặt tên"}`}
                        checked={slotDays(slot).includes(check.day)}
                        onChange={(e) => toggleDay(index, check.day, e.target.checked)}
                        className="h-4 w-4 cursor-pointer accent-brand"
                      />
                    </td>
                  ))}
                  <td className="px-3 py-2 text-xs" data-day-status>
                    {check.count === 0 ? (
                      <span className="text-amber-700">Chưa chọn khung nào — cả ngày tính theo khung Bình thường</span>
                    ) : check.gaps.length || check.overlaps.length ? (
                      <span className="block space-y-0.5">
                        {check.gaps.length ? <span className="block text-amber-700">Thiếu giờ: {check.gaps.join(", ")}</span> : null}
                        {check.overlaps.length ? (
                          <span className="block text-amber-700">Trùng giờ: {check.overlaps.join(", ")}</span>
                        ) : null}
                      </span>
                    ) : (
                      <span className="text-brand">Đủ 24 giờ ({check.count} khung)</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {unusedSlots.length ? (
          <p className="text-xs text-muted">Khung chưa dùng ngày nào: {unusedSlots.join(", ")}.</p>
        ) : null}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <label className="block rounded-md border border-line p-3" data-unknown-price>
          <span className="mb-1.5 flex items-center gap-2 text-xs font-semibold tracking-wide text-muted">
            <span className="h-4 w-1 rounded-full bg-[#9aa3af]" />
            ĐƠN GIÁ ĐIỆN NĂNG KHÔNG XÁC ĐỊNH
          </span>
          <span className="relative block">
            <input
              value={touPrices.none}
              aria-label="Đơn giá điện năng không xác định"
              onChange={(e) => onTouPrice("none", e.target.value)}
              placeholder={normalRow ? `Theo khung Bình thường (${normalRow.price})` : "Theo khung Bình thường"}
              inputMode="decimal"
              className="h-10 w-full rounded-md border border-line pr-16 pl-3 text-sm font-semibold text-ink outline-none focus:border-brand"
            />
            <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted">
              đ/kWh
            </span>
          </span>
        </label>
        <label className="block rounded-md border border-dashed border-line p-3">
          <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted">
            ĐIỀN NHANH THEO BIỂU GIÁ EVN (TUỲ CHỌN)
          </span>
          <CustomSelect
            value=""
            aria-label="Điền nhanh theo biểu giá EVN"
            onChange={(e) => {
              const level = INDUSTRIAL_VOLTAGE_LEVELS.find((item) => item.id === e.target.value);
              if (!level) return;
              onVoltageLevel(level.id);
              onSlotsChange(evnTouSlots(tariffInputs(level.id)));
            }}
            className="h-10 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink-2 outline-none focus:border-brand"
          >
            <option value="">-- Chọn cấp điện áp để điền 4 khung giờ --</option>
            {INDUSTRIAL_VOLTAGE_LEVELS.map((level) => (
              <option key={level.id} value={level.id}>
                {level.label} ({formatTariffPrice(level.off)} / {formatTariffPrice(level.normal)} / {formatTariffPrice(level.peak)})
              </option>
            ))}
          </CustomSelect>
        </label>
      </div>
    </div>
  );
}

/**
 * Chọn giờ : phút tự do (giờ 00–23, phút 00–59). Ô "Đến" có thêm giờ 24 = 24:00 (hết ngày), khi đó phút cố định 00.
 * Giá trị lưu dạng "HH:MM"; chưa chọn = "".
 */
function TimeSelect({ value, onChange, end }: { value: string; onChange: (value: string) => void; end: boolean }) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  const hour = match ? match[1].padStart(2, "0") : "";
  const minute = match ? match[2] : "";
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Array.from({ length: end ? 25 : 24 }, (_, i) => pad(i));
  const minutes = Array.from({ length: 60 }, (_, i) => pad(i));
  const selectClass =
    "h-9 w-full rounded-md border border-line bg-surface px-2 tabular-nums text-sm text-ink outline-none focus:border-brand";
  return (
    <div className="flex items-center gap-1" title={value === "24:00" ? "24:00 = hết ngày" : undefined}>
      <div className="min-w-0 flex-1">
        <CustomSelect
          value={hour}
          aria-label="Giờ"
          onChange={(e) => {
            const nextHour = e.target.value;
            if (!nextHour) return onChange("");
            onChange(`${nextHour}:${nextHour === "24" ? "00" : minute || "00"}`);
          }}
          className={selectClass}
        >
          <option value="">--</option>
          {hours.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </CustomSelect>
      </div>
      <span className="tabular-nums text-sm font-semibold text-muted">:</span>
      <div className="min-w-0 flex-1">
        <CustomSelect
          value={minute}
          aria-label="Phút"
          disabled={!hour || hour === "24"}
          onChange={(e) => onChange(`${hour || "00"}:${e.target.value || "00"}`)}
          className={selectClass}
        >
          <option value="">--</option>
          {minutes.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </CustomSelect>
      </div>
    </div>
  );
}

function AlertsPanel({
  classify,
  onClassify,
  categories: allCategories,
  activeGroupId,
  onActiveGroup,
  rulesByGroup,
  onRulesByGroupChange,
  utilities,
  alertUtility,
  onAlertUtility,
  adminAlertConfig,
  devices,
  meters: allMeters,
  liveMeterValues,
  severityByCategory,
  onSeverity,
  threshold,
  onThreshold,
  dailyLimit,
  onDailyLimit,
  peakWarn,
  onPeakWarn,
}: {
  classify: string;
  onClassify: (v: string) => void;
  categories: UserAlertCategoryTab[];
  activeGroupId: UserAlertGroupId;
  onActiveGroup: (id: UserAlertGroupId) => void;
  rulesByGroup: Record<string, UserAlertRule[]>;
  onRulesByGroupChange: (next: Record<string, UserAlertRule[]>) => void;
  utilities: string[];
  alertUtility: string;
  onAlertUtility: (utility: string) => void;
  adminAlertConfig: Record<string, unknown>;
  devices: CatalogDevice[];
  meters: ClientMeter[];
  liveMeterValues: Record<string, { at: string; values: Record<string, number> }>;
  severityByCategory: Record<AlertCategoryId, AlertSeverityLevel>;
  onSeverity: (category: AlertCategoryId, level: AlertSeverityLevel) => void;
  threshold: string;
  onThreshold: (v: string) => void;
  dailyLimit: number;
  onDailyLimit: (v: number) => void;
  peakWarn: boolean;
  onPeakWarn: (v: boolean) => void;
}) {
  const [showSeverityDefaults, setShowSeverityDefaults] = useState(false);
  /** Ngưỡng đang mở danh sách điểm đo. */
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  // Nhóm ngưỡng & điểm đo theo loại điểm đo đang xem (Điện / Nước / …).
  const isElectricUtility = alertUtility === "Điện";
  const categoriesByUtility = adminAlertConfig.categoriesByUtility as Record<string, Array<{ id: string }>> | undefined;
  const ownsGroup = (groupId: string) => {
    const owner = utilityForAlertGroup(groupId, utilities, categoriesByUtility);
    return owner ? owner === alertUtility : isElectricUtility;
  };
  // Nhóm hiển thị = nhóm của loại đang xem có ít nhất một ngưỡng (kể cả nhóm vừa thêm ngưỡng mới).
  const groupOrder = [...DEFAULT_USER_ALERT_CATEGORIES.map((item) => item.id as string), ...allCategories.map((c) => c.id as string)];
  const categories: UserAlertCategoryTab[] = Object.keys(rulesByGroup)
    .filter((groupId) => (rulesByGroup[groupId] ?? []).length > 0 && ownsGroup(groupId))
    .sort((x, y) => {
      const ix = groupOrder.indexOf(x);
      const iy = groupOrder.indexOf(y);
      return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy);
    })
    .map((id) => ({
      id,
      label:
        allCategories.find((c) => c.id === id)?.label ??
        DEFAULT_USER_ALERT_CATEGORIES.find((c) => c.id === id)?.label ??
        EXTRA_ALERT_GROUP_LABELS[id] ??
        alertUtility,
    }));
  const [addingParam, setAddingParam] = useState(false);
  /** Tham số chọn được khi thêm ngưỡng: điện = bộ tham số đồng hồ điện; loại khác = Hàm nhận dữ liệu đã khai báo. */
  const paramOptions = isElectricUtility
    ? METER_PARAMETERS.map((param) => ({ key: param.key, label: param.name, unit: param.unit, group: CHART_ALERT_GROUP[param.chart] ?? "energy" }))
    : declaredParamsForType(devices, alertUtility).map((param) => ({
        key: param.key,
        label: param.label,
        unit: param.unit,
        group: alertGroupIdsForUtility(alertUtility)[0],
      }));
  const meters = isElectricUtility
    ? allMeters.filter((meter) => (meter.utility || "Điện") === "Điện")
    : allMeters.filter((meter) => meter.utility === alertUtility);

  const activeCategory = categories.find((c) => c.id === activeGroupId) ?? categories[0];
  // Loại chưa có nhóm ngưỡng nào (VD Nước chưa chọn mẫu): không mượn nhóm "energy" của điện.
  const currentGroupId = activeCategory?.id ?? (isElectricUtility ? "energy" : "");
  const rulesInGroup = currentGroupId ? rulesByGroup[currentGroupId] ?? [] : [];

  function updateRule(ruleId: string, patch: Partial<UserAlertRule>) {
    onRulesByGroupChange({
      ...rulesByGroup,
      [currentGroupId]: rulesInGroup.map((item) => (item.id === ruleId ? { ...item, ...patch } : item)),
    });
  }

  function updatePoint(rule: UserAlertRule, pointId: string, patch: Partial<AlertPointSetting>) {
    const current = rule.points?.[pointId] ?? { enabled: true, minValue: "", maxValue: "" };
    const next = { ...current, ...patch };
    const points = { ...(rule.points ?? {}) };
    // Điểm đo bật + không đặt ngưỡng riêng = mặc định: không cần lưu.
    if (next.enabled && !next.minValue.trim() && !next.maxValue.trim()) delete points[pointId];
    else points[pointId] = next;
    updateRule(rule.id, { points });
  }

  function toggleRule(rule: UserAlertRule) {
    const enabled = !rule.enabled;
    updateRule(rule.id, { enabled });
    setExpandedIds((current) => {
      const next = new Set(current);
      if (enabled) next.add(rule.id);
      else next.delete(rule.id);
      return next;
    });
  }

  function toggleExpanded(ruleId: string) {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(ruleId)) next.delete(ruleId);
      else next.add(ruleId);
      return next;
    });
  }

  function addRule(paramKey: string) {
    const option = paramOptions.find((item) => item.key === paramKey);
    if (!option) return;
    setAddingParam(false);
    const groupId = option.group;
    const rule: UserAlertRule = {
      id: newRuleId(groupId),
      groupId,
      name: `Cảnh báo ${option.label}`,
      parameterKey: option.key,
      minValue: "",
      maxValue: "",
      unit: option.unit,
      severity: "warning",
      enabled: true,
      description: `Tham số gateway: ${option.key}`,
    };
    onRulesByGroupChange({ ...rulesByGroup, [groupId]: [...(rulesByGroup[groupId] ?? []), rule] });
    onActiveGroup(groupId);
    setExpandedIds((current) => new Set(current).add(rule.id));
  }

  function removeRule(ruleId: string) {
    onRulesByGroupChange({ ...rulesByGroup, [currentGroupId]: rulesInGroup.filter((item) => item.id !== ruleId) });
  }

  /** Điểm đo áp dụng được cho ngưỡng: tham số điện chỉ áp cho điểm đo điện. */
  function metersForRule(rule: UserAlertRule) {
    void rule;
    return meters;
  }

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className="mb-1.5 text-xs font-semibold tracking-[0.08em] text-muted">
            PHÂN LOẠI CẤU HÌNH
          </p>
          <CustomSelect
            value={classify}
            onChange={(e) => onClassify(e.target.value)}
            className="h-10 w-full rounded-md border border-line bg-surface px-3 text-sm text-ink-2 outline-none focus:border-brand"
          >
            <option value="Cấu hình ngưỡng theo thông số đo">Cấu hình ngưỡng theo thông số đo</option>
            <option value="Thông tin chung (Info)">Thông tin chung & Ngưỡng tiêu thụ</option>
            <option value="Mức độ phân loại lỗi">Mức độ phân loại cảnh báo theo danh mục</option>
          </CustomSelect>
        </div>
      </div>

      {/* Loại điểm đo (mẫu cảnh báo do quản trị viên chọn ở trang quản trị: Sửa dự án → Cảnh báo) */}
      <div className="rounded-xl border border-line bg-canvas/60 p-3 sm:p-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <p className="mb-1.5 text-xs font-semibold tracking-[0.08em] text-muted">LOẠI ĐIỂM ĐO</p>
            <div className="flex flex-wrap gap-2">
              {utilities.map((item) => (
                <button
                  key={item}
                  type="button"
                  onClick={() => onAlertUtility(item)}
                  className={`h-9 rounded-lg border px-3.5 text-xs font-semibold transition-colors ${
                    item === alertUtility
                      ? "border-brand bg-brand text-white shadow-xs"
                      : "border-line bg-surface text-ink-2 hover:bg-canvas"
                  }`}
                >
                  {item}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Nhóm cảnh báo của thư viện */}
      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="text-xs font-semibold tracking-[0.08em] text-muted">
            NHÓM CẢNH BÁO THÔNG SỐ
          </p>
          <button
            type="button"
            onClick={() => setShowSeverityDefaults((v) => !v)}
            aria-expanded={showSeverityDefaults}
            className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
              showSeverityDefaults
                ? "border-brand/30 bg-brand-soft text-brand"
                : "border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-canvas"
            }`}
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
              <circle cx="16" cy="6" r="2" />
              <circle cx="10" cy="12" r="2" />
              <circle cx="18" cy="18" r="2" />
            </svg>
            Mức độ mặc định theo danh mục
            <SelectChevron className={`!h-3.5 !w-3.5 transition-transform ${showSeverityDefaults ? "rotate-180" : ""}`} />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {categories.map((cat) => {
            const active = cat.id === currentGroupId;
            const count = (rulesByGroup[cat.id] ?? []).filter((r) => r.enabled).length;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => onActiveGroup(cat.id)}
                className={`inline-flex h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition-colors ${
                  active
                    ? "bg-brand text-white shadow-xs"
                    : "border border-line bg-canvas text-ink-2 hover:bg-subtle"
                }`}
              >
                <span>{cat.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-xs font-bold ${
                    active ? "bg-white/20 text-white" : "bg-slate-200/80 text-ink-2"
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Bảng mức độ mặc định theo danh mục (khi bấm mở hoặc chọn phân loại Mức độ phân loại lỗi) */}
      {showSeverityDefaults || classify === "Mức độ phân loại lỗi" ? (
        <div className="rounded-xl border border-line bg-canvas/60 p-4">
          <div className="mb-3">
            <p className="text-xs font-bold tracking-wide text-ink-2 uppercase">
              Mức độ cảnh báo mặc định theo danh mục lỗi
            </p>
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {ALERT_CATEGORY_OPTIONS.map((option) => (
              <div
                key={option.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-ink">{option.label}</p>
                  <p className="truncate text-xs text-muted">{option.hint}</p>
                </div>
                <CustomSelect
                  value={severityByCategory[option.id]}
                  onChange={(e) => onSeverity(option.id, e.target.value as AlertSeverityLevel)}
                  className={`h-8 w-32 shrink-0 rounded-md border px-2 text-xs font-semibold outline-none ${
                    severityByCategory[option.id] === "critical"
                      ? "border-rose-200 bg-rose-50 text-rose-700"
                      : severityByCategory[option.id] === "warning"
                        ? "border-amber-200 bg-amber-50 text-amber-800"
                        : "border-line bg-canvas text-ink-2"
                  }`}
                >
                  <option value="critical">Nghiêm trọng</option>
                  <option value="warning">Cảnh báo</option>
                  <option value="info">Thông tin</option>
                </CustomSelect>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Danh sách ngưỡng của nhóm đang chọn (từ thư viện) */}
      <div className="rounded-xl border border-line bg-surface">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-canvas/70 px-4 py-3">
          <h3 className="text-sm font-bold text-ink">
            Danh sách ngưỡng cảnh báo · {activeCategory?.label ?? alertUtility}
          </h3>

        </div>

        {rulesInGroup.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm font-medium text-muted">
            Chưa có ngưỡng cảnh báo nào cho loại {alertUtility}. Bấm Thêm ngưỡng cảnh báo để thêm.
          </p>
        ) : (
          <div className="divide-y divide-line">
            {rulesInGroup.map((rule, idx) => {
              const matchedParam = METER_PARAMETERS.find((p) => p.key === rule.parameterKey);
              const unitDisplay = rule.unit || matchedParam?.unit || "";
              const ruleMeters = metersForRule(rule);
              const appliedCount = ruleMeters.filter((meter) => ruleThresholdsForPoint(rule, meter.id)).length;
              const expanded = rule.enabled && expandedIds.has(rule.id);
              const defaultText = [
                rule.minValue.trim() ? `Min ${rule.minValue}` : "",
                rule.maxValue.trim() ? `Max ${rule.maxValue}` : "",
              ]
                .filter(Boolean)
                .join(" · ");

              return (
                <div key={rule.id} className={`p-4 ${rule.enabled ? "bg-surface" : "bg-canvas/50"}`}>
                  <div className="flex flex-wrap items-start gap-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={rule.enabled}
                      title={rule.enabled ? "Đang bật — bấm để tắt" : "Bấm để bật và chọn điểm đo áp dụng"}
                      onClick={() => toggleRule(rule)}
                      className={`mt-1 relative h-5 w-9 shrink-0 rounded-full transition-colors ${
                        rule.enabled ? "bg-brand" : "bg-slate-300"
                      }`}
                    >
                      <span
                        className="absolute top-0.5 h-4 w-4 rounded-full bg-surface transition-all"
                        style={{ left: rule.enabled ? 18 : 2 }}
                      />
                    </button>
                    <div className={`min-w-0 flex-1 ${rule.enabled ? "" : "opacity-65"}`}>
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-muted">#{idx + 1}</span>
                        <input
                          value={rule.name}
                          onChange={(e) => updateRule(rule.id, { name: e.target.value })}
                          aria-label="Tên cảnh báo"
                          placeholder="Tên cảnh báo"
                          className="h-8 w-full max-w-md rounded-md border border-transparent bg-transparent px-1.5 text-sm font-semibold text-ink outline-none hover:border-line focus:border-brand focus:bg-surface"
                        />
                      </div>
                      <p className="mt-0.5 text-xs text-muted">
                        <span className="font-mono font-semibold text-ink-2">{rule.parameterKey}</span>
                        {matchedParam ? ` — ${matchedParam.name}` : ""}
                        {unitDisplay ? ` (${unitDisplay})` : ""}
                        {defaultText ? "" : " · Chưa đặt ngưỡng mặc định"}
                      </p>
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-semibold text-muted" data-rule-defaults>
                        {(
                          [
                            ["minValue", "Min mặc định"],
                            ["maxValue", "Max mặc định"],
                          ] as const
                        ).map(([field, label]) => (
                          <label key={field} className="inline-flex items-center gap-1.5">
                            {label}
                            <input
                              value={rule[field]}
                              onChange={(e) => updateRule(rule.id, { [field]: e.target.value })}
                              inputMode="decimal"
                              placeholder="Bỏ trống"
                              className="h-8 w-24 rounded-md border border-line bg-surface px-2 tabular-nums text-xs font-semibold text-ink outline-none focus:border-brand"
                            />
                          </label>
                        ))}
                        <label className="inline-flex items-center gap-1.5">
                          Đơn vị
                          <input
                            value={rule.unit}
                            onChange={(e) => updateRule(rule.id, { unit: e.target.value })}
                            placeholder={matchedParam?.unit || "—"}
                            className="h-8 w-20 rounded-md border border-line bg-surface px-2 text-xs font-semibold text-ink-2 outline-none focus:border-brand"
                          />
                        </label>
                      </div>
                      {rule.enabled ? (
                        <button
                          type="button"
                          onClick={() => toggleExpanded(rule.id)}
                          aria-expanded={expanded}
                          title={expanded ? "Thu gọn danh sách điểm đo" : "Xem / chỉnh điểm đo áp dụng ngưỡng này"}
                          className={`mt-2 inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                            expanded
                              ? "border-brand/30 bg-brand-soft text-brand"
                              : "border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-canvas"
                          }`}
                        >
                          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                            <path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10Z" />
                            <circle cx="12" cy="11" r="2.2" />
                          </svg>
                          Điểm đo áp dụng
                          <span
                            className={`rounded-md px-1.5 py-px text-[11px] tabular-nums ${
                              appliedCount ? "bg-brand/10 text-brand" : "bg-subtle text-muted"
                            }`}
                          >
                            {appliedCount}/{ruleMeters.length}
                          </span>
                          <SelectChevron className={`!h-3.5 !w-3.5 transition-transform ${expanded ? "rotate-180" : ""}`} />
                        </button>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 items-start gap-2">
                      <div className="w-36">
                      <CustomSelect
                        value={rule.severity}
                        onChange={(e) => updateRule(rule.id, { severity: e.target.value as AlertSeverityLevel })}
                        className={`h-9 w-full rounded-lg border px-2 text-xs font-semibold outline-none ${
                          rule.severity === "critical"
                            ? "border-rose-200 bg-rose-50 text-rose-700"
                            : rule.severity === "warning"
                              ? "border-amber-200 bg-amber-50 text-amber-800"
                              : "border-line bg-canvas text-ink-2"
                        }`}
                      >
                        <option value="critical">Nghiêm trọng</option>
                        <option value="warning">Cảnh báo</option>
                        <option value="info">Thông tin</option>
                      </CustomSelect>
                      </div>
                      <DeleteButton label="Xoá ngưỡng" title="Xoá ngưỡng này khỏi dự án" onClick={() => removeRule(rule.id)} />
                    </div>
                  </div>

                  {expanded ? (
                    <div className="mt-3 overflow-x-auto rounded-lg border border-line sm:ml-12">
                      {ruleMeters.length === 0 ? (
                        <p className="px-3 py-4 text-center text-xs text-muted">Dự án chưa có điểm đo phù hợp.</p>
                      ) : (
                        <table className="w-full min-w-[560px] text-left text-xs">
                          <thead>
                            <tr className="border-b border-line bg-canvas text-xs font-bold tracking-wider text-muted uppercase">
                              <th className="px-3 py-2">Điểm đo</th>
                              <th className="px-3 py-2">Giá trị hiện tại</th>
                              <th className="px-3 py-2">Ngưỡng thấp</th>
                              <th className="px-3 py-2">Ngưỡng cao</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-line">
                            {ruleMeters.map((meter) => {
                              const setting = rule.points?.[meter.id];
                              const limits = ruleThresholdsForPoint(rule, meter.id);
                              const applied = Boolean(limits);
                              const live = liveMeterValues[meter.id]?.values;
                              const liveValue = live && rule.parameterKey ? readMeterValue(live, rule.parameterKey) : null;
                              const minNum = limits?.minValue.trim() ? Number(limits.minValue) : null;
                              const maxNum = limits?.maxValue.trim() ? Number(limits.maxValue) : null;
                              const violated =
                                applied &&
                                liveValue !== null &&
                                ((minNum !== null && Number.isFinite(minNum) && liveValue < minNum) ||
                                  (maxNum !== null && Number.isFinite(maxNum) && liveValue > maxNum));
                              return (
                                <tr key={meter.id} className={applied ? (violated ? "bg-rose-50/40" : "") : "bg-canvas/60 text-muted"}>
                                  <td className="px-3 py-2">
                                    <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-ink-2">
                                      <input
                                        type="checkbox"
                                        checked={applied}
                                        onChange={() => updatePoint(rule, meter.id, { enabled: !applied })}
                                        className="accent-brand"
                                      />
                                      <span className={applied ? "" : "text-muted"}>
                                        {meter.name} <span className="font-normal text-muted">({meter.code})</span>
                                      </span>
                                    </label>
                                  </td>
                                  <td className="px-3 py-2 tabular-nums">
                                    {liveValue !== null ? (
                                      <span className={violated ? "font-bold text-rose-600" : "text-brand"}>
                                        {liveValue} {unitDisplay}
                                        {violated ? " (vượt ngưỡng)" : ""}
                                      </span>
                                    ) : (
                                      <span className="text-muted">Chưa có mẫu đo</span>
                                    )}
                                  </td>
                                  {(["minValue", "maxValue"] as const).map((field) => (
                                    <td key={field} className="px-3 py-2">
                                      <input
                                        value={setting?.[field] ?? ""}
                                        disabled={!applied}
                                        onChange={(e) => updatePoint(rule, meter.id, { [field]: e.target.value })}
                                        placeholder={rule[field].trim() ? `Mặc định ${rule[field]}` : "Không giới hạn"}
                                        inputMode="decimal"
                                        className="h-8 w-full min-w-[120px] rounded-md border border-line bg-surface px-2 tabular-nums text-xs font-semibold text-ink outline-none focus:border-brand disabled:bg-canvas"
                                      />
                                    </td>
                                  ))}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      )}
                    </div>
                  ) : null}

                  {rule.description ? (
                    <p className={`mt-2 text-xs text-muted sm:pl-12 ${rule.enabled ? "" : "opacity-65"}`}>
                      {rule.description}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
        <div className="border-t border-line p-3">
          <button
            type="button"
            onClick={() => setAddingParam(true)}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-line-strong py-3 text-sm font-semibold text-ink-2 transition-colors hover:border-brand hover:bg-brand-soft/30 hover:text-brand"
          >
            <span className="text-base leading-none text-brand">+</span> Thêm ngưỡng cảnh báo
          </button>
          <FormModal
            open={addingParam}
            title="Thêm ngưỡng cảnh báo"
            description={`Chọn tham số cần cảnh báo (loại ${alertUtility}). Thêm xong đặt giá trị ngưỡng ngay trong danh sách.`}
            size="md"
            onClose={() => setAddingParam(false)}
            footer={
              <button type="button" onClick={() => setAddingParam(false)} className={modalButton.secondary}>
                Đóng
              </button>
            }
          >
            <div data-add-rule>
                <CustomSelect
                  value=""
                  searchable
                  onChange={(e) => addRule(e.target.value)}
                  className="h-10 w-full rounded-lg border border-brand/40 bg-surface px-3 text-sm text-ink-2 outline-none focus:border-brand"
                >
                  <option value="">
                    {paramOptions.length ? "-- Chọn tham số cần cảnh báo --" : `Chưa có tham số nào cho loại ${alertUtility}`}
                  </option>
                  {paramOptions.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.key} — {option.label}
                      {option.unit ? ` (${option.unit})` : ""}
                    </option>
                  ))}
                </CustomSelect>
            </div>
          </FormModal>
        </div>
      </div>

      {/* Ngưỡng vận hành điện năng tiêu thụ (hiển thị trong nhóm Energy hoặc chế độ Thông tin chung) */}
      {isElectricUtility && (currentGroupId === "energy" || classify === "Thông tin chung (Info)") ? (
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="mb-1 text-xs font-bold tracking-wide text-ink-2 uppercase">
            Ngưỡng vận hành tiêu thụ điện năng (Tổng hợp nhà máy)
          </p>
          <p className="mb-3 text-xs text-muted">
            Cảnh báo khi sản lượng tiêu thụ điện vượt định mức cho phép theo chu kỳ hoặc giờ cao điểm.
          </p>
          <div className="divide-y divide-line">
            <Field title="Ngưỡng tiêu thụ vượt mức" hint="Ngưỡng tiêu thụ vượt mức cho phép (kWh)">
              <div className="relative">
                <input
                  value={threshold}
                  onChange={(e) => onThreshold(e.target.value)}
                  placeholder="VD: 1500"
                  className="h-10 w-36 rounded-md border border-line pr-12 pl-3 text-sm font-semibold outline-none focus:border-brand"
                />
                <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-xs text-muted">
                  kWh
                </span>
              </div>
            </Field>
            <Field title="Giới hạn tiêu thụ hằng ngày" hint="Giới hạn tiêu thụ hàng ngày tối đa (kWh/ngày)">
              <Stepper value={dailyLimit} min={0} onChange={onDailyLimit} />
            </Field>
            <Field title="Cảnh báo giờ cao điểm" hint="Cảnh báo khi tiêu thụ cao trong giờ cao điểm (17:30 – 22:30)">
              <label className="inline-flex items-center gap-2 text-sm text-ink-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={peakWarn}
                  onClick={() => onPeakWarn(!peakWarn)}
                  className={`relative h-6 w-11 rounded-full transition-colors ${peakWarn ? "bg-brand" : "bg-slate-300"}`}
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-surface transition ${peakWarn ? "left-5.5" : "left-0.5"}`}
                    style={{ left: peakWarn ? 22 : 2 }}
                  />
                </button>
                Kích hoạt
              </label>
            </Field>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function AccountsPanel({
  projectId,
  accounts,
  myLevel,
  myId,
  errorMessage,
  adding,
  onAdding,
  onSaveAccount,
  onRemove,
}: {
  projectId: string;
  accounts: CustomerAccount[];
  /** Cấp của người đang đăng nhập (3 Admin, 2 Xem và chỉnh sửa, 1 Chỉ xem). */
  myLevel: number;
  /** Mã tài khoản khách hàng đang đăng nhập; null = nhân viên quản trị (quản lý được mọi tài khoản của dự án). */
  myId: string | null;
  errorMessage?: string;
  adding: boolean;
  onAdding: (v: boolean) => void;
  onSaveAccount: (row: CustomerAccount) => Promise<void> | void;
  onRemove: (id: string) => Promise<void> | void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const isStaff = myId === null;
  const canManage = isStaff || myLevel >= 2;
  const levelOf = (row: CustomerAccount) => customerAccountLevel(row.role, row.id === `cus-${projectId}`);
  /**
   * Khách hàng: tài khoản của mình chỉ được sửa (không tự xoá, không tự đổi quyền); tài khoản khác chỉ sửa / xoá
   * khi cấp thấp hơn mình. Nhân viên quản trị: sửa mọi tài khoản, xoá mọi tài khoản nhánh.
   */
  const canEditRow = (row: CustomerAccount) =>
    isStaff || row.id === myId || (myLevel >= 2 && levelOf(row) < myLevel);
  const canDeleteRow = (row: CustomerAccount) =>
    row.id !== `cus-${projectId}` && row.id !== myId && (isStaff || (myLevel >= 2 && levelOf(row) < myLevel));
  /** Vai trò được gán cho tài khoản khác: thấp hơn cấp của mình (nhân viên quản trị: mọi vai trò nhánh). */
  const roleOptions = CUSTOMER_BRANCH_ROLES.filter((item) => isStaff || customerAccountLevel(item.value) < myLevel);
  const [pendingDelete, setPendingDelete] = useState<CustomerAccount | null>(null);
  const [draft, setDraft] = useState<{
    username: string;
    displayName: string;
    role: CustomerBranchRole;
    email: string;
    password: string;
  }>({
    username: "",
    displayName: "",
    role: "Chỉ xem",
    email: "",
    password: "",
  });
  const [submitting, setSubmitting] = useState(false);
  /** Kỹ thuật phụ trách = tài khoản NỘI BỘ (Manage) được giao dự án; khác tài khoản khách hàng bên dưới. */
  const [technicians, setTechnicians] = useState<NonNullable<Project["managers"]>>(
    () => loadProjects().find((item) => item.id === projectId)?.managers ?? [],
  );
  useEffect(() => {
    let active = true;
    void hydrateProjects()
      .then((projects) => {
        if (active) setTechnicians(projects.find((item) => item.id === projectId)?.managers ?? []);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [projectId]);

  const displayAccounts = useMemo(() => {
    // Không thấy tài khoản cấp cao hơn mình (VD Xem và chỉnh sửa không thấy Admin).
    const visible = accounts.filter((row) => customerAccountLevel(row.role, row.id === `cus-${projectId}`) <= myLevel);
    if (accounts.length > 0 || myLevel < 3) return visible;
    const project = loadProjects().find((item) => item.id === projectId);
    return [
      defaultCustomerAccount({
        id: projectId,
        customer: project?.customer ?? projectId,
      }),
    ];
  }, [accounts, projectId, myLevel]);
  const accountPaging = usePagination(displayAccounts, "client-accounts", 10);

  const isEditingPrimary = editingId === `cus-${projectId}`;
  const isEditingSelf = editingId !== null && editingId === myId;

  function startCreate() {
    setEditingId(null);
    setDraft({
      username: "",
      displayName: "",
      role: roleOptions[0]?.value ?? "Chỉ xem",
      email: "",
      password: "",
    });
    onAdding(true);
  }

  function startEdit(row: CustomerAccount) {
    const isPrimary = row.id === `cus-${projectId}`;
    const normalized = normalizeCustomerRole(row.role, isPrimary);
    setEditingId(row.id);
    setDraft({
      username: row.username,
      displayName: row.displayName,
      role: normalized === "Xem và chỉnh sửa" ? "Xem và chỉnh sửa" : "Chỉ xem",
      email: row.email,
      password: "",
    });
    onAdding(true);
  }

  function cancelForm() {
    setEditingId(null);
    onAdding(false);
  }

  async function submitAccount() {
    const username = draft.username.trim();
    const email = draft.email.trim() || `${username.toLowerCase()}@ems.local`;
    if (!username) return;
    setSubmitting(true);
    try {
      await onSaveAccount({
        id: editingId ?? `cus-${projectId}-${Date.now()}`,
        username,
        displayName: draft.displayName.trim() || username,
        role: isEditingPrimary ? "Admin" : draft.role,
        email,
        projectId,
        password: editingId ? draft.password.trim() : draft.password.trim() || "123456",
      });
      setEditingId(null);
      setDraft({
        username: "",
        displayName: "",
        role: "Chỉ xem",
        email: "",
        password: "",
      });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="mb-5 rounded-lg border border-line bg-canvas/60 p-4">
        <h3 className="text-[14px] font-semibold text-ink">Kỹ thuật phụ trách</h3>
        {technicians.length === 0 ? (
          <p className="mt-2 text-[13px] italic text-muted">Chưa phân công</p>
        ) : (
          <ul className="mt-2 flex flex-wrap gap-2">
            {technicians.map((item) => (
              <li key={item.id} className="rounded-md border border-line bg-surface px-3 py-2 text-xs">
                <span className="block font-semibold text-ink">{item.fullName || item.username}</span>
                <span className="block text-muted">
                  {item.email}
                  {item.phone ? ` · ${item.phone}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-[15px] font-semibold text-ink">
            Tài khoản khách hàng truy cập ứng dụng ({displayAccounts.length})
          </h3>
          {/* Chỉ giữ lời nhắc giới hạn quyền cho tài khoản nhánh (bỏ đoạn giới thiệu chung). */}
          {myLevel === 2 ? (
            <p className="mt-0.5 text-xs text-muted">Bạn chỉ tạo và quản lý được tài khoản cấp thấp hơn mình.</p>
          ) : null}
        </div>
        {canManage ? (
          <button
            type="button"
            onClick={startCreate}
            className="inline-flex h-10 items-center gap-1.5 rounded-md bg-brand px-3.5 text-sm font-medium text-white hover:bg-brand-hover shadow-xs transition-colors"
          >
            <UserPlusIcon />
            Thêm mới tài khoản
          </button>
        ) : (
          <span className="rounded-md bg-subtle px-3 py-1.5 text-xs font-medium text-muted">
            Tài khoản Chỉ xem không quản lý được tài khoản nhánh
          </span>
        )}
      </div>

      {errorMessage ? (
        <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-600">
          {errorMessage}
        </div>
      ) : null}

      <FormModal
        open={adding && (canManage || isEditingSelf)}
        title={
          editingId
            ? isEditingPrimary
              ? "Cập nhật tài khoản Admin ban đầu"
              : "Cập nhật tài khoản nhánh"
            : "Tạo tài khoản nhánh mới"
        }
        description={
          editingId ? "Để trống mật khẩu nếu giữ nguyên mật khẩu hiện tại." : "Mật khẩu mặc định là 123456 nếu để trống."
        }
        size="md"
        onClose={cancelForm}
        footer={
          <>
            <button type="button" onClick={cancelForm} className={modalButton.secondary}>
              Hủy bỏ
            </button>
            <button type="button" disabled={submitting} onClick={() => void submitAccount()} className={modalButton.primary}>
              {submitting ? "Đang lưu..." : editingId ? "Lưu thay đổi" : "Thêm tài khoản"}
            </button>
          </>
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submitAccount();
          }}
        >
          {errorMessage ? (
            <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-600">
              {errorMessage}
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <ModalField label="TÊN ĐĂNG NHẬP">
              <input
                autoFocus
                value={draft.username}
                onChange={(e) => setDraft({ ...draft, username: e.target.value })}
                placeholder="VD: vanhanh_ca1"
                className="input"
              />
            </ModalField>
            <ModalField label="HỌ TÊN / BỘ PHẬN">
              <input
                value={draft.displayName}
                onChange={(e) => setDraft({ ...draft, displayName: e.target.value })}
                placeholder="Họ tên / Bộ phận"
                className="input"
              />
            </ModalField>
            <ModalField label="EMAIL ĐĂNG NHẬP">
              <input
                value={draft.email}
                onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                placeholder="Email đăng nhập"
                className="input"
              />
            </ModalField>
            <ModalField label="QUYỀN">
              {isEditingPrimary ? (
                <input value="Admin (Tài khoản ban đầu)" disabled className="input bg-subtle font-medium text-ink-2" />
              ) : isEditingSelf ? (
                <input value={`${draft.role} (không tự đổi quyền)`} disabled className="input bg-subtle font-medium text-ink-2" />
              ) : (
                <CustomSelect
                  value={draft.role}
                  onChange={(e) => setDraft({ ...draft, role: e.target.value as CustomerBranchRole })}
                  className="input"
                >
                  {roleOptions.map((item) => (
                    <option key={item.value} value={item.value}>
                      {item.label}
                    </option>
                  ))}
                </CustomSelect>
              )}
            </ModalField>
            <ModalField label={editingId ? "MẬT KHẨU MỚI (TÙY CHỌN)" : "MẬT KHẨU"} wide>
              <input
                type="password"
                value={draft.password}
                onChange={(e) => setDraft({ ...draft, password: e.target.value })}
                placeholder={editingId ? "Để trống nếu giữ nguyên" : "Mặc định 123456"}
                className="input"
              />
            </ModalField>
          </div>
          <button type="submit" hidden aria-hidden />
        </form>
      </FormModal>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-[13px]">
          <thead>
            <tr className="border-b border-line text-xs font-semibold tracking-wide text-muted">
              <th className="py-2">TÊN NGƯỜI DÙNG / HỌ TÊN</th>
              <th className="py-2">VAI TRÒ PHÂN QUYỀN</th>
              <th className="py-2">EMAIL</th>
              <th className="py-2">TRẠNG THÁI</th>
              <th className="py-2 text-right">THAO TÁC</th>
            </tr>
          </thead>
          <tbody>
            {accountPaging.rows.map((row) => {
              const isPrimaryAdmin = row.id === `cus-${projectId}`;
              const roleLabel = normalizeCustomerRole(row.role, isPrimaryAdmin);
              return (
                <tr key={row.id} className="border-b border-subtle">
                  <td className="py-3">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-ink">{row.username}</p>
                      {isPrimaryAdmin ? (
                        <span className="rounded bg-brand-soft px-1.5 py-0.5 text-xs font-semibold text-brand">
                          Admin ban đầu
                        </span>
                      ) : (
                        <span className="rounded bg-subtle px-1.5 py-0.5 text-xs font-medium text-ink-2">
                          Tài khoản nhánh
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted">{row.displayName}</p>
                  </td>
                  <td className="py-3">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        roleLabel === "Admin"
                          ? "bg-brand text-white"
                          : roleLabel === "Xem và chỉnh sửa"
                            ? "bg-brand-soft text-brand"
                            : "bg-sky-50 text-sky-700"
                      }`}
                    >
                      {roleLabel}
                    </span>
                    <p className="mt-0.5 text-xs text-muted">
                      {roleLabel === "Admin"
                        ? "Toàn quyền cấu hình & tạo tài khoản nhánh"
                        : roleLabel === "Xem và chỉnh sửa"
                          ? "Được xem và chỉnh sửa cấu hình thông số"
                          : "Chỉ xem dữ liệu & thông số"}
                    </p>
                  </td>
                  <td className="py-3 text-ink-2">{row.email}</td>
                  <td className="py-3">
                    <span className="inline-flex rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-semibold text-brand">
                      Đang hoạt động
                    </span>
                  </td>
                  <td className="py-3 text-right">
                    {canEditRow(row) || canDeleteRow(row) ? (
                      <span className="inline-flex justify-end gap-1">
                        {canEditRow(row) ? (
                          <IconBtn label="Sửa tài khoản" onClick={() => startEdit(row)}>
                            <PencilIcon />
                          </IconBtn>
                        ) : null}
                        {canDeleteRow(row) ? (
                          <IconBtn label="Xóa tài khoản nhánh" danger onClick={() => setPendingDelete(row)}>
                            <TrashIcon />
                          </IconBtn>
                        ) : null}
                      </span>
                    ) : (
                      <span className="text-xs text-muted">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pagination
        page={accountPaging.page}
        total={accountPaging.total}
        size={accountPaging.size}
        onPage={accountPaging.setPage}
        onSize={accountPaging.setSize}
        unit="tài khoản"
        className="mt-3 border-t border-line pt-3"
      />
      <ConfirmDialog
        open={pendingDelete !== null}
        title="Xoá tài khoản"
        description={`Xoá tài khoản "${pendingDelete?.username ?? ""}"? Người dùng này sẽ bị đăng xuất và không đăng nhập lại được. Không thể hoàn tác.`}
        confirmText="Xoá tài khoản"
        onConfirm={() => {
          const target = pendingDelete;
          setPendingDelete(null);
          if (target) void onRemove(target.id);
        }}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}

function UtilityTabs({
  value,
  options,
  onChange,
}: {
  value: Utility;
  options: string[];
  onChange: (v: Utility) => void;
}) {
  return (
    <div className="flex gap-5 border-b border-line">
      {options.map((item) => (
        <button
          key={item}
          type="button"
          onClick={() => onChange(item)}
          className={`h-10 text-[14px] font-medium transition-colors ${
            value === item ? "border-b-2 border-brand text-brand" : "text-muted hover:text-ink-2"
          }`}
        >
          {item}
        </button>
      ))}
    </div>
  );
}

function Field({
  n,
  title,
  hint,
  children,
}: {
  n?: number;
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-4">
      <div>
        <p className="text-[14px] font-medium text-ink">
          {n ? `${n}. ` : ""}
          {title}
        </p>
        <p className="mt-0.5 text-xs text-muted">{hint}</p>
      </div>
      {children}
    </div>
  );
}

function formatIsoDate(value: string) {
  const [y, m, d] = value.slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : value;
}

/**
 * Ô chọn ngày bắt đầu áp dụng (bộ chọn ngày dùng chung, bấm lần nữa để đóng).
 */
function DateInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    // Để trống = áp dụng từ hôm nay: ô trống hiện sẵn chữ "Từ hôm nay" thay cho dòng giải thích.
    <DatePicker
      value={value}
      onChange={onChange}
      clearable
      align="right"
      placeholder="Từ hôm nay"
      ariaLabel="Ngày bắt đầu áp dụng"
      triggerClassName="inline-flex h-10 min-w-[150px] cursor-pointer items-center justify-between gap-2 rounded-md border border-line bg-surface px-3 text-sm text-ink-2 outline-none hover:border-line-strong focus:border-brand"
    />
  );
}

function Stepper({ value, min, onChange }: { value: number; min: number; onChange: (v: number) => void }) {
  return (
    <div className="inline-flex overflow-hidden rounded-md border border-line">
      <button type="button" onClick={() => onChange(Math.max(min, value - 1))} className="h-10 w-10 text-muted hover:bg-canvas">
        −
      </button>
      <span className="flex h-10 min-w-[52px] items-center justify-center border-x border-line text-sm font-semibold">
        {value}
      </span>
      <button type="button" onClick={() => onChange(value + 1)} className="h-10 w-10 text-muted hover:bg-canvas">
        +
      </button>
    </div>
  );
}

function IconBtn({
  children,
  label,
  onClick,
  danger = false,
}: {
  children: React.ReactNode;
  label: string;
  onClick?: () => void;
  /** Nút xoá: đỏ khi rê chuột. */
  danger?: boolean;
}) {
  // Cùng kiểu nút sửa / xoá ở các bảng quản trị (Danh sách dự án, Danh sách đồng hồ…).
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      className={`flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted transition-colors ${
        danger ? "hover:border-danger/30 hover:bg-danger-soft hover:text-danger" : "hover:bg-canvas hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

type NavIconType = "doc" | "nodes" | "cash" | "warn" | "user" | "chart";

/** Cấu hình → Tham số biểu đồ: tích chọn tham số được vẽ trên từng biểu đồ. */
function ChartParamsPanel({
  config,
  onChange,
  utilities,
  devices,
  utilityHidden,
  onUtilityHidden,
  showMarkers,
  onShowMarkers,
}: {
  config: ChartParameterConfig;
  onChange: (next: ChartParameterConfig) => void;
  utilities: string[];
  devices: CatalogDevice[];
  utilityHidden: UtilityChartHidden;
  onUtilityHidden: (next: UtilityChartHidden) => void;
  showMarkers: boolean;
  onShowMarkers: (next: boolean) => void;
}) {
  const [chartUtility, setChartUtility] = useState("Điện");
  const activeUtility = utilities.includes(chartUtility) ? chartUtility : utilities[0] ?? "Điện";
  const electric = activeUtility === "Điện";
  const declared = electric ? [] : declaredParamsForType(devices, activeUtility);
  const hidden = new Set(utilityHidden[activeUtility] ?? []);
  const setHidden = (keys: Set<string>) =>
    onUtilityHidden({ ...utilityHidden, [activeUtility]: [...keys] });
  const selectedFor = (tabId: ChartParamTabId) => new Set(config[tabId] ?? allTabKeys(tabId));
  const setTabKeys = (tabId: ChartParamTabId, keys: Set<string>) => {
    // Giữ thứ tự gốc của tham số.
    onChange({ ...config, [tabId]: allTabKeys(tabId).filter((key) => keys.has(key)) });
  };

  return (
    <div className="space-y-4">
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-surface p-4">
        <h3 className="min-w-0 text-sm font-bold text-ink">Dấu chấm điểm dữ liệu</h3>
        <button
          type="button"
          role="switch"
          aria-checked={showMarkers}
          onClick={() => onShowMarkers(!showMarkers)}
          className="inline-flex items-center gap-2.5 text-sm font-semibold text-ink-2"
        >
          <span
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
              showMarkers ? "bg-brand" : "bg-slate-300"
            }`}
          >
            <span
              className={`inline-block h-5 w-5 rounded-full bg-surface shadow transition-transform ${
                showMarkers ? "translate-x-5" : "translate-x-0.5"
              }`}
            />
          </span>
          {showMarkers ? "Đang hiện" : "Đang ẩn"}
        </button>
      </section>
      {utilities.length > 1 ? <UtilityTabs value={activeUtility} options={utilities} onChange={setChartUtility} /> : null}
      {!electric ? (
        <section className="rounded-lg border border-line bg-surface p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-ink">
              Thông số đo {activeUtility}
              <span className="ml-2 text-xs font-medium text-muted">
                {declared.filter((item) => !hidden.has(item.key)).length}/{declared.length} tham số
              </span>
            </h3>
            {declared.length ? (
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setHidden(new Set())}
                  className="h-7 rounded-md border border-line bg-surface px-2.5 text-xs font-semibold text-ink-2 hover:bg-canvas"
                >
                  Chọn tất cả
                </button>
                <button
                  type="button"
                  onClick={() => setHidden(new Set(declared.map((item) => item.key)))}
                  className="h-7 rounded-md border border-line bg-surface px-2.5 text-xs font-semibold text-ink-2 hover:bg-canvas"
                >
                  Bỏ chọn
                </button>
              </div>
            ) : null}
          </div>
          {declared.length === 0 ? (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
              Đồng hồ loại {activeUtility} chưa khai báo thông số đo. Khai báo ở Danh sách đồng hồ → đồng hồ loại{" "}
              {activeUtility} → Hàm nhận dữ liệu từ gateway (tên, mô tả, đơn vị).
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {declared.map((item) => {
                const checked = !hidden.has(item.key);
                return (
                  <button
                    key={item.key}
                    type="button"
                    aria-pressed={checked}
                    onClick={() => {
                      const next = new Set(hidden);
                      if (checked) next.add(item.key);
                      else next.delete(item.key);
                      setHidden(next);
                    }}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition-colors ${
                      checked
                        ? "border-brand bg-brand-soft text-brand"
                        : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink-2"
                    }`}
                  >
                    <span
                      className={`flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border text-xs leading-none ${
                        checked ? "border-brand bg-brand text-white" : "border-line-strong bg-surface"
                      }`}
                    >
                      {checked ? "✓" : ""}
                    </span>
                    <span className="font-mono">{item.key}</span>
                    <span className="font-normal text-muted">
                      {item.label !== item.key ? item.label : ""}
                      {item.unit ? ` (${item.unit})` : ""}
                      {item.cumulative ? " · cộng dồn" : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>
      ) : null}
      {(electric ? CHART_PARAMETER_TABS : []).map((chart) => {
        const selected = selectedFor(chart.id);
        const total = allTabKeys(chart.id).length;
        return (
          <section key={chart.id} className="rounded-lg border border-line bg-surface p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-ink">
                {chart.label}
                <span className="ml-2 text-xs font-medium text-muted">
                  {selected.size}/{total} tham số
                </span>
              </h3>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setTabKeys(chart.id, new Set(allTabKeys(chart.id)))}
                  className="h-7 rounded-md border border-line bg-surface px-2.5 text-xs font-semibold text-ink-2 hover:bg-canvas"
                >
                  Chọn tất cả
                </button>
                <button
                  type="button"
                  onClick={() => setTabKeys(chart.id, new Set())}
                  className="h-7 rounded-md border border-line bg-surface px-2.5 text-xs font-semibold text-ink-2 hover:bg-canvas"
                >
                  Bỏ chọn
                </button>
              </div>
            </div>
            <div className="space-y-2.5">
              {chart.sections.map((section) => (
                <div key={section.id} className="grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)] sm:items-start">
                  <span className="pt-1 text-xs font-semibold text-muted">{section.label}</span>
                  <div className="flex flex-wrap gap-1.5">
                    {section.series.map((item) => {
                      const checked = selected.has(item.key);
                      return (
                        <button
                          key={item.key}
                          type="button"
                          aria-pressed={checked}
                          onClick={() => {
                            const next = new Set(selected);
                            if (checked) next.delete(item.key);
                            else next.add(item.key);
                            setTabKeys(chart.id, next);
                          }}
                          className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-semibold transition-colors ${
                            checked
                              ? "border-brand bg-brand-soft text-brand"
                              : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink-2"
                          }`}
                        >
                          <span
                            className={`flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border text-xs leading-none ${
                              checked ? "border-brand bg-brand text-white" : "border-line-strong bg-surface"
                            }`}
                          >
                            {checked ? "✓" : ""}
                          </span>
                          <span className="font-mono">{item.key}</span>
                          <span className="font-normal text-muted">{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function NavIcon({ type, className }: { type: NavIconType; className?: string }) {
  if (type === "chart") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <path d="M4 19h16" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
        <path d="m5 15 4-5 4 3 6-7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (type === "nodes") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <circle cx="6" cy="12" r="2" stroke="currentColor" strokeWidth="1.7" />
        <circle cx="18" cy="6" r="2" stroke="currentColor" strokeWidth="1.7" />
        <circle cx="18" cy="18" r="2" stroke="currentColor" strokeWidth="1.7" />
        <path d="M8 12h8M16.3 7.6 8 11M16.3 16.4 8 13" stroke="currentColor" strokeWidth="1.7" />
      </svg>
    );
  }
  if (type === "cash") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <rect x="3" y="6" width="18" height="12" rx="2" stroke="currentColor" strokeWidth="1.7" />
        <circle cx="12" cy="12" r="2.2" stroke="currentColor" strokeWidth="1.7" />
      </svg>
    );
  }
  if (type === "warn") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <path d="M12 4 3.5 19h17L12 4Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
        <path d="M12 10v5M12 17.4v.01" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  if (type === "user") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <circle cx="9" cy="8" r="2.2" stroke="currentColor" strokeWidth="1.7" />
        <circle cx="16" cy="9" r="1.8" stroke="currentColor" strokeWidth="1.7" />
        <path d="M4.5 18c.8-2.5 2.6-4 5.5-4s4.7 1.5 5.5 4M14 14.2c1.7.2 3.1 1.2 4 3.8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M7 3.5h7l5 5V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M14 3.5V9h5.5" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
    </svg>
  );
}

function DragHandle() {
  return (
    <svg viewBox="0 0 16 16" className="h-3.5 w-3.5 text-slate-300" aria-hidden>
      <circle cx="5" cy="4" r="1.1" fill="currentColor" />
      <circle cx="11" cy="4" r="1.1" fill="currentColor" />
      <circle cx="5" cy="8" r="1.1" fill="currentColor" />
      <circle cx="11" cy="8" r="1.1" fill="currentColor" />
      <circle cx="5" cy="12" r="1.1" fill="currentColor" />
      <circle cx="11" cy="12" r="1.1" fill="currentColor" />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
    </svg>
  );
}

function EyeIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" aria-hidden>
      <path d="M2.5 12s3.5-7 9.5-7 9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="12" cy="12" r="2.2" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

function ListIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" aria-hidden>
      <path d="M8 7h12M8 12h12M8 17h12M4 7h.01M4 12h.01M4 17h.01" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function PencilIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </svg>
  );
}

function UserPlusIcon() {
  return (
    <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" aria-hidden>
      <circle cx="10" cy="8" r="2.4" stroke="currentColor" strokeWidth="1.7" />
      <path d="M4.8 18c.7-2.6 2.6-4 5.2-4s4.5 1.4 5.2 4M17 8v6M14 11h6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

/** Ô nhập có nhãn trong hộp thoại (FormModal). */
function ModalField({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <label className={`block min-w-0 ${wide ? "sm:col-span-2" : ""}`}>
      <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted">{label}</span>
      {children}
    </label>
  );
}
