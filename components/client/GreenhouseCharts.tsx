"use client";

import { DeleteButton } from "@/components/ui/DeleteButton";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth/useAuth";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { canEditCustomerConfig } from "@/lib/customer-accounts";
import { hasPermission } from "@/lib/permissions";
import { hydrateFactorGroups } from "@/lib/emission-factors";
import { exportToExcel, type ExcelCellValue } from "@/lib/excel-export";
import {
  GHG_SCOPES,
  computeMeterSourceTons,
  computeSourceMonthTons,
  computeVarsTons,
  getSourceMonthActivity,
  getSourceYearActivity,
  hydrateGhgSources,
  loadGhgSources,
  saveGhgSources,
  sourceVariables,
  type GhgEmissionSource,
  type GhgVariable,
  type ScopeId,
} from "@/lib/ghg-sources";
import { walkEnergySlots } from "@/lib/energy-slots";
import { loadProjectGatewayDailyRange, loadProjectGatewayEnergySlots } from "@/lib/gateway-series";
import { registerToKwh } from "@/lib/meter-parameters";
import {
  formatAppNumber,
  formatAppNumberInput,
  formatLiveNumberInput,
  parseAppNumber,
  parseMonthlyExcelOrCsvFile,
  parseMonthlyRowsFile,
} from "@/lib/number-format";
import {
  DEFAULT_TIME_FILTER,
  TimeFilterBar,
  getTimeFilterLabel,
  getTimeFilterPeriods,
  periodIndexForInstant,
  timeFilterSpan,
  type TimeFilterMode,
  type TimeFilterValue,
} from "./TimeFilterBar";
import { SelectChevron } from "@/components/ui/SelectChevron";
import { downloadGhgWordReport, ghgWordTemplateAvailable } from "@/lib/ghg-report-client";
import { toast } from "@/lib/toast";

/** Một dòng nhập trong hộp Nhập số liệu: ký hiệu biến (A, B…) → chuỗi số đang gõ. */
type DraftRow = Record<string, string>;
/** "YYYY-MM" → các dòng nhập của tháng (một tháng có thể nhiều dòng, được cộng dồn). */
type DraftEntries = Record<string, DraftRow[]>;

const NUMERIC_CELL = /^[-+]?[\d\s\u00A0.,]+$/;

function monthKeyOf(year: number, month: number) {
  return `${year}-${String(month).padStart(2, "0")}`;
}

function formatDraftNumber(value: number) {
  return formatAppNumber(value, { maxDecimals: 6 });
}

/** Giá trị số của một dòng; dòng trống trả về null, ô trống trong dòng có số liệu lấy giá trị mặc định của biến. */
function draftRowValues(row: DraftRow | undefined, variables: GhgVariable[]): Record<string, number> | null {
  if (!row || !variables.some((variable) => (row[variable.key] ?? "").trim())) return null;
  const values: Record<string, number> = {};
  for (const variable of variables) {
    const raw = (row[variable.key] ?? "").trim();
    const parsed = raw ? parseAppNumber(raw, Number.NaN) : Number.NaN;
    values[variable.key] = Number.isFinite(parsed) ? parsed : (variable.defaultValue ?? 0);
  }
  return values;
}

/** Tổng từng biến của các dòng trong tháng. */
function draftMonthVars(rows: DraftRow[] | undefined, variables: GhgVariable[]) {
  const vars: Record<string, number> = {};
  for (const variable of variables) vars[variable.key] = 0;
  let count = 0;
  for (const row of rows ?? []) {
    const values = draftRowValues(row, variables);
    if (!values) continue;
    count += 1;
    for (const [key, value] of Object.entries(values)) vars[key] = (vars[key] ?? 0) + value;
  }
  return { vars, count };
}

function formatNumber(n: number, maxDecimals = 2): string {
  return formatAppNumber(n, { maxDecimals });
}

/** Tấn CO₂e: luôn 2 chữ số thập phân cho các số thẳng cột. */
function formatTons(n: number): string {
  return formatAppNumber(n, { maxDecimals: 2, minDecimals: 2 });
}

type Selection =
  | { kind: "all" }
  | { kind: "scope"; scope: ScopeId }
  | { kind: "source"; sourceId: string };

type ComputedRow = GhgEmissionSource & {
  tons: number;
  share: number;
  activityValue?: number;
};

const SCOPE_COLORS: Record<ScopeId, { bar: string; badgeBg: string; badgeText: string; dot: string }> = {
  1: { bar: "#10b981", badgeBg: "var(--color-emerald-50, #ecfdf5)", badgeText: "var(--color-emerald-700, #047857)", dot: "#10b981" },
  2: { bar: "#3b82f6", badgeBg: "var(--color-blue-50, #eff6ff)", badgeText: "var(--color-blue-700, #1d4ed8)", dot: "#3b82f6" },
  3: { bar: "#f59e0b", badgeBg: "var(--color-amber-50, #fffbeb)", badgeText: "var(--color-amber-700, #b45309)", dot: "#f59e0b" },
};

const SOURCE_PALETTE = [
  "#10b981",
  "#3b82f6",
  "#f59e0b",
  "#8b5cf6",
  "#ec4899",
  "#14b8a6",
  "#f97316",
  "#06b6d4",
];

const ENTRY_YEARS = [2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030];

