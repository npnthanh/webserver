"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BTN_WHITE, CARD, CardTitle, ICON, KpiTile, LineIcon } from "@/components/ui/surfaces";
import { dbFetch } from "@/lib/db-client";
import {
  formatBytes,
  formatNumber,
  formatPercent,
  LEVEL_LABEL,
  levelOf,
  type ResourceDay,
  type ResourceLevel,
  type ServerResources as Resources,
} from "@/lib/resources";
import { formatCivilDate, vietnamFromDate } from "@/lib/vietnam-time";

/** Cấu hình website → Tài nguyên máy chủ (chỉ Admin): đang dùng bao nhiêu, còn bao nhiêu, khi nào cần nâng cấp. */
export function ServerResources() {
  const [data, setData] = useState<Resources | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await dbFetch<Resources>("server-resources", { silent: true }));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không tải được số liệu máy chủ.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const fetchNow = () =>
      dbFetch<Resources>("server-resources", { silent: true })
        .then((next) => {
          if (!alive) return;
          setData(next);
          setError("");
        })
        .catch((err) => {
          if (alive) setError(err instanceof Error ? err.message : "Không tải được số liệu máy chủ.");
        });
    void fetchNow();
    // Tự cập nhật mỗi phút khi đang mở trang.
    const timer = window.setInterval(() => void fetchNow(), 60_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  if (!data) {
    return (
      <div className="rounded-card border border-line bg-surface p-6 text-sm text-muted shadow-sm">
        {error ? <span className="text-danger">{error}</span> : "Đang đo tài nguyên máy chủ…"}
      </div>
    );
  }

  const diskRatio = data.disk ? data.disk.used / Math.max(1, data.disk.used + data.disk.free) : 0;
  const memRatio = data.memory.used / Math.max(1, data.memory.total);
  const swapRatio = data.memory.swapTotal ? data.memory.swapUsed / data.memory.swapTotal : 0;
  const cpuRatio = data.cpu.load5 / Math.max(1, data.cpu.cores);
  const daysLeft = data.growth.daysUntilFull;
  const diskLevel: ResourceLevel =
    data.disk == null ? "ok" : daysLeft != null && daysLeft < 30 ? "upgrade" : daysLeft != null && daysLeft < 90 && levelOf(diskRatio) === "ok" ? "watch" : levelOf(diskRatio);
  const overall = worst([diskLevel, levelOf(memRatio), levelOf(cpuRatio)]);

  return (
    <div className="grid gap-5">
      <Verdict data={data} level={overall} diskRatio={diskRatio} loading={loading} onRefresh={() => void load()} error={error} />

      <Card title="Dung lượng và bộ nhớ">
        <div className="grid gap-5">
          {data.disk ? (
            <MeterRow
              name="Ổ đĩa"
              hint={data.disk.measured === "database" ? "Ổ chứa database" : "Ổ chứa website"}
              ratio={diskRatio}
              level={diskLevel}
              used={data.disk.used}
              total={data.disk.used + data.disk.free}
              free={data.disk.free}
            />
          ) : (
            <p className="rounded-xl bg-subtle px-4 py-3 text-sm text-ink-2">
              Không đọc được ổ đĩa của máy chủ này (thường gặp ở hosting dùng chung). Xem dung lượng trong trang quản trị
              của nhà cung cấp hosting.
            </p>
          )}
          <MeterRow
            tone="bg-info"
            name="Bộ nhớ RAM"
            hint="Gồm cả database và website"
            ratio={memRatio}
            level={levelOf(memRatio)}
            used={data.memory.used}
            total={data.memory.total}
            free={data.memory.total - data.memory.used}
          />
          {data.memory.swapTotal > 0 ? (
            <MeterRow
              tone="bg-nav-admin"
              name="Bộ nhớ ảo (swap)"
              hint="Dùng nhiều nghĩa là RAM đang thiếu"
              ratio={swapRatio}
              level={levelOf(swapRatio)}
              used={data.memory.swapUsed}
              total={data.memory.swapTotal}
              free={data.memory.swapTotal - data.memory.swapUsed}
            />
          ) : null}
        </div>
      </Card>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          tone="brand"
          icon="database"
          label="Dữ liệu tăng mỗi ngày"
          value={data.growth.dbPerDay == null ? "—" : formatBytes(Math.max(0, data.growth.dbPerDay))}
          note={growthNote(data)}
        />
        <StatTile
          tone="info"
          icon="disk"
          label="Ổ đĩa tăng mỗi ngày"
          value={data.growth.diskPerDay == null ? "—" : formatBytes(Math.max(0, data.growth.diskPerDay))}
          note="Mức thường ngày, gồm database và nhật ký; không tính những lần cập nhật website"
        />
        <StatTile
          tone="caution"
          icon="calendar"
          label="Dự kiến ổ đĩa đầy sau"
          value={daysLeft == null ? "—" : daysLeft > 3650 ? "Hơn 10 năm" : `${formatNumber(Math.floor(daysLeft), 0)} ngày`}
          note={daysLeft == null ? fullNote(data) : `Khoảng ${formatCivilDate(addDays(Math.floor(daysLeft)))}, nếu tốc độ tăng giữ như hiện nay`}
          level={daysLeft != null && daysLeft < 30 ? "upgrade" : daysLeft != null && daysLeft < 90 ? "watch" : undefined}
        />
        <StatTile
          tone="violet"
          icon="cpu"
          label="Tải CPU (5 phút)"
          value={formatPercent(cpuRatio)}
          note={`${formatNumber(data.cpu.load5, 2)} trên ${data.cpu.cores} nhân; dưới 70% là bình thường`}
          level={levelOf(cpuRatio) === "ok" ? undefined : levelOf(cpuRatio)}
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <Card title="Ổ đĩa đã dùng trong 30 ngày">
          <TrendChart history={data.history} />
        </Card>

        <Card title={`Database: ${formatBytes(data.database.bytes)}`}>
          <TableBars tables={data.database.tables} total={data.database.bytes} />
          <p className="mt-5 text-[13px] leading-5 text-ink-2">
            Số liệu đo chi tiết giữ {data.rawRetentionDays} ngày, cũ hơn chỉ còn số liệu tổng hợp 15 phút, nên dung lượng
            sẽ tăng chậm lại sau mốc này. Dung lượng database là số ước tính của database.
          </p>
        </Card>
      </div>
    </div>
  );
}

