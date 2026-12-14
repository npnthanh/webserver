"use client";

import { useMemo } from "react";
import { SampleTrendChart, type TrendSeriesConfig } from "@/components/client/SampleTrendChart";
import { ChartParamEmpty } from "@/components/client/ChartParamEmpty";
import { SectionChecks, useSectionSeries } from "@/components/client/ChartSectionChecks";
import { sectionSeries, type ChartParameterConfig, type ChartSeriesDef } from "@/lib/chart-parameters";
import type { ChartSample } from "@/lib/gateway-series";
import type { TimeFilterValue } from "./TimeFilterBar";

/** Mất cân bằng điện áp pha (Vuan..) / điện áp dây (Vuab..): tích một hoặc nhiều nhóm. */
const VOLTAGE_SECTIONS = ["v_phase", "v_line"];

/** Một đường cho mỗi nhóm thay cho từng pha. */
const UNBALANCE_LINES: Record<string, { key: string; label: string; color: string }> = {
  v_phase: { key: "Vu_pha", label: "U_unb_Pha", color: "#5470c6" },
  v_line: { key: "Vu_day", label: "U_unb_Day", color: "#3ba272" },
  current: { key: "Iu", label: "I_unb", color: "#5470c6" },
};

/**
 * Mất cân bằng là một con số so sánh cả 3 pha, không theo từng pha: đồng hồ gửi độ lệch từng pha
 * (IuA/IuB/IuC, Vuan…) nên lấy pha lệch nhiều nhất làm mức mất cân bằng (pha nào thiếu số liệu thì bỏ qua).
 */
function unbalanceLine(sectionId: string, phases: ChartSeriesDef[]): TrendSeriesConfig {
  const line = UNBALANCE_LINES[sectionId];
  const keys = phases.map((item) => item.key);
  return {
    key: line.key,
    label: line.label,
    color: line.color,
    unit: "%",
    digits: 2,
    extract: (sample) => {
      let max: number | null = null;
      for (const key of keys) {
        const value = sample.values[key];
        if (typeof value === "number" && Number.isFinite(value) && (max === null || value > max)) max = value;
      }
      return max;
    },
  };
}

export function UnbalanceChart({
  samples,
  onRefresh,
  chartParams,
}: {
  samples?: ChartSample[];
  timeFilter?: TimeFilterValue;
  onRefresh?: () => void;
  chartParams?: ChartParameterConfig;
}) {
  const voltage = useSectionSeries("unbalance", VOLTAGE_SECTIONS, chartParams);
  const voltageKey = voltage.selectedIds.join("|");
  const voltageSeries = useMemo(() => {
    const ids = voltageKey ? voltageKey.split("|") : [];
    return voltage.modes
      .filter((mode) => ids.includes(mode.section.id))
      .map((mode) => unbalanceLine(mode.section.id, mode.series));
  }, [voltage.modes, voltageKey]);
  const currentSeries = useMemo(() => {
    const phases = sectionSeries("unbalance", "current", chartParams);
    return phases.length ? [unbalanceLine("current", phases)] : [];
  }, [chartParams]);

  return (
    <div className="space-y-4">
      {voltage.modes.length ? (
        <SampleTrendChart
          title="Mất cân bằng điện áp"
          unitLabel="%"
          series={voltageSeries}
          selectionKey="unbalance"
          selectedSections={voltage.selectedIds}
          samples={samples}
          onRefresh={onRefresh}
          startAtZero
          headerControls={
            <SectionChecks modes={voltage.modes} selectedIds={voltage.selectedIds} onToggle={voltage.toggle} />
          }
        />
      ) : (
        <ChartParamEmpty title="Mất cân bằng điện áp" />
      )}

      {currentSeries.length ? (
        <SampleTrendChart
          title="Mất cân bằng dòng điện"
          unitLabel="%"
          series={currentSeries}
          selectionKey="unbalance-current"
          samples={samples}
          onRefresh={onRefresh}
          startAtZero
        />
      ) : (
        <ChartParamEmpty title="Mất cân bằng dòng điện" />
      )}
    </div>
  );
}
