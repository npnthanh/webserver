"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { BlockSettings } from "@/components/report-designer/BlockSettings";
import { insertTokenAtCaret, RichEditor, runFormat } from "@/components/report-designer/RichEditor";
import { TOKEN_MIME } from "@/components/report-designer/rich-dom";
import { ReportPaper } from "@/components/report-designer/ReportPaper";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import type { ReportFieldDef } from "@/lib/report-config";
import {
  BLOCK_TYPES,
  DESIGN_PRESETS,
  DESIGN_TOKENS,
  PAPERS,
  blockId,
  createBlock,
  defaultDesign,
  type DesignBlock,
  type DesignBlockType,
  type PaperId,
  type ReportDesign,
  type RichText,
} from "@/lib/report-design";
import { printReportHtml, renderReportHtml, type ReportRenderData } from "@/lib/report-render";
import { toast } from "@/lib/toast";

const BLOCK_MIME = "application/x-ems-report-block";
const MOVE_MIME = "application/x-ems-report-move";
const HISTORY_LIMIT = 100;
/** Gộp các lần gõ phím liên tiếp thành một bước hoàn tác. */
const COALESCE_MS = 700;
const timestamp = () => Date.now();

export type DesignerReport<Id extends string> = {
  id: Id;
  name: string;
  fields: ReportFieldDef[];
  /** Dữ liệu xem trước (mẫu minh hoạ hoặc số liệu thật của dự án). */
  data: ReportRenderData;
};

type Designs<Id extends string> = Partial<Record<Id, ReportDesign>>;
type Snapshot<Id extends string> = { designs: Designs<Id>; report: Id };

/**
 * Trình thiết kế mẫu báo cáo toàn màn hình: kéo thả khối, soạn chữ, chèn thông tin, xem trước đúng như bản in.
 * Dùng ở Thư viện báo cáo (quản trị viên) và trang Báo cáo của dự án (khách hàng, lưu riêng cho dự án).
 */
