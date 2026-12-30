/**
 * Mẫu báo cáo tự thiết kế (kéo thả): danh sách khối xếp từ trên xuống, dùng cho Thư viện báo cáo (quản trị viên) và
 * trang Báo cáo của dự án (khách hàng sửa bản riêng của mình).
 *
 * Văn bản lưu dạng dữ liệu có cấu trúc (dòng → đoạn chữ / thông tin chèn), KHÔNG lưu HTML: mẫu do người này soạn được
 * hiển thị trên trình duyệt người khác nên không được phép mang mã. Mọi giá trị đều qua normalizeDesign khi đọc.
 */

export type RichAlign = "left" | "center" | "right" | "justify";

/** Một đoạn trong dòng: chữ thường (t) hoặc thông tin chèn tự động (k = mã thông tin). */
export type RichRun = {
  t?: string;
  k?: string;
  b?: boolean;
  i?: boolean;
  u?: boolean;
  s?: boolean;
  sub?: boolean;
  sup?: boolean;
  /** Cỡ chữ (pt); bỏ trống = cỡ chữ chung của mẫu. */
  size?: number;
  color?: string;
  bg?: string;
};
export type RichLine = { a?: RichAlign; runs: RichRun[] };
export type RichText = RichLine[];

export type BlockBorder = "none" | "all" | "top" | "bottom";
export type TableColumn = { key: string; label?: string; align?: "left" | "center" | "right" };
export type ColumnCell = { width: number; text: RichText; border?: BlockBorder };

type BlockBase = {
  id: string;
  /** Khoảng cách phía trên khối (px). */
  gap?: number;
};
export type DesignBlock =
  | (BlockBase & { type: "text"; text: RichText; border?: BlockBorder; bg?: string })
  | (BlockBase & { type: "columns"; cells: ColumnCell[]; bg?: string })
  | (BlockBase & { type: "kpis"; perRow: number; color?: string })
  /** `max`: số thanh mỗi cột; nhiều hơn thì thêm cột bên cạnh, không cắt bớt. */
  | (BlockBase & { type: "chart"; title: string; color?: string; max: number })
  | (BlockBase & {
      type: "table";
      source: "summary" | "detail";
      title: string;
      /** Cột tự chọn (thứ tự, tên cột); rỗng = theo trường dữ liệu đang tích ở trang Báo cáo. */
      columns: TableColumn[];
      headBg?: string;
      headColor?: string;
      size?: number;
      index?: boolean;
    })
  | (BlockBase & { type: "signatures"; items: { title: RichText; note: string }[]; height: number })
  | (BlockBase & { type: "image"; src: string; width: number; align: "left" | "center" | "right" })
  | (BlockBase & { type: "divider"; style: "solid" | "dashed" | "dotted" | "double"; thickness: number; color?: string })
  | (BlockBase & { type: "spacer"; height: number })
  | (BlockBase & { type: "pageBreak" });

export type DesignBlockType = DesignBlock["type"];
export type PaperId = "A3" | "A4" | "A5" | "Letter";

export type ReportDesign = {
  version: 1;
  paper: PaperId;
  orientation: "portrait" | "landscape";
  /** Lề giấy (mm). */
  margin: number;
  /** Cỡ chữ chung (pt). */
  fontSize: number;
  pageNumbers: boolean;
  blocks: DesignBlock[];
};

export const PAPERS: Record<PaperId, { label: string; w: number; h: number }> = {
  A3: { label: "Khổ A3", w: 297, h: 420 },
  A4: { label: "Khổ A4", w: 210, h: 297 },
  A5: { label: "Khổ A5", w: 148, h: 210 },
  Letter: { label: "Khổ Letter", w: 216, h: 279 },
};

/** Kích thước giấy (mm) theo hướng in. */
export function paperSize(design: Pick<ReportDesign, "paper" | "orientation">) {
  const { w, h } = PAPERS[design.paper];
  return design.orientation === "landscape" ? { w: h, h: w } : { w, h };
}

