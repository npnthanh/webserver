"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BTN_SOFT } from "@/components/ui/buttons";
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
          label="Dữ liệu tăng mỗi ngày"
          value={data.growth.dbPerDay == null ? "—" : formatBytes(Math.max(0, data.growth.dbPerDay))}
          note={growthNote(data)}
        />
        <StatTile
          label="Ổ đĩa tăng mỗi ngày"
          value={data.growth.diskPerDay == null ? "—" : formatBytes(Math.max(0, data.growth.diskPerDay))}
          note="Gồm database, nhật ký hệ thống và các tệp khác"
        />
        <StatTile
          label="Dự kiến ổ đĩa đầy sau"
          value={daysLeft == null ? "—" : daysLeft > 3650 ? "Hơn 10 năm" : `${formatNumber(Math.floor(daysLeft), 0)} ngày`}
          note={daysLeft == null ? fullNote(data) : `Khoảng ${formatCivilDate(addDays(Math.floor(daysLeft)))}, nếu tốc độ tăng giữ như hiện nay`}
          level={daysLeft != null && daysLeft < 30 ? "upgrade" : daysLeft != null && daysLeft < 90 ? "watch" : undefined}
        />
        <StatTile
          label="Tải CPU (5 phút)"
          value={formatPercent(cpuRatio)}
          note={`${formatNumber(data.cpu.load5, 2)} trên ${data.cpu.cores} nhân; dưới 70% là bình thường`}
          level={levelOf(cpuRatio) === "ok" ? undefined : levelOf(cpuRatio)}
        />
      </div>

      <Card title="Ổ đĩa đã dùng trong 30 ngày">
        <TrendChart history={data.history} />
      </Card>

      <Card title={`Database: ${formatBytes(data.database.bytes)}`}>
        <TableBars tables={data.database.tables} total={data.database.bytes} />
        <p className="mt-4 text-xs leading-5 text-muted">
          Số liệu đo chi tiết giữ {data.rawRetentionDays} ngày, cũ hơn chỉ còn số liệu tổng hợp 15 phút, nên dung lượng sẽ
          tăng chậm lại sau mốc này. Dung lượng database là số ước tính của database.
        </p>
      </Card>
    </div>
  );
}

const ORDER: ResourceLevel[] = ["ok", "watch", "upgrade"];
function worst(levels: ResourceLevel[]) {
  return levels.reduce((a, b) => (ORDER.indexOf(b) > ORDER.indexOf(a) ? b : a), "ok" as ResourceLevel);
}

const LEVEL_STYLE: Record<ResourceLevel, { fill: string; track: string; chip: string; text: string }> = {
  ok: { fill: "bg-brand", track: "bg-brand-soft", chip: "bg-brand-soft text-brand", text: "text-brand" },
  watch: { fill: "bg-warning", track: "bg-warning-soft", chip: "bg-warning-soft text-warning", text: "text-warning" },
  upgrade: { fill: "bg-danger", track: "bg-danger-soft", chip: "bg-danger-soft text-danger", text: "text-danger" },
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
    <section className="rounded-card border border-line bg-surface p-4 shadow-sm sm:p-5">
      <h2 className="mb-4 text-[15px] font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function LevelChip({ level }: { level: ResourceLevel }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${LEVEL_STYLE[level].chip}`}>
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
    <section className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-[15px] font-semibold text-ink">Tình trạng máy chủ</h2>
          <LevelChip level={level} />
        </div>
        <p className="mt-2 text-sm text-ink-2">
          {sentence} {advice}
        </p>
        <p className="mt-1 text-xs text-muted">
          Đo lúc {measured.label.slice(11, 16)} ngày {measured.label.slice(0, 10)}, tự cập nhật mỗi phút.
          {error ? <span className="ml-1 text-danger">Lần cập nhật gần nhất bị lỗi: {error}</span> : null}
        </p>
      </div>
      <button type="button" className={BTN_SOFT} onClick={onRefresh} disabled={loading}>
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
}: {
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
    <div className="grid gap-2 md:grid-cols-[minmax(10rem,14rem)_1fr_minmax(12rem,16rem)] md:items-center md:gap-5">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold text-ink">{name}</span>
          {level !== "ok" ? <LevelChip level={level} /> : null}
        </div>
        <span className="text-xs text-muted">{hint}</span>
      </div>
      <div
        role="meter"
        aria-label={name}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(pct)}
        aria-valuetext={`Đã dùng ${formatPercent(ratio)}`}
        className={`h-2.5 overflow-hidden rounded-full ${style.track}`}
      >
        <div className={`h-full rounded-full ${style.fill}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="flex items-baseline justify-between gap-3 md:justify-end">
        <span className="text-sm text-ink">
          <span className="font-semibold">{formatBytes(used)}</span>
          <span className="text-muted"> / {formatBytes(total)}</span>
        </span>
        <span className="text-xs text-muted">
          còn {formatBytes(Math.max(0, free))} · <span className={`font-semibold ${style.text}`}>{formatPercent(ratio)}</span>
        </span>
      </div>
    </div>
  );
}

function StatTile({ label, value, note, level }: { label: string; value: string; note: string; level?: ResourceLevel }) {
  return (
    <section className="rounded-card border border-line bg-surface p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-muted">{label}</h3>
        {level ? <LevelChip level={level} /> : null}
      </div>
      <p className="mt-2 text-2xl font-semibold text-ink">{value}</p>
      <p className="mt-1 text-xs leading-5 text-muted">{note}</p>
    </section>
  );
}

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
    <ul className="grid gap-3">
      {rows.map((row) => (
        <li key={row.name} className="grid gap-1.5 sm:grid-cols-[minmax(12rem,18rem)_1fr_7rem] sm:items-center sm:gap-4">
          <div className="min-w-0">
            <span className="block truncate text-sm text-ink" title={row.name === "_rest" ? undefined : row.name}>
              {row.label}
            </span>
            {row.rows != null ? (
              <span className="text-xs text-muted">khoảng {formatNumber(row.rows, 0)} dòng</span>
            ) : null}
          </div>
          <div className="h-2 rounded-full bg-subtle">
            <div className="h-full rounded-full bg-brand" style={{ width: `${Math.max(row.bytes > 0 ? 1 : 0, (row.bytes / max) * 100)}%` }} />
          </div>
          <span className="text-sm tabular-nums text-ink sm:text-right">
            {formatBytes(row.bytes)}
            <span className="ml-1 text-xs text-muted">{total ? formatPercent(row.bytes / total) : ""}</span>
          </span>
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
  const H = 180;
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
  const ticks = [lo, (lo + hi) / 2, hi];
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
        <path d={path} fill="none" className="stroke-brand" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
        {active ? (
          <g>
            <line x1={x(hover!)} x2={x(hover!)} y1={pad.top} y2={H - pad.bottom} className="stroke-line-strong" strokeWidth={1} />
            <circle cx={x(hover!)} cy={y(active.diskUsed)} r={4.5} className="fill-brand stroke-surface" strokeWidth={2} />
          </g>
        ) : null}
      </svg>
      {active ? (
        <div
          className="pointer-events-none absolute top-0 rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-md"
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
