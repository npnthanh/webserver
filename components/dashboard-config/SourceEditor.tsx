"use client";

import { useState } from "react";
import type { DashboardBase } from "@/components/client/dashboard/useDashboardData";
import { CustomSelect } from "@/components/ui/CustomSelect";
import {
  AGG_LABELS,
  ALL_UTILITIES,
  CALC_METRICS,
  COMBINE_LABELS,
  calcMeta,
  type DashAgg,
  type DashCombine,
  type DashPick,
  type DashSource,
} from "@/lib/dashboard-config";
import { rawParams } from "@/lib/dashboard-eval";
import { isElectricMeterType } from "@/lib/report-config";

export const inputClass =
  "h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none focus:border-emerald-500";

/** Nơi dùng nguồn dữ liệu: quyết định loại dữ liệu và "Tất cả loại" có chọn được không. */
export type SourcePlace = "card" | "rows" | "column" | "donut";

function metricsFor(place: SourcePlace, utilities: string[]) {
  const electric = utilities.some((utility) => isElectricMeterType(utility));
  return CALC_METRICS.filter((metric) => {
    if (metric.electric && !electric) return false;
    if (place === "card") return true;
    if (place === "donut") return Boolean(metric.donut);
    return Boolean(metric.bar) && (place === "rows" || !metric.rowsOnly);
  });
}

export function allowsAll(source: DashSource, place: SourcePlace) {
  if (source.kind === "raw") return false;
  const meta = calcMeta(source.id);
  if (meta.anyUtility) return true;
  // Biểu đồ chia theo dòng / theo loại nên sản lượng khác đơn vị vẫn hiện được.
  return source.id === "amount" && (place === "rows" || place === "column");
}

/** Sửa lại nguồn + loại năng lượng cho khớp nhau (VD công suất đỉnh chỉ có ở điện). */
export function fitSource<T extends DashPick & { source: DashSource }>(item: T, place: SourcePlace, utilities: string[]): T {
  let source = item.source;
  if (source.kind === "calc") {
    const id = source.id;
    const options = metricsFor(place, utilities);
    if (!options.some((metric) => metric.id === id)) source = { kind: "calc", id: "amount" };
  } else if (place === "column" && source.agg === "latest") {
    source = { ...source, agg: "avg" };
  }
  if (source.kind === "raw" && (source.agg === "max" || source.agg === "min") && source.combine === "sum") {
    source = { ...source, combine: "auto" };
  }
  const electricOnly = source.kind === "calc" && Boolean(calcMeta(source.id).electric);
  const valid =
    item.utility === ALL_UTILITIES
      ? allowsAll(source, place)
      : utilities.includes(item.utility) && (!electricOnly || isElectricMeterType(item.utility));
  if (valid) return source === item.source ? item : { ...item, source };
  const first = utilities.find((utility) => isElectricMeterType(utility)) ?? utilities[0] ?? "Điện";
  return { ...item, source, utility: first, points: null };
}

/** Tên gợi ý của một nguồn dữ liệu. */
export function suggestTitle(source: DashSource, utility: string, base: DashboardBase) {
  if (source.kind === "raw") {
    const param = rawParams(base, utility).find((item) => item.key === source.key);
    const name = param && param.label !== param.key ? param.label : source.key || "Thông số";
    const suffix = { latest: "", avg: " trung bình", max: " lớn nhất", min: " nhỏ nhất", delta: " trong tháng" }[source.agg];
    return `${name}${suffix}`;
  }
  if (source.id === "amount") return isElectricMeterType(utility) ? "Điện năng" : `${utility} tiêu thụ`;
  if (source.id === "cost") return utility === ALL_UTILITIES ? "Tổng chi phí" : `Tiền ${utility.toLowerCase()}`;
  if (source.id === "alerts") return "Cảnh báo tháng này";
  return calcMeta(source.id).label;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="mb-1 text-xs font-semibold text-slate-600">{label}</p>
      {children}
      {hint ? <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{hint}</p> : null}
    </div>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-600"
      />
      <span>
        <span className="block text-sm font-medium text-slate-800">{label}</span>
        {hint ? <span className="block text-[11px] leading-relaxed text-slate-400">{hint}</span> : null}
      </span>
    </label>
  );
}