/** Thông tin chèn tự động vào văn bản (thay bằng số liệu thật khi xem / in). */
export const DESIGN_TOKENS: { key: string; label: string; group: string }[] = [
  { key: "company", label: "Tên đơn vị", group: "Đơn vị & dự án" },
  { key: "department", label: "Phòng ban", group: "Đơn vị & dự án" },
  { key: "project", label: "Tên dự án", group: "Đơn vị & dự án" },
  { key: "reportTitle", label: "Tiêu đề báo cáo", group: "Báo cáo" },
  { key: "formCode", label: "Mã biểu mẫu", group: "Báo cáo" },
  { key: "templateName", label: "Tên mẫu báo cáo", group: "Báo cáo" },
  { key: "period", label: "Kỳ báo cáo", group: "Báo cáo" },
  { key: "utility", label: "Loại điểm đo", group: "Báo cáo" },
  { key: "meters", label: "Danh sách điểm đo", group: "Báo cáo" },
  { key: "meterCount", label: "Số điểm đo", group: "Báo cáo" },
  { key: "exportDate", label: "Ngày xuất", group: "Thời gian" },
  { key: "exportTime", label: "Giờ xuất", group: "Thời gian" },
  { key: "day", label: "Ngày", group: "Thời gian" },
  { key: "month", label: "Tháng", group: "Thời gian" },
  { key: "year", label: "Năm", group: "Thời gian" },
  { key: "kpi1", label: "Chỉ số tổng quan 1", group: "Số liệu" },
  { key: "kpi2", label: "Chỉ số tổng quan 2", group: "Số liệu" },
  { key: "kpi3", label: "Chỉ số tổng quan 3", group: "Số liệu" },
  { key: "kpi4", label: "Chỉ số tổng quan 4", group: "Số liệu" },
  { key: "preparedBy", label: "Chức danh người lập", group: "Ký duyệt" },
  { key: "reviewedBy", label: "Chức danh kiểm soát", group: "Ký duyệt" },
  { key: "approvedBy", label: "Chức danh phê duyệt", group: "Ký duyệt" },
  { key: "footerNote", label: "Ghi chú chân trang", group: "Ký duyệt" },
];
const TOKEN_KEYS = new Set(DESIGN_TOKENS.map((item) => item.key));

export function tokenLabel(key: string) {
  return DESIGN_TOKENS.find((item) => item.key === key)?.label ?? key;
}

export const BLOCK_TYPES: { type: DesignBlockType; label: string; hint: string }[] = [
  { type: "text", label: "Văn bản", hint: "Chữ tự do, chèn thông tin" },
  { type: "columns", label: "Nhiều cột", hint: "2–4 ô cạnh nhau" },
  { type: "kpis", label: "Chỉ số tổng quan", hint: "Các ô số liệu chính" },
  { type: "chart", label: "Biểu đồ", hint: "Biểu đồ thanh theo kỳ" },
  { type: "table", label: "Bảng dữ liệu", hint: "Tổng hợp / chi tiết" },
  { type: "signatures", label: "Chữ ký", hint: "Các ô ký duyệt" },
  { type: "image", label: "Ảnh / Logo", hint: "Tải ảnh từ máy" },
  { type: "divider", label: "Đường kẻ", hint: "Kẻ ngang" },
  { type: "spacer", label: "Khoảng trống", hint: "Giãn cách" },
  { type: "pageBreak", label: "Ngắt trang", hint: "Sang trang mới khi in" },
];

