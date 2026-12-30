"use client";

import { KPI_BAR, KPI_HUE, KPI_NUMBER } from "@/components/ui/surfaces";
import Link from "next/link";
import { useId, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { useChartSize } from "@/components/client/useChartSize";
import type { DashboardBase } from "@/components/client/dashboard/useDashboardData";
import { MeterTypeIcon } from "@/components/ui/MeterTypeIcon";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { CHART_GOLD, CHART_ORANGE } from "@/lib/chart-colors";
import { alertValueText } from "@/lib/alert-events";
import { axisLabelPad, fitTextSize, niceAxis, textEm } from "@/lib/chart-ticks";
import { ALL_UTILITIES, donutDisplayTitle, type DashboardConfig, type DashCard, type DashList } from "@/lib/dashboard-config";
import {
  evalCard,
  evalDays,
  evalDonut,
  evalRows,
  ghgTons,
  ghgYearTons,
  metricParts,
  metricText,
  moneyParts,
  percentChange,
  percentText,
  smartNumber,
  toneOf,
  type Chip,
  type DashContext,
  type DaySeries,
  type Metric,
  type Tone,
} from "@/lib/dashboard-eval";
import { inferMeterTypeIcon } from "@/lib/meter-type-style";
import { METER_PARAMETERS } from "@/lib/meter-parameters";
import { formatAppNumber } from "@/lib/number-format";
import { formatStoredVietnam } from "@/lib/vietnam-time";

const TONE: Record<Tone, string> = {
  good: "bg-ok-soft text-ok",
  bad: "bg-caution-soft text-caution",
  neutral: "bg-subtle text-ink-2",
};
const CARD = "rounded-card border border-line/70 bg-surface shadow-card";

function cardStyle(card: DashCard): { tone: keyof typeof KPI_HUE; icon: string } {
  if (card.source.kind === "raw") return { tone: "violet", icon: "gauge" };
  const id = card.source.id;
  if (id.startsWith("cost") || id === "avg_price") return { tone: "info", icon: "money" };
  if (id.startsWith("amount")) {
    const icon = inferMeterTypeIcon(card.utility);
    return { tone: icon === "drop" ? "info" : icon === "thermo" ? "bad" : icon === "air" ? "violet" : "caution", icon };
  }
  if (id === "peak") return { tone: "violet", icon: "gauge" };
  if (id === "alerts") return { tone: "bad", icon: "alert" };
  if (id === "ghg") return { tone: "ok", icon: "leaf" };
  return { tone: "ok", icon: id === "online" ? "signal" : "meter" };
}

/** Phần tử đang chọn trong trang cấu hình: "card:<id>" hoặc tên khối. */
export type DashEdit = { selected: string; onSelect: (id: string) => void; footer?: ReactNode };

export function DashboardView({
  projectId,
  config,
  base,
  context,
  edit,
}: {
  projectId: string;
  config: DashboardConfig;
  base: DashboardBase;
  context: DashContext | null;
  edit?: DashEdit;
}) {
  const root = `/du-an/${encodeURIComponent(projectId)}`;
  const block = (id: string, visible: boolean, className: string, children: ReactNode) =>
    visible || edit ? (
      <Selectable key={id} id={id} edit={edit} hidden={!visible} className={className}>
        {visible ? children : <p className="py-10 text-center text-sm text-muted">Khối này đang ẩn</p>}
      </Selectable>
    ) : null;
  // Từ 5 thẻ trở lên: hai thẻ đầu to như bản vẽ, các thẻ sau nhỏ hơn ở hàng dưới. Ít hơn thì một hàng đều nhau.
  const bigCount = config.cards.length >= 5 ? 2 : 0;
  // Số dài nhất trong hàng quyết định cỡ chữ của cả hàng: thẻ hẹp thì chữ nhỏ lại đều nhau, con số không gãy dòng.
  const values = context ? config.cards.map((card) => evalCard(context, card)) : [];
  const widest = (items: typeof values) => Math.max(1, ...items.map((item) => textEm(item.text)));
  const bigEm = widest(values.slice(0, bigCount));
  const smallEm = widest(values.slice(bigCount));
  const kpi = (card: DashCard, index: number) => {
    const big = index < bigCount;
    const { tone, icon } = cardStyle(card);
    const chip = (className: string) => (
      <span aria-hidden className={`h-12 w-12 shrink-0 items-center justify-center rounded-xl kpi-chip ${className}`}>
        <CardIcon name={icon} className="h-6 w-6" />
      </span>
    );
    return (
      <Selectable
        key={card.id}
        id={`card:${card.id}`}
        edit={edit}
        className={`flex min-w-0 gap-3 kpi-tile ${KPI_HUE[tone]} ${
          big ? "items-start p-5 sm:gap-3.5 sm:p-6" : "items-start justify-between p-3.5 max-sm:last:odd:col-span-2 sm:px-5 sm:py-[18px]"
        }`}
      >
        <div className="flex min-w-0 flex-1 items-start gap-3 sm:gap-3.5">
          <span aria-hidden className={`mt-1 ${big ? "h-12" : "h-11"} ${KPI_BAR}`} />
          {big ? chip("flex") : null}
          <div className="@container min-w-0 flex-1">
            <p className={`font-semibold text-ink ${big ? "text-[15px]" : "text-[13px] leading-[18px] sm:text-sm"}`}>{card.title || "Chưa đặt tên"}</p>
            {values[index] ? <CardValue {...values[index]} big={big} em={big ? bigEm : smallEm} /> : <Skeleton className="mt-1.5 h-8 w-28" />}
          </div>
        </div>
        {big ? null : chip("hidden md:flex")}
      </Selectable>
    );
  };
  const lower = [config.ghg.visible, config.devices.visible, config.alerts.visible];

  return (
    <div className="flex flex-col gap-4">
      {config.cards.length || edit ? (
        <div role="group" aria-label="Chỉ số chính" className="flex flex-col gap-4">
          {bigCount ? (
            <div className="grid gap-4 sm:grid-cols-2">{config.cards.slice(0, bigCount).map(kpi)}</div>
          ) : null}
          {config.cards.length > bigCount || edit ? (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fit,minmax(190px,1fr))] sm:gap-4">
              {config.cards.slice(bigCount).map((card, index) => kpi(card, bigCount + index))}
              {edit?.footer}
            </div>
          ) : null}
        </div>
      ) : null}

      {config.bar.visible || config.donut.visible || edit ? (
        <div className="flex flex-wrap items-stretch gap-4">
          {block(
            "bar",
            config.bar.visible,
            "flex min-w-0 flex-[5_1_min(100%,520px)] flex-col gap-3.5 p-5",
            <BarBlock config={config} context={context} />,
          )}
          {block(
            "donut",
            config.donut.visible,
            "flex min-w-0 flex-[1_1_min(100%,480px)] flex-col gap-4 p-5",
            <DonutBlock config={config} context={context} href={`${root}/chi-phi`} />,
          )}
        </div>
      ) : null}

      {lower.some(Boolean) || edit ? (
        <div className="flex flex-wrap items-stretch gap-4">
          {block(
            "ghg",
            config.ghg.visible,
            "flex min-w-0 flex-[1_1_min(100%,280px)] flex-col gap-3.5 p-5",
            <GhgBlock config={config} context={context} href={`${root}/khi-nha-kinh`} />,
          )}
          {block(
            "devices",
            config.devices.visible,
            "flex min-w-0 flex-[1_1_min(100%,280px)] flex-col gap-3.5 p-5",
            <DeviceBlock list={config.devices} base={base} />,
          )}
          {block(
            "alerts",
            config.alerts.visible,
            "flex min-w-0 flex-[2_1_min(100%,480px)] flex-col gap-3 p-5",
            <AlertBlock list={config.alerts} base={base} href={`${root}/canh-bao`} />,
          )}
        </div>
      ) : null}
    </div>
  );
}

