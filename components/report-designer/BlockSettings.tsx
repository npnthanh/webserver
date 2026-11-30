"use client";

import { useState, type ReactNode } from "react";
import { richLine, type BlockBorder, type DesignBlock, type TableColumn } from "@/lib/report-design";
import type { ReportFieldDef } from "@/lib/report-config";
import { toast } from "@/lib/toast";

const inputClass =
  "h-8 rounded-md border border-slate-200 bg-white px-2 text-xs text-slate-800 outline-none focus:border-emerald-500";

function Setting({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-500">
      {label}
      {children}
    </label>
  );
}

function NumberInput({
  value,
  min,
  max,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  // Giữ chuỗi đang gõ để xoá hết rồi gõ số mới được; chỉ áp dụng khi là số hợp lệ trong khoảng.
  const [text, setText] = useState<string | null>(null);
  return (
    <input
      type="number"
      min={min}
      max={max}
      value={text ?? value}
      onChange={(event) => {
        setText(event.target.value);
        const next = Number(event.target.value);
        if (event.target.value !== "" && next >= min && next <= max) onChange(next);
      }}
      onBlur={() => setText(null)}
      className={`${inputClass} w-16`}
    />
  );
}

function ColorInput({
  value,
  fallback,
  onChange,
}: {
  value: string | undefined;
  fallback: string;
  onChange: (value: string | undefined) => void;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      <input
        type="color"
        value={value ?? fallback}
        onChange={(event) => onChange(event.target.value)}
        className="h-7 w-8 cursor-pointer rounded border border-slate-200 bg-white p-0.5"
      />
      {value ? (
        <button
          type="button"
          onClick={() => onChange(undefined)}
          title="Bỏ màu"
          className="text-slate-400 hover:text-rose-600"
        >
          ×
        </button>
      ) : null}
    </span>
  );
}

function BorderSelect({ value, onChange }: { value: BlockBorder | undefined; onChange: (value: BlockBorder) => void }) {
  return (
    <select value={value ?? "none"} onChange={(event) => onChange(event.target.value as BlockBorder)} className={inputClass}>
      <option value="none">Không viền</option>
      <option value="all">Viền khung</option>
      <option value="top">Kẻ trên</option>
      <option value="bottom">Kẻ dưới</option>
    </select>
  );
}

/** Thu nhỏ ảnh (tối đa 900px) để mẫu gọn; PNG giữ nền trong suốt, quá nặng thì chuyển JPEG. */
async function readImage(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error("Chỉ nhận ảnh PNG, JPG, WEBP hoặc GIF.");
  const bitmap = await createImageBitmap(file);
  const limit = 500_000;
  for (const size of [900, 600, 400, 250]) {
    const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) break;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png");
    if (png.length <= limit) return png;
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    const jpeg = canvas.toDataURL("image/jpeg", 0.85);
    if (jpeg.length <= limit) return jpeg;
  }
  throw new Error("Ảnh quá lớn, vui lòng chọn ảnh nhỏ hơn.");
}

