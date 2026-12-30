import { formatAppNumber, keepNumbers } from "@/lib/number-format";
import {
  paperSize,
  type BlockBorder,
  type DesignBlock,
  type ReportDesign,
  type RichRun,
  type RichText,
  type TableColumn,
} from "@/lib/report-design";

/**
 * Dựng mẫu báo cáo thiết kế thành trang HTML. Dùng chung cho xem trước (thiết kế + trang Báo cáo), in thử và xuất PDF
 * nên "thấy sao in vậy". Mọi chữ đều được escape; màu / ảnh đã kiểm tra ở normalizeDesign.
 */

type Cell = { display: string };
/** Một thanh của biểu đồ; `value` null = kỳ con chưa có số liệu (ghi "—", không phải 0). */
export type ReportChartBar = { label: string; value: number | null; unit: string };
export type ReportRenderField = { key: string; label: string; align?: "left" | "right" };
export type ReportRenderData = {
  title: string;
  tokens: Record<string, string>;
  kpis: { label: string; value: string }[];
  chartBars: ReportChartBar[];
  summaryRows: Record<string, Cell>[];
  detailRows: Record<string, Cell>[];
  /** Trường đang tích ở trang Báo cáo (bảng không tự chọn cột). */
  visibleFields: ReportRenderField[];
  /** Trường được phép xem: cột tự chọn trong mẫu nằm ngoài danh sách này bị ẩn. */
  allowedFields: ReportRenderField[];
  /** Tắt bớt phần theo lựa chọn ở trang Báo cáo. */
  hide?: { chart?: boolean; summary?: boolean; detail?: boolean };
};

const ACCENT = "#059669";

export function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);
}

function runHtml(run: RichRun, tokens: Record<string, string>) {
  const text = run.k ? (tokens[run.k] ?? "") : (run.t ?? "");
  if (!text) return "";
  const style = [
    run.b ? "font-weight:700" : "",
    run.i ? "font-style:italic" : "",
    run.u || run.s ? `text-decoration:${[run.u ? "underline" : "", run.s ? "line-through" : ""].join(" ").trim()}` : "",
    run.size ? `font-size:${run.size}pt` : "",
    run.color ? `color:${run.color}` : "",
    run.bg ? `background:${run.bg}` : "",
  ]
    .filter(Boolean)
    .join(";");
  const inner = escapeHtml(text);
  const body = run.sub ? `<sub>${inner}</sub>` : run.sup ? `<sup>${inner}</sup>` : inner;
  return style ? `<span style="${style}">${body}</span>` : body;
}

function richHtml(text: RichText, tokens: Record<string, string>) {
  return text
    .map((line) => {
      const inner = line.runs.map((run) => runHtml(run, tokens)).join("");
      return `<div class="l"${line.a && line.a !== "left" ? ` style="text-align:${line.a}"` : ""}>${inner || "&nbsp;"}</div>`;
    })
    .join("");
}

function borderCss(border: BlockBorder | undefined) {
  const line = "1px solid #94a3b8";
  if (border === "all") return `border:${line};padding:6px 10px;`;
  if (border === "top") return `border-top:${line};padding-top:6px;`;
  if (border === "bottom") return `border-bottom:${line};padding-bottom:6px;`;
  return "";
}

/** Cột thực tế của một bảng: cột tự chọn (chỉ trường được phép xem) hoặc theo trường đang tích. */
export function resolveTableColumns(
  columns: TableColumn[],
  data: Pick<ReportRenderData, "visibleFields" | "allowedFields">,
): { key: string; label: string; align: "left" | "center" | "right" }[] {
  const byTick = () =>
    data.visibleFields.map((field) => ({ key: field.key, label: field.label, align: field.align ?? ("left" as const) }));
  if (!columns.length) return byTick();
  const picked = columns.flatMap((col) => {
    const field = data.allowedFields.find((item) => item.key === col.key);
    return field
      ? [{ key: col.key, label: col.label || field.label, align: col.align ?? field.align ?? ("left" as const) }]
      : [];
  });
  // Mẫu thiết kế theo loại điểm đo khác, không cột nào dùng được: quay về các trường đang tích.
  return picked.length ? picked : byTick();
}

/**
 * Bố trí biểu đồ thanh, dùng chung cho khung xem trước, bản in và mẫu tự thiết kế. Thanh nào cũng được vẽ: nhiều hơn
 * `perColumn` thanh thì xếp thành các cột cạnh nhau (tối đa 3), chỗ hẹp thì trình duyệt tự giảm số cột.
 */
