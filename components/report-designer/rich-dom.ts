import { tokenLabel, type RichAlign, type RichLine, type RichRun, type RichText } from "@/lib/report-design";

/**
 * Chuyển đổi văn bản có cấu trúc ⇄ DOM của ô soạn thảo. Chỉ dựng bằng createElement / textContent (không innerHTML),
 * và khi đọc lại chỉ lấy chữ + các định dạng cho phép, mọi thẻ / thuộc tính khác bị bỏ.
 */

type Style = Omit<RichRun, "t" | "k">;

export const TOKEN_MIME = "application/x-ems-report-token";

export function createTokenChip(key: string): HTMLElement {
  const chip = document.createElement("span");
  chip.dataset.token = key;
  chip.contentEditable = "false";
  chip.className = "rd-token";
  chip.textContent = tokenLabel(key);
  const remove = document.createElement("span");
  remove.dataset.tokenRemove = "1";
  remove.className = "rd-token-x";
  remove.textContent = "×";
  chip.appendChild(remove);
  return chip;
}

function applyStyle(el: HTMLElement, run: Style) {
  if (run.b) el.style.fontWeight = "700";
  if (run.i) el.style.fontStyle = "italic";
  const line = [run.u ? "underline" : "", run.s ? "line-through" : ""].filter(Boolean).join(" ");
  if (line) el.style.textDecoration = line;
  if (run.size) el.style.fontSize = `${run.size}pt`;
  if (run.color) el.style.color = run.color;
  if (run.bg) el.style.backgroundColor = run.bg;
}

function isStyled(run: Style) {
  return Boolean(run.b || run.i || run.u || run.s || run.size || run.color || run.bg);
}

export function writeRich(root: HTMLElement, text: RichText) {
  root.replaceChildren(
    ...(text.length ? text : [{ runs: [] } as RichLine]).map((line) => {
      const div = document.createElement("div");
      if (line.a && line.a !== "left") div.style.textAlign = line.a;
      for (const run of line.runs) {
        let node: Node = run.k ? createTokenChip(run.k) : document.createTextNode(run.t ?? "");
        if (run.sub || run.sup) {
          const wrap = document.createElement(run.sub ? "sub" : "sup");
          wrap.appendChild(node);
          node = wrap;
        }
        if (isStyled(run)) {
          const span = document.createElement("span");
          applyStyle(span, run);
          span.appendChild(node);
          node = span;
        }
        div.appendChild(node);
      }
      if (!line.runs.length) div.appendChild(document.createElement("br"));
      return div;
    }),
  );
}

/**
 * execCommand bỏ qua phần tử không sửa được (thông tin chèn): tự áp định dạng lên các thông tin nằm trong vùng chọn.
 * `on` = trạng thái sau khi bấm của lệnh bật / tắt.
 */
export function formatChip(chip: HTMLElement, command: string, argument: string | undefined, on: boolean) {
  const lines = new Set((chip.style.textDecorationLine || "").split(" ").filter((item) => item && item !== "none"));
  const toggleLine = (name: string) => {
    if (on) lines.add(name);
    else lines.delete(name);
    chip.style.textDecorationLine = [...lines].join(" ") || "none";
  };
  if (command === "bold") chip.style.fontWeight = on ? "700" : "400";
  else if (command === "italic") chip.style.fontStyle = on ? "italic" : "normal";
  else if (command === "underline") toggleLine("underline");
  else if (command === "strikeThrough") toggleLine("line-through");
  else if (command === "subscript") chip.style.verticalAlign = on ? "sub" : "baseline";
  else if (command === "superscript") chip.style.verticalAlign = on ? "super" : "baseline";
  else if (command === "foreColor" && argument) chip.style.color = argument;
  else if (command === "hiliteColor" && argument) chip.style.backgroundColor = argument;
  else if (command === "fontSize" && argument) chip.style.fontSize = `${argument}pt`;
  else if (command === "removeFormat") {
    chip.removeAttribute("style");
    chip.dataset.reset = "1";
  }
}

/** Định dạng hiện có của thông tin chèn (để bật / tắt khi vùng chọn chỉ gồm thông tin). */
export function chipHas(chip: HTMLElement, command: string) {
  const style = getComputedStyle(chip);
  if (command === "bold") return Number(style.fontWeight) >= 600;
  if (command === "italic") return style.fontStyle === "italic";
  if (command === "underline") return chip.style.textDecorationLine.includes("underline");
  if (command === "strikeThrough") return chip.style.textDecorationLine.includes("line-through");
  if (command === "subscript") return style.verticalAlign === "sub";
  if (command === "superscript") return style.verticalAlign === "super";
  return false;
}