export function ReportDesigner<Id extends string>({
  title,
  name,
  onNameChange,
  reports,
  initialReport,
  designs: initialDesigns,
  previewNote,
  onSave,
  onClose,
}: {
  title: string;
  name?: string;
  onNameChange?: (name: string) => void;
  reports: DesignerReport<Id>[];
  initialReport: Id;
  designs: Designs<Id>;
  previewNote: string;
  /** Trả về true khi lưu thành công. */
  onSave: (designs: Designs<Id>) => Promise<boolean>;
  onClose: () => void;
}) {
  const [designs, setDesigns] = useState<Designs<Id>>(initialDesigns);
  const [reportId, setReportId] = useState<Id>(
    reports.some((item) => item.id === initialReport) ? initialReport : reports[0].id,
  );
  const [selected, setSelected] = useState<string | null>(null);
  const [tab, setTab] = useState<"blocks" | "tokens">("blocks");
  const [pane, setPane] = useState<"design" | "preview">("design");
  const [zoom, setZoom] = useState(60);
  const [saving, setSaving] = useState(false);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; text: string; ok: string; run: () => void } | null>(null);
  const [nameDirty, setNameDirty] = useState(false);
  const [baseline, setBaseline] = useState(() => JSON.stringify(initialDesigns));
  const [past, setPast] = useState<Snapshot<Id>[]>([]);
  const [future, setFuture] = useState<Snapshot<Id>[]>([]);
  const lastEdit = useRef<{ key: string; at: number }>({ key: "", at: 0 });
  /** Vùng chữ chọn gần nhất trong ô soạn thảo: khôi phục khi bấm nút / ô chọn của thanh công cụ làm mất con trỏ. */
  const savedRange = useRef<Range | null>(null);

  const report = reports.find((item) => item.id === reportId) ?? reports[0];
  // Loại chưa có bản thiết kế riêng: bắt đầu từ bố cục chuẩn (chỉ ghi vào mẫu khi có chỉnh sửa).
  const [fallback] = useState(() => defaultDesign());
  const design = designs[reportId] ?? fallback;
  const custom = Boolean(designs[reportId]);
  const dirty = nameDirty || JSON.stringify(designs) !== baseline;
  const html = useMemo(() => renderReportHtml(design, report.data, { screen: true }), [design, report.data]);

  useEffect(() => {
    const onSelection = () => {
      const selection = window.getSelection();
      if (!selection?.rangeCount) return;
      const range = selection.getRangeAt(0);
      const element = range.startContainer instanceof HTMLElement ? range.startContainer : range.startContainer.parentElement;
      if (element?.closest("[data-rich-editor]")) savedRange.current = range.cloneRange();
    };
    document.addEventListener("selectionchange", onSelection);
    return () => document.removeEventListener("selectionchange", onSelection);
  }, []);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  /** Ghi một thay đổi vào lịch sử; `key` giống nhau trong thời gian ngắn thì gộp. */
  function commit(next: Designs<Id>, key = "") {
    const now = timestamp();
    const merge = key !== "" && lastEdit.current.key === key && now - lastEdit.current.at < COALESCE_MS;
    lastEdit.current = { key, at: now };
    if (!merge) setPast((list) => [...list.slice(-HISTORY_LIMIT + 1), { designs, report: reportId }]);
    setFuture([]);
    setDesigns(next);
  }
  const patchDesign = (patch: Partial<ReportDesign>, key = "") =>
    commit({ ...designs, [reportId]: { ...design, ...patch } }, key);
  const setBlocks = (blocks: DesignBlock[], key = "") => patchDesign({ blocks }, key);
  const patchBlock = (next: DesignBlock, key = `block:${next.id}`) =>
    setBlocks(
      design.blocks.map((item) => (item.id === next.id ? next : item)),
      key,
    );

  const undo = useCallback(() => {
    const previous = past.at(-1);
    if (!previous) return;
    setPast(past.slice(0, -1));
    setFuture((list) => [...list, { designs, report: reportId }]);
    setDesigns(previous.designs);
    setReportId(previous.report);
    lastEdit.current = { key: "", at: 0 };
  }, [past, designs, reportId]);
  const redo = useCallback(() => {
    const next = future.at(-1);
    if (!next) return;
    setFuture(future.slice(0, -1));
    setPast((list) => [...list, { designs, report: reportId }]);
    setDesigns(next.designs);
    setReportId(next.report);
    lastEdit.current = { key: "", at: 0 };
  }, [future, designs, reportId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target as HTMLElement;
      // Ô nhập thường (tên cột, số…) giữ hoàn tác riêng của trình duyệt.
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        event.preventDefault();
        undo();
      } else if (key === "y" || (key === "z" && event.shiftKey)) {
        event.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);

  function insertBlock(type: DesignBlockType, index: number) {
    const next = createBlock(type);
    const blocks = [...design.blocks];
    blocks.splice(index, 0, next);
    setBlocks(blocks);
    setSelected(next.id);
  }
  function addBlock(type: DesignBlockType) {
    const at = design.blocks.findIndex((item) => item.id === selected);
    insertBlock(type, at === -1 ? design.blocks.length : at + 1);
  }
  function moveBlock(id: string, to: number) {
    const from = design.blocks.findIndex((item) => item.id === id);
    if (from === -1) return;
    const target = from < to ? to - 1 : to;
    if (target === from || target < 0 || target >= design.blocks.length) return;
    const blocks = [...design.blocks];
    blocks.splice(target, 0, ...blocks.splice(from, 1));
    setBlocks(blocks);
  }
  function duplicateBlock(index: number) {
    const copy = { ...structuredClone(design.blocks[index]), id: blockId() } as DesignBlock;
    setBlocks([...design.blocks.slice(0, index + 1), copy, ...design.blocks.slice(index + 1)]);
    setSelected(copy.id);
  }

  function restoreRange() {
    const range = savedRange.current;
    if (!range || !range.startContainer.isConnected) return;
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  }
  function format(command: string, argument?: string) {
    restoreRange();
    if (!runFormat(command, argument)) toast.info("Bấm vào một ô chữ trước khi định dạng");
  }
  function insertToken(key: string) {
    restoreRange();
    if (!insertTokenAtCaret(key)) toast.info("Bấm vào ô chữ cần chèn, hoặc kéo thông tin thả vào ô");
  }

  function dropAllowed(event: React.DragEvent) {
    return event.dataTransfer.types.includes(BLOCK_MIME) || event.dataTransfer.types.includes(MOVE_MIME);
  }
  function dropAt(event: React.DragEvent, index: number) {
    const type = event.dataTransfer.getData(BLOCK_MIME) as DesignBlockType;
    const moved = event.dataTransfer.getData(MOVE_MIME);
    setDropIndex(null);
    if (!type && !moved) return;
    event.preventDefault();
    event.stopPropagation();
    if (type && BLOCK_TYPES.some((item) => item.type === type)) insertBlock(type, index);
    else if (moved) moveBlock(moved, index);
  }

  async function save() {
    setSaving(true);
    try {
      if (await onSave(designs)) {
        setBaseline(JSON.stringify(designs));
        setNameDirty(false);
      }
    } finally {
      setSaving(false);
    }
  }

  function close() {
    if (!dirty) return onClose();
    setConfirm({
      title: "Đóng khi chưa lưu?",
      text: "Mẫu còn thay đổi chưa lưu. Đóng bây giờ sẽ mất các thay đổi này.",
      ok: "Đóng, không lưu",
      run: onClose,
    });
  }

  const tool =
    "flex h-8 min-w-8 items-center justify-center rounded-md px-1.5 text-sm text-slate-700 hover:bg-slate-100 disabled:opacity-30";
  const select =
    "h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs font-medium text-slate-700 outline-none focus:border-emerald-500";

  return createPortal(
    <div className="fixed inset-0 z-[9000] flex flex-col bg-slate-100 text-slate-800" role="dialog" aria-modal="true" aria-label={title}>
      {/* Thanh trên cùng */}
      <header className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white px-3 py-2.5 sm:px-4">
        <h2 className="mr-1 text-base font-bold text-slate-900">{title}</h2>
        {onNameChange ? (
          <input
            value={name ?? ""}
            onChange={(event) => {
              setNameDirty(true);
              onNameChange(event.target.value);
            }}
            placeholder="Tên mẫu báo cáo"
            aria-label="Tên mẫu báo cáo"
            maxLength={150}
            className="h-9 w-56 rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-emerald-500"
          />
        ) : name ? (
          <span className="text-sm text-slate-500">{name}</span>
        ) : null}
        <select
          value={reportId}
          aria-label="Loại báo cáo"
          onChange={(event) => {
            setReportId(event.target.value as Id);
            setSelected(null);
          }}
          className={select}
        >
          {reports.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
              {designs[item.id] ? " ●" : ""}
            </option>
          ))}
        </select>
        <select
          value=""
          aria-label="Chọn mẫu gợi ý"
          onChange={(event) => {
            const preset = DESIGN_PRESETS.find((item) => item.id === event.target.value);
            if (!preset) return;
            setConfirm({
              title: `Áp mẫu "${preset.label}"?`,
              text: `Bố cục hiện tại của "${report.name}" được thay bằng mẫu gợi ý. Có thể hoàn tác bằng Ctrl+Z.`,
              ok: "Áp mẫu",
              run: () => {
                commit({ ...designs, [reportId]: preset.build() });
                setSelected(null);
              },
            });
          }}
          className={select}
        >
          <option value="">Chọn mẫu gợi ý</option>
          {DESIGN_PRESETS.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </select>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {reports.length > 1 ? (
            <button
              type="button"
              onClick={() =>
                setConfirm({
                  title: "Dùng bố cục này cho mọi loại báo cáo?",
                  text: "Bố cục của các loại báo cáo khác bị thay bằng bố cục đang xem. Cột tự chọn của bảng được bỏ vì mỗi loại có trường khác nhau.",
                  ok: "Áp cho tất cả",
                  run: () => {
                    const next: Designs<Id> = { ...designs, [reportId]: design };
                    for (const item of reports) {
                      if (item.id === reportId) continue;
                      const copy = structuredClone(design);
                      for (const block of copy.blocks) if (block.type === "table") block.columns = [];
                      next[item.id] = copy;
                    }
                    commit(next);
                  },
                })
              }
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Áp cho mọi báo cáo
            </button>
          ) : null}
          <button
            type="button"
            disabled={!custom}
            onClick={() =>
              setConfirm({
                title: "Đặt lại bố cục chuẩn?",
                text: `Bỏ bản thiết kế của "${report.name}", quay về bố cục chuẩn. Có thể hoàn tác bằng Ctrl+Z.`,
                ok: "Đặt lại",
                run: () => {
                  const next = { ...designs };
                  delete next[reportId];
                  commit(next);
                  setSelected(null);
                },
              })
            }
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40"
          >
            ↺ Đặt lại
          </button>
          <button
            type="button"
            onClick={() => printReportHtml(renderReportHtml(design, report.data))}
            className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-600 hover:bg-slate-50"
          >
            In thử
          </button>
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving || !dirty}
            className="h-9 rounded-lg bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            {saving ? "Đang lưu..." : "Lưu mẫu"}
          </button>
          <button type="button" onClick={close} aria-label="Đóng" className="flex h-9 w-9 items-center justify-center rounded-lg text-xl text-slate-500 hover:bg-slate-100">
            ×
          </button>
        </div>
      </header>

      <div className="flex gap-1 border-b border-slate-200 bg-white px-3 py-1.5 lg:hidden">
        {(["design", "preview"] as const).map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setPane(item)}
            className={`h-8 flex-1 rounded-md text-xs font-semibold ${pane === item ? "bg-emerald-600 text-white" : "bg-slate-100 text-slate-600"}`}
          >
            {item === "design" ? "Thiết kế" : "Xem trước"}
          </button>
        ))}
      </div>

      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {/* Khung thiết kế */}
        <section className={`${pane === "design" ? "flex" : "hidden"} min-h-0 flex-col border-r border-slate-200 bg-white lg:flex`}>
          <div className="flex flex-wrap items-center gap-0.5 border-b border-slate-200 px-2 py-1" onMouseDown={(event) => {
            // Giữ vùng chữ đang chọn khi bấm nút (ô chọn / ô nhập vẫn nhận con trỏ bình thường).
            if ((event.target as HTMLElement).closest("button")) event.preventDefault();
          }}>
            <button type="button" className={tool} onClick={undo} disabled={!past.length} title="Hoàn tác (Ctrl+Z)">↶</button>
            <button type="button" className={tool} onClick={redo} disabled={!future.length} title="Làm lại (Ctrl+Y)">↷</button>
            <Sep />
            <select
              value=""
              aria-label="Cỡ chữ"
              title="Cỡ chữ vùng đang chọn"
              onChange={(event) => format("fontSize", event.target.value)}
              className="h-8 rounded-md border border-slate-200 bg-white px-1 text-xs outline-none"
            >
              <option value="">Cỡ chữ</option>
              {[7, 8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 24, 28, 36].map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
            <button type="button" className={`${tool} font-bold`} onClick={() => format("bold")} title="Đậm">B</button>
            <button type="button" className={`${tool} italic`} onClick={() => format("italic")} title="Nghiêng">I</button>
            <button type="button" className={`${tool} underline`} onClick={() => format("underline")} title="Gạch chân">U</button>
            <button type="button" className={`${tool} line-through`} onClick={() => format("strikeThrough")} title="Gạch ngang">S</button>
            <button type="button" className={tool} onClick={() => format("subscript")} title="Chỉ số dưới">X₁</button>
            <button type="button" className={tool} onClick={() => format("superscript")} title="Chỉ số trên">X¹</button>
            <Sep />
            <ToolColor label="A" title="Màu chữ" value="#0f172a" onPick={(value) => format("foreColor", value)} />
            <ToolColor label="▇" title="Màu nền chữ" value="#fef08a" onPick={(value) => format("hiliteColor", value)} />
            <button type="button" className={tool} onClick={() => format("removeFormat")} title="Bỏ định dạng">⌫</button>
            <Sep />
            <button type="button" className={tool} onClick={() => format("justifyLeft")} title="Canh trái">⇤</button>
            <button type="button" className={tool} onClick={() => format("justifyCenter")} title="Canh giữa">↔</button>
            <button type="button" className={tool} onClick={() => format("justifyRight")} title="Canh phải">⇥</button>
            <button type="button" className={tool} onClick={() => format("justifyFull")} title="Canh đều">☰</button>
            <span className="ml-auto pr-1 text-[11px] text-slate-500">
              Gõ <b>/</b> để chèn thông tin
            </span>
          </div>

          <div className="flex min-h-0 flex-1">
            {/* Bảng khối / thông tin */}
            <aside className="flex w-[132px] shrink-0 flex-col border-r border-slate-200 bg-slate-50 sm:w-[176px]">
              <div className="grid grid-cols-2 border-b border-slate-200 text-xs font-semibold">
                {(["blocks", "tokens"] as const).map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setTab(item)}
                    className={`py-2 ${tab === item ? "bg-white text-emerald-700" : "text-slate-500"}`}
                  >
                    {item === "blocks" ? "Khối" : "Thông tin"}
                  </button>
                ))}
              </div>
              <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2">
                {tab === "blocks"
                  ? BLOCK_TYPES.map((item) => (
                      <button
                        key={item.type}
                        type="button"
                        draggable
                        onDragStart={(event) => {
                          event.dataTransfer.setData(BLOCK_MIME, item.type);
                          event.dataTransfer.effectAllowed = "copy";
                        }}
                        onDragEnd={() => setDropIndex(null)}
                        onClick={() => addBlock(item.type)}
                        title="Kéo vào trang, hoặc bấm để thêm"
                        className="block w-full cursor-grab rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-left hover:border-emerald-400"
                      >
                        <span className="block text-xs font-semibold text-slate-700">{item.label}</span>
                        <span className="block text-[10px] text-slate-400">{item.hint}</span>
                      </button>
                    ))
                  : DESIGN_TOKENS.map((item, index) => (
                      <div key={item.key}>
                        {DESIGN_TOKENS[index - 1]?.group !== item.group ? (
                          <p className="px-1 pt-1 pb-0.5 text-[10px] font-bold tracking-wide text-slate-400 uppercase">{item.group}</p>
                        ) : null}
                        <button
                          type="button"
                          draggable
                          onMouseDown={() => undefined}
                          onDragStart={(event) => {
                            event.dataTransfer.setData(TOKEN_MIME, item.key);
                            event.dataTransfer.effectAllowed = "copy";
                          }}
                          onClick={() => insertToken(item.key)}
                          title="Kéo vào ô chữ, hoặc bấm để chèn tại con trỏ"
                          className="block w-full cursor-grab rounded-md bg-sky-50 px-2 py-1.5 text-left text-xs font-medium text-sky-800 hover:bg-sky-100"
                        >
                          {item.label}
                        </button>
                      </div>
                    ))}
              </div>
            </aside>

            {/* Trang thiết kế */}
            <div
              className="min-h-0 flex-1 overflow-y-auto bg-slate-100 p-3"
              onClick={(event) => {
                if (event.target === event.currentTarget) setSelected(null);
              }}
              onDragOver={(event) => {
                if (!dropAllowed(event)) return;
                event.preventDefault();
                if (event.target === event.currentTarget) setDropIndex(design.blocks.length);
              }}
              onDrop={(event) => dropAt(event, dropIndex ?? design.blocks.length)}
            >
              <div className="mb-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                <span>
                  {custom ? "Bản thiết kế riêng" : "Đang dùng bố cục chuẩn — sửa bất kỳ chỗ nào để tạo bản riêng"}
                </span>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
                {design.blocks.length === 0 ? (
                  <p className="rounded-lg border-2 border-dashed border-slate-200 py-14 text-center text-sm text-slate-400">
                    Kéo khối từ bên trái thả vào đây
                  </p>
                ) : null}
                {design.blocks.map((block, index) => (
                  <div key={block.id}>
                    <DropLine active={dropIndex === index} />
                    <BlockFrame
                      block={block}
                      selected={selected === block.id}
                      first={index === 0}
                      last={index === design.blocks.length - 1}
                      onSelect={() => setSelected(block.id)}
                      onUp={() => moveBlock(block.id, index - 1)}
                      onDown={() => moveBlock(block.id, index + 2)}
                      onDuplicate={() => duplicateBlock(index)}
                      onRemove={() => {
                        setBlocks(design.blocks.filter((item) => item.id !== block.id));
                        setSelected(null);
                      }}
                      onDragOver={(event) => {
                        if (!dropAllowed(event)) return;
                        event.preventDefault();
                        event.stopPropagation();
                        const rect = event.currentTarget.getBoundingClientRect();
                        setDropIndex(event.clientY < rect.top + rect.height / 2 ? index : index + 1);
                      }}
                      onDrop={(event) => dropAt(event, dropIndex ?? index)}
                      onDragEnd={() => setDropIndex(null)}
                    >
                      <BlockBody block={block} fontSize={design.fontSize} onChange={patchBlock} />
                      {selected === block.id ? (
                        <BlockSettings
                          key={`${reportId}:${block.id}`}
                          block={block}
                          fields={report.fields}
                          onChange={(next) => patchBlock(next)}
                        />
                      ) : null}
                    </BlockFrame>
                  </div>
                ))}
                <DropLine active={design.blocks.length > 0 && dropIndex === design.blocks.length} />
              </div>
            </div>
          </div>
        </section>

        {/* Xem trước */}
        <section className={`${pane === "preview" ? "flex" : "hidden"} min-h-0 flex-col bg-sky-50/70 lg:flex`}>
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-white/70 px-3 py-1.5 text-xs">
            <span className="font-semibold text-slate-800">Xem trước mẫu in</span>
            <span className="hidden text-[11px] text-slate-400 xl:inline">{previewNote}</span>
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <select
                value={design.paper}
                aria-label="Khổ giấy"
                onChange={(event) => patchDesign({ paper: event.target.value as PaperId })}
                className={`${select} h-8`}
              >
                {(Object.keys(PAPERS) as PaperId[]).map((id) => (
                  <option key={id} value={id}>
                    {PAPERS[id].label}
                  </option>
                ))}
              </select>
              <div className="inline-flex overflow-hidden rounded-lg border border-slate-200">
                {(["portrait", "landscape"] as const).map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => patchDesign({ orientation: item })}
                    className={`h-8 px-2.5 text-xs font-medium ${design.orientation === item ? "bg-emerald-600 text-white" : "bg-white text-slate-600"}`}
                  >
                    {item === "portrait" ? "Khổ dọc" : "Khổ ngang"}
                  </button>
                ))}
              </div>
              <label className="inline-flex items-center gap-1 text-slate-500">
                Lề
                <input
                  type="number"
                  min={3}
                  max={40}
                  value={design.margin}
                  onChange={(event) => patchDesign({ margin: Math.min(40, Math.max(3, Number(event.target.value) || 3)) }, "margin")}
                  className="h-8 w-14 rounded-md border border-slate-200 bg-white px-1.5 outline-none"
                />
                mm
              </label>
              <label className="inline-flex items-center gap-1 text-slate-500">
                Chữ
                <input
                  type="number"
                  min={6}
                  max={20}
                  value={design.fontSize}
                  onChange={(event) => patchDesign({ fontSize: Math.min(20, Math.max(6, Number(event.target.value) || 6)) }, "font")}
                  className="h-8 w-14 rounded-md border border-slate-200 bg-white px-1.5 outline-none"
                />
                pt
              </label>
              <label className="inline-flex items-center gap-1 text-slate-500">
                <input
                  type="checkbox"
                  checked={design.pageNumbers}
                  onChange={(event) => patchDesign({ pageNumbers: event.target.checked })}
                  className="h-3.5 w-3.5 accent-emerald-600"
                />
                Số trang
              </label>
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-auto p-4">
            <ReportPaper html={html} design={design} zoom={zoom} />
          </div>
          <div className="flex items-center justify-end gap-1 border-t border-slate-200 bg-white/70 px-3 py-1.5 text-xs">
            <button type="button" className={tool} onClick={() => setZoom((value) => Math.max(20, value - 10))} aria-label="Thu nhỏ">−</button>
            <span className="w-12 text-center font-medium">{zoom}%</span>
            <button type="button" className={tool} onClick={() => setZoom((value) => Math.min(200, value + 10))} aria-label="Phóng to">+</button>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.title}
        description={confirm?.text}
        confirmText={confirm?.ok}
        onConfirm={() => {
          const run = confirm?.run;
          setConfirm(null);
          run?.();
        }}
        onCancel={() => setConfirm(null)}
      />
    </div>,
    document.body,
  );
}