export function chartLayout(bars: ReportChartBar[], perColumn = 12) {
  const max = Math.max(0, ...bars.map((bar) => bar.value ?? 0)) || 1;
  const rows = bars.map(({ label, value, unit }) => ({
    label,
    pct: value !== null && value > 0 ? Math.max(1, Math.round((value / max) * 100)) : 0,
    text: value === null ? "—" : `${formatAppNumber(value, { maxDecimals: 4 })} ${unit}`,
  }));
  // Tính theo `ch` (bề ngang một chữ số); chữ hoa rộng hơn chữ số nên nhãn có chữ cộng thêm 20%.
  const wide = (text: string) => Math.ceil(text.length * (/\p{L}/u.test(text) ? 1.2 : 1));
  const label = Math.min(28, Math.max(0, ...rows.map((row) => wide(row.label))));
  const value = Math.max(0, ...rows.map((row) => row.text.length));
  const count = Math.min(3, Math.max(1, Math.ceil(bars.length / perColumn)));
  return {
    rows,
    labelWidth: `min(${label}ch, 35%)`,
    valueWidth: `${value}ch`,
    columns: `${count} calc(${label + value}ch + 114px)`,
  };
}

/** Các thanh của biểu đồ trong bản in. */
export function chartBarsHtml(bars: ReportChartBar[], perColumn?: number, color = ACCENT) {
  const { rows, labelWidth, valueWidth, columns } = chartLayout(bars, perColumn);
  const items = rows
    .map(
      (row) =>
        `<div style="display:flex;align-items:center;gap:10px;padding:2px 0;break-inside:avoid"><div style="flex:none;width:${labelWidth};overflow-wrap:anywhere">${escapeHtml(row.label)}</div><div style="flex:1;height:1.15em;background:#f1f5f9;border-radius:3px;overflow:hidden"><div style="width:${row.pct}%;height:100%;background:${color};border-radius:3px"></div></div><div style="flex:none;width:${valueWidth};text-align:right;white-space:nowrap;font-weight:600;font-variant-numeric:tabular-nums">${escapeHtml(row.text)}</div></div>`,
    )
    .join("");
  return `<div style="columns:${columns};column-gap:28px">${items}</div>`;
}

