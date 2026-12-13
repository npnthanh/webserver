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
  /** box: nút viền như "Bảng chi tiết"; link: chữ như "Chọn tất cả". */
  variant?: "box" | "link";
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