function toHex(value: string): string | undefined {
  const text = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(text)) return text;
  if (/^#[0-9a-f]{3}$/.test(text)) return `#${[...text.slice(1)].map((ch) => ch + ch).join("")}`;
  const match = /^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,/\s]+([\d.]+))?\s*\)$/.exec(text);
  if (!match || match[4] === "0") return undefined;
  return `#${match.slice(1, 4).map((part) => Math.min(255, Number(part)).toString(16).padStart(2, "0")).join("")}`;
}

const BLOCK_TAGS = new Set(["DIV", "P", "LI", "UL", "OL", "H1", "H2", "H3", "H4", "BLOCKQUOTE"]);

function mergeStyle(base: Style, el: HTMLElement): Style {
  const next: Style = { ...base };
  const set = (key: "b" | "i" | "u" | "s" | "sub" | "sup", on: boolean) => {
    if (on) next[key] = true;
    else delete next[key];
  };
  const tag = el.tagName;
  if (tag === "B" || tag === "STRONG") set("b", true);
  if (tag === "I" || tag === "EM") set("i", true);
  if (tag === "U") set("u", true);
  if (tag === "S" || tag === "STRIKE" || tag === "DEL") set("s", true);
  if (tag === "SUB") {
    set("sub", true);
    set("sup", false);
  }
  if (tag === "SUP") {
    set("sup", true);
    set("sub", false);
  }
  if (tag === "FONT") {
    const fontColor = toHex(el.getAttribute("color") ?? "");
    if (fontColor) next.color = fontColor;
  }
  const { fontWeight, fontStyle, fontSize, color, backgroundColor, verticalAlign } = el.style;
  if (fontWeight) set("b", fontWeight === "bold" || fontWeight === "bolder" || Number(fontWeight) >= 600);
  if (fontStyle) set("i", fontStyle === "italic");
  const decoration = `${el.style.textDecorationLine} ${el.style.textDecoration}`;
  if (el.dataset.token && decoration.includes("none")) {
    set("u", false);
    set("s", false);
  }
  if (decoration.includes("underline")) set("u", true);
  if (decoration.includes("line-through")) set("s", true);
  if (verticalAlign === "sub") set("sub", true);
  if (verticalAlign === "super") set("sup", true);
  if (verticalAlign === "baseline") {
    set("sub", false);
    set("sup", false);
  }
  const size = /^([\d.]+)(pt|px)$/.exec(fontSize);
  if (size) next.size = Math.round((size[2] === "px" ? Number(size[1]) * 0.75 : Number(size[1])) * 2) / 2;
  const fg = color ? toHex(color) : undefined;
  if (fg) next.color = fg;
  if (backgroundColor) {
    const bg = toHex(backgroundColor);
    if (bg) next.bg = bg;
    else delete next.bg;
  }
  return next;
}

export function readRich(root: HTMLElement): RichText {
  const lines: RichText = [];
  let current: RichLine | null = null;

  const open = (align: RichAlign): RichLine => {
    if (!current) current = align === "left" ? { runs: [] } : { a: align, runs: [] };
    return current;
  };
  const close = () => {
    if (current) lines.push(current);
    current = null;
  };

  const walk = (node: Node, style: Style, align: RichAlign) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? "").replace(/[​\r\n]/g, "").replace(/ /g, " ");
      if (!text) return;
      const line = open(align);
      const last = line.runs.at(-1);
      // Gộp đoạn liền kề cùng định dạng để dữ liệu gọn.
      if (last && !last.k && JSON.stringify({ ...last, t: "" }) === JSON.stringify({ t: "", ...style })) last.t += text;
      else line.runs.push({ t: text, ...style });
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.dataset.token) {
      // "Bỏ định dạng" trên thông tin chèn: không kế thừa định dạng của đoạn bao ngoài.
      open(align).runs.push({ k: node.dataset.token, ...mergeStyle(node.dataset.reset ? {} : style, node) });
      return;
    }
    if (node.tagName === "BR") {
      open(align);
      close();
      return;
    }
    if (BLOCK_TAGS.has(node.tagName)) {
      if (current && (current as RichLine).runs.length) close();
      current = null;
      const raw = node.style.textAlign || node.getAttribute("align") || "";
      const own: RichAlign =
        raw === "center" || raw === "right" || raw === "justify" ? raw : raw === "left" || raw === "start" ? "left" : align;
      const before = lines.length;
      const inner = mergeStyle(style, node);
      for (const child of node.childNodes) walk(child, inner, own);
      if (current) close();
      else if (lines.length === before) lines.push(own === "left" ? { runs: [] } : { a: own, runs: [] });
      return;
    }
    const inner = mergeStyle(style, node);
    for (const child of node.childNodes) walk(child, inner, align);
  };

  for (const child of root.childNodes) walk(child, {}, "left");
  close();
  return lines;
}