function TableColumns({
  columns,
  fields,
  onChange,
}: {
  columns: TableColumn[];
  fields: ReportFieldDef[];
  onChange: (columns: TableColumn[]) => void;
}) {
  const [dragged, setDragged] = useState<number | null>(null);
  const custom = columns.length > 0;
  const missing = fields.filter((field) => !columns.some((col) => col.key === field.key));
  const move = (from: number, to: number) => {
    if (to < 0 || to >= columns.length || from === to) return;
    const next = [...columns];
    next.splice(to, 0, ...next.splice(from, 1));
    onChange(next);
  };
  return (
    <div className="w-full rounded-lg border border-slate-200 bg-slate-50/60 p-2">
      <label className="inline-flex cursor-pointer items-center gap-2 text-[11px] font-semibold text-slate-600">
        <input
          type="checkbox"
          checked={custom}
          onChange={() => onChange(custom ? [] : fields.map((field) => ({ key: field.key })))}
          className="h-3.5 w-3.5 accent-emerald-600"
        />
        Tự chọn cột (thứ tự, tên cột)
      </label>
      {custom ? (
        <>
          <ul className="mt-2 space-y-1">
            {columns.map((col, index) => {
              const field = fields.find((item) => item.key === col.key);
              const patch = (next: Partial<TableColumn>) =>
                onChange(columns.map((item, i) => (i === index ? { ...item, ...next } : item)));
              return (
                <li
                  key={col.key}
                  draggable
                  onDragStart={(event) => {
                    event.stopPropagation();
                    event.dataTransfer.effectAllowed = "move";
                    setDragged(index);
                  }}
                  onDragEnd={() => setDragged(null)}
                  onDragOver={(event) => {
                    if (dragged === null) return;
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onDrop={(event) => {
                    if (dragged === null) return;
                    event.preventDefault();
                    event.stopPropagation();
                    move(dragged, index);
                    setDragged(null);
                  }}
                  className={`flex items-center gap-1.5 rounded-md border bg-white px-1.5 py-1 ${
                    dragged === index ? "border-emerald-400 opacity-60" : "border-slate-200"
                  }`}
                >
                  <span className="cursor-grab text-slate-400" title="Kéo để đổi thứ tự cột">
                    ⠿
                  </span>
                  <input
                    value={col.label ?? ""}
                    onChange={(event) => patch({ label: event.target.value || undefined })}
                    placeholder={field?.label ?? col.key}
                    maxLength={120}
                    aria-label={`Tên cột ${field?.label ?? col.key}`}
                    className={`${inputClass} min-w-0 flex-1`}
                  />
                  <select
                    value={col.align ?? field?.align ?? "left"}
                    onChange={(event) => patch({ align: event.target.value as TableColumn["align"] })}
                    aria-label="Canh lề cột"
                    className={`${inputClass} w-16 px-1`}
                  >
                    <option value="left">Trái</option>
                    <option value="center">Giữa</option>
                    <option value="right">Phải</option>
                  </select>
                  <button type="button" onClick={() => move(index, index - 1)} disabled={index === 0} title="Lên" className="px-0.5 text-slate-500 disabled:opacity-30">
                    ↑
                  </button>
                  <button type="button" onClick={() => move(index, index + 1)} disabled={index === columns.length - 1} title="Xuống" className="px-0.5 text-slate-500 disabled:opacity-30">
                    ↓
                  </button>
                  <button
                    type="button"
                    onClick={() => onChange(columns.filter((_, i) => i !== index))}
                    disabled={columns.length === 1}
                    title="Bỏ cột"
                    className="px-1 text-slate-400 hover:text-rose-600 disabled:opacity-30"
                  >
                    ×
                  </button>
                </li>
              );
            })}
          </ul>
          {missing.length ? (
            <div className="mt-2 flex flex-wrap gap-1">
              {missing.map((field) => (
                <button
                  key={field.key}
                  type="button"
                  onClick={() => onChange([...columns, { key: field.key }])}
                  className="rounded-md border border-dashed border-slate-300 bg-white px-2 py-0.5 text-[11px] text-slate-600 hover:border-emerald-500 hover:text-emerald-700"
                >
                  + {field.label}
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : (
        <p className="mt-1 text-[11px] text-slate-400">Đang dùng các trường dữ liệu đã tích của báo cáo.</p>
      )}
    </div>
  );
}

/** Thuộc tính của khối đang chọn. */
export function BlockSettings({
  block,
  fields,
  onChange,
}: {
  block: DesignBlock;
  fields: ReportFieldDef[];
  onChange: (next: DesignBlock) => void;
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-emerald-200 bg-white p-2">
      {block.type === "text" ? (
        <>
          <Setting label="Viền">
            <BorderSelect value={block.border} onChange={(border) => onChange({ ...block, border })} />
          </Setting>
          <Setting label="Nền">
            <ColorInput value={block.bg} fallback="#ffffff" onChange={(bg) => onChange({ ...block, bg })} />
          </Setting>
        </>
      ) : null}
      {block.type === "columns" ? (
        <>
          <Setting label="Số cột">
            <select
              value={block.cells.length}
              onChange={(event) => {
                const count = Number(event.target.value);
                const cells = Array.from({ length: count }, (_, i) => ({
                  ...(block.cells[i] ?? { text: [richLine(`Cột ${i + 1}`)] }),
                  width: Math.round(100 / count),
                }));
                onChange({ ...block, cells });
              }}
              className={inputClass}
            >
              {[1, 2, 3, 4].map((count) => (
                <option key={count} value={count}>
                  {count}
                </option>
              ))}
            </select>
          </Setting>
          {block.cells.map((cell, index) => {
            const patch = (next: Partial<typeof cell>) =>
              onChange({ ...block, cells: block.cells.map((item, i) => (i === index ? { ...item, ...next } : item)) });
            return (
              <span key={index} className="inline-flex items-center gap-1">
                <Setting label={`Rộng ${index + 1}`}>
                  <NumberInput value={cell.width} min={5} max={100} onChange={(width) => patch({ width })} />
                </Setting>
                <BorderSelect value={cell.border} onChange={(border) => patch({ border })} />
              </span>
            );
          })}
          <Setting label="Nền">
            <ColorInput value={block.bg} fallback="#ffffff" onChange={(bg) => onChange({ ...block, bg })} />
          </Setting>
        </>
      ) : null}
      {block.type === "kpis" ? (
        <>
          <Setting label="Số ô mỗi hàng">
            <NumberInput value={block.perRow} min={1} max={6} onChange={(perRow) => onChange({ ...block, perRow: Math.round(perRow) })} />
          </Setting>
          <Setting label="Màu số">
            <ColorInput value={block.color} fallback="#059669" onChange={(color) => onChange({ ...block, color })} />
          </Setting>
        </>
      ) : null}
      {block.type === "chart" ? (
        <>
          <Setting label="Tiêu đề">
            <input value={block.title} maxLength={200} onChange={(event) => onChange({ ...block, title: event.target.value })} className={`${inputClass} w-56`} />
          </Setting>
          <Setting label="Số thanh tối đa">
            <NumberInput value={block.max} min={1} max={60} onChange={(max) => onChange({ ...block, max: Math.round(max) })} />
          </Setting>
          <Setting label="Màu">
            <ColorInput value={block.color} fallback="#059669" onChange={(color) => onChange({ ...block, color })} />
          </Setting>
        </>
      ) : null}
      {block.type === "table" ? (
        <>
          <Setting label="Dữ liệu">
            <select
              value={block.source}
              onChange={(event) => onChange({ ...block, source: event.target.value === "detail" ? "detail" : "summary" })}
              className={inputClass}
            >
              <option value="summary">Bảng tổng hợp</option>
              <option value="detail">Bảng chi tiết</option>
            </select>
          </Setting>
          <Setting label="Tiêu đề">
            <input value={block.title} maxLength={200} onChange={(event) => onChange({ ...block, title: event.target.value })} className={`${inputClass} w-52`} />
          </Setting>
          <Setting label="Cỡ chữ">
            <NumberInput value={block.size ?? 9} min={6} max={20} onChange={(size) => onChange({ ...block, size })} />
          </Setting>
          <Setting label="Nền tiêu đề">
            <ColorInput value={block.headBg} fallback="#f1f5f9" onChange={(headBg) => onChange({ ...block, headBg })} />
          </Setting>
          <Setting label="Chữ tiêu đề">
            <ColorInput value={block.headColor} fallback="#1e293b" onChange={(headColor) => onChange({ ...block, headColor })} />
          </Setting>
          <Setting label="">
            <input type="checkbox" checked={block.index === true} onChange={(event) => onChange({ ...block, index: event.target.checked })} className="h-3.5 w-3.5 accent-emerald-600" />
            Cột STT
          </Setting>
          <TableColumns columns={block.columns} fields={fields} onChange={(columns) => onChange({ ...block, columns })} />
        </>
      ) : null}
      {block.type === "signatures" ? (
        <>
          <Setting label="Số ô ký">
            <select
              value={block.items.length}
              onChange={(event) => {
                const count = Number(event.target.value);
                onChange({
                  ...block,
                  items: Array.from(
                    { length: count },
                    (_, i) => block.items[i] ?? { title: [richLine("Chức danh", { b: true }, "center")], note: "(Ký, ghi rõ họ tên)" },
                  ),
                });
              }}
              className={inputClass}
            >
              {[1, 2, 3, 4, 5].map((count) => (
                <option key={count} value={count}>
                  {count}
                </option>
              ))}
            </select>
          </Setting>
          <Setting label="Chiều cao chỗ ký">
            <NumberInput value={block.height} min={0} max={200} onChange={(height) => onChange({ ...block, height })} />
          </Setting>
        </>
      ) : null}
      {block.type === "image" ? (
        <>
          <label className="inline-flex h-8 cursor-pointer items-center rounded-md border border-emerald-300 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
            {block.src ? "Đổi ảnh" : "Tải ảnh lên"}
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                void readImage(file)
                  .then((src) => onChange({ ...block, src }))
                  .catch((error) => toast.error("Không tải được ảnh", error instanceof Error ? error.message : undefined));
              }}
            />
          </label>
          <Setting label="Rộng (px)">
            <NumberInput value={block.width} min={10} max={1000} onChange={(width) => onChange({ ...block, width })} />
          </Setting>
          <Setting label="Vị trí">
            <select value={block.align} onChange={(event) => onChange({ ...block, align: event.target.value as "left" | "center" | "right" })} className={inputClass}>
              <option value="left">Trái</option>
              <option value="center">Giữa</option>
              <option value="right">Phải</option>
            </select>
          </Setting>
        </>
      ) : null}
      {block.type === "divider" ? (
        <>
          <Setting label="Kiểu">
            <select
              value={block.style}
              onChange={(event) => onChange({ ...block, style: event.target.value as typeof block.style })}
              className={inputClass}
            >
              <option value="solid">Nét liền</option>
              <option value="dashed">Nét đứt</option>
              <option value="dotted">Chấm</option>
              <option value="double">Kẻ đôi</option>
            </select>
          </Setting>
          <Setting label="Dày">
            <NumberInput value={block.thickness} min={1} max={10} onChange={(thickness) => onChange({ ...block, thickness })} />
          </Setting>
          <Setting label="Màu">
            <ColorInput value={block.color} fallback="#94a3b8" onChange={(color) => onChange({ ...block, color })} />
          </Setting>
        </>
      ) : null}
      {block.type === "spacer" ? (
        <Setting label="Chiều cao">
          <NumberInput value={block.height} min={2} max={400} onChange={(height) => onChange({ ...block, height })} />
        </Setting>
      ) : null}
      {block.type !== "spacer" && block.type !== "pageBreak" ? (
        <Setting label="Cách trên">
          <NumberInput value={block.gap ?? 0} min={0} max={200} onChange={(gap) => onChange({ ...block, gap })} />
        </Setting>
      ) : null}
    </div>
  );
}