function blockHtml(block: DesignBlock, data: ReportRenderData): string {
  switch (block.type) {
    case "text":
      return `<div style="${borderCss(block.border)}${block.bg ? `background:${block.bg};` : ""}">${richHtml(block.text, data.tokens)}</div>`;
    case "columns": {
      const total = block.cells.reduce((sum, cell) => sum + cell.width, 0) || 1;
      const cells = block.cells
        .map(
          (cell) =>
            `<td style="width:${((cell.width / total) * 100).toFixed(2)}%"><div style="${borderCss(cell.border)}">${richHtml(cell.text, data.tokens)}</div></td>`,
        )
        .join("");
      return `<table class="cols"${block.bg ? ` style="background:${block.bg}"` : ""}><tr>${cells}</tr></table>`;
    }
    case "kpis": {
      if (!data.kpis.length) return "";
      const cells = data.kpis
        .map(
          (kpi) =>
            `<div class="kpi" style="width:calc((100% - ${(block.perRow - 1) * 8}px) / ${block.perRow})"><div class="kl">${escapeHtml(kpi.label)}</div><div class="kv" style="color:${block.color ?? ACCENT}">${escapeHtml(keepNumbers(kpi.value))}</div></div>`,
        )
        .join("");
      return `<div class="kpis">${cells}</div>`;
    }
    case "chart": {
      if (data.hide?.chart || !data.chartBars.length) return "";
      return `<div class="chart">${block.title ? `<div class="h">${escapeHtml(block.title)}</div>` : ""}<div class="bars">${chartBarsHtml(data.chartBars, block.max, block.color)}</div></div>`;
    }
    case "table": {
      if (data.hide?.[block.source]) return "";
      const heading = block.title ? `<div class="h">${escapeHtml(block.title)}</div>` : "";
      const rows = block.source === "detail" ? data.detailRows : data.summaryRows;
      const columns = resolveTableColumns(block.columns, data);
      if (!columns.length) return `${heading}<div class="empty">Không có cột dữ liệu nào được phép xem.</div>`;
      if (!rows.length) return `${heading}<div class="empty">Không có bản ghi dữ liệu trong kỳ đã chọn.</div>`;
      const headStyle = `background:${block.headBg ?? "#f1f5f9"};color:${block.headColor ?? "#1e293b"}`;
      const head = `${block.index ? `<th style="${headStyle};text-align:center;width:28px">STT</th>` : ""}${columns
        .map((col) => `<th style="${headStyle};text-align:${col.align}">${escapeHtml(col.label)}</th>`)
        .join("")}`;
      const body = rows
        .map(
          (row, index) =>
            `<tr>${block.index ? `<td style="text-align:center">${index + 1}</td>` : ""}${columns
              .map((col) => `<td style="text-align:${col.align}">${escapeHtml(keepNumbers(row[col.key]?.display ?? "—"))}</td>`)
              .join("")}</tr>`,
        )
        .join("");
      return `${heading}<table class="data" style="font-size:${block.size ?? 9}pt"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
    }
    case "signatures": {
      const cells = block.items
        .map(
          (item) =>
            `<td style="width:${(100 / block.items.length).toFixed(2)}%">${richHtml(item.title, data.tokens)}<div class="sn">${escapeHtml(item.note)}</div><div style="height:${block.height}px"></div></td>`,
        )
        .join("");
      return `<table class="cols sign"><tr>${cells}</tr></table>`;
    }
    case "image":
      return block.src
        ? `<div style="text-align:${block.align}"><img src="${block.src}" alt="" style="width:${block.width}px;max-width:100%"></div>`
        : "";
    case "divider":
      return `<div style="border-top:${block.style === "double" ? Math.max(3, block.thickness) : block.thickness}px ${block.style} ${block.color ?? "#94a3b8"}"></div>`;
    case "spacer":
      return `<div style="height:${block.height}px"></div>`;
    case "pageBreak":
      return `<div class="pb"></div>`;
  }
}

/** Trang HTML hoàn chỉnh. `screen`: hiện như tờ giấy (xem trước); mặc định: để in. */
export function renderReportHtml(design: ReportDesign, data: ReportRenderData, options?: { screen?: boolean }) {
  const { w, h } = paperSize(design);
  const body = design.blocks
    .map((block) => {
      const inner = blockHtml(block, data);
      return inner ? `<section style="margin-top:${block.gap ?? 0}px">${inner}</section>` : "";
    })
    .join("");
  const number = design.pageNumbers
    ? `@bottom-right{content:"Trang " counter(page) " / " counter(pages);font:8pt Arial,sans-serif;color:#64748b}`
    : "";
  const sheet = options?.screen
    ? `html{background:#fff}body{width:${w}mm;min-height:${h}mm;padding:${design.margin}mm;box-sizing:border-box}.pb{border-top:1px dashed #f59e0b;text-align:center;color:#b45309;font-size:8pt}.pb::after{content:"— ngắt trang —"}`
    : `.pb{break-after:page}`;
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${escapeHtml(data.title)}</title><style>
@page{size:${w}mm ${h}mm;margin:${design.margin}mm;${number}}
*{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;font:${design.fontSize}pt/1.4 Inter,"Segoe UI",Arial,sans-serif;color:#0f172a}
section:first-child{margin-top:0!important}
.l{white-space:pre-wrap;overflow-wrap:anywhere}
table{border-collapse:collapse;width:100%}
.cols{table-layout:fixed}.cols td{vertical-align:top;padding:0 4px}
.kpis{display:flex;flex-wrap:wrap;gap:8px;break-inside:avoid}.kpi{box-sizing:border-box;border:1px solid #cbd5e1;border-radius:6px;padding:7px 10px;background:#f8fafc}
.kl{font-size:.8em;color:#64748b;text-transform:uppercase;font-weight:600}.kv{font-size:1.25em;font-weight:700;margin-top:2px}
.h{font-weight:700;text-transform:uppercase;margin-bottom:6px;font-size:.95em;break-after:avoid}
.chart{border:1px solid #e2e8f0;border-radius:6px;padding:10px;break-inside:avoid}.bars{font-size:.85em}
.data th,.data td{border:1px solid #cbd5e1;padding:4px 7px;overflow-wrap:break-word}.data tr{break-inside:avoid}
.empty{color:#64748b;border:1px dashed #cbd5e1;padding:10px;text-align:center}
.sign{break-inside:avoid;text-align:center}.sn{font-size:.85em;color:#64748b}
${sheet}
</style></head><body>${body}</body></html>`;
}

/** In / lưu PDF qua hộp thoại in của trình duyệt (khung ẩn: không bị chặn cửa sổ bật lên). */
export function printReportHtml(html: string) {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:1200px;height:800px;border:0";
  frame.srcdoc = html;
  frame.onload = () => {
    const win = frame.contentWindow;
    if (!win) return frame.remove();
    win.addEventListener("afterprint", () => window.setTimeout(() => frame.remove(), 0));
    // Tiêu đề trang quyết định tên file PDF gợi ý.
    const title = document.title;
    document.title = frame.contentDocument?.title || title;
    win.focus();
    win.print();
    document.title = title;
  };
  document.body.appendChild(frame);
}
