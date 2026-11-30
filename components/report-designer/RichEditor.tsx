"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { chipHas, createTokenChip, formatChip, readRich, TOKEN_MIME, writeRich } from "@/components/report-designer/rich-dom";
import { DESIGN_TOKENS, type RichText } from "@/lib/report-design";

const plain = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();

/** Chèn thông tin tại vị trí con trỏ của ô soạn thảo. */
function insertChip(range: Range, key: string) {
  const chip = createTokenChip(key);
  range.deleteContents();
  range.insertNode(chip);
  const after = document.createRange();
  after.setStartAfter(chip);
  after.collapse(true);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(after);
}

function caretRangeAt(x: number, y: number): Range | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const position = doc.caretPositionFromPoint?.(x, y);
  if (position) {
    const range = document.createRange();
    range.setStart(position.offsetNode, position.offset);
    range.collapse(true);
    return range;
  }
  return doc.caretRangeFromPoint?.(x, y) ?? null;
}

type Menu = { x: number; y: number; query: string; active: number };

/** Ô soạn thảo chữ của một khối: định dạng bằng thanh công cụ, gõ "/" hoặc kéo thả để chèn thông tin. */
export function RichEditor({
  value,
  onChange,
  onFocus,
  fontSize,
  label,
}: {
  value: RichText;
  onChange: (next: RichText) => void;
  onFocus?: () => void;
  fontSize: number;
  label: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  /** Giá trị do chính ô này phát ra: không dựng lại DOM (giữ con trỏ). */
  const emitted = useRef<string | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);

  useEffect(() => {
    const json = JSON.stringify(value);
    if (ref.current && json !== emitted.current) {
      writeRich(ref.current, value);
      emitted.current = json;
    }
  }, [value]);

  function emit() {
    if (!ref.current) return;
    const next = readRich(ref.current);
    emitted.current = JSON.stringify(next);
    onChange(next);
  }

  /** Đoạn "/từ khoá" ngay trước con trỏ. */
  function slashContext() {
    const selection = window.getSelection();
    if (!selection?.isCollapsed || !selection.anchorNode || !ref.current?.contains(selection.anchorNode)) return null;
    const node = selection.anchorNode;
    if (node.nodeType !== Node.TEXT_NODE) return null;
    const match = /\/([^/\n]{0,24})$/.exec((node.textContent ?? "").slice(0, selection.anchorOffset));
    return match ? { node, start: selection.anchorOffset - match[0].length, end: selection.anchorOffset, query: match[1] } : null;
  }

  const options = (query: string) =>
    DESIGN_TOKENS.filter((item) => plain(item.label).includes(plain(query.trim()))).slice(0, 8);

  function updateMenu(force: boolean) {
    const context = slashContext();
    if (!context || (!force && !menu) || !options(context.query).length) {
      setMenu(null);
      return;
    }
    const range = document.createRange();
    range.setStart(context.node, context.start);
    range.setEnd(context.node, context.end);
    const rect = range.getBoundingClientRect();
    setMenu({
      x: Math.min(rect.left, window.innerWidth - 240),
      y: Math.min(rect.bottom + 4, window.innerHeight - 290),
      query: context.query,
      active: 0,
    });
  }

  function choose(key: string) {
    const context = slashContext();
    setMenu(null);
    if (!context) return;
    const range = document.createRange();
    range.setStart(context.node, context.start);
    range.setEnd(context.node, context.end);
    insertChip(range, key);
    emit();
  }

  const items = menu ? options(menu.query) : [];

  return (
    <>
      <div
        ref={ref}
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        contentEditable
        suppressContentEditableWarning
        spellCheck={false}
        data-rich-editor="1"
        className="rd-rich min-h-[1.6em] rounded px-1 outline-none focus:bg-emerald-50/40 focus:ring-1 focus:ring-emerald-400"
        style={{ fontSize: `${fontSize}pt` }}
        onFocus={() => {
          document.execCommand("defaultParagraphSeparator", false, "div");
          onFocus?.();
        }}
        onInput={(event) => {
          emit();
          updateMenu((event.nativeEvent as InputEvent).data === "/");
        }}
        onBlur={() => setMenu(null)}
        onKeyDown={(event) => {
          if (!menu || !items.length) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            setMenu({ ...menu, active: (menu.active + step + items.length) % items.length });
          } else if (event.key === "Enter" || event.key === "Tab") {
            event.preventDefault();
            choose(items[menu.active].key);
          } else if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setMenu(null);
          }
        }}
        onClick={(event) => {
          const target = event.target as HTMLElement;
          if (!target.dataset.tokenRemove) return;
          target.closest("[data-token]")?.remove();
          emit();
        }}
        onPaste={(event) => {
          // Chỉ dán chữ thuần: không mang theo mã / định dạng lạ từ nguồn ngoài.
          event.preventDefault();
          document.execCommand("insertText", false, event.clipboardData.getData("text/plain"));
        }}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(TOKEN_MIME)) return;
          event.preventDefault();
          event.stopPropagation();
          event.dataTransfer.dropEffect = "copy";
        }}
        onDrop={(event) => {
          const key = event.dataTransfer.getData(TOKEN_MIME);
          event.preventDefault();
          if (!key || !ref.current) return;
          event.stopPropagation();
          let range = caretRangeAt(event.clientX, event.clientY);
          if (!range || !ref.current.contains(range.startContainer)) {
            range = document.createRange();
            range.selectNodeContents(ref.current.lastElementChild ?? ref.current);
            range.collapse(false);
          }
          // Thả trúng một thông tin khác: chèn ngay sau nó, không lồng vào trong.
          const host = range.startContainer.parentElement?.closest("[data-token]");
          if (host) {
            range.setStartAfter(host);
            range.collapse(true);
          }
          insertChip(range, key);
          emit();
        }}
      />
      {menu && items.length
        ? createPortal(
            <div
              className="fixed z-[9600] w-[230px] overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-xl"
              style={{ left: menu.x, top: menu.y }}
              role="listbox"
            >
              {items.map((item, index) => (
                <button
                  key={item.key}
                  type="button"
                  role="option"
                  aria-selected={index === menu.active}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    choose(item.key);
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs ${
                    index === menu.active ? "bg-emerald-50 text-emerald-800" : "text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span className="font-medium">{item.label}</span>
                  <span className="text-[10px] text-slate-400">{item.group}</span>
                </button>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

/** Chèn thông tin vào ô soạn thảo đang có con trỏ (nút trong bảng "Thông tin"). Trả về false nếu chưa đặt con trỏ. */
export function insertTokenAtCaret(key: string): boolean {
  const selection = window.getSelection();
  if (!selection?.rangeCount) return false;
  const range = selection.getRangeAt(0);
  const element = range.startContainer instanceof HTMLElement ? range.startContainer : range.startContainer.parentElement;
  const editor = element?.closest<HTMLElement>("[data-rich-editor]");
  if (!editor) return false;
  insertChip(range, key);
  editor.dispatchEvent(new InputEvent("input", { bubbles: true }));
  return true;
}

/** Chạy lệnh định dạng trên vùng chữ đang chọn. */
export function runFormat(command: string, argument?: string) {
  const selection = window.getSelection();
  const node = selection?.anchorNode ?? null;
  const element = node instanceof HTMLElement ? node : node?.parentElement;
  const editor = element?.closest<HTMLElement>("[data-rich-editor]");
  if (!editor || !selection?.rangeCount) return false;
  const range = selection.getRangeAt(0);
  const chips = [...editor.querySelectorAll<HTMLElement>("[data-token]")].filter((chip) => range.intersectsNode(chip));
  const chipText = chips.reduce((sum, chip) => sum + (chip.textContent?.length ?? 0), 0);
  const onlyChips = chips.length > 0 && range.toString().trim().length <= chipText;
  const wasOn = onlyChips ? chipHas(chips[0], command) : false;
  if (command === "fontSize" && argument) {
    // execCommand chỉ nhận cỡ 1–7: đánh dấu bằng cỡ 7 rồi đổi thành cỡ pt thật.
    document.execCommand("styleWithCSS", false, "false");
    document.execCommand("fontSize", false, "7");
    for (const font of editor.querySelectorAll<HTMLElement>('font[size="7"]')) {
      const span = document.createElement("span");
      span.style.fontSize = `${argument}pt`;
      for (const inner of font.querySelectorAll<HTMLElement>("[style]")) inner.style.fontSize = "";
      span.append(...font.childNodes);
      font.replaceWith(span);
    }
  } else {
    document.execCommand("styleWithCSS", false, command === "subscript" || command === "superscript" ? "false" : "true");
    document.execCommand(command, false, argument);
  }
  const on = onlyChips ? !wasOn : document.queryCommandState(command);
  for (const chip of chips) if (chip.isConnected) formatChip(chip, command, argument, on);
  editor.dispatchEvent(new InputEvent("input", { bubbles: true }));
  return true;
}