function Selectable({
  id,
  edit,
  hidden,
  className,
  children,
}: {
  id: string;
  edit?: DashEdit;
  hidden?: boolean;
  className: string;
  children: ReactNode;
}) {
  if (!edit) return <section className={`${CARD} ${className}`}>{children}</section>;
  const active = edit.selected === id;
  return (
    <section
      data-dash={id}
      className={`relative ${CARD} ${className} ${hidden ? "border-dashed opacity-60" : ""} ${
        active ? "ring-2 ring-brand" : "hover:ring-2 hover:ring-brand/30"
      }`}
    >
      <div inert className="contents">
        {children}
      </div>
      <button
        type="button"
        aria-label="Chọn để cấu hình"
        aria-pressed={active}
        onClick={() => edit.onSelect(id)}
        className="absolute inset-0 z-10 cursor-pointer rounded-card"
      />
    </section>
  );
}

function Skeleton({ className }: { className: string }) {
  return <span aria-hidden className={`block animate-pulse rounded-lg bg-subtle ${className}`} />;
}

function ChipView({ chip }: { chip: Chip }) {
  return (
    <span title={chip.title} className={`rounded-full px-2.5 py-0.5 text-xs leading-[18px] font-medium ${TONE[chip.tone]}`}>
      {chip.text}
    </span>
  );
}

