"use client";

import { Handle, Position, type NodeProps } from "@xyflow/react";
import { useState } from "react";
import { useDiagramActions } from "./context";
import type {
  JunctionFlowNode,
  MeterFlowNode,
  MeterIcon,
  MeterStatus,
  SourceFlowNode,
} from "./types";

/* Màu lấy từ biến CSS .sld (app/globals.css): giao diện sáng nền xám xanh nhạt, giao diện tối nền xanh dương. */

/** Màu theo trạng thái điểm đo: chấm trạng thái, chữ trạng thái. */
const STATUS_TONE: Record<MeterStatus, { dot: string; text: string }> = {
  normal: { dot: "#4be3a5", text: "text-[var(--sld-green-text)]" },
  warning: { dot: "#ffb020", text: "text-[var(--sld-amber-text)]" },
  offline: { dot: "var(--sld-dead)", text: "text-[var(--sld-muted)]" },
};

/** Dây dẫn đứng: xanh nét chạy xuống khi có dữ liệu, xám nét đứt đứng yên khi mất kết nối. */
function VLine({ live, height }: { live: boolean; height: number }) {
  return live ? (
    <span className="sld-flow-v block w-1 rounded-full" style={{ height }} />
  ) : (
    <span className="sld-dead-v block w-0" style={{ height }} />
  );
}

/**
 * Nhãn sửa trực tiếp trên sơ đồ (nhãn lưới điện, nhãn thanh cái): bấm bút chì để mở ô nhập nhiều dòng, Enter xuống
 * dòng, Ctrl+Enter hoặc nút Lưu để lưu, Esc để huỷ. Dòng đầu là tiêu đề, các dòng sau là ghi chú nhỏ.
 */
function EditableLabel({
  value,
  ariaLabel,
  onSave,
  variant,
}: {
  value: string;
  ariaLabel: string;
  onSave: (next: string) => void;
  variant: "card" | "plain";
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [first, ...rest] = value.split("\n");

  if (draft !== null) {
    const commit = () => {
      onSave(draft);
      setDraft(null);
    };
    return (
      <div className="nodrag nopan flex items-end gap-1.5" onClick={(event) => event.stopPropagation()}>
        <textarea
          autoFocus
          value={draft}
          rows={Math.min(4, Math.max(2, draft.split("\n").length))}
          maxLength={160}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) commit();
            if (event.key === "Escape") setDraft(null);
          }}
          className="w-[230px] resize-none rounded-lg border-[1.5px] border-[var(--sld-amber)] bg-[var(--sld-card)] px-2.5 py-1.5 text-[13px] leading-snug font-semibold text-[var(--sld-amber-text)] outline-none"
          aria-label={ariaLabel}
        />
        <div className="flex flex-col gap-1">
          <button
            type="button"
            onClick={commit}
            className="rounded-md bg-[var(--sld-amber)] px-2.5 py-1 text-[12px] font-semibold text-[#12324f] hover:brightness-105"
          >
            Lưu
          </button>
          <button
            type="button"
            onClick={() => setDraft(null)}
            className="rounded-md border border-[var(--sld-panel-border)] px-2.5 py-1 text-[12px] text-[var(--sld-text)] hover:bg-[var(--sld-soft)]"
          >
            Hủy
          </button>
        </div>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        setDraft(value);
      }}
      className={`nodrag nopan group relative block text-left ${
        variant === "card"
          ? "rounded-xl border border-[var(--sld-amber)]/60 bg-[var(--sld-label-bg)] py-2 pr-9 pl-3.5 shadow-[0_6px_18px_-10px_rgba(0,0,0,0.4)] hover:border-[var(--sld-amber)]"
          : "rounded-md py-0.5 pr-6"
      }`}
      title="Bấm để sửa nhãn (được xuống dòng)"
      aria-label={`${ariaLabel}: ${value.replace(/\n/g, ", ")}. Bấm để sửa`}
    >
      <span
        className={`block font-semibold whitespace-pre-line text-[var(--sld-amber-text)] ${
          variant === "card" ? "text-[15px] leading-snug" : "text-[13px] leading-snug tracking-wide"
        }`}
      >
        {first}
      </span>
      {rest.length ? (
        <span className="mt-0.5 block text-[12px] leading-snug whitespace-pre-line text-[var(--sld-muted)]">
          {rest.join("\n")}
        </span>
      ) : null}
      <PencilIcon
        className={`absolute h-3.5 w-3.5 text-[var(--sld-muted)] opacity-60 group-hover:opacity-100 ${
          variant === "card" ? "top-2.5 right-3" : "top-1 right-0"
        }`}
      />
    </button>
  );
}

function PencilIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
      <path d="M4 20h4L19 9l-4-4L4 16v4z" strokeLinejoin="round" />
    </svg>
  );
}

/** Cột điện + máy biến áp (nguồn lưới). */
function GridGlyph() {
  return (
    <span className="flex h-[72px] w-[136px] shrink-0 items-center justify-center gap-2 rounded-2xl border-[1.5px] border-[var(--sld-amber)] bg-[rgba(255,194,77,0.12)] shadow-[0_0_24px_rgba(255,194,77,0.25)]">
      <svg width="36" height="48" viewBox="0 0 40 52" fill="none" stroke="var(--sld-amber-icon)" strokeWidth="2" strokeLinejoin="round" aria-hidden>
        <path d="M20 2 8 50M20 2l12 48M4 14h32M8 24h24M12 14l16 10M28 14 12 24M10 38h20M9 38l22 10M31 38 9 48" />
      </svg>
      <svg width="36" height="50" viewBox="0 0 40 56" fill="none" stroke="var(--sld-amber-icon)" strokeWidth="2" aria-hidden>
        <circle cx="20" cy="17" r="14" />
        <circle cx="20" cy="39" r="14" />
        <path d="M14 20l6-8 6 8z" />
        <path d="M12 40c3-5 5-5 8 0s5 5 8 0" />
      </svg>
    </span>
  );
}

export function SourceNode({ data }: NodeProps<SourceFlowNode>) {
  const { renameSource, renameBusbar } = useDiagramActions();
  const isElectric = data.energy === "Điện";
  const isOnline = data.normalCount > 0;
  const busWidth = Math.max(data.busWidth ?? 440, 300);
  const feeders = data.feeders?.length ? data.feeders : [{ id: "bus-out", x: busWidth / 2 }];

  return (
    <div className="flex flex-col items-center select-none" style={{ width: busWidth }}>
      {isElectric ? (
        <div className="flex flex-col items-center">
          {/* Lưới điện trung thế: biểu tượng ở giữa (thẳng dây xuống thanh cái), nhãn nằm bên phải. */}
          <div className="relative">
            <GridGlyph />
            <div className="absolute top-1/2 left-full ml-4 w-max max-w-[300px] -translate-y-1/2">
              <EditableLabel value={data.gridLabel} ariaLabel="Nhãn nguồn cấp" onSave={renameSource} variant="card" />
            </div>
          </div>
          {/* Đường dây từ nguồn xuống thanh cái (giữ chiều cao bố cục cũ). */}
          <span
            className={`block w-1 rounded-full ${isOnline ? "sld-flow-v-amber" : "bg-[var(--sld-amber)]"}`}
            style={{ height: 106 }}
          />
        </div>
      ) : null}

      {/* Thanh cái tổng */}
      <div className="relative w-full">
        <div className="absolute bottom-full left-0 mb-2 w-max max-w-[260px]">
          <EditableLabel value={data.busLabel} ariaLabel="Nhãn thanh cái" onSave={renameBusbar} variant="plain" />
        </div>
        {/* Bộ đếm nằm nổi phía trên mép phải thanh cái. */}
        <div className="absolute right-0 bottom-full mb-2 flex items-center gap-1.5 text-[11.5px] font-medium whitespace-nowrap tabular-nums">
          <span className="flex h-6 items-center gap-1.5 rounded-full border border-[#4be3a5]/45 bg-[#4be3a5]/15 px-2.5 text-[var(--sld-green-text)]" title="Điểm đo đang đo đếm">
            <span className="h-1.5 w-1.5 rounded-full bg-[#4be3a5]" /> {data.normalCount} đang đo
          </span>
          <span className="flex h-6 items-center gap-1.5 rounded-full border border-[#ff7a7a]/45 bg-[#ff7a7a]/12 px-2.5 text-[var(--sld-red-text)]" title="Điểm đo cảnh báo / mất kết nối">
            <span className="h-1.5 w-1.5 rounded-full bg-[#ff7a7a]" /> {data.warningCount} cảnh báo
          </span>
          <span className="flex h-6 items-center gap-1.5 rounded-full border border-[var(--sld-panel-border)] bg-[var(--sld-soft)] px-2.5 text-[var(--sld-muted)]" title="Điểm đo ngoại tuyến / chưa gắn đồng hồ">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--sld-dead)]" /> {data.offlineCount} ngoại tuyến
          </span>
        </div>
        <div className={`h-1.5 w-full rounded-full ${isOnline ? "sld-flow-x" : "bg-[var(--sld-amber)]"}`} />

        {feeders.map((feeder) => (
          <span key={`dot-${feeder.id}`} className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-[var(--sld-amber)] bg-[var(--sld-card)]" style={{ left: feeder.x }} />
        ))}
        {feeders.map((feeder) => (
          <Handle
            key={feeder.id}
            type="source"
            position={Position.Bottom}
            id={feeder.id === "bus-out" ? "bus-out" : `bus-${feeder.id}`}
            className="!bottom-0 !h-0 !w-2 !min-h-0 !min-w-0 !border-0 !bg-transparent"
            style={{ left: feeder.x }}
          />
        ))}
      </div>
    </div>
  );
}

