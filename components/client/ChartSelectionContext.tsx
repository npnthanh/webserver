"use client";

import { createContext, useContext, useState } from "react";
import type { ChartSelections, ChartSelectionsPatch } from "@/lib/chart-selections";

type ChartSelectionValue = {
  /** null: chưa tải xong cấu hình dự án. */
  selections: ChartSelections | null;
  save: (patch: ChartSelectionsPatch) => Promise<void>;
};

/** Lựa chọn đã lưu của trang biểu đồ (nhóm thông số, đường trên chú thích, điểm đo). */
export const ChartSelectionContext = createContext<ChartSelectionValue | null>(null);

export function useChartSelections() {
  return useContext(ChartSelectionContext);
}

/** Nút "Lưu lựa chọn": hiện "Đã lưu lựa chọn" / "Không lưu được" vài giây sau khi bấm. */
export function SaveSelectionButton({
  onSave,
  variant = "box",
}: {
  onSave: () => Promise<void>;
  /** box: nút viền như "Bảng chi tiết"; link: chữ như "Chọn tất cả"; block: nút rộng hết cột ở chân danh sách điểm đo. */
  variant?: "box" | "link" | "block";
}) {
  const [state, setState] = useState<"idle" | "saving" | "ok" | "error">("idle");
  const handleClick = async () => {
    setState("saving");
    try {
      await onSave();
      setState("ok");
    } catch {
      setState("error");
    }
    window.setTimeout(() => setState("idle"), 2500);
  };
  const label =
    state === "saving"
      ? "Đang lưu..."
      : state === "ok"
        ? "Đã lưu lựa chọn"
        : state === "error"
          ? "Không lưu được"
          : "Lưu lựa chọn";
  const tone = state === "error" ? "text-danger" : state === "ok" ? "text-brand" : "";

  if (variant === "block") {
    return (
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={state === "saving"}
        title="Lưu điểm đo đã chọn, lần sau mở trang không phải tích lại"
        className={`inline-flex h-9 w-full items-center justify-center gap-2 rounded-lg border text-[13px] font-semibold transition-colors disabled:cursor-wait disabled:opacity-70 ${
          state === "error"
            ? "border-danger/40 bg-danger/5 text-danger"
            : "border-brand/30 bg-brand-soft text-brand hover:border-brand/60 hover:bg-brand/10"
        }`}
      >
        {state === "ok" ? (
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="M5 12.5 10 17 19 7.5" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
            <path d="M5 4h11l3 3v13H5z" />
            <path d="M8 4v5h7V4M8 20v-6h8v6" />
          </svg>
        )}
        {label}
      </button>
    );
  }
  if (variant === "link") {
    return (
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={state === "saving"}
        title="Lưu điểm đo đã chọn, lần sau mở trang không phải tích lại"
        className={`font-semibold hover:underline disabled:opacity-60 ${tone || "text-brand"}`}
      >
        {label}
      </button>
    );
  }
  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      disabled={state === "saving"}
      title="Lưu nhóm thông số và các đường đang bật, lần sau mở biểu đồ không phải tích lại"
      className={`inline-flex h-7 items-center gap-1 rounded border border-line bg-surface px-2 text-xs font-medium hover:border-line-strong hover:bg-canvas disabled:opacity-60 ${tone || "text-ink-2"}`}
    >
      <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
        <path d="M5 4h11l3 3v13H5z" />
        <path d="M8 4v5h7V4M8 20v-6h8v6" />
      </svg>
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

/**
 * Dòng điều khiển dưới ô tìm điểm đo (trang Biểu đồ, Chi phí): số đã chọn bên trái, cụm nút "Chọn tất cả / Bỏ chọn"
 * bên phải. Nút nào không còn tác dụng (đã chọn hết / chưa chọn gì) thì mờ đi.
 */
export function PointSelectionBar({
  selected,
  total,
  allSelected,
  onSelectAll,
  onClear,
}: {
  selected: number;
  total: number;
  /** Mọi điểm đang hiện (sau khi lọc) đều đã tích. */
  allSelected: boolean;
  onSelectAll: () => void;
  onClear: () => void;
}) {
  const btn =
    "h-6 rounded-md px-2 text-ink-2 transition-colors hover:bg-surface hover:text-ink hover:shadow-xs focus-visible:ring-2 focus-visible:ring-brand/40 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40";
  return (
    <div className="mb-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5">
      <span className="text-xs whitespace-nowrap text-muted">
        Đã chọn <span className="font-semibold text-ink tabular-nums">{selected}/{total}</span>
      </span>
      <div className="inline-flex h-7 shrink-0 items-center gap-0.5 rounded-lg border border-line bg-canvas p-0.5 text-xs font-medium whitespace-nowrap">
        <button type="button" onClick={onSelectAll} disabled={total === 0 || allSelected} className={btn}>
          Chọn tất cả
        </button>
        <button type="button" onClick={onClear} disabled={selected === 0} className={btn}>
          Bỏ chọn
        </button>
      </div>
    </div>
  );
}