const ORDER: ResourceLevel[] = ["ok", "watch", "upgrade"];
function worst(levels: ResourceLevel[]) {
  return levels.reduce((a, b) => (ORDER.indexOf(b) > ORDER.indexOf(a) ? b : a), "ok" as ResourceLevel);
}

const LEVEL_STYLE: Record<ResourceLevel, { fill: string; track: string; chip: string; text: string }> = {
  ok: { fill: "bg-brand", track: "bg-meter-track", chip: "bg-ok-soft text-ok", text: "text-ink-2" },
  watch: { fill: "bg-caution-bar", track: "bg-meter-track", chip: "bg-warning-soft text-warning", text: "text-warning" },
  upgrade: { fill: "bg-danger", track: "bg-meter-track", chip: "bg-danger-soft text-danger", text: "text-danger" },
};

function addDays(days: number) {
  return vietnamFromDate(new Date(Date.now() + days * 86_400_000)).date;
}

function growthNote(data: Resources) {
  if (data.growth.dbPerDay == null) return "Cần thêm dữ liệu vài ngày để tính";
  return `Tính trên ${data.growth.historyDays} ngày gần nhất`;
}

function fullNote(data: Resources) {
  if (!data.disk) return "Không đo được ổ đĩa";
  if (data.growth.diskPerDay == null) return "Trang ghi lại dung lượng mỗi ngày; cần ít nhất 2 ngày để dự báo";
  return "Dung lượng ổ đĩa không tăng trong thời gian gần đây";
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={`min-w-0 p-4 sm:p-6 ${CARD}`}>
      <CardTitle>{title}</CardTitle>
      <div className="mt-5">{children}</div>
    </section>
  );
}