/** `em`: bề ngang số dài nhất trong hàng thẻ; `100cqi` là bề ngang phần chữ của thẻ. */
function CardValue({ text, unit, chips, big, em }: { text: string; unit: string; chips: Chip[]; big: boolean; em: number }) {
  return (
    <>
      <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5">
        <span
          className={`whitespace-nowrap ${KPI_NUMBER} ${
            big
              ? "text-[min(38px,calc(100cqi/var(--em)))] leading-11 sm:text-[min(44px,calc(100cqi/var(--em)))] sm:leading-[50px]"
              : "text-[min(26px,calc(100cqi/var(--em)))] leading-8 sm:text-[min(30px,calc(100cqi/var(--em)))] sm:leading-9"
          }`}
          style={{ "--em": em } as CSSProperties}
        >
          {text}
        </span>
        {unit ? <span className={`font-semibold text-ink ${big ? "text-xl" : "text-sm sm:text-base"}`}>{unit}</span> : null}
      </p>
      {chips.length ? (
        <div className={`flex flex-wrap gap-1.5 ${big ? "mt-2" : "mt-1.5"}`}>
          {chips.map((chip) => (
            <ChipView key={chip.text} chip={chip} />
          ))}
        </div>
      ) : null}
    </>
  );
}

function CardIcon({ name, className }: { name: string; className: string }) {
  const paths: Record<string, string> = {
    money: "M3 6.5h18v11H3zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5ZM6.2 12h.01M17.8 12h.01",
    alert: "M12 4 3.5 19h17L12 4ZM12 10v4.2M12 16.8v.01",
    leaf: "M5 19c3-1 8-6 8-13 6 2 8 8 6 13-4 0-9 1-14 0ZM9 16c2-3 4-7 5-11",
    signal: "M12 13.2v.01M8.8 15.4a4.6 4.6 0 0 1 0-6.8M15.2 8.6a4.6 4.6 0 0 1 0 6.8M6 18.2a8.7 8.7 0 0 1 0-12.4M18 5.8a8.7 8.7 0 0 1 0 12.4",
    meter: "M12 18.5a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15ZM9 18v3M15 18v3M8.5 8h7M12.6 10.2 10.8 13h2.6l-1.8 2.6",
  };
  if (!paths[name]) return <MeterTypeIcon type={name} className={className} />;
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={paths[name]} />
    </svg>
  );
}

function Title({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
      <h2 className="text-[17px] leading-6 font-semibold text-ink">{children}</h2>
      {right}
    </div>
  );
}

