import "server-only";
import type { RowDataPacket } from "mysql2";
import {
  GHG_REPORT_LIMITS,
  GHG_TEMPLATE_MAX_BYTES,
  formatReportNumber,
  ghgReportTotals,
  type GhgReportRow,
  type GhgTemplateInfo,
} from "@/lib/ghg-report";
import { DocxError, readZip, writeZip, type ZipEntry } from "@/lib/server-docx";
import { emsDb, queryRows } from "@/lib/server-db";

/**
 * Mẫu Word báo cáo kiểm kê khí nhà kính: quản trị viên tải lên (lưu trong database, không nằm trong mã nguồn vì
 * mẫu chứa nội dung báo cáo thật), phần mềm điền vào các chỗ chữ đỏ nền vàng. Chỗ chỉ tô vàng để người dùng sửa tay.
 */

const TEMPLATE_NAME = "ghg-word";

let schemaReady: Promise<void> | null = null;
function ensureSchema() {
  schemaReady ??= emsDb
    .query(
      `CREATE TABLE IF NOT EXISTS report_files (
         name VARCHAR(40) NOT NULL,
         file_name VARCHAR(255) NOT NULL,
         size INT UNSIGNED NOT NULL,
         uploaded_at DATETIME NOT NULL,
         uploaded_by VARCHAR(150) NOT NULL DEFAULT '',
         data MEDIUMBLOB NOT NULL,
         PRIMARY KEY (name)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    )
    .then(() => undefined)
    .catch((error) => {
      schemaReady = null;
      throw error;
    });
  return schemaReady;
}

export async function getGhgTemplateInfo(): Promise<GhgTemplateInfo> {
  await ensureSchema();
  const [row] = await queryRows<RowDataPacket>(
    "SELECT file_name, size, DATE_FORMAT(uploaded_at, '%Y-%m-%dT%H:%i:%sZ') AS uploaded_at, uploaded_by FROM report_files WHERE name = ?",
    [TEMPLATE_NAME],
  );
  if (!row) return null;
  return {
    fileName: String(row.file_name),
    size: Number(row.size),
    uploadedAt: String(row.uploaded_at),
    uploadedBy: String(row.uploaded_by ?? ""),
  };
}

export async function readGhgTemplate(): Promise<{ fileName: string; data: Buffer } | null> {
  await ensureSchema();
  const [row] = await queryRows<RowDataPacket>("SELECT file_name, data FROM report_files WHERE name = ?", [TEMPLATE_NAME]);
  return row ? { fileName: String(row.file_name), data: row.data as Buffer } : null;
}

export async function saveGhgTemplate(fileName: string, base64: string, uploadedBy: string): Promise<GhgTemplateInfo> {
  const cleanName = fileName.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 200);
  if (!/\.docx$/i.test(cleanName)) throw new DocxError("Chỉ nhận tệp Word .docx.");
  const raw = base64.replace(/^data:[^,]{0,120},/, "");
  if (raw.length > Math.ceil(GHG_TEMPLATE_MAX_BYTES / 3) * 4 + 8) throw new DocxError("Tệp mẫu vượt quá 10 MB.");
  const data = Buffer.from(raw, "base64");
  const entries = readZip(data);
  if (!entries.some((entry) => entry.name === "word/document.xml")) {
    throw new DocxError("Tệp không phải văn bản Word (.docx).");
  }
  await ensureSchema();
  await emsDb.execute(
    `INSERT INTO report_files (name, file_name, size, uploaded_at, uploaded_by, data)
     VALUES (?, ?, ?, UTC_TIMESTAMP(), ?, ?)
     ON DUPLICATE KEY UPDATE file_name = VALUES(file_name), size = VALUES(size), uploaded_at = VALUES(uploaded_at),
       uploaded_by = VALUES(uploaded_by), data = VALUES(data)`,
    [TEMPLATE_NAME, cleanName, data.length, uploadedBy.slice(0, 150), data],
  );
  return getGhgTemplateInfo();
}

export async function deleteGhgTemplate() {
  await ensureSchema();
  await emsDb.execute("DELETE FROM report_files WHERE name = ?", [TEMPLATE_NAME]);
}

/** Làm sạch dữ liệu trình duyệt gửi lên. */
export function sanitizeReportRows(value: unknown): GhgReportRow[] {
  if (!Array.isArray(value)) throw new DocxError("Thiếu danh sách nguồn phát thải.");
  if (value.length > GHG_REPORT_LIMITS.rows) throw new DocxError("Quá nhiều nguồn phát thải.");
  const num = (input: unknown) => (typeof input === "number" && Number.isFinite(input) ? input : 0);
  const optional = (input: unknown) => (typeof input === "number" && Number.isFinite(input) ? input : null);
  return value.map((item) => {
    const row = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    return {
      name: String(row.name ?? "").trim().slice(0, GHG_REPORT_LIMITS.name),
      scope: Math.max(1, Math.min(3, Math.round(num(row.scope)) || 1)),
      unit: String(row.unit ?? "").trim().slice(0, GHG_REPORT_LIMITS.unit),
      multi: row.multi === true,
      consumption: num(row.consumption),
      prevConsumption: optional(row.prevConsumption),
      tons: num(row.tons),
      prevTons: optional(row.prevTons),
    };
  });
}

export async function loadReportProject(projectId: string) {
  const [row] = await queryRows<RowDataPacket>("SELECT name, customer, address FROM projects WHERE id = ? LIMIT 1", [projectId]);
  if (!row) return null;
  const customer = String(row.customer ?? "").trim();
  return { company: customer || String(row.name ?? "").trim(), address: String(row.address ?? "").trim() };
}

/* ───────────────────────────── Điền mẫu ───────────────────────────── */

type Span = { start: number; end: number; xml: string };

/** Các phần tử `<tag …>…</tag>` ngoài cùng trong đoạn XML (đếm lồng nhau, bỏ qua thẻ tự đóng `<tag/>`). */
function findElements(xml: string, tag: string): Span[] {
  const spans: Span[] = [];
  const open = new RegExp(`<${tag}(?=[\\s>/])`, "g");
  const close = `</${tag}>`;
  let index = 0;
  while (index < xml.length) {
    open.lastIndex = index;
    const match = open.exec(xml);
    if (!match) break;
    const start = match.index;
    const headEnd = xml.indexOf(">", start);
    if (headEnd < 0) break;
    if (xml[headEnd - 1] === "/") {
      index = headEnd + 1;
      continue;
    }
    let depth = 1;
    let cursor = headEnd + 1;
    while (depth > 0) {
      open.lastIndex = cursor;
      const nextOpen = open.exec(xml);
      const nextClose = xml.indexOf(close, cursor);
      if (nextClose < 0) return spans;
      if (nextOpen && nextOpen.index < nextClose) {
        const end = xml.indexOf(">", nextOpen.index);
        if (xml[end - 1] !== "/") depth += 1;
        cursor = end + 1;
      } else {
        depth -= 1;
        cursor = nextClose + close.length;
      }
    }
    spans.push({ start, end: cursor, xml: xml.slice(start, cursor) });
    index = cursor;
  }
  return spans;
}

function decodeXml(text: string) {
  return text
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function escapeXml(text: string) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function textOf(xml: string) {
  let out = "";
  for (const match of xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)) out += decodeXml(match[1]);
  return out;
}

function runProps(run: string) {
  return /<w:rPr>[\s\S]*?<\/w:rPr>/.exec(run)?.[0] ?? "";
}

/** Chỗ phần mềm điền: chữ đỏ trên nền tô vàng. */
function isFillRun(run: string) {
  const props = runProps(run);
  return /<w:highlight w:val="yellow"\/>/.test(props) && /<w:color w:val="(?:FF0000|C00000)"\/>/i.test(props);
}

/** Bỏ nền vàng; chữ đỏ đánh dấu (FF0000) về màu chữ bình thường, màu trình bày khác (VD tiêu đề bìa) giữ nguyên. */
function cleanProps(props: string) {
  return props.replace(/<w:highlight w:val="yellow"\/>/g, "").replace(/<w:color w:val="FF0000"\/>/gi, "");
}

function withText(run: string, text: string) {
  const head = /^<w:r(?:\s[^>]*)?>/.exec(run)?.[0] ?? "<w:r>";
  return `${head}${cleanProps(runProps(run))}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

/** Thay các nhóm chỗ điền liền nhau trong một đoạn văn; `resolve` trả null = giữ nguyên. */
function fillParagraph(paragraph: string, resolve: (text: string, order: number) => string | null) {
  const runs = findElements(paragraph, "w:r");
  const groups: Span[][] = [];
  let current: Span[] = [];
  for (const run of runs) {
    if (isFillRun(run.xml)) current.push(run);
    else if (current.length) {
      groups.push(current);
      current = [];
    }
  }
  if (current.length) groups.push(current);
  if (!groups.length) return paragraph;
  const edits: Array<{ start: number; end: number; xml: string }> = [];
  groups.forEach((group, order) => {
    const value = resolve(group.map((run) => textOf(run.xml)).join(""), order);
    if (value == null) return;
    edits.push({ start: group[0].start, end: group[0].end, xml: withText(group[0].xml, value) });
    for (const run of group.slice(1)) edits.push({ start: run.start, end: run.end, xml: "" });
  });
  let out = paragraph;
  for (const edit of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, edit.start) + edit.xml + out.slice(edit.end);
  return out;
}

/** Ghi chữ vào ô bảng: chữ vào lần chạy đầu tiên của đoạn đầu, các lần chạy có chữ khác bị bỏ. */
function setCellText(cell: string, text: string) {
  const paragraphs = findElements(cell, "w:p");
  if (!paragraphs.length) return cell;
  const first = paragraphs[0];
  const runs = findElements(first.xml, "w:r").filter((run) => /<w:t[\s>]/.test(run.xml));
  let paragraph: string;
  if (runs.length) {
    paragraph = first.xml;
    for (let i = runs.length - 1; i >= 0; i -= 1) {
      const replacement = i === 0 ? withText(runs[0].xml, text) : "";
      paragraph = paragraph.slice(0, runs[i].start) + replacement + paragraph.slice(runs[i].end);
    }
  } else {
    const markProps = /<w:pPr>[\s\S]*?(<w:rPr>[\s\S]*?<\/w:rPr>)[\s\S]*?<\/w:pPr>/.exec(first.xml)?.[1] ?? "";
    const run = `<w:r>${cleanProps(markProps)}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
    paragraph = first.xml.replace(/<\/w:p>$/, `${run}</w:p>`);
  }
  paragraph = paragraph.replace(/(<w:pPr>[\s\S]*?<\/w:pPr>)/, (pPr) => cleanProps(pPr));
  return cell.slice(0, first.start) + paragraph + cell.slice(first.end);
}

/** Điền từng ô của một dòng mẫu; `values[i]` = undefined giữ nguyên ô đó. */
function fillRow(row: string, values: Array<string | undefined>) {
  const cells = findElements(row, "w:tc");
  let out = row;
  for (let i = cells.length - 1; i >= 0; i -= 1) {
    const value = values[i];
    if (value === undefined) continue;
    out = out.slice(0, cells[i].start) + setCellText(cells[i].xml, value) + out.slice(cells[i].end);
  }
  // Dòng nhân bản: bỏ mã định danh đoạn văn để không trùng nhau.
  return out.replace(/\sw14:(?:paraId|textId)="[^"]*"/g, "");
}

/** Thay khối các dòng có chỗ điền bằng các dòng mới (giữ nguyên dòng tiêu đề và dòng Tổng). */
function rebuildRows(
  table: string,
  marker: string,
  pickPrototype: (rows: Span[]) => Span,
  build: (prototype: string) => string[],
  total?: (row: string) => string,
) {
  const rows = findElements(table, "w:tr");
  const fillRows = rows.filter((row) => textOf(row.xml).includes(marker));
  if (!fillRows.length) return table;
  const prototype = pickPrototype(fillRows).xml;
  const first = fillRows[0];
  const last = fillRows[fillRows.length - 1];
  let out = table.slice(0, first.start) + build(prototype).join("") + table.slice(last.end);
  if (total) {
    const totalRow = findElements(out, "w:tr").find(
      (row) => /^\s*Tổng\s*$/.test(findElements(row.xml, "w:tc").map((cell) => textOf(cell.xml)).find((text) => text.trim()) ?? ""),
    );
    if (totalRow) out = out.slice(0, totalRow.start) + total(totalRow.xml) + out.slice(totalRow.end);
  }
  return out;
}

export type GhgReportInput = { year: number; company: string; address: string; rows: GhgReportRow[] };

function fillDocument(xml: string, input: GhgReportInput) {
  const { total, prevTotal } = ghgReportTotals(input.rows);
  const n = (value: number | null) => (value == null ? "-" : formatReportNumber(value));

  // 1. Bảng: tóm tắt kết quả và Bảng 5 (nguồn phát thải) — nhân dòng theo số nguồn.
  let out = "";
  let cursor = 0;
  for (const table of findElements(xml, "w:tbl")) {
    let next = table.xml;
    const text = textOf(next);
    if (text.includes("[Tên nguồn]")) {
      next = rebuildRows(
        next,
        "[Tên nguồn]",
        (rows) => rows[0],
        (prototype) =>
          input.rows.map((row, index) =>
            fillRow(prototype, [
              String(index + 1),
              row.name,
              row.multi ? "./." : n(row.consumption),
              row.multi && row.prevConsumption != null ? "./." : n(row.prevConsumption),
              row.multi ? "./." : row.unit,
              n(row.tons),
              n(row.prevTons),
            ]),
          ),
        (totalRow) => fillRow(totalRow, [undefined, undefined, undefined, undefined, undefined, n(total), n(prevTotal)]),
      );
    } else if (text.includes("[Điền nguồn phát thải]")) {
      next = rebuildRows(
        next,
        "[Điền nguồn phát thải]",
        // Dòng 1 của mẫu thiếu nền vàng ở ô Khí nhà kính: lấy dòng 2 làm mẫu nếu có.
        (rows) => rows[1] ?? rows[0],
        (prototype) =>
          input.rows.map((row, index) => fillRow(prototype, [String(index + 1), row.name, String(row.scope)])),
      );
    }
    out += xml.slice(cursor, table.start) + next;
    cursor = table.end;
  }
  out += xml.slice(cursor);

  // 2. Các chỗ điền còn lại trong đoạn văn (kể cả ô bảng ký tên).
  const company = input.company;
  const resolve = (raw: string, order: number): string | null => {
    const text = raw.trim();
    if (/^\[Năm\]$/i.test(text)) return String(input.year);
    if (/^\[CÔNG TY/.test(text)) return company.toLocaleUpperCase("vi");
    if (/^\(\s*\[Công ty[^\]]*\]\s*\)$/i.test(text)) return `(${company})`;
    if (/^\[Công ty/i.test(text)) return company;
    const address = /^\[Địa chỉ\](.*)$/i.exec(text);
    if (address) return `${input.address}${address[1]}`;
    if (/^\[[….\s]+\]$/.test(text)) return input.address;
    // Câu tóm tắt: số thứ nhất = năm báo cáo, số thứ hai = năm trước (làm tròn hàng đơn vị như mẫu).
    if (/^[\d.,\s]+$/.test(text)) {
      if (order === 0) return formatReportNumber(total, 0);
      return prevTotal == null ? "-" : formatReportNumber(prevTotal, 0);
    }
    return null;
  };
  let result = "";
  cursor = 0;
  for (const paragraph of findElements(out, "w:p")) {
    if (!/<w:highlight w:val="yellow"\/>/.test(paragraph.xml)) continue;
    // Số thứ tự chỗ điền dạng số tính riêng trong từng đoạn.
    let numberOrder = 0;
    const filled = fillParagraph(paragraph.xml, (text) => {
      const isNumber = /^[\d.,\s]+$/.test(text.trim());
      const value = resolve(text, isNumber ? numberOrder : 0);
      if (isNumber) numberOrder += 1;
      return value;
    });
    result += out.slice(cursor, paragraph.start) + filled;
    cursor = paragraph.end;
  }
  result += out.slice(cursor);
  return result;
}

/** Điền mẫu Word và trả về tệp .docx mới. */
export function renderGhgReport(template: Buffer, input: GhgReportInput): Buffer {
  const entries = readZip(template);
  const document = entries.find((entry) => entry.name === "word/document.xml");
  if (!document) throw new DocxError("Mẫu Word không có nội dung văn bản.");
  const filled = fillDocument(document.data.toString("utf8"), input);
  const output: ZipEntry[] = entries.map((entry) =>
    entry === document ? { name: entry.name, data: Buffer.from(filled, "utf8") } : entry,
  );
  // [Content_Types].xml đứng đầu như tệp Word gốc.
  output.sort((a, b) => (a.name === "[Content_Types].xml" ? -1 : b.name === "[Content_Types].xml" ? 1 : 0));
  return writeZip(output);
}
