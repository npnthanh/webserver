"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";

const SIZES = {
  sm: "max-w-md",
  md: "max-w-xl",
  lg: "max-w-3xl",
  xl: "max-w-5xl",
  full: "max-w-[1180px]",
} as const;

export type FormModalSize = keyof typeof SIZES;

export interface FormModalProps {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  size?: FormModalSize;
  onClose: () => void;
  /** Nút cuối form (Hủy / Lưu). Bỏ trống khi nội dung tự có thanh nút (dùng lớp `form-modal-footer`). */
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * Hộp thoại chứa form Thêm / Sửa: nền mờ, tiêu đề + nút đóng, thân cuộn riêng, thanh nút dính đáy.
 * Chỉ đóng bằng nút X / Hủy (hoặc Esc). Bấm ra nền ngoài không đóng để không mất dữ liệu đang nhập;
 * Esc khi đã nhập gì đó thì hỏi lại trước khi đóng. Khoá cuộn trang phía sau khi mở.
 */
export function FormModal({ open, title, description, size = "md", onClose, footer, children }: FormModalProps) {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  /** Người dùng đã gõ / chọn gì trong form chưa (để Esc hỏi lại thay vì đóng luôn). */
  const dirtyRef = useRef(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      // Hộp xác nhận (ConfirmDialog) mở chồng lên thì Esc chỉ đóng hộp đó.
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const dialogs = document.querySelectorAll('[role="dialog"]');
      const top = dialogs[dialogs.length - 1];
      if (top && !top.hasAttribute("data-form-modal")) return;
      if (dirtyRef.current) setConfirmDiscard(true);
      else closeRef.current();
    };
    dirtyRef.current = false;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open]);

  // Chỉ mở sau thao tác của người dùng (đã ở trình duyệt) nên luôn có document khi cần portal.
  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      data-form-modal=""
      className="fixed inset-0 z-[9000] flex items-start justify-center overflow-y-auto p-3 sm:items-center sm:p-6"
    >
      <div className="fixed inset-0 bg-ink/45 backdrop-blur-xs animate-fadeIn" />
      <div
        onInputCapture={() => {
          dirtyRef.current = true;
        }}
        onChangeCapture={() => {
          dirtyRef.current = true;
        }}
        className={`relative flex max-h-[calc(100dvh-1.5rem)] w-full ${SIZES[size]} flex-col overflow-clip rounded-card border border-line bg-surface shadow-2xl animate-scaleUp sm:max-h-[calc(100dvh-3rem)]`}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold leading-6 text-ink">{title}</h2>
            {description ? <div className="mt-0.5 text-xs leading-relaxed text-muted">{description}</div> : null}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="-mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-subtle hover:text-ink"
          >
            <svg className="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        {/* overflow-clip (không phải hidden): khung ngoài không cuộn được, kể cả khi trình duyệt tự cuộn
            tới ô file ẩn (sr-only) lúc bấm chọn file, nên thanh nút không bị đẩy lệch. */}
        <div className="form-modal-body min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer ? (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2.5 border-t border-line bg-surface px-5 py-3.5">
            {footer}
          </div>
        ) : null}
      </div>
      <ConfirmDialog
        open={confirmDiscard}
        danger={false}
        title="Đóng mà không lưu?"
        description="Những gì bạn vừa nhập trong form sẽ bị bỏ."
        confirmText="Đóng, bỏ thay đổi"
        cancelText="Tiếp tục nhập"
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
      />
    </div>,
    document.body,
  );
}

/** Lớp nút dùng chung trong thanh nút của FormModal. */
export const modalButton = {
  secondary:
    "inline-flex h-10 items-center justify-center rounded-control border border-line-strong bg-surface px-4 text-sm font-semibold text-ink-2 transition-colors hover:bg-subtle hover:text-ink",
  primary:
    "inline-flex h-10 items-center justify-center rounded-control bg-brand px-5 text-sm font-semibold text-white transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50 shadow-xs",
};

/**
 * Thanh nút dính đáy cho form nằm trong thân FormModal (form tự quản lý nút submit).
 * Kéo tràn ra hai mép thân hộp thoại (px-5) để viền trên chạy hết chiều ngang.
 */
export const modalStickyFooter =
  "sticky -bottom-5 z-10 -mx-5 -mb-5 mt-2 flex flex-wrap items-center justify-end gap-2.5 border-t border-line bg-surface px-5 py-3.5";