function LevelChip({ level }: { level: ResourceLevel }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium ${LEVEL_STYLE[level].chip}`}>
      <LevelIcon level={level} className="h-3.5 w-3.5" />
      {LEVEL_LABEL[level]}
    </span>
  );
}

function Verdict({
  data,
  level,
  diskRatio,
  loading,
  onRefresh,
  error,
}: {
  data: Resources;
  level: ResourceLevel;
  diskRatio: number;
  loading: boolean;
  onRefresh: () => void;
  error: string;
}) {
  const measured = vietnamFromDate(new Date(data.measuredAt));
  const sentence = data.disk
    ? `Ổ đĩa còn trống ${formatBytes(data.disk.free)} (đã dùng ${formatPercent(diskRatio)}), RAM đã dùng ${formatPercent(data.memory.used / Math.max(1, data.memory.total))}.`
    : `RAM đã dùng ${formatPercent(data.memory.used / Math.max(1, data.memory.total))}.`;
  const advice =
    level === "upgrade"
      ? "Nên nâng cấp máy chủ (thêm ổ đĩa hoặc RAM) hoặc giảm thời gian giữ số liệu chi tiết."
      : level === "watch"
        ? "Chưa cần nâng cấp ngay, nhưng nên theo dõi thường xuyên hơn."
        : "Máy chủ còn đủ tài nguyên.";
  return (
    <section className={`flex flex-col gap-4 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-6 sm:py-5 ${CARD}`}>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[17px] font-semibold text-ink">Tình trạng máy chủ</h2>
          <LevelChip level={level} />
        </div>
        <p className="mt-2 text-sm text-ink-2">
          {sentence} {advice}
        </p>
        <p className="mt-1 text-[13px] text-ink-2">
          Đo lúc {measured.label.slice(11, 16)} ngày {measured.label.slice(0, 10)}, tự cập nhật mỗi phút.
          {error ? <span className="ml-1 text-danger">Lần cập nhật gần nhất bị lỗi: {error}</span> : null}
        </p>
      </div>
      <button type="button" className={`${BTN_WHITE} disabled:cursor-wait disabled:opacity-80`} onClick={onRefresh} disabled={loading}>
        <LineIcon d={ICON.refresh} className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
        {loading ? "Đang đo…" : "Làm mới"}
      </button>
    </section>
  );
}

function MeterRow({
  name,
  hint,
  ratio,
  level,
  used,
  total,
  free,
  tone,
}: {
  /** Màu thanh khi mức bình thường (mức cần theo dõi / nâng cấp dùng màu cảnh báo). */
  tone?: string;
  name: string;
  hint: string;
  ratio: number;
  level: ResourceLevel;
  used: number;
  total: number;
  free: number;
}) {
  const style = LEVEL_STYLE[level];
  const pct = Math.min(100, Math.max(0, ratio * 100));
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="text-[15px] font-medium text-ink">{name}</span>
          <span className="text-[13px] text-ink-2">{hint}</span>
          {level !== "ok" ? <LevelChip level={level} /> : null}
        </div>
        <div className="flex flex-wrap items-baseline gap-x-3 text-[15px] text-ink tabular-nums">
          <span>
            <span className="font-semibold">
              {formatBytes(used)} / {formatBytes(total)}
            </span>{" "}
            <span className={level === "ok" ? "text-ink-2" : `font-semibold ${style.text}`}>({formatPercent(ratio)})</span>
          </span>
          <span className="text-[13px] text-ink-2">còn {formatBytes(Math.max(0, free))}</span>
        </div>
      </div>
      <div
        role="meter"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
        aria-valuetext={`Đã dùng ${formatPercent(ratio)}`}
        className={`mt-2.5 h-3 overflow-hidden rounded-full ${style.track}`}
      >
        <div className={`h-full rounded-full ${level === "ok" && tone ? tone : style.fill}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function StatTile({
  label,
  value,
  note,
  level,
  tone,
  icon,
}: {
  label: string;
  value: string;
  note: string;
  level?: ResourceLevel;
  tone: "brand" | "info" | "caution" | "violet";
  icon: keyof typeof ICON;
}) {
  return (
    <KpiTile
      tone={tone}
      label={label}
      value={value}
      note={note}
      badge={level ? <LevelChip level={level} /> : null}
      icon={<LineIcon d={ICON[icon]} />}
    />
  );
}

const BAR_TONES = ["bg-brand", "bg-info", "bg-caution-bar", "bg-nav-admin"];

/** Các bảng lớn nhất, xếp từ lớn đến nhỏ; phần còn lại gộp thành một dòng. */
function TableBars({ tables, total }: { tables: Resources["database"]["tables"]; total: number }) {
  const TOP = 8;
  const shown = tables.slice(0, TOP);
  const rest = tables.slice(TOP);
  const rows = rest.length
    ? [...shown, { name: "_rest", label: `${rest.length} bảng khác`, bytes: rest.reduce((s, t) => s + t.bytes, 0), rows: null }]
    : shown;
  const max = Math.max(1, ...rows.map((row) => row.bytes));
  return (
    <ul className="grid gap-4">
      {rows.map((row, index) => (
        <li key={row.name}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 text-sm text-ink" title={row.name === "_rest" ? undefined : row.name}>
              {row.label}
              {row.rows != null ? (
                <span className="ml-2 text-[13px] whitespace-nowrap text-ink-2">khoảng {formatNumber(row.rows, 0)} dòng</span>
              ) : null}
            </span>
            <span className="shrink-0 text-sm font-medium text-ink tabular-nums">
              {formatBytes(row.bytes)}
              <span className="ml-1.5 text-[13px] font-normal text-ink-2">{total ? formatPercent(row.bytes / total) : ""}</span>
            </span>
          </div>
          <div className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-meter-track">
            <div
              className={`h-full rounded-full ${BAR_TONES[index] ?? "bg-slate-400"}`}
              style={{ width: `${Math.max(row.bytes > 0 ? 1 : 0, (row.bytes / max) * 100)}%` }}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Đường dung lượng ổ đĩa đã dùng theo ngày; rê chuột / chạm để xem từng ngày. */
function TrendChart({ history }: { history: ResourceDay[] }) {
  const points = useMemo(() => history.filter((day) => day.diskUsed > 0), [history]);
  const [hover, setHover] = useState<number | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry.contentRect.width))));
    observer.observe(box);
    return () => observer.disconnect();
  }, [points.length]);
  if (points.length < 2) {
    return (
      <p className="rounded-xl bg-subtle px-4 py-6 text-center text-sm text-ink-2">
        Trang ghi lại dung lượng mỗi ngày. Cần ít nhất 2 ngày số liệu để vẽ xu hướng
        {points.length === 1 ? ` (đã có ngày ${formatCivilDate(points[0].day)})` : ""}.
      </p>
    );
  }
  const W = width;
  const H = W < 480 ? 220 : 400;
  const pad = { left: 64, right: 12, top: 12, bottom: 26 };
  const values = points.map((p) => p.diskUsed);
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const span = Math.max(hi - lo, hi * 0.02, 1);
  lo = Math.max(0, lo - span * 0.2);
  hi = hi + span * 0.2;
  const x = (i: number) => pad.left + (i / (points.length - 1)) * (W - pad.left - pad.right);
  const y = (v: number) => pad.top + (1 - (v - lo) / (hi - lo)) * (H - pad.top - pad.bottom);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.diskUsed).toFixed(1)}`).join(" ");
  const last = points.length - 1;
  const area = `${path} L${x(last).toFixed(1)},${H - pad.bottom} L${pad.left},${H - pad.bottom} Z`;
  const ticks = [0, 1, 2, 3].map((step) => lo + ((hi - lo) * step) / 3);
  const active = hover == null ? null : points[hover];
  return (
    <div ref={boxRef} className="relative">
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        className="block max-w-full touch-none select-none"
        role="img"
        aria-label={`Ổ đĩa đã dùng từ ${formatCivilDate(points[0].day)} đến ${formatCivilDate(points[points.length - 1].day)}: ${formatBytes(points[0].diskUsed)} đến ${formatBytes(points[points.length - 1].diskUsed)}`}
        onPointerLeave={() => setHover(null)}
        onPointerMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const px = event.clientX - rect.left;
          const i = Math.round(((px - pad.left) / (W - pad.left - pad.right)) * (points.length - 1));
          setHover(Math.min(points.length - 1, Math.max(0, i)));
        }}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line x1={pad.left} x2={W - pad.right} y1={y(tick)} y2={y(tick)} className="stroke-line" strokeWidth={1} />
            <text x={pad.left - 8} y={y(tick) + 4} textAnchor="end" className="fill-muted text-[11px] tabular-nums">
              {formatBytes(tick)}
            </text>
          </g>
        ))}
        <text x={pad.left} y={H - 6} className="fill-muted text-[11px]">
          {formatCivilDate(points[0].day).slice(0, 5)}
        </text>
        <text x={W - pad.right} y={H - 6} textAnchor="end" className="fill-muted text-[11px]">
          {formatCivilDate(points[points.length - 1].day).slice(0, 5)}
        </text>
        <defs>
          <linearGradient id="disk-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--brand)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <path d={area} fill="url(#disk-area)" />
        <path d={path} fill="none" className="stroke-brand" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={x(last)} cy={y(points[last].diskUsed)} r={4.5} className="fill-brand stroke-surface" strokeWidth={2} />
        {active ? (
          <g>
            <line x1={x(hover!)} x2={x(hover!)} y1={pad.top} y2={H - pad.bottom} className="stroke-line-strong" strokeWidth={1} />
            <circle cx={x(hover!)} cy={y(active.diskUsed)} r={4.5} className="fill-brand stroke-surface" strokeWidth={2} />
          </g>
        ) : null}
      </svg>
      {active ? (
        <div
          className="pointer-events-none absolute top-0 rounded-control border border-line bg-surface px-3 py-2 text-[13px] shadow-pop"
          style={{ left: x(hover!), transform: `translateX(${hover! > points.length / 2 ? "calc(-100% - 10px)" : "10px"})` }}
        >
          <div className="font-semibold text-ink">{formatCivilDate(active.day)}</div>
          <div className="text-ink-2">Ổ đĩa đã dùng: {formatBytes(active.diskUsed)}</div>
          <div className="text-ink-2">Database: {formatBytes(active.dbBytes)}</div>
        </div>
      ) : null}
    </div>
  );
}

function LevelIcon({ level, className }: { level: ResourceLevel; className?: string }) {
  if (level === "ok") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M20 6 9 17l-5-5" />
      </svg>
    );
  }
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 9v4M12 17h.01" />
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
    </svg>
  );
}