export function Segment<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-lg bg-slate-100 p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onChange(option.value)}
          className={`min-h-8 flex-1 rounded-md px-2 py-1 text-xs font-semibold ${
            value === option.value ? "bg-white text-emerald-700 shadow-xs" : "text-slate-500 hover:text-slate-800"
          }`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** Chọn loại dữ liệu: đã qua xử lý hoặc thô từ đồng hồ. */
export function SourceEditor({
  source,
  utility,
  place,
  base,
  onChange,
}: {
  source: DashSource;
  utility: string;
  place: SourcePlace;
  base: DashboardBase;
  onChange: (source: DashSource) => void;
}) {
  const metrics = metricsFor(place, base.utilities);
  const params = rawParams(base, utility);
  const aggs = (Object.keys(AGG_LABELS) as DashAgg[]).filter((agg) => place !== "column" || agg !== "latest");
  const combines = (Object.keys(COMBINE_LABELS) as DashCombine[]).filter(
    (mode) => mode !== "sum" || source.kind !== "raw" || (source.agg !== "max" && source.agg !== "min"),
  );
  return (
    <div className="space-y-3">
      <Field label="Nguồn dữ liệu">
        <Segment
          label="Nguồn dữ liệu"
          value={source.kind}
          options={[
            { value: "calc", label: "Đã qua xử lý" },
            { value: "raw", label: "Thô từ đồng hồ" },
          ]}
          onChange={(kind) => {
            if (kind === source.kind) return;
            if (kind === "calc") onChange({ kind: "calc", id: "amount" });
            else {
              const preferred = params.find((item) => item.key === "Papt") ?? params[0];
              onChange({ kind: "raw", key: preferred?.key ?? "", agg: place === "card" ? "latest" : "avg", combine: "auto" });
            }
          }}
        />
      </Field>
      {source.kind === "calc" ? (
        <Field label="Loại dữ liệu" hint={calcMeta(source.id).hint}>
          <CustomSelect
            aria-label="Loại dữ liệu"
            value={source.id}
            onChange={(event) => onChange({ kind: "calc", id: event.target.value as (typeof CALC_METRICS)[number]["id"] })}
            className={inputClass}
          >
            {metrics.map((metric) => (
              <option key={metric.id} value={metric.id}>
                {metric.label}
              </option>
            ))}
          </CustomSelect>
        </Field>
      ) : params.length === 0 ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
          Loại {utility} chưa có thông số nào: khai báo ở Danh sách đồng hồ → Hàm nhận dữ liệu, hoặc chờ đồng hồ gửi bản tin.
        </p>
      ) : (
        <>
          <Field label="Thông số đồng hồ gửi lên">
            <CustomSelect
              aria-label="Thông số"
              value={source.key}
              onChange={(event) => onChange({ ...source, key: event.target.value })}
              className={inputClass}
              searchable
              searchPlaceholder="Tìm thông số..."
            >
              {params.some((item) => item.key === source.key) ? null : <option value={source.key}>{source.key || "-- Chọn --"}</option>}
              {params.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label === item.key ? item.key : `${item.key} · ${item.label}`}
                  {item.unit ? ` (${item.unit})` : ""}
                </option>
              ))}
            </CustomSelect>
          </Field>
          <Field label={place === "column" ? "Mỗi ngày lấy" : "Lấy giá trị"}>
            <CustomSelect
              aria-label="Lấy giá trị"
              value={source.agg}
              onChange={(event) => onChange({ ...source, agg: event.target.value as DashAgg })}
              className={inputClass}
            >
              {aggs.map((agg) => (
                <option key={agg} value={agg}>
                  {place === "column" ? AGG_LABELS[agg].replace("trong tháng", "trong ngày") : AGG_LABELS[agg]}
                </option>
              ))}
            </CustomSelect>
          </Field>
          <Field
            label="Khi chọn nhiều điểm đo"
            hint="Tự động: công suất, lưu lượng, sản lượng thì cộng; điện áp, dòng điện, hệ số, %, nhiệt độ, áp suất thì lấy trung bình."
          >
            <CustomSelect
              aria-label="Khi chọn nhiều điểm đo"
              value={source.combine}
              onChange={(event) => onChange({ ...source, combine: event.target.value as DashCombine })}
              className={inputClass}
            >
              {combines.map((mode) => (
                <option key={mode} value={mode}>
                  {COMBINE_LABELS[mode]}
                </option>
              ))}
            </CustomSelect>
          </Field>
        </>
      )}
    </div>
  );
}