export function GreenhouseCharts({ projectId = "default" }: { projectId?: string }) {
  const [rawSources, setRawSources] = useState<GhgEmissionSource[]>(() => loadGhgSources(projectId));
  /** kWh từng điểm đo theo cột của biểu đồ (vị trí cột → kWh), đúng kỳ đang chọn. */
  const [meterKwhBuckets, setMeterKwhBuckets] = useState<Record<string, number[]>>({});
  const [meterKwhByPoint, setMeterKwhByPoint] = useState<Record<string, number>>({});
  const [selection, setSelection] = useState<Selection>({ kind: "all" });
  const [expandedScopes, setExpandedScopes] = useState<Record<ScopeId, boolean>>({
    1: true,
    2: true,
    3: true,
  });
  const [search, setSearch] = useState("");
  const [timeFilter, setTimeFilter] = useState<TimeFilterValue>(() => ({ ...DEFAULT_TIME_FILTER, mode: "year" }));

  // State cho modal Nhập số liệu 12 tháng
  const { session } = useAuth();
  /** Người chỉ xem không nhập số liệu (server cũng từ chối lưu). */
  const canEnterData =
    session?.portal === "admin" ? hasPermission(session, "projects.update") : Boolean(session) && canEditCustomerConfig(session, projectId);
  const [editingSource, setEditingSource] = useState<GhgEmissionSource | null>(null);
  const [modalYear, setModalYear] = useState<number>(DEFAULT_TIME_FILTER.year);
  const [draftEntries, setDraftEntries] = useState<DraftEntries>({});
  const [importNotice, setImportNotice] = useState<string>("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [wordAvailable, setWordAvailable] = useState(false);
  const [exportingWord, setExportingWord] = useState(false);

  useEffect(() => {
    let active = true;
    void ghgWordTemplateAvailable().then((available) => active && setWordAvailable(available));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const syncSources = () => setRawSources(loadGhgSources(projectId));
    void hydrateFactorGroups();
    void hydrateGhgSources(projectId).then(setRawSources);
    window.addEventListener("ems-ghg-sources-changed", syncSources);
    return () => {
      window.removeEventListener("ems-ghg-sources-changed", syncSources);
    };
  }, [projectId]);

  // Kiểm tra nguồn đang chọn có phải nguồn lấy từ điểm đo không
  const selectedRawSource = useMemo(
    () =>
      selection.kind === "source"
        ? rawSources.find((s) => s.id === selection.sourceId)
        : undefined,
    [selection, rawSources],
  );

  // Phần tổng quan và nguồn nhập số liệu / import excel chỉ hiển thị theo Tháng hoặc Năm.
  // Chỉ khi vào chi tiết nguồn lấy từ điểm đo (method === "meter") mới cho phép chọn Ngày / Tùy chọn.
  const canFilterByDay =
    selection.kind === "source" && selectedRawSource?.method === "meter";

  const allowedModes = useMemo<TimeFilterMode[]>(
    () => (canFilterByDay ? ["day", "month", "year", "custom_date"] : ["month", "year"]),
    [canFilterByDay],
  );

  const effectiveTimeFilter = useMemo<TimeFilterValue>(() => {
    if (!canFilterByDay && (timeFilter.mode === "day" || timeFilter.mode === "custom_date")) {
      return { ...timeFilter, mode: "month" };
    }
    return timeFilter;
  }, [canFilterByDay, timeFilter]);

  useEffect(() => {
    if (!canFilterByDay && (timeFilter.mode === "day" || timeFilter.mode === "custom_date")) {
      setTimeFilter((prev) => ({ ...prev, mode: "month" }));
    }
  }, [canFilterByDay, timeFilter.mode]);

  useEffect(() => {
    let active = true;
    const span = timeFilterSpan(effectiveTimeFilter);
    const len = getTimeFilterPeriods(effectiveTimeFilter).length || 1;
    const dayIndex = (day: string) => {
      if (effectiveTimeFilter.mode !== "custom_date") return periodIndexForInstant(effectiveTimeFilter, `${day}T00:00:00`, len);
      const index = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${span.from}T00:00:00Z`)) / 86_400_000);
      return index < len ? index : -1;
    };
    const load = () => {
      // Kỳ ngắn (cột 30 phút): lấy theo khung giờ; kỳ dài: gom từ số liệu từng ngày bên dưới.
      if (span.hourly) {
        void loadProjectGatewayEnergySlots(projectId, span.from, span.to).then(({ slots }) => {
          if (!active) return;
          const buckets: Record<string, number[]> = {};
          for (const id of new Set(slots.map((slot) => slot.meterPointId))) {
            const list = (buckets[id] = Array<number>(len).fill(0));
            walkEnergySlots(slots.filter((slot) => slot.meterPointId === id), () => "all", {
              energy: (at, kwh) => {
                const index = periodIndexForInstant(effectiveTimeFilter, at, len);
                if (index >= 0) list[index] += kwh;
              },
            });
          }
          setMeterKwhBuckets(buckets);
        });
      }
      void loadProjectGatewayDailyRange(projectId, span.from, span.to).then((summary) => {
        if (!active) return;
        const map: Record<string, number> = {};
        const buckets: Record<string, number[]> = {};
        for (const row of summary.days) {
          const firstKwh = registerToKwh(Number(row.firstWh));
          const lastKwh = registerToKwh(Number(row.lastWh));
          if (!Number.isFinite(firstKwh) || !Number.isFinite(lastKwh)) continue;
          const consumed = Math.max(0, lastKwh - firstKwh);
          map[row.meterPointId] = (map[row.meterPointId] ?? 0) + consumed;
          const index = dayIndex(row.day);
          if (index >= 0) (buckets[row.meterPointId] ??= Array<number>(len).fill(0))[index] += consumed;
        }
        setMeterKwhByPoint(map);
        if (!span.hourly) setMeterKwhBuckets(buckets);
      });
    };
    load();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 15_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [projectId, effectiveTimeFilter]);

  const activeYearAndMonth = useMemo(() => {
    if (effectiveTimeFilter.mode === "month") {
      const [y, m] = effectiveTimeFilter.month.split("-").map(Number);
      return {
        year: Number.isFinite(y) && y > 0 ? y : effectiveTimeFilter.year,
        month: Number.isFinite(m) && m >= 1 && m <= 12 ? m : 1,
      };
    }
    return {
      year: effectiveTimeFilter.year,
      month: Number(effectiveTimeFilter.month.split("-")[1]) || 1,
    };
  }, [effectiveTimeFilter]);

  const computedRows = useMemo<ComputedRow[]>(() => {
    const withTons = rawSources.map((source) => {
      let rawTons = 0;
      let activityValue: number | undefined = undefined;

      if (source.method === "meter") {
        rawTons = computeMeterSourceTons(source, meterKwhByPoint) ?? 0;
      } else {
        // Nguồn nhập số liệu hoặc import file: tính theo Tháng hoặc Năm từ bảng 12 tháng
        if (effectiveTimeFilter.mode === "year") {
          let sumTons = 0;
          let sumAct = 0;
          for (let m = 1; m <= 12; m += 1) {
            const mAct = getSourceMonthActivity(source, activeYearAndMonth.year, m);
            sumAct += mAct;
            sumTons += computeSourceMonthTons(source, activeYearAndMonth.year, m);
          }
          activityValue = sumAct;
          rawTons = sumTons;
        } else {
          const mAct = getSourceMonthActivity(
            source,
            activeYearAndMonth.year,
            activeYearAndMonth.month,
          );
          activityValue = mAct;
          rawTons = computeSourceMonthTons(source, activeYearAndMonth.year, activeYearAndMonth.month);
        }
      }

      // Giữ đủ độ chính xác, chỉ làm tròn khi hiển thị (giống Excel).
      const tons = rawTons;
      return { ...source, tons, activityValue };
    });
    const totalTons = withTons.reduce((sum, r) => sum + r.tons, 0) || 1;
    return withTons.map((row) => ({
      ...row,
      share: Number(((row.tons / totalTons) * 100).toFixed(1)),
    }));
  }, [rawSources, meterKwhByPoint, effectiveTimeFilter.mode, activeYearAndMonth]);

  const selectedRows = useMemo<ComputedRow[]>(() => {
    if (selection.kind === "all") return computedRows;
    if (selection.kind === "scope") {
      return computedRows.filter((r) => r.scope === selection.scope);
    }
    return computedRows.filter((r) => r.id === selection.sourceId);
  }, [computedRows, selection]);

  const barData = useMemo(() => {
    const meterSources = selectedRows.filter((r) => r.method === "meter");
    const manualSources = selectedRows.filter((r) => r.method !== "meter");

    // Nếu chỉ đang xem các nguồn nhập số liệu / import excel và bộ lọc đang ở chế độ Tháng,
    // hiển thị biểu đồ cột 12 tháng của năm đó để dễ theo dõi biến động các tháng trong năm.
    const force12MonthsForManual =
      meterSources.length === 0 &&
      manualSources.length > 0 &&
      effectiveTimeFilter.mode === "month";

    const periods = force12MonthsForManual
      ? Array.from({ length: 12 }, (_, i) => ({ key: i + 1, label: `T${i + 1}` }))
      : getTimeFilterPeriods(effectiveTimeFilter);

    const len = periods.length || 1;
    // Lượng phát thải theo từng nguồn trong mỗi kỳ — để vẽ cột xếp chồng.
    const bySource = new Map<string, number[]>();
    const bucketOf = (id: string) => {
      let list = bySource.get(id);
      if (!list) {
        list = Array<number>(len).fill(0);
        bySource.set(id, list);
      }
      return list;
    };

    if (meterSources.length > 0) {
      for (const src of meterSources) {
        const buckets = bucketOf(src.id);
        // Chia số tấn cả kỳ theo điện năng từng cột, để tổng các cột bằng đúng số tấn trong bảng.
        const kwhTotal = meterKwhByPoint[src.meterPointId ?? ""] ?? 0;
        if (kwhTotal <= 0) continue;
        (meterKwhBuckets[src.meterPointId ?? ""] ?? []).forEach((kwh, idx) => {
          if (idx < len) buckets[idx] += (src.tons * kwh) / kwhTotal;
        });
      }
    }

    if (manualSources.length > 0) {
      if (effectiveTimeFilter.mode === "year" || force12MonthsForManual) {
        // Phân bổ đúng giá trị của từng tháng (T1..T12)
        for (const src of manualSources) {
          const buckets = bucketOf(src.id);
          for (let m = 1; m <= Math.min(12, len); m += 1) {
            buckets[m - 1] += computeSourceMonthTons(src, activeYearAndMonth.year, m);
          }
        }
      }
    }

    // Nhóm đoạn cột giống biểu đồ tròn: Tất cả → theo Scope; còn lại → theo từng nguồn.
    const groups: { id: string; label: string; color: string; buckets: number[] }[] =
      selection.kind === "all"
        ? GHG_SCOPES.map((sc) => {
            const buckets = Array<number>(len).fill(0);
            for (const row of selectedRows) {
              if (row.scope !== sc.id) continue;
              const list = bySource.get(row.id);
              if (list) list.forEach((v, i) => (buckets[i] += v));
            }
            return { id: `scope-${sc.id}`, label: sc.label, color: SCOPE_COLORS[sc.id].bar, buckets };
          })
        : selectedRows.map((row, idx) => ({
            id: row.id,
            label: row.name,
            color: SOURCE_PALETTE[idx % SOURCE_PALETTE.length],
            buckets: bySource.get(row.id) ?? Array<number>(len).fill(0),
          }));

    return periods.map((p, idx) => {
      const parts = groups.map((g) => ({
        id: g.id,
        label: g.label,
        color: g.color,
        value: Math.max(0, g.buckets[idx]),
      }));
      return {
        label: p.label,
        value: parts.reduce((s, part) => s + part.value, 0),
        parts,
      };
    });
  }, [selectedRows, selection.kind, effectiveTimeFilter, meterKwhByPoint, meterKwhBuckets, activeYearAndMonth.year]);

  const totalSelectedTons = useMemo(
    () => selectedRows.reduce((s, r) => s + r.tons, 0),
    [selectedRows],
  );

  const selectedWithLocalShare = useMemo(
    () =>
      selectedRows.map((row) => ({
        ...row,
        localShare:
          totalSelectedTons > 0
            ? Number(((row.tons / totalSelectedTons) * 100).toFixed(1))
            : 0,
      })),
    [selectedRows, totalSelectedTons],
  );

  /** Cột Tỷ trọng chỉ có ý nghĩa khi bảng có từ 2 nguồn trở lên. */
  const showShare = selectedWithLocalShare.length > 1;

  const scopeTotals = useMemo(() => {
    const total = computedRows.reduce((s, r) => s + r.tons, 0);
    return GHG_SCOPES.map((sc) => {
      const rows = computedRows.filter((r) => r.scope === sc.id);
      const tons = rows.reduce((s, r) => s + r.tons, 0);
      const share = total > 0 ? Number(((tons / total) * 100).toFixed(1)) : 0;
      return { ...sc, tons, share, count: rows.length };
    });
  }, [computedRows]);

  const grandTotalTons = useMemo(
    () => computedRows.reduce((s, r) => s + r.tons, 0),
    [computedRows],
  );

  const filteredTree = useMemo(() => {
    const q = search.trim().toLowerCase();
    return GHG_SCOPES.map((sc) => {
      const items = computedRows.filter(
        (r) =>
          r.scope === sc.id &&
          (!q || r.name.toLowerCase().includes(q) || sc.label.toLowerCase().includes(q)),
      );
      return { ...sc, items };
    });
  }, [computedRows, search]);

  const pieSlices = useMemo(() => {
    if (selection.kind === "all") {
      return scopeTotals.map((sc) => ({
        id: `scope-${sc.id}`,
        label: sc.label,
        tons: sc.tons,
        share: sc.share,
        color: SCOPE_COLORS[sc.id].bar,
      }));
    }
    return selectedWithLocalShare.map((row, idx) => ({
      id: row.id,
      label: row.name,
      tons: row.tons,
      share: row.localShare,
      color: SOURCE_PALETTE[idx % SOURCE_PALETTE.length],
    }));
  }, [selection, scopeTotals, selectedWithLocalShare]);

  /** Biểu đồ tròn / thanh tỷ trọng: chỉ 1 phần có phát thải thì luôn 100%, không có ý nghĩa nên ẩn. */
  const showShareCharts = pieSlices.filter((slice) => slice.tons > 0).length > 1;

  const headerTitle = useMemo(() => {
    if (selection.kind === "all") return "Tổng quan phát thải khí nhà kính";
    if (selection.kind === "scope") {
      const sc = GHG_SCOPES.find((s) => s.id === selection.scope);
      return sc ? `${sc.label} — ${sc.desc}` : "Phạm vi phát thải";
    }
    const row = computedRows.find((r) => r.id === selection.sourceId);
    return row ? row.name : "Nguồn phát thải";
  }, [selection, computedRows]);

  const headerSubtitle = useMemo(() => {
    if (selection.kind === "all") {
      return "";
    }
    if (selection.kind === "scope") {
      return `${selectedRows.length} nguồn phát thải trong Phạm vi ${selection.scope}`;
    }
    const row = computedRows.find((r) => r.id === selection.sourceId);
    if (!row) return "";
    return `Phạm vi ${row.scope} · Phương thức: ${
      row.method === "meter"
        ? "Từ điểm đo"
        : row.method === "manual"
          ? "Nhập số liệu"
          : "Import Excel / File"
    }`;
  }, [selection, computedRows, selectedRows.length]);

  async function exportWord() {
    setExportingWord(true);
    try {
      await downloadGhgWordReport(projectId, rawSources, activeYearAndMonth.year);
      toast.success(`Đã xuất báo cáo Word năm ${activeYearAndMonth.year}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Không tạo được báo cáo Word.");
    } finally {
      setExportingWord(false);
    }
  }

  function toggleScopeExpand(scope: ScopeId) {
    setExpandedScopes((prev) => ({ ...prev, [scope]: !prev[scope] }));
  }

  const editingVariables = editingSource ? sourceVariables(editingSource) : [];

  function openManualEdit(source: GhgEmissionSource) {
    const initialYear = activeYearAndMonth.year;
    const variables = sourceVariables(source);
    setEditingSource(source);
    setModalYear(initialYear);
    setImportNotice("");

    // Dữ liệu nháp: các dòng đã nhập (A, B, C…); dữ liệu cũ chỉ có 1 số/tháng → một dòng cột A.
    const draft: DraftEntries = {};
    if (source.manualEntries && Object.keys(source.manualEntries).length > 0) {
      for (const [key, rows] of Object.entries(source.manualEntries)) {
        draft[key] = rows.map((row) => {
          const draftRow: DraftRow = {};
          for (const variable of variables) {
            const value = row[variable.key];
            draftRow[variable.key] = Number.isFinite(value) ? formatDraftNumber(value) : "";
          }
          return draftRow;
        });
      }
    } else if (source.manualMonthly && Object.keys(source.manualMonthly).length > 0) {
      for (const [key, value] of Object.entries(source.manualMonthly)) {
        if (Number.isFinite(value) && value > 0) draft[key] = [{ A: formatDraftNumber(value) }];
      }
    } else if (source.manualValue != null && source.manualValue > 0) {
      const fallbackKey =
        source.appliedAt && /^\d{4}-\d{2}/.test(source.appliedAt)
          ? source.appliedAt.slice(0, 7)
          : monthKeyOf(initialYear, activeYearAndMonth.month);
      draft[fallbackKey] = [{ A: formatDraftNumber(source.manualValue) }];
    }
    setDraftEntries(draft);
  }

  function updateDraftCell(key: string, rowIndex: number, varKey: string, rawInput: string) {
    setDraftEntries((prev) => {
      const rows = [...(prev[key] ?? [{}])];
      while (rows.length <= rowIndex) rows.push({});
      rows[rowIndex] = { ...rows[rowIndex], [varKey]: formatLiveNumberInput(rawInput) };
      return { ...prev, [key]: rows };
    });
  }

  function blurDraftCell(key: string, rowIndex: number, varKey: string) {
    setDraftEntries((prev) => {
      const current = prev[key]?.[rowIndex]?.[varKey] ?? "";
      if (!current.trim()) return prev;
      const rows = [...(prev[key] ?? [])];
      rows[rowIndex] = { ...rows[rowIndex], [varKey]: formatAppNumberInput(current, 6) };
      return { ...prev, [key]: rows };
    });
  }

  function addDraftRow(key: string) {
    setDraftEntries((prev) => ({ ...prev, [key]: [...(prev[key]?.length ? prev[key] : [{}]), {}] }));
  }

  function removeDraftRow(key: string, rowIndex: number) {
    setDraftEntries((prev) => {
      const rows = (prev[key] ?? []).filter((_, index) => index !== rowIndex);
      return { ...prev, [key]: rows.length ? rows : [{}] };
    });
  }

  /** Dán từ Excel: mỗi dòng sang tháng kế tiếp, các ô cách nhau bằng Tab lần lượt vào cột A, B, C… */
  function handlePasteIntoCell(
    startMonth: number,
    rowIndex: number,
    varIndex: number,
    e: React.ClipboardEvent<HTMLInputElement>,
  ) {
    const text = e.clipboardData.getData("text/plain");
    if (!text || (!text.includes("\n") && !text.includes("\t"))) return;
    e.preventDefault();
    const lines = text.split(/\r?\n/).filter((line) => line.trim());
    if (lines.length === 0) return;
    const variables = editingVariables;

    setDraftEntries((prev) => {
      const next = { ...prev };
      lines.forEach((line, lineIndex) => {
        const month = startMonth + lineIndex;
        if (month > 12) return;
        const key = monthKeyOf(modalYear, month);
        const targetRow = lineIndex === 0 ? rowIndex : 0;
        const cells = line.split(/\t|;/).map((cell) => cell.trim());
        // Bỏ cột nhãn đầu dòng (VD "Tháng 1") nếu có
        while (cells.length && cells[0] && !NUMERIC_CELL.test(cells[0])) cells.shift();
        const rows = [...(next[key] ?? [{}])];
        while (rows.length <= targetRow) rows.push({});
        const row = { ...rows[targetRow] };
        cells.forEach((cell, cellIndex) => {
          const variable = variables[varIndex + cellIndex];
          if (!variable) return;
          if (!cell) {
            row[variable.key] = "";
            return;
          }
          if (!NUMERIC_CELL.test(cell)) return;
          const num = parseAppNumber(cell, Number.NaN);
          row[variable.key] = Number.isFinite(num) ? formatDraftNumber(num) : "";
        });
        rows[targetRow] = row;
        next[key] = rows;
      });
      return next;
    });
    setImportNotice("Đã dán và tự động chuẩn hóa định dạng số liệu từ Clipboard.");
  }

  async function handleImportExcelFile(file: File) {
    const variables = editingVariables;
    if (!variables.length) return;
    try {
      let monthRows = await parseMonthlyRowsFile(file, variables.length);
      if (Object.keys(monthRows).length === 0 && variables.length === 1) {
        // File mẫu cũ / bảng ngang: đọc theo cách cũ (1 số mỗi tháng)
        const legacy = await parseMonthlyExcelOrCsvFile(file);
        monthRows = {};
        for (const [month, value] of Object.entries(legacy)) monthRows[Number(month)] = [[value]];
      }
      const months = Object.keys(monthRows).map(Number);
      if (months.length === 0) {
        setImportNotice("Không tìm thấy dữ liệu số hợp lệ trong file đã chọn.");
        return;
      }
      let rowCount = 0;
      setDraftEntries((prev) => {
        const next = { ...prev };
        for (const month of months) {
          next[monthKeyOf(modalYear, month)] = monthRows[month].map((values) => {
            const row: DraftRow = {};
            variables.forEach((variable, index) => {
              const value = values[index];
              row[variable.key] = value == null ? "" : formatDraftNumber(value);
            });
            return row;
          });
        }
        return next;
      });
      for (const month of months) rowCount += monthRows[month].length;
      setImportNotice(
        `Đã nhập ${rowCount} dòng (${months.length} tháng) cho năm ${modalYear} từ file "${file.name}" và chuẩn hóa định dạng số.`,
      );
    } catch {
      setImportNotice("Không thể đọc file. Vui lòng sử dụng file .xlsx hoặc .csv hợp lệ.");
    }
  }

  function handleDownloadTemplate() {
    if (!editingSource) return;
    const variables = editingVariables;
    const rows: ExcelCellValue[][] = [];
    for (let m = 1; m <= 12; m += 1) {
      const filled = (draftEntries[monthKeyOf(modalYear, m)] ?? []).filter((row) =>
        variables.some((variable) => (row[variable.key] ?? "").trim()),
      );
      for (const row of filled.length ? filled : [{} as DraftRow]) {
        rows.push([
          `Tháng ${m}`,
          ...variables.map((variable) => {
            const raw = (row[variable.key] ?? "").trim();
            const num = raw ? parseAppNumber(raw, Number.NaN) : Number.NaN;
            return Number.isFinite(num) ? formatDraftNumber(num) : "";
          }),
        ]);
      }
    }
    exportToExcel({
      filename: `Mau-so-lieu-${modalYear}.xlsx`,
      sheetName: `Nam_${modalYear}`,
      title: `BẢNG SỐ LIỆU HOẠT ĐỘNG 12 THÁNG - NĂM ${modalYear}`,
      subtitle: `${editingSource.name} · Một tháng nhiều lần nhập thì thêm dòng cùng tên tháng (các dòng được cộng dồn)`,
      columns: [
        { header: "Tháng", width: 14 },
        ...variables.map((variable) => ({
          header: `${variable.key}${variable.label ? ` - ${variable.label}` : ""} (${variable.unit || "—"})`,
          width: Math.max(18, variable.label.length + variable.unit.length + 10),
        })),
      ],
      rows,
    });
  }

  function saveManualEdit() {
    if (!editingSource) return;
    const variables = editingVariables;

    const manualEntries: Record<string, Array<Record<string, number>>> = {};
    const manualMonthly: Record<string, number> = {};
    for (const [key, rows] of Object.entries(draftEntries)) {
      if (!/^\d{4}-\d{2}$/.test(key)) continue;
      const clean = rows
        .map((row) => draftRowValues(row, variables))
        .filter((row): row is Record<string, number> => row != null);
      if (!clean.length) continue;
      manualEntries[key] = clean;
      manualMonthly[key] = Number(clean.reduce((sum, row) => sum + (row.A ?? 0), 0).toFixed(6));
    }

    const activeKey = monthKeyOf(activeYearAndMonth.year, activeYearAndMonth.month);
    let modalYearSum = 0;
    for (let m = 1; m <= 12; m += 1) modalYearSum += manualMonthly[monthKeyOf(modalYear, m)] ?? 0;
    const representativeVal = manualMonthly[activeKey] ?? modalYearSum;

    const next = rawSources.map((src) => {
      if (src.id !== editingSource.id) return src;
      const updated: GhgEmissionSource = {
        ...src,
        manualEntries,
        manualMonthly,
        manualValue: Number(representativeVal.toFixed(6)),
      };
      let tons = 0;
      if (manualEntries[activeKey]) {
        tons = computeSourceMonthTons(updated, activeYearAndMonth.year, activeYearAndMonth.month);
      } else {
        for (let m = 1; m <= 12; m += 1) tons += computeSourceMonthTons(updated, modalYear, m);
      }
      return { ...updated, tons };
    });
    setRawSources(next);
    saveGhgSources(next, projectId);
    setEditingSource(null);
  }

  return (
    <div className="mx-auto w-full max-w-[1920px] px-3 py-4 sm:px-6 sm:py-6 lg:px-8">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[310px_minmax(0,1fr)]">
        {/* Cột trái: Cây phân cấp phát thải */}
        <aside className="self-start rounded-card border border-line bg-surface p-4 shadow-xs lg:sticky lg:top-6">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-base font-bold text-ink">
              Danh mục nguồn phát thải
            </h2>
            <span className="rounded-full bg-brand-soft px-2 py-0.5 text-xs font-semibold text-brand">
              {computedRows.length} nguồn
            </span>
          </div>

          {/* Ô tìm kiếm */}
          <div className="relative mb-3">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm nguồn phát thải..."
              className="h-9 w-full rounded-xl border border-line bg-canvas/70 pr-3 pl-8 text-xs text-ink-2 outline-none placeholder:text-muted focus:border-brand focus:bg-surface"
            />
          </div>

          {/* Nút Tổng quan */}
          <button
            type="button"
            onClick={() => setSelection({ kind: "all" })}
            className={`mb-2 flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-xs font-semibold transition-all ${
              selection.kind === "all"
                ? "bg-brand text-white shadow-xs"
                : "bg-canvas text-ink-2 hover:bg-subtle"
            }`}
          >
            <span className="flex min-w-0 items-center gap-2">
              <GlobeIcon className="h-4 w-4 shrink-0" />
              <span>Tổng hợp toàn nhà máy</span>
            </span>
            <span
              className={`ml-2 shrink-0 rounded-md px-1.5 py-0.5 tabular-nums text-xs whitespace-nowrap ${
                selection.kind === "all"
                  ? "bg-white/20 text-white"
                  : "bg-surface text-ink-2"
              }`}
            >
              {formatTons(grandTotalTons)} t
            </span>
          </button>

          {/* Cây Scope 1, 2, 3 */}
          <div className="space-y-1.5">
            {filteredTree.map((sc) => {
              const scopeActive =
                selection.kind === "scope" && selection.scope === sc.id;
              const isOpen = expandedScopes[sc.id];
              const scTotal = scopeTotals.find((s) => s.id === sc.id)?.tons ?? 0;
              const colors = SCOPE_COLORS[sc.id];

              return (
                <div
                  key={sc.id}
                  className="overflow-hidden rounded-xl border border-line bg-canvas/50"
                >
                  <div
                    className={`flex items-center justify-between px-2.5 py-2 transition-colors ${
                      scopeActive
                        ? "bg-brand-soft text-brand-deep"
                        : "hover:bg-subtle/80"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelection({ kind: "scope", scope: sc.id })}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: colors.dot }}
                      />
                      <span className="truncate text-xs font-bold text-ink">
                        {sc.label}
                      </span>
                      <span className="rounded bg-surface px-1.5 py-0.5 tabular-nums text-xs font-semibold text-muted ring-1 ring-line">
                        {formatTons(scTotal)} t
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleScopeExpand(sc.id)}
                      aria-label={`Thu gọn / mở rộng ${sc.label}`}
                      className="ml-1 flex h-6 w-6 items-center justify-center rounded-md text-muted hover:bg-surface hover:text-ink-2"
                    >
                      <ChevronDownIcon
                        className={`h-3.5 w-3.5 transition-transform ${
                          isOpen ? "rotate-0" : "-rotate-90"
                        }`}
                      />
                    </button>
                  </div>

                  {isOpen && (
                    <ul className="space-y-0.5 border-t border-line bg-surface p-1.5">
                      {sc.items.map((item) => {
                        const active =
                          selection.kind === "source" && selection.sourceId === item.id;
                        return (
                          <li key={item.id}>
                            <button
                              type="button"
                              onClick={() =>
                                setSelection({ kind: "source", sourceId: item.id })
                              }
                              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors ${
                                active
                                  ? "bg-brand-soft font-semibold text-brand ring-1 ring-brand/30"
                                  : "text-ink-2 hover:bg-canvas hover:text-ink"
                              }`}
                            >
                              <span className="min-w-0 flex-1 truncate">{item.name}</span>
                              <span className="shrink-0 tabular-nums text-xs text-muted">
                                {formatTons(item.tons)}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                      {sc.items.length === 0 && (
                        <li className="px-2.5 py-2 text-xs text-muted">
                          Không có nguồn phù hợp
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        {/* Khu vực chính */}
        <div className="space-y-6">
          {/* Header ngữ cảnh + Bộ lọc thời gian; nút Nhập số liệu luôn ở góc trên bên phải khi xem một nguồn nhập tay. */}
          <div className="flex items-start gap-3 rounded-card border border-line bg-surface px-5 py-4 shadow-xs">
            <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-4">
              <div className="min-w-0">
                <h1 className="text-xl font-bold text-ink">{headerTitle}</h1>
                {headerSubtitle ? <p className="mt-0.5 text-xs text-muted">{headerSubtitle}</p> : null}
              </div>
              <TimeFilterBar
                value={effectiveTimeFilter}
                onChange={setTimeFilter}
                allowedModes={allowedModes}
              />
            </div>
            {selectedRawSource && selectedRawSource.method !== "meter" && canEnterData ? (
              <button
                type="button"
                onClick={() => openManualEdit(selectedRawSource)}
                title="Nhập bảng số liệu 12 tháng hoặc import từ Excel"
                className="inline-flex h-9 shrink-0 items-center rounded-xl bg-brand px-3.5 text-xs font-semibold whitespace-nowrap text-white shadow-xs hover:bg-brand-hover"
              >
                + Nhập số liệu
              </button>
            ) : null}
            {selection.kind === "all" ? (
              <button
                type="button"
                onClick={() => void exportWord()}
                disabled={!wordAvailable || exportingWord || rawSources.length === 0}
                title={
                  wordAvailable
                    ? `Xuất báo cáo kiểm kê khí nhà kính năm ${activeYearAndMonth.year} ra Word`
                    : "Chưa có mẫu Word. Quản trị viên tải mẫu ở Thư viện báo cáo."
                }
                className="inline-flex h-9 shrink-0 items-center rounded-xl border border-line bg-surface px-3.5 text-xs font-semibold whitespace-nowrap text-ink-2 shadow-xs hover:border-brand/40 hover:text-brand disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:border-line disabled:hover:text-ink-2"
              >
                {exportingWord ? "Đang xuất..." : `Xuất báo cáo Word ${activeYearAndMonth.year}`}
              </button>
            ) : null}
          </div>

          {/* 3 thẻ KPI Phạm vi 1, 2, 3 khi xem Tổng quan */}
          {selection.kind === "all" && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              {scopeTotals.map((sc) => {
                const colors = SCOPE_COLORS[sc.id];
                return (
                  <button
                    key={sc.id}
                    type="button"
                    onClick={() => setSelection({ kind: "scope", scope: sc.id })}
                    title={sc.desc}
                    className="group rounded-card border border-line bg-surface p-4 text-left shadow-xs transition-all hover:border-brand/40 hover:shadow-sm"
                  >
                    <div className="flex items-center justify-between">
                      <span
                        className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold"
                        style={{
                          backgroundColor: colors.badgeBg,
                          color: colors.badgeText,
                        }}
                      >
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: colors.dot }}
                        />
                        {sc.label} ({sc.short})
                      </span>
                      <span className="text-xs font-semibold text-muted group-hover:text-brand">
                        {sc.count} nguồn →
                      </span>
                    </div>
                    <div className="mt-3 flex items-baseline justify-between">
                      <div>
                        <span className="tabular-nums text-2xl font-bold text-ink">
                          {formatTons(sc.tons)}
                        </span>
                        <span className="ml-1.5 text-xs text-muted">tấn CO₂e</span>
                      </div>
                      <span className="tabular-nums text-sm font-semibold text-ink-2">
                        {formatNumber(sc.share, 1)}%
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Hàng trên: Bảng chi tiết + Biểu đồ tròn */}
          {/* Một nguồn thì biểu đồ tròn luôn 100%, không có ý nghĩa: ẩn đi, bảng chi tiết kéo hết chiều ngang. */}
          <div
            className={
              showShareCharts
                ? "grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]"
                : "grid grid-cols-1 gap-6"
            }
          >
            <section className="rounded-card border border-line bg-surface p-5 shadow-xs">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-xs font-bold tracking-wider text-ink uppercase">
                  Chi tiết phát thải <span className="normal-case">(tấn CO₂e)</span>
                </h2>
                {selection.kind !== "all" && (
                  <button
                    type="button"
                    onClick={() => setSelection({ kind: "all" })}
                    className="rounded-lg border border-line px-2.5 py-1 text-xs font-medium text-ink-2 hover:bg-canvas"
                  >
                    Xem tất cả
                  </button>
                )}
              </div>

              <div className="overflow-x-auto">
                {/* Phạm vi nằm dưới tên hạng mục để bảng đủ chỗ cho Số liệu và Giá trị, không phải cuộn ngang. */}
                <table className="w-full min-w-[400px] table-fixed text-left text-xs">
                  <colgroup>
                    <col />
                    <col className={showShareCharts ? "w-[128px]" : "w-[34%]"} />
                    <col className={showShareCharts ? "w-[96px]" : "w-[22%]"} />
                    {showShare ? <col className="w-[76px]" /> : null}
                  </colgroup>
                  <thead>
                    <tr className="border-b border-line text-xs font-semibold whitespace-nowrap text-muted uppercase">
                      <th className="pr-2 pb-2.5">Hạng mục</th>
                      <th className="pr-2 pb-2.5">Số liệu</th>
                      <th className="pb-2.5 pl-2 text-right">
                        Giá trị <span className="normal-case">(tấn)</span>
                      </th>
                      {showShare ? <th className="pb-2.5 pl-3 text-right">Tỷ trọng</th> : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {selectedWithLocalShare.map((row) => {
                      const colors = SCOPE_COLORS[row.scope];
                      const fixedUnit = sourceVariables(row)[0]?.unit || "";
                      return (
                        <tr
                          key={row.id}
                          onClick={() =>
                            setSelection({ kind: "source", sourceId: row.id })
                          }
                          className="cursor-pointer text-ink-2 transition-colors hover:bg-canvas/80"
                        >
                          <td className="py-3 pr-2 font-medium text-ink">
                            {row.name}
                            <span
                              className="mt-1 flex w-fit rounded-md px-2 py-0.5 text-xs font-semibold whitespace-nowrap"
                              style={{
                                backgroundColor: colors.badgeBg,
                                color: colors.badgeText,
                              }}
                            >
                              Phạm vi {row.scope}
                            </span>
                          </td>
                          {/* Chỉ hiển thị số liệu; nhập số liệu bằng nút góc trên bên phải khi chọn nguồn. */}
                          <td className="py-3 pr-2">
                            {row.method === "meter" ? (
                              <span className="text-xs text-muted">Từ điểm đo</span>
                            ) : (
                              <span className="text-xs font-medium text-ink-2">
                                {row.activityValue != null && row.activityValue > 0
                                  ? `${formatNumber(row.activityValue)} ${fixedUnit}`
                                  : "Chưa có số liệu"}
                              </span>
                            )}
                          </td>
                          <td className="py-3 text-right tabular-nums font-semibold text-ink">
                            {formatTons(row.tons)}
                          </td>
                          {showShare ? (
                            <td className="py-3 text-right tabular-nums text-ink-2">
                              {formatNumber(row.localShare, 1)}%
                            </td>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Thanh tỷ trọng trực quan: chỉ một nguồn thì tỷ trọng không có ý nghĩa. */}
              {showShareCharts ? (
              <div className="mt-6 border-t border-line pt-5">
                <h3 className="mb-4 text-xs font-bold tracking-wider text-ink uppercase">
                  Biểu đồ tỷ trọng phát thải
                </h3>
                <div className="space-y-3.5">
                  {(selection.kind === "all"
                    ? scopeTotals.map((sc) => ({
                        id: `bar-scope-${sc.id}`,
                        label: `${sc.label} (${sc.short}) — ${sc.desc}`,
                        share: sc.share,
                        color: SCOPE_COLORS[sc.id].bar,
                      }))
                    : selectedWithLocalShare.map((row, idx) => ({
                        id: row.id,
                        label: `${row.name} (Phạm vi ${row.scope})`,
                        share: row.localShare,
                        color: SOURCE_PALETTE[idx % SOURCE_PALETTE.length],
                      }))
                  ).map((bar) => (
                    <div key={bar.id}>
                      <div className="mb-1 flex justify-between text-xs text-ink-2">
                        <span className="truncate pr-2">{bar.label}</span>
                        <span className="font-semibold">{formatNumber(bar.share, 1)}%</span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-subtle">
                        <div
                          className="h-full rounded-full transition-all"
                          style={{
                            width: `${Math.min(100, bar.share)}%`,
                            backgroundColor: bar.color,
                          }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
              ) : null}
            </section>

            {/* Biểu đồ tròn */}
            {showShareCharts ? (
            <section className="flex flex-col rounded-card border border-line bg-surface p-5 shadow-xs">
              <div className="mb-2 flex items-center justify-between">
                <h2 className="text-xs font-bold tracking-wider text-ink uppercase">
                  {selection.kind === "all"
                    ? "Cơ cấu theo phạm vi (Scope 1, 2, 3)"
                    : "Biểu đồ tròn phát thải"}
                </h2>
                <span className="text-xs text-muted">Đơn vị: %</span>
              </div>
              <div className="flex flex-1 flex-col items-center justify-center py-4">
                <PieChart slices={pieSlices} total={totalSelectedTons} />
              </div>
            </section>
            ) : null}
          </div>

          {/* Biểu đồ cột theo thời gian */}
          <section className="rounded-card border border-line bg-surface p-5 shadow-xs">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xs font-bold tracking-wider text-ink uppercase">
                  Biểu đồ cột theo thời gian
                </h2>
                <p className="mt-0.5 text-xs text-muted">
                  Lượng phát thải (Tấn CO₂e) của mục đang chọn ·{" "}
                  {getTimeFilterLabel(effectiveTimeFilter)}
                </p>
              </div>
            </div>
            <BarChart data={barData} />
          </section>
        </div>
      </div>

      {/* Modal nhập bảng số liệu 12 tháng cho nguồn thủ công / import file */}
      {editingSource && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-3 sm:p-4 backdrop-blur-[1px]"
        >
          {/* Không đóng khi bấm ra nền để không mất số liệu đang nhập; đóng bằng nút Hủy / X. */}
          <div className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-card border border-line bg-surface shadow-xl">
            {/* Header Modal: Tiêu đề bên trái + Chọn năm ở góc trên bên phải */}
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div>
                <h3 className="text-base font-bold text-ink">Nhập số liệu</h3>
                <p className="mt-0.5 text-xs text-muted">
                  {editingSource.name} · Phạm vi {editingSource.scope}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs font-medium text-ink-2">
                  {editingVariables.map((variable) => (
                    <span key={variable.key} className="inline-flex items-center gap-1 rounded-lg bg-subtle px-2 py-0.5">
                      <strong className="font-mono text-brand">{variable.key}</strong>
                      <span>
                        {variable.label || "Số liệu"} ({variable.unit || "—"})
                        {variable.defaultValue != null ? ` · mặc định ${formatDraftNumber(variable.defaultValue)}` : ""}
                      </span>
                    </span>
                  ))}
                </div>
                {editingSource.formula ? (
                  <p className="mt-1 font-mono text-xs text-muted">
                    Công thức: {editingSource.formula.replace(/\{Giá trị thủ công\}/g, "{A}")}
                  </p>
                ) : null}
              </div>

              {/* Góc trên bên phải: Lựa chọn năm nhập số liệu */}
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-muted">Năm số liệu:</span>
                <div className="relative min-w-[116px]">
                  <CustomSelect
                    value={modalYear}
                    onChange={(e) => {
                      setModalYear(Number(e.target.value));
                      setImportNotice("");
                    }}
                    className="h-9 w-full cursor-pointer appearance-none rounded-xl border border-brand/30 bg-brand-soft/70 pr-8 pl-3 text-xs font-bold text-brand-deep shadow-xs outline-none transition-colors hover:border-brand/40 focus:border-brand"
                  >
                    {ENTRY_YEARS.map((y) => (
                      <option key={y} value={y}>
                        Năm {y}
                      </option>
                    ))}
                  </CustomSelect>
                  <SelectChevron className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-brand" />
                </div>
              </div>
            </div>

            {/* Thanh công cụ Import Excel / Tải file mẫu */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas/70 px-5 py-2.5">
              <span className="text-xs text-muted">
                Định dạng chuẩn: dấu cách ngăn cách hàng nghìn, dấu phẩy thập phân (VD:{" "}
                <strong className="tabular-nums text-ink-2">43 215,5</strong>)
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".xlsx,.csv,.txt,.tsv"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) void handleImportExcelFile(file);
                    e.target.value = "";
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-brand/30 bg-surface px-2.5 text-xs font-semibold text-brand shadow-2xs hover:bg-brand-soft transition-colors"
                >
                  <span>↑ Import từ Excel / CSV</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 text-xs font-medium text-ink-2 shadow-2xs hover:bg-subtle transition-colors"
                >
                  <span>↓ Tải file mẫu (.xlsx)</span>
                </button>
              </div>
            </div>

            {importNotice ? (
              <div className="border-b border-brand/15 bg-brand-soft/70 px-5 py-2 text-xs font-medium text-brand">
                {importNotice}
              </div>
            ) : null}

            {/* Bảng nhập số liệu 12 tháng: cột A, B, C…; mỗi tháng có thể nhiều dòng (được cộng dồn) */}
            <div className="flex-1 overflow-y-auto px-5 py-3">
              <div className="overflow-x-auto rounded-xl border border-line">
                <table className="w-full min-w-[560px] text-left text-xs">
                  <thead className="border-b border-line bg-canvas text-xs font-semibold text-muted">
                    <tr>
                      <th className="w-28 px-3 py-2.5 uppercase">Tháng</th>
                      {editingVariables.map((variable) => (
                        <th key={variable.key} className="min-w-[140px] px-3 py-2.5">
                          <span className="font-mono text-brand">{variable.key}</span>
                          {variable.label ? <span className="ml-1 normal-case">· {variable.label}</span> : null}
                        </th>
                      ))}
                      <th className="w-32 px-3 py-2.5 text-right">
                        <span className="uppercase">Phát thải</span>
                        <span className="block font-medium">tấn CO₂e</span>
                      </th>
                      <th className="w-9 px-1 py-2.5" />
                    </tr>
                  </thead>
                  {Array.from({ length: 12 }, (_, idx) => {
                    const m = idx + 1;
                    const key = monthKeyOf(modalYear, m);
                    const rows = draftEntries[key]?.length ? draftEntries[key] : [{} as DraftRow];
                    const { vars, count } = draftMonthVars(rows, editingVariables);
                    const monthTons = count ? computeVarsTons(editingSource, vars) : 0;
                    const isCurrentActiveMonth =
                      modalYear === activeYearAndMonth.year && m === activeYearAndMonth.month;
                    return (
                      <tbody
                        key={m}
                        className={`border-b border-line last:border-b-0 ${
                          isCurrentActiveMonth ? "bg-brand-soft/35" : "hover:bg-canvas/60"
                        }`}
                      >
                        {rows.map((row, rowIndex) => (
                          <tr key={rowIndex}>
                            {rowIndex === 0 ? (
                              <td rowSpan={rows.length} className="px-3 py-2 align-top font-semibold text-ink">
                                <span>Tháng {m}</span>
                                {isCurrentActiveMonth ? (
                                  <span className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
                                ) : null}
                                <button
                                  type="button"
                                  onClick={() => addDraftRow(key)}
                                  title="Thêm một lần nhập trong tháng (các dòng được cộng dồn)"
                                  className="mt-1 block text-xs font-medium text-brand hover:underline"
                                >
                                  + Thêm dòng
                                </button>
                              </td>
                            ) : null}
                            {editingVariables.map((variable, varIndex) => (
                              <td key={variable.key} className="px-3 py-1.5">
                                <div className="flex items-center gap-2">
                                  <input
                                    value={row[variable.key] ?? ""}
                                    onChange={(e) => updateDraftCell(key, rowIndex, variable.key, e.target.value)}
                                    onBlur={() => blurDraftCell(key, rowIndex, variable.key)}
                                    onPaste={(e) => handlePasteIntoCell(m, rowIndex, varIndex, e)}
                                    inputMode="decimal"
                                    placeholder={
                                      variable.defaultValue != null ? formatDraftNumber(variable.defaultValue) : "0"
                                    }
                                    aria-label={`Tháng ${m} - ${variable.key}`}
                                    className="h-8 w-full min-w-0 flex-1 rounded-lg border border-line bg-surface px-2.5 tabular-nums text-xs font-semibold text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/15"
                                  />
                                  <span className="shrink-0 text-xs font-medium whitespace-nowrap text-muted">
                                    {variable.unit}
                                  </span>
                                </div>
                              </td>
                            ))}
                            {rowIndex === 0 ? (
                              <td
                                rowSpan={rows.length}
                                className="px-3 py-2 text-right align-top tabular-nums font-semibold text-ink"
                              >
                                {formatTons(monthTons)}
                              </td>
                            ) : null}
                            <td className="px-1 py-1.5 text-center">
                              {rows.length > 1 ? (
                                <DeleteButton
                                  label="Xóa dòng"
                                  onClick={() => removeDraftRow(key, rowIndex)}
                                  size="sm"
                                />
                              ) : null}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    );
                  })}
                  <tfoot className="border-t border-line bg-canvas font-semibold text-ink">
                    {(() => {
                      const sums: Record<string, number> = {};
                      let sumTons = 0;
                      for (let m = 1; m <= 12; m += 1) {
                        const { vars, count } = draftMonthVars(draftEntries[monthKeyOf(modalYear, m)], editingVariables);
                        if (!count) continue;
                        for (const [k, v] of Object.entries(vars)) sums[k] = (sums[k] ?? 0) + v;
                        sumTons += computeVarsTons(editingSource, vars);
                      }
                      return (
                        <tr>
                          <td className="px-3 py-2.5">Tổng năm {modalYear}</td>
                          {editingVariables.map((variable) => (
                            <td key={variable.key} className="px-3 py-2.5 tabular-nums text-brand">
                              {formatNumber(sums[variable.key] ?? 0)}{" "}
                              <span className="font-sans text-xs font-medium text-muted">{variable.unit}</span>
                            </td>
                          ))}
                          <td className="px-3 py-2.5 text-right tabular-nums text-brand">
                            {formatTons(sumTons)} tấn
                          </td>
                          <td />
                        </tr>
                      );
                    })()}
                  </tfoot>
                </table>
              </div>
              <p className="mt-2 text-xs text-muted">
                Một tháng nhập nhiều lần (VD nhiều hóa đơn) thì bấm <strong>+ Thêm dòng</strong>: các dòng được cộng dồn
                theo từng cột rồi mới áp công thức. Ô để trống trong dòng có số liệu sẽ lấy giá trị mặc định.
              </p>
            </div>

            {/* Footer Modal */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3.5">
              <p className="text-xs text-muted">
                Hệ thống tính tấn CO₂e theo công thức đã cấu hình của nguồn này.
              </p>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingSource(null)}
                  className="h-9 rounded-xl border border-line px-3.5 text-xs font-semibold text-ink-2 hover:bg-canvas"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={saveManualEdit}
                  className="h-9 rounded-xl bg-brand px-4 text-xs font-semibold text-white hover:bg-brand-hover"
                >
                  Lưu số liệu
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------- Biểu đồ tròn ---------- */
function PieChart({
  slices,
  total,
}: {
  slices: { id: string; label: string; tons: number; share: number; color: string }[];
  total: number;
}) {
  const radius = 86;
  const strokeWidth = 38;
  const circumference = 2 * Math.PI * radius;

  const segments = slices.reduce<
    {
      id: string;
      label: string;
      tons: number;
      share: number;
      color: string;
      dash: number;
      offset: number;
    }[]
  >((acc, slice) => {
    const prevSum = acc.reduce((s, item) => s + item.share, 0);
    const dash = (slice.share / 100) * circumference;
    const offset = -((prevSum / 100) * circumference);
    acc.push({ ...slice, dash, offset });
    return acc;
  }, []);

  // Số ở giữa vòng tròn: bớt số lẻ khi số lớn để không tràn ra ngoài vòng (số đầy đủ ở tooltip).
  const centerText = formatTons(total);
  return (
    <div className="flex flex-col items-center gap-4">
      <div className="relative flex items-center justify-center">
        <svg viewBox="0 0 240 240" className="h-52 w-52 -rotate-90">
          <circle
            cx="120"
            cy="120"
            r={radius}
            fill="none"
            stroke="var(--line)"
            strokeWidth={strokeWidth}
          />
          {segments.map((seg) => (
            <circle
              key={seg.id}
              cx="120"
              cy="120"
              r={radius}
              fill="none"
              stroke={seg.color}
              strokeWidth={strokeWidth}
              strokeDasharray={`${seg.dash} ${circumference}`}
              strokeDashoffset={seg.offset}
            />
          ))}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
          <span
            className={`max-w-[132px] tabular-nums leading-tight font-bold break-all text-ink ${
              centerText.length <= 7 ? "text-xl" : centerText.length <= 10 ? "text-lg" : "text-base"
            }`}
            title={`${formatTons(total)} tấn CO₂e`}
          >
            {centerText}
          </span>
          <span className="text-xs text-muted">tấn CO₂e</span>
        </div>
      </div>

      {/* Chú giải */}
      <div className="flex flex-wrap justify-center gap-x-4 gap-y-2 text-xs text-ink-2">
        {slices.map((s) => (
          <span key={s.id} className="inline-flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-xs"
              style={{ backgroundColor: s.color }}
            />
            <span className="max-w-[200px] truncate">{s.label}</span>
            <strong className="tabular-nums text-ink">
              {formatNumber(s.share, 1)}%
            </strong>
          </span>
        ))}
      </div>
    </div>
  );
}

/* ---------- Biểu đồ cột thời gian ---------- */
type StackPart = { id: string; label: string; color: string; value: number };

function BarChart({ data }: { data: { label: string; value: number; parts: StackPart[] }[] }) {
  const maxVal = Math.max(...data.map((d) => d.value), 0);
  const niceMax = maxVal <= 0 ? 1 : maxVal * 1.15;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) =>
    Number((niceMax * t).toFixed(maxVal < 1 ? 4 : 1)),
  );
  const chartHeight = 200;

  return (
    <div className="w-full overflow-x-auto">
      <div className="min-w-[680px]">
        <div className="relative flex" style={{ height: chartHeight }}>
          {/* Trục Y */}
          <div className="flex w-16 flex-col justify-between pr-2 text-right tabular-nums text-xs text-muted">
            {[...ticks].reverse().map((t, i) => (
              <span key={i}>{formatNumber(t, 2)}</span>
            ))}
          </div>

          {/* Lưới + các cột */}
          <div className="relative flex-1 border-b border-l border-line">
            {[0, 0.25, 0.5, 0.75].map((r, i) => (
              <div
                key={i}
                className="pointer-events-none absolute right-0 left-0 border-t border-dashed border-line"
                style={{ top: `${r * 100}%` }}
              />
            ))}

            <div className="relative z-10 flex h-full items-end justify-around gap-1 px-2">
              {data.map((d, idx) => {
                const heightPct = niceMax > 0 ? Math.min(100, (d.value / niceMax) * 100) : 0;
                const parts = d.parts.filter((part) => part.value > 0);
                const leftHalf = idx < data.length / 2;
                return (
                  <div
                    key={idx}
                    className="group relative flex h-full flex-1 flex-col items-center justify-end"
                  >
                    {/* Tooltip: tổng + từng phần (giá trị, %) */}
                    <div
                      className={`pointer-events-none absolute top-1 z-20 hidden min-w-[190px] rounded-lg border border-line bg-surface px-2.5 py-2 text-xs whitespace-nowrap shadow-lg group-hover:block ${
                        leftHalf ? "left-1/2 ml-3" : "right-1/2 mr-3"
                      }`}
                    >
                      <p className="font-semibold text-muted">{d.label}</p>
                      <p className="mt-0.5 font-bold text-ink">
                        Tổng: <span className="tabular-nums">{formatTons(d.value)}</span> tấn CO₂e
                      </p>
                      {d.parts.length > 1 || (d.parts.length === 1 && d.parts[0].label) ? (
                        <div className="mt-1 space-y-0.5">
                          {d.parts.map((part) => (
                            <div key={part.id} className="flex items-center gap-1.5">
                              <span className="h-2 w-2 shrink-0 rounded-xs" style={{ backgroundColor: part.color }} />
                              <span className="max-w-[140px] truncate text-ink-2">{part.label}</span>
                              <span className="ml-auto pl-2 tabular-nums font-semibold" style={{ color: part.color }}>
                                {formatTons(part.value)} t (
                                {formatNumber(d.value > 0 ? (part.value / d.value) * 100 : 0, 1)}%)
                              </span>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                    {/* Cột xếp chồng: phần đầu tiên nằm dưới cùng */}
                    <div
                      className="flex w-full max-w-[26px] flex-col-reverse overflow-hidden rounded-t-md transition-opacity group-hover:opacity-85"
                      style={{ height: `${heightPct}%` }}
                    >
                      {parts.map((part) => (
                        <div
                          key={part.id}
                          className="w-full shrink-0 border-t border-white/60 first:border-t-0"
                          style={{
                            height: `${d.value > 0 ? (part.value / d.value) * 100 : 0}%`,
                            backgroundColor: part.color,
                          }}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Nhãn trục X */}
        <div className="mt-2 flex pl-16">
          <div className="flex flex-1 justify-around gap-1 px-2 text-xs text-muted">
            {data.map((d, idx) => {
              const show =
                data.length <= 14 || idx % 2 === 0 || idx === data.length - 1;
              return (
                <span key={idx} className="flex-1 text-center">
                  {show ? d.label : ""}
                </span>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ---------- Icons ---------- */
function SearchIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function GlobeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="12" cy="12" r="10" />
      <path d="M2 12h20" />
      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
    </svg>
  );
}

function ChevronDownIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}
