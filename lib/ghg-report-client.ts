/**
 * Phía trình duyệt: gom số liệu năm báo cáo và năm trước của các nguồn phát thải (cùng cách tính với trang
 * Khí nhà kính) rồi gọi máy chủ điền vào mẫu Word.
 */
import { loadProjectGatewayDailyRange } from "@/lib/gateway-series";
import {
  computeMeterSourceTons,
  computeSourceMonthTons,
  getSourceMonthVars,
  sourceVariables,
  type GhgEmissionSource,
} from "@/lib/ghg-sources";
import type { GhgReportRow } from "@/lib/ghg-report";
import { registerToKwh } from "@/lib/meter-parameters";

/** kWh theo điểm đo trong một năm; điểm đo không có dữ liệu ngày nào thì không có khoá. */
async function meterKwhOfYear(projectId: string, year: number) {
  const summary = await loadProjectGatewayDailyRange(projectId, `${year}-01-01`, `${year}-12-31`);
  const map: Record<string, number> = {};
  for (const row of summary.days) {
    const first = registerToKwh(Number(row.firstWh));
    const last = registerToKwh(Number(row.lastWh));
    if (!Number.isFinite(first) || !Number.isFinite(last)) continue;
    map[row.meterPointId] = (map[row.meterPointId] ?? 0) + Math.max(0, last - first);
  }
  return map;
}

/** Mức tiêu thụ (biến đầu tiên) và tấn CO₂tđ cả năm của nguồn nhập số liệu; null nếu năm đó chưa nhập gì. */
function manualYear(source: GhgEmissionSource, year: number) {
  const firstKey = sourceVariables(source)[0]?.key ?? "A";
  let consumption = 0;
  let tons = 0;
  let hasData = false;
  for (let month = 1; month <= 12; month += 1) {
    const vars = getSourceMonthVars(source, year, month);
    if (Object.values(vars).some((value) => Number.isFinite(value) && value !== 0)) hasData = true;
    consumption += Number.isFinite(vars[firstKey]) ? vars[firstKey] : 0;
    tons += computeSourceMonthTons(source, year, month);
  }
  return hasData ? { consumption, tons } : null;
}

export async function buildGhgReportRows(projectId: string, sources: GhgEmissionSource[], year: number) {
  const needsMeter = sources.some((source) => source.method === "meter");
  const [current, previous] = needsMeter
    ? await Promise.all([meterKwhOfYear(projectId, year), meterKwhOfYear(projectId, year - 1)])
    : [{}, {}];

  return sources.map<GhgReportRow>((source) => {
    const variables = sourceVariables(source);
    const multi = variables.length > 1;
    if (source.method === "meter") {
      const pointId = source.meterPointId ?? "";
      const hasPrev = pointId in previous;
      return {
        name: source.name,
        scope: source.scope,
        unit: "kWh",
        multi: false,
        consumption: current[pointId] ?? 0,
        prevConsumption: hasPrev ? previous[pointId] : null,
        tons: computeMeterSourceTons(source, current) ?? 0,
        prevTons: hasPrev ? (computeMeterSourceTons(source, previous) ?? 0) : null,
      };
    }
    const now = manualYear(source, year);
    const prev = manualYear(source, year - 1);
    return {
      name: source.name,
      scope: source.scope,
      unit: variables[0]?.unit || source.manualUnit || "",
      multi,
      consumption: now?.consumption ?? 0,
      prevConsumption: prev?.consumption ?? null,
      tons: now?.tons ?? 0,
      prevTons: prev?.tons ?? null,
    };
  });
}

/** Đã có mẫu Word ở Thư viện báo cáo chưa. */
export async function ghgWordTemplateAvailable() {
  try {
    const response = await fetch("/api/ghg-report", { cache: "no-store" });
    if (!response.ok) return false;
    return Boolean(((await response.json()) as { available?: boolean }).available);
  } catch {
    return false;
  }
}

/** Tạo báo cáo Word và tải về máy. */
export async function downloadGhgWordReport(projectId: string, sources: GhgEmissionSource[], year: number) {
  const rows = await buildGhgReportRows(projectId, sources, year);
  const response = await fetch("/api/ghg-report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, year, rows }),
  });
  if (!response.ok) {
    let message = "Không tạo được báo cáo Word.";
    try {
      message = ((await response.json()) as { error?: string }).error || message;
    } catch {
      // giữ thông báo mặc định
    }
    throw new Error(message);
  }
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `Bao cao kiem ke KNK ${year}.docx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