/** Chọn loại năng lượng + điểm đo. */
export function PickEditor({
  pick,
  base,
  allowAll,
  electricOnly = false,
  lockUtility = false,
  onChange,
}: {
  pick: DashPick;
  base: DashboardBase;
  allowAll: boolean;
  electricOnly?: boolean;
  /** Khối không chia theo loại năng lượng (thiết bị, cảnh báo). */
  lockUtility?: boolean;
  onChange: (pick: DashPick) => void;
}) {
  const [query, setQuery] = useState("");
  const utilities = base.utilities.filter((utility) => !electricOnly || isElectricMeterType(utility));
  const meters = base.meters.filter((meter) => pick.utility === ALL_UTILITIES || meter.utility === pick.utility);
  const needle = query.trim().toLowerCase();
  const shown = meters.filter((meter) => !needle || `${meter.name} ${meter.code}`.toLowerCase().includes(needle));
  const chosen = pick.points?.filter((id) => meters.some((meter) => meter.id === id)) ?? [];
  const toggle = (id: string) =>
    onChange({ ...pick, points: chosen.includes(id) ? chosen.filter((item) => item !== id) : [...chosen, id] });

  return (
    <div className="space-y-3">
      {lockUtility || (utilities.length === 1 && !allowAll) ? null : (
        <Field label="Loại năng lượng">
          <CustomSelect
            aria-label="Loại năng lượng"
            value={pick.utility}
            onChange={(event) => onChange({ utility: event.target.value, points: null })}
            className={inputClass}
          >
            {allowAll ? <option value={ALL_UTILITIES}>Tất cả loại</option> : null}
            {utilities.map((utility) => (
              <option key={utility} value={utility}>
                {utility}
              </option>
            ))}
          </CustomSelect>
        </Field>
      )}
      <Field label="Điểm đo">
        <Segment
          label="Điểm đo"
          value={pick.points === null ? "all" : "some"}
          options={[
            { value: "all", label: `Tất cả (${meters.length})` },
            { value: "some", label: pick.points === null ? "Chọn điểm đo" : `Đã chọn ${chosen.length}` },
          ]}
          onChange={(mode) => onChange({ ...pick, points: mode === "all" ? null : chosen.length ? chosen : meters.slice(0, 1).map((m) => m.id) })}
        />
      </Field>
      {pick.points === null ? null : (
        <div className="rounded-lg border border-slate-200">
          {meters.length > 8 ? (
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Tìm điểm đo..."
              aria-label="Tìm điểm đo"
              className="h-9 w-full rounded-t-lg border-b border-slate-200 px-3 text-sm outline-none"
            />
          ) : null}
          <ul className="max-h-56 overflow-y-auto py-1">
            {shown.map((meter) => (
              <li key={meter.id}>
                <label className="flex cursor-pointer items-center gap-2.5 px-3 py-1.5 text-sm hover:bg-slate-50">
                  <input
                    type="checkbox"
                    checked={chosen.includes(meter.id)}
                    onChange={() => toggle(meter.id)}
                    className="h-4 w-4 shrink-0 accent-emerald-600"
                  />
                  <span className="min-w-0 flex-1 truncate text-slate-800">{meter.name}</span>
                  <span className="shrink-0 text-[11px] text-slate-400">{meter.utility}</span>
                </label>
              </li>
            ))}
            {shown.length === 0 ? <li className="px-3 py-3 text-center text-xs text-slate-400">Không có điểm đo</li> : null}
          </ul>
        </div>
      )}
      {pick.points !== null && chosen.length === 0 ? (
        <p className="text-xs font-medium text-rose-600">Chọn ít nhất một điểm đo.</p>
      ) : null}
      {meters.some((meter) => meter.parentId) && !lockUtility ? (
        <p className="text-[11px] leading-relaxed text-slate-400">
          Khi cộng, điểm đo con không tính thêm lần nữa nếu điểm đo cha cùng loại cũng được chọn.
        </p>
      ) : null}
    </div>
  );
}