function More({ href, children, label }: { href: string; children: ReactNode; label?: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="group -my-1 -mr-2.5 inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2.5 text-[13px] font-semibold text-brand transition-colors hover:bg-brand-soft focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none"
    >
      {children}
      <svg
        className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M5 12h14M13 6l6 6-6 6" />
      </svg>
    </Link>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="flex flex-1 items-center justify-center py-10 text-center text-sm text-muted">{children}</p>;
}

/* ---------------- Tiêu thụ: biểu đồ ngang / cột ---------------- */

function BarBlock({ config, context }: { config: DashboardConfig; context: DashContext | null }) {
  const { bar } = config;
  const legend = bar.compare ? (
    <div className="flex items-center gap-4 text-xs text-ink-2">
      <span className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-[3px] bg-ink-2" />
        Tháng này
      </span>
      <span className="flex items-center gap-1.5">
        <span className="h-3 w-3 rounded-[3px] bg-ink-2/25" />
        Tháng trước
      </span>
    </div>
  ) : null;
  return (
    <>
      <Title right={legend}>{bar.title}</Title>
      {!context ? (
        <Skeleton className="h-56 w-full" />
      ) : bar.layout === "column" ? (
        <ColumnChart config={config} context={context} />
      ) : (
        <HorizontalBars config={config} context={context} />
      )}
    </>
  );
}

/** "Tháng trước" dùng cùng màu nhưng nhạt đi, đúng cả giao diện sáng lẫn tối. */
const PREV_OPACITY = 0.28;

const trendOf = (config: DashboardConfig) =>
  config.bar.source.kind === "calc" ? ("down" as const) : ("none" as const);

function HorizontalBars({ config, context }: { config: DashboardConfig; context: DashContext }) {
  const { bar } = config;
  const rows = useMemo(() => evalRows(context, bar), [context, bar]);
  if (!rows.length) return <Empty>Chưa có điểm đo</Empty>;
  // Chừa chỗ cho số ở cuối thanh dài nhất để không tràn khung.
  const longest = Math.max(...rows.flatMap((row) => [metricText(row.cur).length, bar.compare ? metricText(row.prev).length : 0]));
  const room = Math.ceil(longest * 7.6) + 12;
  const width = (value: number | null, max: number) =>
    value && value > 0 && max > 0 ? `max(4px, calc((100% - ${room}px) * ${(value / max).toFixed(4)}))` : "0px";
  return (
    <div className="flex max-h-[460px] flex-1 flex-col overflow-y-auto">
      <div className="my-auto flex flex-col">
        {rows.map((row) => {
          const pct = bar.compare ? percentChange(row.cur.value, row.prev.value) : null;
          return (
            <div
              key={row.id}
              data-row={row.id}
              className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 rounded-[10px] px-2.5 py-3 hover:bg-canvas ${
                bar.compare ? "sm:grid-cols-[minmax(110px,150px)_minmax(0,1fr)_96px]" : "sm:grid-cols-[minmax(110px,150px)_minmax(0,1fr)]"
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: row.color }} />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-ink" title={row.name}>
                    {row.name}
                  </span>
                  <span className="block text-xs text-muted">{row.sub}</span>
                </span>
              </div>
              <div className="order-3 col-span-2 flex min-w-0 flex-col gap-1 sm:order-none sm:col-span-1">
                <div className="flex items-center gap-2">
                  <span
                    className="h-3.5 shrink-0 rounded-r"
                    style={{ width: width(row.cur.value, row.max), backgroundColor: row.color }}
                  />
                  <span className="text-[13px] font-semibold whitespace-nowrap text-ink tabular-nums">{metricText(row.cur)}</span>
                </div>
                {bar.compare ? (
                  <div className="flex items-center gap-2">
                    <span className="h-2 shrink-0 rounded-r" style={{ width: width(row.prev.value, row.max), backgroundColor: row.color, opacity: PREV_OPACITY }} />
                    <span className="text-xs whitespace-nowrap text-muted tabular-nums">{metricText(row.prev)}</span>
                  </div>
                ) : null}
              </div>
              {bar.compare ? (
                <span
                  className={`justify-self-end rounded-full px-2.5 py-1 text-[13px] font-semibold whitespace-nowrap ${
                    TONE[pct === null ? "neutral" : toneOf(Math.abs(pct) < 0.05 ? 0 : pct, trendOf(config))]
                  }`}
                >
                  {pct === null ? "—" : percentText(pct)}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ColumnChart({ config, context }: { config: DashboardConfig; context: DashContext }) {
  const { bar } = config;
  const list = useMemo(() => evalDays(context, bar), [context, bar]);
  const [tab, setTab] = useState("");
  const series = list.find((item) => item.utility === tab) ?? list[0];
  if (!series) return <Empty>Chưa có điểm đo</Empty>;
  const pct = bar.compare ? percentChange(series.total.value, series.prevTotal.value) : null;
  return (
    <div className="flex flex-1 flex-col gap-3">
      {list.length > 1 ? (
        <div role="tablist" aria-label="Loại năng lượng" className="flex flex-wrap gap-1.5">
          {list.map((item) => (
            <button
              key={item.utility}
              type="button"
              role="tab"
              aria-selected={item === series}
              onClick={() => setTab(item.utility)}
              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                item === series ? "bg-brand text-white" : "bg-subtle text-ink-2 hover:bg-brand-soft hover:text-brand"
              }`}
            >
              {item.utility === ALL_UTILITIES ? "Tất cả" : item.utility}
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-ink-2">
        <span>
          Tháng này <b className="text-ink tabular-nums">{metricText(series.total)}</b>
        </span>
        {bar.compare ? (
          <span>
            Tháng trước <b className="text-ink tabular-nums">{metricText(series.prevTotal)}</b>
          </span>
        ) : null}
        {pct !== null ? (
          <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[toneOf(Math.abs(pct) < 0.05 ? 0 : pct, trendOf(config))]}`}>
            {percentText(pct)}
          </span>
        ) : null}
      </div>
      <Columns series={series} compare={bar.compare} month={context.month} />
    </div>
  );
}

function Columns({ series, compare, month }: { series: DaySeries; compare: boolean; month: number }) {
  const gradient = `cot-${useId().replace(/[^\w-]/g, "")}`;
  const { ref, width, height: boxHeight } = useChartSize();
  const [hover, setHover] = useState<number | null>(null);
  const height = Math.max(250, boxHeight);
  const top = 18;
  const bottom = 24;
  const days = series.days;
  const rawMax = Math.max(0, ...days.flatMap((item) => [item.cur ?? 0, compare ? (item.prev ?? 0) : 0]));
  // Tiền: trục theo nghìn / triệu cho gọn.
  const scale = series.money && rawMax > 0 ? (rawMax >= 1e9 ? 1e9 : rawMax >= 1e6 ? 1e6 : rawMax >= 1e3 ? 1e3 : 1) : 1;
  const unit = series.money ? moneyParts(rawMax).unit : series.unit;
  const axis = niceAxis(rawMax / scale, 4);
  const left = axisLabelPad(axis.ticks.map(axis.format), 36);
  const plot = Math.max(0, width - left - 4);
  const step = days.length ? plot / days.length : 0;
  const inner = height - top - bottom;
  const y = (value: number) => top + inner - (Math.max(0, value) / scale / axis.max) * inner;
  const curW = Math.max(2, Math.min(14, step * (compare ? 0.42 : 0.6)));
  const prevW = Math.max(2, Math.min(9, step * 0.26));
  const format = (value: number | null): string => {
    if (value === null) return "không có dữ liệu";
    const metric: Metric = { value, unit: series.unit, money: series.money };
    const { text, unit: suffix } = metricParts(metric);
    return suffix ? `${text} ${suffix}` : text;
  };
  const labelEvery = step >= 18 ? 1 : step >= 10 ? 2 : 5;
  const point = hover === null ? null : days[hover];
  const pad = (value: number) => String(value).padStart(2, "0");

  return (
    <div ref={ref} className="relative min-h-[250px] min-w-0 flex-1">
      {width > 0 ? (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={`Biểu đồ theo ngày, tháng ${month}`}
          onMouseLeave={() => setHover(null)}
          className="absolute inset-0 block"
        >
          <defs>
            <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1={top} y2={y(0)}>
              <stop offset="0%" stopColor={series.color} stopOpacity={0.72} />
              <stop offset="100%" stopColor={series.color} />
            </linearGradient>
          </defs>
          <text x={0} y={10} className="fill-muted text-[11px] font-semibold">
            {unit}
          </text>
          {axis.ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={left}
                x2={width}
                y1={y(tick * scale)}
                y2={y(tick * scale)}
                className={tick === 0 ? "stroke-line-strong" : "stroke-line"}
                strokeDasharray={tick === 0 ? undefined : "4 4"}
              />
              <text x={left - 6} y={y(tick * scale) + 4} textAnchor="end" className="fill-muted text-[11px] tabular-nums">
                {tick === 0 || y(tick * scale) > 16 ? axis.format(tick) : ""}
              </text>
            </g>
          ))}
          {days.map((item, index) => {
            const x = left + index * step;
            const center = x + step / 2;
            const total = compare ? curW + prevW + 1 : curW;
            const curTop = item.cur !== null && item.cur > 0 ? Math.min(y(item.cur), y(0) - 2) : y(0);
            const prevTop = item.prev !== null && item.prev > 0 ? Math.min(y(item.prev), y(0) - 2) : y(0);
            return (
              <g key={item.day} onMouseEnter={() => setHover(index)} onClick={() => setHover(index)}>
                <rect x={x} y={top} width={step} height={inner + bottom} fill={hover === index ? "var(--subtle)" : "transparent"} />
                <rect
                  x={center - total / 2}
                  y={curTop}
                  width={curW}
                  height={y(0) - curTop}
                  rx={Math.min(2, curW / 2)}
                  fill={`url(#${gradient})`}
                />
                {compare ? (
                  <rect
                    x={center - total / 2 + curW + 1}
                    y={prevTop}
                    width={prevW}
                    height={y(0) - prevTop}
                    rx={Math.min(2, prevW / 2)}
                    fill={series.color}
                    fillOpacity={PREV_OPACITY}
                  />
                ) : null}
                {index % labelEvery === 0 ? (
                  <text x={center} y={height - 8} textAnchor="middle" className="fill-muted text-[10px] tabular-nums">
                    {pad(item.day)}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
      ) : null}
      {point && hover !== null ? (
        <div
          className="pointer-events-none absolute top-0 z-20 rounded-lg border border-line bg-surface px-3 py-2 text-xs whitespace-nowrap text-ink-2 shadow-md"
          style={
            hover < days.length / 2 ? { left: left + (hover + 1) * step + 6 } : { right: width - (left + hover * step) + 6 }
          }
        >
          <p className="font-semibold text-ink">Ngày {pad(point.day)}</p>
          <p className="mt-0.5">
            Tháng này: <b className="text-ink tabular-nums">{format(point.cur)}</b>
          </p>
          {compare ? (
            <p>
              Tháng trước: <b className="text-ink tabular-nums">{format(point.prev)}</b>
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/* ---------------- Biểu đồ tròn ---------------- */

const RADIUS = 70;
const CIRCLE = 2 * Math.PI * RADIUS;

function DonutBlock({ config, context, href }: { config: DashboardConfig; context: DashContext | null; href: string }) {
  const { donut } = config;
  const [active, setActive] = useState<string | null>(null);
  const data = useMemo(() => (context ? evalDonut(context, donut) : null), [context, donut]);
  const sum = data?.slices.reduce((total, slice) => total + slice.value, 0) ?? 0;
  // Vị trí bắt đầu của từng phần trên vòng tròn.
  const arcs = useMemo(() => {
    const slices = data?.slices ?? [];
    const total = slices.reduce((acc, slice) => acc + slice.value, 0);
    return slices.map((slice, index) => ({
      ...slice,
      share: total > 0 ? slice.value / total : 0,
      start: total > 0 ? slices.slice(0, index).reduce((acc, item) => acc + item.value, 0) / total : 0,
    }));
  }, [data]);

  if (!context || !data) {
    return (
      <>
        <Title>{donut.title}</Title>
        <Skeleton className="h-44 w-full" />
      </>
    );
  }
  const hit = arcs.find((item) => item.id === active);
  const metric = (value: number | null): Metric => ({ ...data.total, value });
  const center = metricParts(metric(hit ? hit.value : data.total.value));
  const pct = donut.compare ? percentChange(data.total.value, data.prev.value) : null;
  return (
    <>
      <Title right={<More href={href}>Chi tiết</More>}>{donutDisplayTitle(donut.title, donut.groupBy, data.slices)}</Title>
      {data.problem ? (
        <Empty>{data.problem}</Empty>
      ) : (
        <div className="flex flex-1 flex-wrap items-center justify-center gap-5">
          <div className="relative h-[180px] w-[180px] shrink-0" onMouseLeave={() => setActive(null)}>
            <svg viewBox="0 0 180 180" width="180" height="180" role="img" aria-label={donutDisplayTitle(donut.title, donut.groupBy, data.slices)}>
              <g transform="rotate(-90 90 90)">
                {sum > 0 ? (
                  arcs
                    .filter((item) => item.value > 0)
                    .map((item) => (
                      <circle
                        key={item.id}
                        cx="90"
                        cy="90"
                        r={RADIUS}
                        fill="none"
                        stroke={item.color}
                        strokeWidth={active === item.id ? 28 : 22}
                        strokeDasharray={`${Math.max(item.share * CIRCLE - (item.share < 1 ? 2 : 0), 0.5).toFixed(2)} ${CIRCLE.toFixed(2)}`}
                        strokeDashoffset={(-item.start * CIRCLE).toFixed(2)}
                        onMouseEnter={() => setActive(item.id)}
                        onClick={() => setActive(item.id)}
                        className="cursor-pointer"
                      />
                    ))
                ) : (
                  <circle cx="90" cy="90" r={RADIUS} fill="none" stroke="var(--line)" strokeWidth="22" />
                )}
              </g>
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-8 text-center">
              <span className="max-w-full truncate text-xs text-muted">{hit ? hit.name : "Tổng"}</span>
              <span
                className="font-semibold tracking-[-0.02em] text-ink tabular-nums"
                style={{ fontSize: fitTextSize(center.text, 24, 108) }}
              >
                {center.text}
              </span>
              <span className="text-xs text-muted">
                {center.unit}
                {hit ? ` · ${Math.round(hit.share * 100)}%` : ""}
              </span>
            </div>
          </div>
          <div className="flex min-w-[200px] flex-[1_1_200px] flex-col gap-2.5">
            <div className="flex max-h-[190px] flex-col gap-2.5 overflow-y-auto">
              {arcs.map((item) => (
                <div
                  key={item.id}
                  data-slice={item.id}
                  onMouseEnter={() => setActive(item.id)}
                  onMouseLeave={() => setActive(null)}
                  className="flex items-center gap-2.5 text-sm"
                >
                  <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: item.color }} />
                  <span
                    title={item.name}
                    className={`min-w-0 flex-1 truncate text-ink ${active === item.id ? "font-semibold" : "font-medium"}`}
                  >
                    {item.name}
                  </span>
                  <span className="shrink-0 font-semibold whitespace-nowrap text-ink tabular-nums">{shortText(metric(item.value))}</span>
                  <span className="w-9 shrink-0 text-right text-xs text-muted tabular-nums">
                    {formatAppNumber(item.share * 100, { maxDecimals: 0 })}%
                  </span>
                </div>
              ))}
            </div>
            {data.avgPrice || donut.compare ? (
              <div className="flex flex-col gap-1.5 border-t border-line pt-2.5 text-[13px] text-ink-2">
                {data.avgPrice ? (
                  <div className="flex justify-between gap-2">
                    <span>Đơn giá bình quân</span>
                    <b className="whitespace-nowrap text-ink tabular-nums">{metricText(data.avgPrice)}</b>
                  </div>
                ) : null}
                {donut.compare ? (
                  <div className="flex justify-between gap-2">
                    <span>So với tháng trước</span>
                    <b
                      title={`Tháng trước: ${metricText(data.prev)}`}
                      className={
                        pct === null ? "text-muted" : toneOf(pct, "down") === "good" ? "text-ok" : "text-caution"
                      }
                    >
                      {pct === null ? "Chưa có dữ liệu" : percentText(pct)}
                    </b>
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </>
  );
}

/** Chú thích: tiền viết gọn ("2,49 tr") cho vừa một dòng. */
function shortText(metric: Metric) {
  return metricText(metric).replace(" triệu ₫", " tr").replace(" nghìn ₫", " nghìn").replace(" tỷ ₫", " tỷ");
}

/* ---------------- Khí nhà kính, thiết bị, cảnh báo ---------------- */

const tons = (value: number) => `${formatAppNumber(value, { maxDecimals: value >= 100 ? 1 : value >= 1 ? 2 : 4 })} tấn`;
const GHG_COLORS = ["#257de0", CHART_GOLD, "#00b894", CHART_ORANGE, "#94a3b8"];

function GhgBlock({ config, context, href }: { config: DashboardConfig; context: DashContext | null; href: string }) {
  const { ghg } = config;
  const title = (
    <Title
      right={
        <More href={href} label="Xem chi tiết khí nhà kính">
          Chi tiết
        </More>
      }
    >
      {ghg.title}
    </Title>
  );
  if (!context) {
    return (
      <>
        {title}
        <Skeleton className="h-24 w-full" />
      </>
    );
  }
  if (!context.ghgSources.length) {
    return (
      <>
        {title}
        <Empty>Chưa cấu hình nguồn phát thải</Empty>
      </>
    );
  }
  const cur = ghgTons(context, "cur");
  const prev = ghgTons(context, "prev");
  const year = ghg.year ? ghgYearTons(context) : null;
  const pct = percentChange(cur.total, prev.total);
  const sorted = [...cur.rows].sort((a, b) => b.tons - a.tons);
  const rows = sorted.slice(0, 4);
  const rest = sorted.slice(4).reduce((sum, row) => sum + row.tons, 0);
  if (rest > 0) rows.push({ id: "rest", name: "Nguồn khác", tons: rest });
  return (
    <>
      {title}
      <div className="flex flex-wrap items-baseline gap-1.5">
        <span className="text-[32px] leading-9 font-semibold tracking-[-0.02em] text-ink tabular-nums">
          {formatAppNumber(cur.total, { maxDecimals: cur.total >= 100 ? 1 : cur.total >= 1 ? 2 : 4 })}
        </span>
        <span className="text-sm font-semibold text-ink-2">tấn CO₂tđ</span>
      </div>
      {ghg.compare ? (
        <div>
          <ChipView
            chip={
              pct === null
                ? { text: "Chưa có dữ liệu tháng trước", tone: "neutral" }
                : { text: `${percentText(pct)} so với tháng trước`, tone: toneOf(Math.abs(pct) < 0.05 ? 0 : pct, "down") }
            }
          />
        </div>
      ) : null}
      {cur.total > 0 ? (
        <div className="mt-1 flex h-3.5 gap-0.5 overflow-hidden rounded-full">
          {rows.map((row, index) => (
            <span key={row.id} style={{ width: `${(row.tons / cur.total) * 100}%`, backgroundColor: GHG_COLORS[index] }} />
          ))}
        </div>
      ) : null}
      <div className="flex flex-col gap-2 text-[13px] text-ink-2">
        {rows.map((row, index) => (
          <div key={row.id} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 shrink-0 rounded-[3px]" style={{ backgroundColor: GHG_COLORS[index] }} />
            <span className="min-w-0 flex-1 truncate" title={row.name}>
              {row.name}
            </span>
            <b className="whitespace-nowrap text-ink tabular-nums">{tons(row.tons)}</b>
            <span className="w-9 text-right text-muted tabular-nums">
              {cur.total > 0 ? Math.round((row.tons / cur.total) * 100) : 0}%
            </span>
          </div>
        ))}
        {ghg.compare ? (
          <div className="flex justify-between gap-2 border-t border-line pt-2 text-ink-2">
            <span>Tháng trước</span>
            <b className="text-ink tabular-nums">{tons(prev.total)}</b>
          </div>
        ) : null}
        {year !== null ? (
          <div className="flex justify-between gap-2 text-ink-2">
            <span>Từ đầu năm</span>
            <b className="text-ink tabular-nums">{tons(year)}</b>
          </div>
        ) : null}
      </div>
    </>
  );
}

function DeviceBlock({ list, base }: { list: DashList; base: DashboardBase }) {
  const meters = base.meters.filter((meter) => list.points === null || list.points.includes(meter.id));
  const count = (status: string) => meters.filter((meter) => base.status[meter.id] === status).length;
  const items = [
    { label: "Bình thường", count: count("normal"), box: "border-ok/20 bg-ok-soft/50", dot: "bg-ok-bar", text: "text-ok" },
    { label: "Cảnh báo", count: count("warning"), box: "border-caution/20 bg-caution-soft/50", dot: "bg-caution-bar", text: "text-caution" },
    { label: "Ngoại tuyến", count: count("offline"), box: "border-line-strong bg-subtle", dot: "bg-muted", text: "text-ink" },
  ];
  return (
    <>
      <Title
        right={
          <span className="rounded-full bg-subtle px-3 py-0.5 text-[13px] text-ink-2">
            Tổng <b className="font-semibold text-ink">{meters.length}</b>
          </span>
        }
      >
        {list.title}
      </Title>
      <div
        role="img"
        aria-label={`${meters.length} thiết bị: ${items.map((item) => `${item.count} ${item.label.toLowerCase()}`).join(", ")}`}
        className="my-auto grid grid-cols-3 gap-2.5 py-2"
      >
        {items.map((item) => (
          <div key={item.label} className={`flex min-w-0 flex-col rounded-xl border px-3 py-4 ${item.box}`}>
            <span className={`h-2.5 w-2.5 rounded-full ${item.dot}`} />
            <span className={`mt-2.5 text-[28px] leading-9 font-semibold tabular-nums ${item.text}`}>{item.count}</span>
            <span className="text-xs leading-4 font-medium text-ink-2">{item.label}</span>
          </div>
        ))}
      </div>
    </>
  );
}

const paramName = (key: string) => METER_PARAMETERS.find((item) => item.key === key)?.name ?? key;

function AlertBlock({ list, base, href }: { list: DashList; base: DashboardBase; href: string }) {
  const [query, setQuery] = useState("");
  const [point, setPoint] = useState("all");
  const rows = useMemo(() => {
    const allowed = (id: string | null | undefined) => list.points === null || (id != null && list.points.includes(id));
    return [
      ...base.live
        .filter((row) => allowed(row.pointId))
        .map((row) => ({ id: row.id, at: row.at, point: row.point, param: row.param, value: row.value, severity: "warning" })),
      ...base.alerts
        .filter((event) => allowed(event.meterPointId))
        .map((event) => ({
          id: event.id,
          at: event.occurredAt,
          point: event.pointName ?? event.meterPointId ?? "--",
          param: event.parameter,
          value: alertValueText(event),
          severity: String(event.severity),
        })),
    ]
      .map((row) => ({ ...row, time: formatStoredVietnam(row.at) ?? row.at, name: paramName(row.param) }))
      .sort((a, b) => b.at.replace("T", " ").localeCompare(a.at.replace("T", " ")));
  }, [base.live, base.alerts, list.points]);
  const names = Array.from(new Set(rows.map((row) => row.point))).sort((a, b) => a.localeCompare(b, "vi"));
  const needle = query.trim().toLowerCase();
  const shown = rows
    .filter(
      (row) =>
        (point === "all" || row.point === point) &&
        (!needle || [row.time, row.point, row.param, row.name, row.value].some((text) => text.toLowerCase().includes(needle))),
    )
    .slice(0, 12);
  return (
    <>
      <Title right={<More href={href}>Xem tất cả</More>}>{list.title}</Title>
      <div className="flex flex-wrap gap-2">
        <label className="flex h-10 flex-[1_1_220px] items-center gap-2 rounded-[10px] border border-line px-3 focus-within:border-brand">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="var(--muted)" strokeWidth="2" strokeLinecap="round" aria-hidden>
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Tìm thông số, giá trị, thời gian..."
            aria-label="Tìm cảnh báo"
            className="min-w-0 flex-1 bg-transparent text-base text-ink outline-none sm:text-[13px]"
          />
        </label>
        <CustomSelect
          value={point}
          onChange={(event) => setPoint(event.target.value)}
          aria-label="Lọc theo điểm đo"
          className="h-10 w-full rounded-[10px] border border-line bg-surface px-2.5 text-[13px] text-ink sm:w-[180px]"
        >
          <option value="all">Tất cả điểm đo</option>
          {names.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </CustomSelect>
      </div>
      {shown.length === 0 ? (
        <Empty>{rows.length ? "Không có cảnh báo khớp bộ lọc" : "Chưa có cảnh báo"}</Empty>
      ) : (
        <>
          <div className="hidden max-h-[300px] overflow-auto rounded-[10px] border border-line sm:block">
            <table className="w-full text-left text-[13px]">
              <thead className="sticky top-0 bg-table-head text-xs text-table-head-ink">
                <tr>
                  <th className="px-3 py-2.5 font-semibold">Thời gian</th>
                  <th className="px-3 py-2.5 font-semibold">Điểm đo</th>
                  <th className="px-3 py-2.5 font-semibold">Thông số</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Giá trị</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-ink">
                {shown.map((row) => (
                  <tr key={row.id}>
                    <td className="px-3 py-2.5 whitespace-nowrap tabular-nums">{row.time}</td>
                    <td className="px-3 py-2.5">{row.point}</td>
                    <td className="px-3 py-2.5">
                      <span className="inline-flex items-center gap-1.5" title={row.param}>
                        <Dot severity={row.severity} />
                        {row.name}
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-right font-semibold whitespace-nowrap tabular-nums">{row.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="divide-y divide-line rounded-[10px] border border-line sm:hidden">
            {shown.map((row) => (
              <li key={row.id} className="px-3 py-2.5">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="inline-flex min-w-0 items-center gap-1.5 text-[13px] font-semibold text-ink">
                    <Dot severity={row.severity} />
                    <span className="truncate">{row.name}</span>
                  </span>
                  <span className="shrink-0 text-[13px] font-semibold text-ink tabular-nums">{row.value}</span>
                </div>
                <p className="mt-0.5 truncate text-xs text-muted">
                  {row.point} · <span className="tabular-nums">{row.time}</span>
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function Dot({ severity }: { severity: string }) {
  return <span className={`h-2 w-2 shrink-0 rounded-full ${severity === "critical" ? "bg-bad" : "bg-caution-bar"}`} />;
}

/** Một dòng tóm tắt giá trị (dùng ở trang cấu hình). */
export function metricSummary(metric: Metric) {
  return metric.value === null ? "Chưa có dữ liệu" : metric.money ? metricText(metric) : `${smartNumber(metric.value)} ${metric.unit}`.trim();
}
