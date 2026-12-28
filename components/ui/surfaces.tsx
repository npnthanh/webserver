import type { ReactNode } from "react";

/** Thẻ trắng bo góc, đổ bóng nhẹ: khung chung của mọi khối trên trang khách hàng. */
export const CARD = "rounded-card border border-line/70 bg-surface shadow-card";

/** Rãnh của thanh chọn một trong nhiều (Ngày / Tháng / Năm, 15 phút / 30 phút…). */
export const SEG_TRACK =
  "inline-flex max-w-full items-center overflow-x-auto rounded-control border border-line bg-subtle p-1 scrollbar-none";

export const segItem = (active: boolean, size: "sm" | "md" = "md") =>
  `shrink-0 rounded-[7px] text-[13px] whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none ${
    size === "sm" ? "px-2.5 py-1" : "px-3.5 py-1.5"
  } ${active ? "bg-surface font-semibold text-brand shadow-xs" : "font-medium text-ink-2 hover:text-ink"}`;

/** Viên tab (Điện năng, U / I, Tần số…). */
export const pillTab = (active: boolean) =>
  `h-8 shrink-0 rounded-full px-3.5 text-[13px] whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none ${
    active ? "bg-ok-soft font-semibold text-brand" : "bg-subtle font-medium text-ink-2 hover:text-ink"
  }`;

/** Nút phụ nền trắng cạnh nút chính. */
export const BTN_WHITE =
  "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-control border border-line bg-surface px-3.5 text-sm font-medium text-ink shadow-xs transition-colors hover:bg-subtle";

const BAR = { brand: "bg-brand", info: "bg-info", caution: "bg-caution-bar", violet: "bg-nav-admin" };

/** Tiêu đề trong thẻ, có vạch màu bên trái như bản vẽ. */
export function CardTitle({
  children,
  sub,
  tone = "brand",
  as: Tag = "h2",
}: {
  children: ReactNode;
  sub?: ReactNode;
  tone?: keyof typeof BAR;
  as?: "h2" | "h3";
}) {
  return (
    <div className="flex min-w-0 gap-3">
      <span aria-hidden className={`mt-0.5 h-5 w-1 shrink-0 rounded-full ${BAR[tone]}`} />
      <div className="min-w-0">
        <Tag className="text-[17px] leading-6 font-semibold text-ink">{children}</Tag>
        {sub ? <div className="mt-0.5 text-[13px] text-ink-2">{sub}</div> : null}
      </div>
    </div>
  );
}

/** Màu theo loại năng lượng: nút đang chọn và vệt màu góc thẻ. */
export const KIND_TONE = {
  bolt: { chip: "bg-caution-soft text-caution", glow: "from-caution-soft/40" },
  heat: { chip: "bg-bad-soft text-bad", glow: "from-bad-soft/40" },
  air: { chip: "bg-nav-admin-soft text-nav-admin", glow: "from-nav-admin-soft" },
  water: { chip: "bg-info-soft text-info", glow: "from-info-soft" },
  steam: { chip: "bg-ok-soft text-ok", glow: "from-ok-soft" },
};

/** Nhãn trên ô nhập. */
export const FIELD_LABEL = "mb-1.5 block text-sm font-medium text-ink";

/** Đầu bảng nền xanh nhạt. */
export const TABLE_HEAD = "bg-table-head text-xs font-semibold tracking-wide text-table-head-ink uppercase";

/** Nút xoá nền trắng chữ đỏ. */
export const BTN_DANGER =
  "inline-flex h-10 shrink-0 items-center justify-center gap-2 rounded-control border border-line bg-surface px-3.5 text-sm font-medium text-bad shadow-xs transition-colors hover:border-bad/40 hover:bg-bad-soft disabled:cursor-not-allowed disabled:opacity-50";

/** Nút "+ Thêm …" viền nét đứt, rộng hết khối. */
export const BTN_DASHED =
  "flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong py-3 text-sm font-medium text-brand transition-colors hover:border-brand hover:bg-brand-soft/50";

/** Nút biểu tượng Sửa / Xoá / phụ trong dòng bảng. */
const ICON_BTN =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-control transition-colors disabled:cursor-not-allowed disabled:opacity-40";
export const ICON_EDIT = `${ICON_BTN} bg-info-soft text-info hover:bg-info/20`;
export const ICON_DELETE = `${ICON_BTN} bg-bad-soft text-bad hover:bg-bad/20`;
export const ICON_EXTRA = `${ICON_BTN} bg-ok-soft text-ok hover:bg-brand/15`;

/** Mục chọn dạng thẻ (danh sách mẫu, vai trò…). */
export const pickItem = (active: boolean) =>
  `block w-full rounded-xl border px-4 py-3 text-left text-sm transition-colors ${
    active ? "border-brand bg-ok-soft font-semibold text-ink" : "border-line font-medium text-ink hover:border-brand/40 hover:bg-subtle"
  }`;

