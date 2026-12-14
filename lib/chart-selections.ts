import { hydrateProjectSettings, saveProjectSettings } from "@/lib/project-settings";

/**
 * Lựa chọn đã lưu trên trang biểu đồ (nút "Lưu lựa chọn"), lưu chung cho dự án trong project_settings.chartSelections:
 * - sections: nhóm thông số đã tích theo biểu đồ (VD power → ["P", "Q"]);
 * - hidden: đường đã tắt trên chú thích theo biểu đồ;
 * - points: điểm đo đã tích theo trang + loại năng lượng (VD "energy:Điện", "cost:Điện");
 * - axis: trục tung theo biểu đồ: ["auto"] hoặc [min, max] (chuỗi số).
 */
export type ChartSelections = {
  sections: Record<string, string[]>;
  hidden: Record<string, string[]>;
  points: Record<string, string[]>;
  axis: Record<string, string[]>;
};

export const EMPTY_CHART_SELECTIONS: ChartSelections = { sections: {}, hidden: {}, points: {}, axis: {} };

function readMap(raw: unknown): Record<string, string[]> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(value)) out[key] = value.filter((item): item is string => typeof item === "string");
  }
  return out;
}

export function readChartSelections(settings: Record<string, unknown> | undefined): ChartSelections {
  const raw = settings?.chartSelections;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { sections: {}, hidden: {}, points: {}, axis: {} };
  const row = raw as Record<string, unknown>;
  return {
    sections: readMap(row.sections),
    hidden: readMap(row.hidden),
    points: readMap(row.points),
    axis: readMap(row.axis),
  };
}

export type ChartSelectionsPatch = Partial<ChartSelections>;

/** Gộp phần thay đổi vào bản mới nhất trên máy chủ rồi lưu (không ghi đè lựa chọn của biểu đồ khác). */
export async function saveChartSelections(projectId: string, patch: ChartSelectionsPatch): Promise<ChartSelections> {
  const latest = readChartSelections(await hydrateProjectSettings(projectId, { force: true }));
  const next: ChartSelections = {
    sections: { ...latest.sections, ...patch.sections },
    hidden: { ...latest.hidden, ...patch.hidden },
    points: { ...latest.points, ...patch.points },
    axis: { ...latest.axis, ...patch.axis },
  };
  await saveProjectSettings(projectId, { chartSelections: next }, { silent: true });
  return next;
}