export function blockId() {
  return `b-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/* ---------------- Chuẩn hoá ---------------- */

const COLOR = /^#[0-9a-f]{6}$/i;
const IMAGE = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/;
/** Ảnh đã thu nhỏ khi tải lên (~400 KB), giới hạn cứng để mẫu không phình to. */
export const MAX_IMAGE_CHARS = 700_000;
const MAX_BLOCKS = 80;

type Obj = Record<string, unknown>;
const obj = (value: unknown): Obj => (value && typeof value === "object" && !Array.isArray(value) ? (value as Obj) : {});
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
const num = (value: unknown, min: number, max: number, fallback: number) => {
  const n = typeof value === "number" ? value : Number.NaN;
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const pick = <T extends string>(value: unknown, list: readonly T[], fallback: T): T =>
  list.includes(value as T) ? (value as T) : fallback;
const color = (value: unknown) => (typeof value === "string" && COLOR.test(value) ? value.toLowerCase() : undefined);
const border = (value: unknown) => pick<BlockBorder>(value, ["none", "all", "top", "bottom"], "none");

export function normalizeRich(value: unknown): RichText {
  return arr(value)
    .slice(0, 200)
    .map((rawLine): RichLine => {
      const line = obj(rawLine);
      const align = pick<RichAlign>(line.a, ["left", "center", "right", "justify"], "left");
      const runs = arr(line.runs)
        .slice(0, 200)
        .map((rawRun): RichRun | null => {
          const run = obj(rawRun);
          const token = typeof run.k === "string" && TOKEN_KEYS.has(run.k) ? run.k : undefined;
          const text = str(run.t, 5000);
          if (!token && !text) return null;
          const size = run.size === undefined ? undefined : num(run.size, 6, 48, 0) || undefined;
          const out: RichRun = token ? { k: token } : { t: text };
          for (const flag of ["b", "i", "u", "s", "sub", "sup"] as const) if (run[flag] === true) out[flag] = true;
          if (size) out.size = size;
          const fg = color(run.color);
          const bg = color(run.bg);
          if (fg) out.color = fg;
          if (bg) out.bg = bg;
          return out;
        })
        .filter((run): run is RichRun => run !== null);
      return align === "left" ? { runs } : { a: align, runs };
    });
}

function normalizeBlock(value: unknown): DesignBlock | null {
  const raw = obj(value);
  const base: BlockBase = { id: str(raw.id, 60) || blockId(), gap: num(raw.gap, 0, 200, 0) };
  const bg = color(raw.bg);
  switch (raw.type) {
    case "text":
      return { ...base, type: "text", text: normalizeRich(raw.text), border: border(raw.border), ...(bg ? { bg } : {}) };
    case "columns": {
      const cells = arr(raw.cells)
        .slice(0, 4)
        .map((item): ColumnCell => {
          const cell = obj(item);
          return { width: num(cell.width, 5, 100, 50), text: normalizeRich(cell.text), border: border(cell.border) };
        });
      return cells.length ? { ...base, type: "columns", cells, ...(bg ? { bg } : {}) } : null;
    }
    case "kpis":
      return { ...base, type: "kpis", perRow: Math.round(num(raw.perRow, 1, 6, 4)), color: color(raw.color) };
    case "chart":
      return {
        ...base,
        type: "chart",
        title: str(raw.title, 200),
        color: color(raw.color),
        max: Math.round(num(raw.max, 1, 60, 12)),
      };
    case "table": {
      const seen = new Set<string>();
      const columns = arr(raw.columns)
        .slice(0, 60)
        .map((item): TableColumn => {
          const col = obj(item);
          const label = str(col.label, 120);
          const align = col.align === "left" || col.align === "center" || col.align === "right" ? col.align : undefined;
          return { key: str(col.key, 120), ...(label ? { label } : {}), ...(align ? { align } : {}) };
        })
        .filter((col) => col.key && !seen.has(col.key) && Boolean(seen.add(col.key)));
      return {
        ...base,
        type: "table",
        source: raw.source === "detail" ? "detail" : "summary",
        title: str(raw.title, 200),
        columns,
        headBg: color(raw.headBg),
        headColor: color(raw.headColor),
        size: num(raw.size, 6, 20, 9),
        index: raw.index === true,
      };
    }
    case "signatures": {
      const items = arr(raw.items)
        .slice(0, 5)
        .map((item) => ({ title: normalizeRich(obj(item).title), note: str(obj(item).note, 200) }));
      return items.length ? { ...base, type: "signatures", items, height: num(raw.height, 0, 200, 56) } : null;
    }
    case "image": {
      const src = str(raw.src, MAX_IMAGE_CHARS + 1);
      return {
        ...base,
        type: "image",
        src: src.length <= MAX_IMAGE_CHARS && IMAGE.test(src) ? src : "",
        width: num(raw.width, 10, 1000, 120),
        align: pick(raw.align, ["left", "center", "right"] as const, "left"),
      };
    }
    case "divider":
      return {
        ...base,
        type: "divider",
        style: pick(raw.style, ["solid", "dashed", "dotted", "double"] as const, "solid"),
        thickness: num(raw.thickness, 1, 10, 1),
        color: color(raw.color),
      };
    case "spacer":
      return { ...base, type: "spacer", height: num(raw.height, 2, 400, 16) };
    case "pageBreak":
      return { ...base, type: "pageBreak" };
    default:
      return null;
  }
}

export function normalizeDesign(value: unknown): ReportDesign | null {
  const raw = obj(value);
  if (!Array.isArray(raw.blocks)) return null;
  const ids = new Set<string>();
  const blocks = raw.blocks
    .slice(0, MAX_BLOCKS)
    .map(normalizeBlock)
    .filter((block): block is DesignBlock => block !== null)
    .map((block) => {
      const id = ids.has(block.id) ? blockId() : block.id;
      ids.add(id);
      return { ...block, id };
    });
  return {
    version: 1,
    paper: pick<PaperId>(raw.paper, ["A3", "A4", "A5", "Letter"], "A4"),
    orientation: raw.orientation === "portrait" ? "portrait" : "landscape",
    margin: num(raw.margin, 3, 40, 14),
    fontSize: num(raw.fontSize, 6, 20, 10),
    pageNumbers: raw.pageNumbers === true,
    blocks,
  };
}

/** Đọc bộ thiết kế theo loại báo cáo; loại không có / sai cấu trúc thì bỏ (dùng bố cục chuẩn). */
export function normalizeDesigns<T extends string>(value: unknown, ids: readonly T[]): Partial<Record<T, ReportDesign>> {
  const raw = obj(value);
  const out: Partial<Record<T, ReportDesign>> = {};
  for (const id of ids) {
    const design = normalizeDesign(raw[id]);
    if (design) out[id] = design;
  }
  return out;
}

/* ---------------- Tạo khối & mẫu gợi ý ---------------- */

/** Dòng chữ nhanh: "{{mã}}" trong chuỗi thành thông tin chèn. */
export function richLine(text: string, style: Omit<RichRun, "t" | "k"> = {}, a?: RichAlign): RichLine {
  const runs = text
    .split(/(\{\{\w+\}\})/)
    .filter(Boolean)
    .map((part): RichRun => {
      const match = /^\{\{(\w+)\}\}$/.exec(part);
      return match && TOKEN_KEYS.has(match[1]) ? { k: match[1], ...style } : { t: part, ...style };
    });
  return a ? { a, runs } : { runs };
}

export function createBlock(type: DesignBlockType): DesignBlock {
  const id = blockId();
  switch (type) {
    case "text":
      return { id, gap: 6, type, text: [richLine("Nhập nội dung…")], border: "none" };
    case "columns":
      return {
        id,
        gap: 6,
        type,
        cells: [
          { width: 50, text: [richLine("Cột trái")] },
          { width: 50, text: [richLine("Cột phải", {}, "right")] },
        ],
      };
    case "kpis":
      return { id, gap: 12, type, perRow: 4 };
    case "chart":
      return { id, gap: 12, type, title: "Biểu đồ trực quan theo kỳ báo cáo", max: 12 };
    case "table":
      return { id, gap: 14, type, source: "summary", title: "Bảng dữ liệu tổng hợp", columns: [], size: 9 };
    case "signatures":
      return { id, gap: 24, type, height: 56, items: defaultSignatures() };
    case "image":
      return { id, gap: 6, type, src: "", width: 120, align: "left" };
    case "divider":
      return { id, gap: 8, type, style: "solid", thickness: 1 };
    case "spacer":
      return { id, gap: 0, type, height: 16 };
    case "pageBreak":
      return { id, gap: 0, type };
  }
}

function defaultSignatures() {
  return [
    { title: [richLine("{{preparedBy}}", { b: true }, "center")], note: "(Ký, ghi rõ họ tên)" },
    { title: [richLine("{{reviewedBy}}", { b: true }, "center")], note: "(Ký, ghi rõ họ tên)" },
    { title: [richLine("{{approvedBy}}", { b: true }, "center")], note: "(Ký, đóng dấu)" },
  ];
}

const block = <T extends DesignBlockType>(type: T, patch: Partial<Extract<DesignBlock, { type: T }>>) =>
  ({ ...createBlock(type), ...patch }) as DesignBlock;

function frame(patch: Partial<ReportDesign>, blocks: DesignBlock[]): ReportDesign {
  return {
    version: 1,
    paper: "A4",
    orientation: "landscape",
    margin: 14,
    fontSize: 10,
    pageNumbers: true,
    ...patch,
    blocks,
  };
}

const GREEN = "#059669";
const GRAY = "#64748b";

const footer = () => [
  block("signatures", {}),
  block("divider", { gap: 8, style: "dashed", color: "#cbd5e1" }),
  block("columns", {
    gap: 4,
    cells: [
      { width: 70, text: [richLine("{{footerNote}}", { size: 8, color: GRAY })] },
      { width: 30, text: [richLine("{{formCode}} · {{exportDate}}", { size: 8, color: GRAY }, "right")] },
    ],
  }),
];

export const DESIGN_PRESETS: { id: string; label: string; build: () => ReportDesign }[] = [
  {
    id: "standard",
    label: "Chuẩn EMS",
    build: () =>
      frame({}, [
        block("columns", {
          gap: 0,
          cells: [
            {
              width: 60,
              text: [
                richLine("{{company}}", { b: true, size: 11, color: GREEN }),
                richLine("Cơ sở / Dự án: {{project}}", { b: true }),
                richLine("Bộ phận: {{department}}", { size: 9, color: GRAY }),
              ],
            },
            {
              width: 40,
              text: [
                richLine("Mã biểu mẫu: {{formCode}}", { size: 9 }, "right"),
                richLine("Mẫu áp dụng: {{templateName}}", { size: 9 }, "right"),
                richLine("Ngày trích xuất: {{exportDate}}", { size: 9 }, "right"),
              ],
            },
          ],
        }),
        block("divider", { gap: 6, thickness: 2, color: GREEN }),
        block("text", {
          gap: 10,
          text: [
            richLine("{{reportTitle}}", { b: true, size: 15 }, "center"),
            richLine("Kỳ dữ liệu: {{period}} · Điểm đo: {{meters}}", { size: 9, color: "#475569" }, "center"),
          ],
        }),
        block("kpis", {}),
        block("chart", {}),
        block("table", { title: "I. Bảng dữ liệu tổng hợp" }),
        block("table", { source: "detail", title: "II. Bảng dữ liệu chi tiết" }),
        ...footer(),
      ]),
  },
  {
    id: "official",
    label: "Công văn (có Quốc hiệu)",
    build: () =>
      frame({ orientation: "portrait", margin: 18, fontSize: 11 }, [
        block("columns", {
          gap: 0,
          cells: [
            {
              width: 45,
              text: [
                richLine("{{company}}", { b: true, size: 10 }, "center"),
                richLine("{{department}}", { size: 9 }, "center"),
                richLine("Số: {{formCode}}", { size: 9 }, "center"),
              ],
            },
            {
              width: 55,
              text: [
                richLine("CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM", { b: true, size: 10 }, "center"),
                richLine("Độc lập – Tự do – Hạnh phúc", { b: true, u: true, size: 10 }, "center"),
                richLine("Ngày {{day}} tháng {{month}} năm {{year}}", { i: true, size: 9 }, "center"),
              ],
            },
          ],
        }),
        block("text", {
          gap: 22,
          text: [
            richLine("{{reportTitle}}", { b: true, size: 15 }, "center"),
            richLine("Kỳ báo cáo: {{period}}", { i: true }, "center"),
          ],
        }),
        block("text", {
          gap: 14,
          text: [
            richLine("Đơn vị / Dự án: {{project}}"),
            richLine("Loại điểm đo: {{utility}} ({{meterCount}} điểm đo)"),
            richLine("Nội dung báo cáo như sau:"),
          ],
        }),
        block("table", { title: "1. Số liệu tổng hợp", index: true }),
        block("table", { source: "detail", title: "2. Số liệu chi tiết", index: true }),
        block("signatures", {}),
      ]),
  },
  {
    id: "compact",
    label: "Gọn một trang",
    build: () =>
      frame({ margin: 10, fontSize: 9, pageNumbers: false }, [
        block("text", {
          gap: 0,
          text: [
            richLine("{{reportTitle}}", { b: true, size: 14, color: GREEN }),
            richLine("{{project}} · {{period}}", { size: 9, color: GRAY }),
          ],
        }),
        block("kpis", { gap: 8 }),
        block("table", { gap: 10, title: "", size: 8 }),
        block("text", { gap: 8, text: [richLine("{{footerNote}}", { size: 7, color: GRAY })] }),
      ]),
  },
  {
    id: "visual",
    label: "Nhiều biểu đồ",
    build: () =>
      frame({ orientation: "portrait" }, [
        block("text", {
          gap: 0,
          bg: "#ecfdf5",
          border: "all",
          text: [
            richLine("{{reportTitle}}", { b: true, size: 15, color: GREEN }, "center"),
            richLine("{{company}}", { size: 9 }, "center"),
            richLine("{{project}} · {{period}}", { size: 9, color: GRAY }, "center"),
          ],
        }),
        block("kpis", { perRow: 2 }),
        block("chart", { max: 20 }),
        block("table", { title: "Số liệu chi tiết", source: "detail" }),
        ...footer(),
      ]),
  },
  { id: "blank", label: "Trang trắng", build: () => frame({ pageNumbers: false }, []) },
];

export function defaultDesign() {
  return DESIGN_PRESETS[0].build();
}