function Sep() {
  return <span className="mx-1 h-5 w-px bg-slate-200" />;
}

function DropLine({ active }: { active: boolean }) {
  return <div className={`rounded transition-all ${active ? "my-1 h-1 bg-emerald-500" : "h-1"}`} />;
}

const SWATCHES = ["#0f172a", "#64748b", "#dc2626", "#ea580c", "#ca8a04", "#059669", "#0284c7", "#4f46e5", "#be185d", "#fef08a", "#dcfce7", "#e0f2fe"];

function ToolColor({ label, title, value, onPick }: { label: string; title: string; value: string; onPick: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const [last, setLast] = useState(value);
  return (
    <span className="relative">
      <button
        type="button"
        title={title}
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className="flex h-8 min-w-8 items-center justify-center rounded-md px-1.5 text-sm font-bold hover:bg-slate-100"
        style={{ color: last }}
      >
        {label}
      </button>
      {open ? (
        <span className="absolute top-9 left-0 z-10 grid w-[132px] grid-cols-4 gap-1.5 rounded-lg border border-slate-200 bg-white p-2 shadow-lg">
          {SWATCHES.map((swatch) => (
            <button
              key={swatch}
              type="button"
              aria-label={`${title} ${swatch}`}
              onClick={() => {
                setLast(swatch);
                setOpen(false);
                onPick(swatch);
              }}
              className="h-6 w-6 rounded border border-slate-200"
              style={{ background: swatch }}
            />
          ))}
        </span>
      ) : null}
    </span>
  );
}

function BlockFrame({
  block,
  selected,
  first,
  last,
  onSelect,
  onUp,
  onDown,
  onDuplicate,
  onRemove,
  onDragOver,
  onDrop,
  onDragEnd,
  children,
}: {
  block: DesignBlock;
  selected: boolean;
  first: boolean;
  last: boolean;
  onSelect: () => void;
  onUp: () => void;
  onDown: () => void;
  onDuplicate: () => void;
  onRemove: () => void;
  onDragOver: (event: React.DragEvent<HTMLDivElement>) => void;
  onDrop: (event: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
  children: ReactNode;
}) {
  const label = BLOCK_TYPES.find((item) => item.type === block.type)?.label ?? "";
  const button = "flex h-6 w-6 items-center justify-center rounded text-xs text-slate-500 hover:bg-slate-200 disabled:opacity-30";
  return (
    <div
      data-block={block.type}
      onMouseDown={onSelect}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={`rounded-lg border px-2 pb-2 ${selected ? "border-emerald-500 ring-1 ring-emerald-500/30" : "border-slate-200 hover:border-slate-300"}`}
    >
      <div className="flex items-center gap-1 py-0.5">
        <span
          draggable
          onDragStart={(event) => {
            event.dataTransfer.setData(MOVE_MIME, block.id);
            event.dataTransfer.effectAllowed = "move";
          }}
          onDragEnd={onDragEnd}
          title="Kéo để di chuyển khối"
          className="flex cursor-grab items-center gap-1 rounded px-1 text-[10px] font-semibold text-slate-400 hover:bg-slate-100"
        >
          ⠿ {label}
        </span>
        <span className="ml-auto flex">
          <button type="button" className={button} onClick={onUp} disabled={first} title="Lên">↑</button>
          <button type="button" className={button} onClick={onDown} disabled={last} title="Xuống">↓</button>
          <button type="button" className={button} onClick={onDuplicate} title="Nhân bản khối">⧉</button>
          <button type="button" className={`${button} hover:text-rose-600`} onClick={onRemove} title="Xoá khối">×</button>
        </span>
      </div>
      {children}
    </div>
  );
}

/** Phần thân khối trong trang thiết kế: khối chữ sửa trực tiếp, khối dữ liệu hiện mô tả. */
function BlockBody({
  block,
  fontSize,
  onChange,
}: {
  block: DesignBlock;
  fontSize: number;
  onChange: (next: DesignBlock, key?: string) => void;
}) {
  const placeholder = (text: string) => (
    <div className="rounded-md border border-dashed border-slate-300 bg-slate-50 px-3 py-2.5 text-center text-xs text-slate-500">{text}</div>
  );
  switch (block.type) {
    case "text":
      return (
        <div style={{ background: block.bg }}>
          <RichEditor
            label="Văn bản"
            value={block.text}
            fontSize={fontSize}
            onChange={(text) => onChange({ ...block, text }, `text:${block.id}`)}
          />
        </div>
      );
    case "columns":
      return (
        <div className="grid gap-1" style={{ gridTemplateColumns: block.cells.map((cell) => `${cell.width}fr`).join(" "), background: block.bg }}>
          {block.cells.map((cell, index) => (
            <div key={index} className="min-w-0 rounded border border-dotted border-slate-300">
              <RichEditor
                label={`Cột ${index + 1}`}
                value={cell.text}
                fontSize={fontSize}
                onChange={(text) =>
                  onChange(
                    { ...block, cells: block.cells.map((item, i) => (i === index ? { ...item, text } : item)) },
                    `text:${block.id}:${index}`,
                  )
                }
              />
            </div>
          ))}
        </div>
      );
    case "signatures":
      return (
        <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${block.items.length}, minmax(0, 1fr))` }}>
          {block.items.map((item, index) => {
            const patch = (next: { title?: RichText; note?: string }) =>
              onChange(
                { ...block, items: block.items.map((entry, i) => (i === index ? { ...entry, ...next } : entry)) },
                `text:${block.id}:${index}:${next.title ? "t" : "n"}`,
              );
            return (
              <div key={index} className="min-w-0 rounded border border-dotted border-slate-300 pb-1">
                <RichEditor label={`Ô ký ${index + 1}`} value={item.title} fontSize={fontSize} onChange={(title) => patch({ title })} />
                <input
                  value={item.note}
                  maxLength={200}
                  onChange={(event) => patch({ note: event.target.value })}
                  aria-label={`Ghi chú ô ký ${index + 1}`}
                  className="w-full bg-transparent px-1 text-center text-[11px] text-slate-500 outline-none focus:bg-emerald-50/40"
                />
              </div>
            );
          })}
        </div>
      );
    case "kpis":
      return placeholder(`Các chỉ số tổng quan của báo cáo (${block.perRow} ô mỗi hàng)`);
    case "chart":
      return placeholder(`Biểu đồ: ${block.title || "không tiêu đề"}`);
    case "table":
      return placeholder(
        `${block.source === "detail" ? "Bảng chi tiết" : "Bảng tổng hợp"}${block.title ? `: ${block.title}` : ""} · ${
          block.columns.length ? `${block.columns.length} cột tự chọn` : "cột theo trường dữ liệu đã tích"
        }`,
      );
    case "image":
      return block.src ? (
        <div style={{ textAlign: block.align }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- ảnh data URL của mẫu, không qua trình tối ưu ảnh */}
          <img src={block.src} alt="" className="inline-block max-h-24 max-w-full" />
        </div>
      ) : (
        placeholder("Chưa có ảnh — bấm vào khối rồi chọn Tải ảnh lên")
      );
    case "divider":
      return <div className="my-1" style={{ borderTop: `${block.thickness}px ${block.style} ${block.color ?? "#94a3b8"}` }} />;
    case "spacer":
      return placeholder(`Khoảng trống ${block.height}px`);
    case "pageBreak":
      return placeholder("— Ngắt trang khi in —");
  }
}