export function MeterNode({ id, data, selected }: NodeProps<MeterFlowNode>) {
  const { openSettings, refreshLive } = useDiagramActions();
  const isOnline = data.status === "normal";
  const live = data.status !== "offline";
  const tone = STATUS_TONE[data.status];
  // Chưa gán đồng hồ / chưa có bản tin (buildLiveMetrics trả "offline"): thẻ gọn một dòng thay cho bảng thông số.
  const noData = data.status === "offline";
  const lineLive = data.lineLive ?? live;

  return (
    <div className="flex w-[264px] flex-col items-center">
      <Handle
        type="target"
        position={Position.Top}
        id="parent"
        className="!top-0 !h-0 !w-2 !min-h-0 !min-w-0 !border-0 !bg-transparent"
        title="Nối từ Thanh cái / Điểm cha"
      />

      <VLine live={lineLive} height={62} />

      {/* Thẻ điểm đo: biểu tượng + tên, trạng thái, thông số (tên trái / số phải), giờ cập nhật. */}
      <div
        className={`diagram-card relative w-full overflow-hidden rounded-[14px] border text-left text-[var(--sld-text)] ${
          selected ? "ring-2 ring-[var(--sld-amber)]" : ""
        } ${isOnline ? "border-[1.5px] border-[#4be3a5] bg-[var(--sld-card-live)]" : "border-[var(--sld-card-border)] bg-[var(--sld-card)]"}`}
        style={{
          boxShadow: isOnline
            ? "0 0 0 4px rgba(75,227,165,0.14), 0 0 28px -6px rgba(75,227,165,0.35)"
            : "var(--sld-card-shadow)",
        }}
      >
        <div className="flex items-center gap-3 px-3.5 pt-3.5 pb-3">
          <span
            className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[10px]"
            style={{
              backgroundColor: isOnline ? "rgba(75,227,165,0.18)" : "var(--sld-soft)",
              color: isOnline ? "var(--sld-green-icon)" : "var(--sld-muted)",
            }}
          >
            {data.iconImage ? (
              <img src={data.iconImage} alt="" className="h-full w-full object-cover" />
            ) : (
              <NodeGlyph type={data.icon} className="h-6 w-6" />
            )}
          </span>
          <div className="min-w-0 flex-1 pr-11">
            <p className="truncate text-[15px] leading-tight font-semibold" title={data.title}>
              {data.title}
            </p>
            {data.subtitle ? <p className="truncate text-[12px] text-[var(--sld-muted)]">{data.subtitle}</p> : null}
            {!noData ? (
              <p className={`mt-1 inline-flex items-center gap-1.5 text-[11px] font-semibold ${tone.text}`}>
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: tone.dot }} />
                {data.statusLabel ? sentenceCase(data.statusLabel) : "Đang đo đếm"}
              </p>
            ) : null}
          </div>
          <div className="absolute top-2 right-1.5 flex items-center gap-0.5 text-[var(--sld-muted)]">
            <button
              type="button"
              className="rounded-md p-1 hover:bg-[var(--sld-soft)] hover:text-[var(--sld-amber-text)]"
              aria-label="Làm mới số liệu"
              title="Làm mới số liệu"
              onClick={(event) => {
                event.stopPropagation();
                refreshLive();
              }}
            >
              <RefreshIcon className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              className="rounded-md p-1 hover:bg-[var(--sld-soft)] hover:text-[var(--sld-text)]"
              aria-label="Cài đặt điểm đo"
              title="Tùy chỉnh thông số hiển thị"
              onClick={(event) => {
                event.stopPropagation();
                openSettings(id);
              }}
            >
              <GearIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {noData ? (
          <p className="mx-3.5 mb-3.5 flex items-center gap-2 rounded-[10px] bg-[var(--sld-soft)] px-3 py-2.5 text-[12.5px] text-[var(--sld-muted)]">
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: tone.dot }} />
            {data.statusLabel === "CHƯA GÁN ĐỒNG HỒ" ? "Chưa gán đồng hồ – chưa có số liệu" : "Chưa có bản tin từ đồng hồ"}
          </p>
        ) : data.metrics.length ? (
          <dl className="divide-y divide-[var(--sld-divider)] border-t border-[var(--sld-divider)] px-3.5 tabular-nums">
            {data.metrics.map((metric) => (
              <div key={metric.key ?? metric.label} className="flex items-baseline justify-between gap-3 py-1.5">
                <dt className="truncate text-[12.5px] text-[var(--sld-muted)]">{metric.label}</dt>
                <dd className={`text-[14.5px] font-semibold whitespace-nowrap ${isOnline ? "" : "text-[var(--sld-muted)]"}`}>
                  {metric.value}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}

        {data.sampleAt && !noData ? (
          <p className="border-t border-[var(--sld-divider)] px-3.5 py-2 text-[11.5px] text-[var(--sld-muted)] tabular-nums">
            Cập nhật lúc {data.sampleAt}
          </p>
        ) : null}
      </div>

      <VLine live={lineLive} height={18} />

      <Handle
        type="source"
        position={Position.Bottom}
        id="child"
        className="!bottom-0 !h-0 !w-2 !min-h-0 !min-w-0 !border-0 !bg-transparent"
        title="Kéo xuống để gắn điểm con"
      />
    </div>
  );
}

/** "CHƯA GÁN ĐỒNG HỒ" → "Chưa gán đồng hồ". */
function sentenceCase(text: string) {
  const lower = text.toLocaleLowerCase("vi-VN");
  return lower.charAt(0).toLocaleUpperCase("vi-VN") + lower.slice(1);
}

export function JunctionNode({ selected }: NodeProps<JunctionFlowNode>) {
  return (
    <div
      className={`relative flex h-8 w-8 items-center justify-center rounded-md border-2 bg-white shadow-sm ${
        selected ? "border-emerald-600 ring-2 ring-emerald-500/25" : "border-slate-300"
      }`}
      title="Điểm nhánh — kéo để chỉnh cây cha-con"
    >
      <span className="h-2 w-2 rounded-full bg-slate-400" />
      <Handle
        id="in"
        type="target"
        position={Position.Top}
        className="!-top-1.5 !h-3 !w-3 !border-2 !border-white !bg-[#64748b]"
      />
      <Handle
        id="left"
        type="source"
        position={Position.Left}
        className="!-left-1.5 !h-3 !w-3 !border-2 !border-white !bg-[#64748b]"
      />
      <Handle
        id="right"
        type="source"
        position={Position.Right}
        className="!-right-1.5 !h-3 !w-3 !border-2 !border-white !bg-[#64748b]"
      />
      <Handle
        id="out"
        type="source"
        position={Position.Bottom}
        className="!-bottom-1.5 !h-3 !w-3 !border-2 !border-white !bg-[#64748b]"
      />
    </div>
  );
}

function NodeGlyph({ type, className }: { type: MeterIcon; className?: string }) {
  if (type === "cabinet") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <rect x="6" y="4" width="12" height="16" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
        <path d="M9 8h6M9 12h6M9 16h3.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  if (type === "fan") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <circle cx="12" cy="12" r="2.2" stroke="currentColor" strokeWidth="1.7" />
        <path
          d="M12 9.5c3-3.8 7 0 4.2 3.2M12 14.5c-3 3.8-7 0-4.2-3.2M14.5 12c3.8 3 0 7-3.2 4.2M9.5 12C5.7 9 9.8 5 12.9 8.8"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (type === "meter") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <rect x="4" y="5" width="16" height="14" rx="2" stroke="currentColor" strokeWidth="1.7" />
        <path d="M8 15V9M12 15v-4M16 15v-6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  if (type === "pump") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <circle cx="12" cy="12" r="4.5" stroke="currentColor" strokeWidth="1.7" />
        <path d="M12 7.5V4M12 20v-3.5M16.5 12H20M4 12h3.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  if (type === "valve") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <path d="M4 12h16M8 8l4 4-4 4M16 8l-4 4 4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (type === "solar") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <rect x="4" y="8" width="16" height="10" rx="1" stroke="currentColor" strokeWidth="1.7" />
        <path d="M7 18v3M12 18v3M17 18v3M12 4v4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  if (type === "boiler") {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
        <rect x="5" y="10" width="14" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.7" />
        <path d="M8 10V7h8v3M9 6h6" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M5 20V10l4-2v3l4-3v4l4-2v10H5Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <path d="M15 11h4v9h-4" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
    </svg>
  );
}

function RefreshIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M20 12a8 8 0 1 1-2.3-5.7"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path d="M20 5v5h-5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function GearIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.7" />
      <path
        d="M12 5v1.5M12 17.5V19M19 12h-1.5M6.5 12H5M16.8 7.2l-1 1M8.2 15.8l-1 1M16.8 16.8l-1-1M8.2 8.2l-1-1"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

export { NodeGlyph };