const PILL = {
  ok: "bg-ok-soft text-ok",
  bad: "bg-bad-soft text-bad",
  caution: "bg-caution-soft text-caution",
  info: "bg-info-soft text-info",
  violet: "bg-nav-admin-soft text-nav-admin",
  muted: "bg-subtle text-ink-2",
};
export type PillTone = keyof typeof PILL;

/** Viên trạng thái có chấm màu. */
export function StatusPill({ tone, dot = true, children }: { tone: PillTone; dot?: boolean; children: ReactNode }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap ${PILL[tone]}`}>
      {dot ? <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-current" /> : null}
      {children}
    </span>
  );
}

/** Vàng cam và đỏ chói hơn các màu khác ở cùng độ đậm nên nền chỉ nhuộm nhẹ. */
const KPI_WARM = "[--kpi-from:8%] [--kpi-to:22%] [--kpi-edge:30%]";

/** Màu thẻ số liệu tổng quan, dùng chung mọi trang: đi cùng `kpi-tile` (nền), `kpi-chip` (ô biểu tượng), KPI_BAR (vạch). */
export const KPI_HUE = {
  brand: "[--kpi:var(--brand)] [--kpi-tint:var(--ok-bar)]",
  ok: "[--kpi:var(--ok-bar)]",
  info: "[--kpi:var(--info)] [--kpi-tint:#3b82f6]",
  caution: `[--kpi:var(--kpi-caution)] [--kpi-tint:var(--kpi-caution-tint)] ${KPI_WARM}`,
  violet: "[--kpi:var(--nav-admin)] [--kpi-tint:#8b5cf6]",
  bad: `[--kpi:var(--kpi-bad)] [--kpi-tint:var(--kpi-bad-tint)] ${KPI_WARM}`,
};
export const KPI_BAR = "w-1.5 shrink-0 rounded-full bg-(--kpi)";
/** Con số chính của thẻ số liệu. */
export const KPI_NUMBER = "font-bold tracking-[-0.02em] text-ink tabular-nums";

/** Thẻ số liệu: vạch màu cạnh nhãn, biểu tượng trong ô màu nhạt, số lớn. */
export function KpiTile({
  tone,
  label,
  value,
  note,
  badge,
  icon,
}: {
  tone: keyof typeof KPI_HUE;
  label: string;
  value: ReactNode;
  note?: ReactNode;
  badge?: ReactNode;
  icon: ReactNode;
}) {
  return (
    <section className={`min-w-0 kpi-tile ${KPI_HUE[tone]} p-4 sm:p-5 ${CARD}`}>
      <div className="flex items-start justify-between gap-3">
        <h3 className="flex min-w-0 items-start gap-2.5 text-[15px] leading-5 font-semibold text-ink">
          <span aria-hidden className={`h-5 ${KPI_BAR}`} />
          {label}
        </h3>
        <span aria-hidden className={"kpi-chip flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"}>
          {icon}
        </span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className={`text-[38px] leading-[44px] ${KPI_NUMBER}`}>{value}</p>
        {badge}
      </div>
      {note ? <p className="mt-1.5 text-[13px] leading-5 text-ink-2">{note}</p> : null}
    </section>
  );
}

/** Biểu tượng nét mảnh 24×24 dùng trong thẻ và nút. */
export function LineIcon({ d, className = "h-5 w-5" }: { d: string; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export const ICON = {
  router: "M4 14h16a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1ZM7 17h.01M11 17h.01M16 14v-4M13.2 7.6a4 4 0 0 1 5.6 0M10.8 5a7.4 7.4 0 0 1 10.4 0",
  signal: "M5 12.5a10 10 0 0 1 14 0M8.2 15.8a5.4 5.4 0 0 1 7.6 0M2 9a14.5 14.5 0 0 1 20 0M12 19.5h.01",
  signalOff: "m3 3 18 18M8.2 15.8a5.4 5.4 0 0 1 6.2-1M5 12.5a10 10 0 0 1 4.6-2.6M14.5 9.9a10 10 0 0 1 4.5 2.6M2 9a14.6 14.6 0 0 1 4.6-2.9M10.6 5a14.5 14.5 0 0 1 11.4 4M12 19.5h.01",
  refresh: "M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6",
  copy: "M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1ZM4 15V4a1 1 0 0 1 1-1h11",
  trash: "M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6",
  save: "M5 3h11l5 5v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM7 3v5h8V3M7 21v-7h10v7",
  database: "M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3ZM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  disk: "M3 13h18v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5ZM3 13l3-8a1.5 1.5 0 0 1 1.4-1h9.2A1.5 1.5 0 0 1 18 5l3 8M7 16.5h.01M11 16.5h.01",
  calendar: "M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM16 3v4M8 3v4M3 10h18",
  cpu: "M7 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM9.5 9.5h5v5h-5ZM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3",
  upload: "M12 16V4M7 9l5-5 5 5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3",
};
