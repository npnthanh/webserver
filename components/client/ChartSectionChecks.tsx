"use client";

import { useMemo, useState } from "react";
import type { TrendSeriesConfig } from "@/components/client/SampleTrendChart";
import { useChartSelections } from "@/components/client/ChartSelectionContext";
import {
  availableModes,
  sectionOptionLabel,
  type ChartParamTabId,
  type ChartParameterConfig,
} from "@/lib/chart-parameters";

/** Nhóm thứ 2, thứ 3 cùng hiện trên một biểu đồ thì đổi bộ màu để không trùng màu nhóm đầu. */
const EXTRA_PALETTES = [
  ["#3ba272", "#fc8452", "#9a60b4", "#ea7ccc"],
  ["#1d4ed8", "#b45309", "#0f766e", "#be123c"],
];

/**
 * Các nhóm tham số của một biểu đồ (VD Điện áp pha / Điện áp dây) hiển thị thành ô tích thay cho ô chọn:
 * tích nhiều nhóm cùng lúc hoặc bỏ hết. Mặc định tích nhóm đầu tiên (giống ô chọn trước đây).
 * `single`: chỉ tích được một nhóm (tích nhóm này tự bỏ nhóm kia), dùng khi các nhóm khác đại lượng
 * (P / Q / S, PF / DPF, THD áp / dòng) không nên vẽ chung một đồ thị.
 * `sectionIds` phải là hằng số cấp module (giữ tham chiếu ổn định).
 */
export function useSectionSeries(
  tabId: ChartParamTabId,
  sectionIds: string[],
  chartParams: ChartParameterConfig | undefined,
  { single = false }: { single?: boolean } = {},
) {
  const modes = useMemo(() => availableModes(tabId, sectionIds, chartParams), [tabId, sectionIds, chartParams]);
  const [picked, setPicked] = useState<string[] | null>(null);
  // Nhóm đã lưu (nút "Lưu lựa chọn"), bỏ nhóm không còn trong cấu hình tham số; mặc định tích nhóm đầu.
  const saved = useChartSelections()?.selections?.sections[tabId];
  const savedValid = saved?.filter((id) => modes.some((mode) => mode.section.id === id));
  const resolvedIds =
    picked ??
    (saved && (savedValid?.length || saved.length === 0) ? savedValid ?? [] : modes.slice(0, 1).map((mode) => mode.section.id));
  // Lựa chọn lưu từ trước (tích nhiều nhóm) chỉ giữ nhóm đầu khi biểu đồ chọn một nhóm.
  const selectedIds = single ? resolvedIds.slice(0, 1) : resolvedIds;
  const selectedKey = selectedIds.join("|");

  // Tham chiếu ổn định theo nhóm đã tích: SampleTrendChart đặt lại trạng thái ẩn/hiện đường khi `series` đổi.
  const series = useMemo<TrendSeriesConfig[]>(() => {
    const ids = selectedKey ? selectedKey.split("|") : [];
    return modes
      .filter((mode) => ids.includes(mode.section.id))
      .flatMap((mode, index) =>
        mode.series.map((item, itemIndex) => ({
          ...item,
          color: index === 0 ? item.color : EXTRA_PALETTES[(index - 1) % EXTRA_PALETTES.length][itemIndex % 4],
        })),
      );
  }, [modes, selectedKey]);

  const units = [...new Set(series.map((item) => item.unit).filter(Boolean))];

  const toggle = (id: string) =>
    setPicked((current) => {
      if (single) return [id];
      const base = current ?? selectedIds;
      return base.includes(id) ? base.filter((item) => item !== id) : [...base, id];
    });

  return { modes, selectedIds, toggle, series, unitLabel: units.join(" / ") };
}

/** Ô tích chọn nhóm tham số, đặt ở thanh tiêu đề biểu đồ. */
export function SectionChecks({
  modes,
  selectedIds,
  onToggle,
}: {
  modes: ReturnType<typeof availableModes>;
  selectedIds: string[];
  onToggle: (id: string) => void;
}) {
  if (modes.length <= 1) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-lg border border-line bg-canvas/70 px-2.5 py-1 text-xs font-medium text-ink-2 shadow-2xs">
      {modes.map((mode) => (
        <label key={mode.section.id} className="inline-flex cursor-pointer items-center gap-1.5">
          <input
            type="checkbox"
            checked={selectedIds.includes(mode.section.id)}
            onChange={() => onToggle(mode.section.id)}
            className="accent-brand"
          />
          {sectionOptionLabel(mode.section)}
        </label>
      ))}
    </div>
  );
}
