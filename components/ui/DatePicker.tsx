"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatCivilDate, vietnamNow } from "@/lib/vietnam-time";

/**
 * Bộ chọn ngày dùng chung (thay cho lịch gốc của trình duyệt) để mọi ô chọn ngày cùng một kiểu
 * với ô chọn tháng/năm. Bấm nút lần 1 mở, lần 2 đóng; bấm ra ngoài hoặc Esc cũng đóng.
 */

/** Khung nổi của mọi bộ chọn ngày/tháng/năm — đổi ở đây là đổi đồng bộ. */
export const PICKER_PANEL_CLASS = "rounded-xl border border-line bg-surface p-3 text-xs text-ink-2 shadow-pop";

export const WEEKDAY_LABELS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

/** Mở/đóng một bảng nổi: bấm ra ngoài hoặc Esc thì đóng. */
export function usePopover<T extends HTMLElement = HTMLDivElement>() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<T>(null);
  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return { open, setOpen, rootRef };
}

function msToCivilDay(ms: number) {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Các ô ngày của lịch tháng `month` (YYYY-MM), tuần bắt đầu từ Thứ Hai; null = ô trống. */
export function calendarCells(month: string) {
  const [year, monthIndex] = month.split("-").map(Number);
  const firstMs = Date.UTC(year, monthIndex - 1, 1);
  const daysInMonth = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
  const lead = (new Date(firstMs).getUTCDay() + 6) % 7;
  const cells: (string | null)[] = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= daysInMonth; day++) cells.push(msToCivilDay(firstMs + (day - 1) * 86_400_000));
  while (cells.length % 7) cells.push(null);
  return cells;
}

export function shiftMonthKey(month: string, step: number) {
  const [year, monthIndex] = month.split("-").map(Number);
  const date = new Date(Date.UTC(year, monthIndex - 1 + step, 1));
  return date.toISOString().slice(0, 7);
}

export function StepButton({ label, onClick }: { label: string; onClick: () => void }) {
  const previous = label.includes("trước");
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-ink"
    >
      {previous ? "‹" : "›"}
    </button>
  );
}

export function CalendarSmallIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}

const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

/** Lịch một tháng để chọn một ngày (YYYY-MM-DD). */
export function DayCalendar({
  value,
  onPick,
  min,
  max,
  onClear,
}: {
  value: string;
  onPick: (day: string) => void;
  min?: string;
  max?: string;
  onClear?: () => void;
}) {
  const today = vietnamNow().date;
  const [viewMonth, setViewMonth] = useState((isDay(value) ? value : today).slice(0, 7));
  const [viewYear, viewMonthIndex] = viewMonth.split("-").map(Number);
  const allowed = (day: string) => (!min || day >= min) && (!max || day <= max);

  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <StepButton label="Tháng trước" onClick={() => setViewMonth(shiftMonthKey(viewMonth, -1))} />
        <span className="text-sm font-semibold text-ink">
          Tháng {String(viewMonthIndex).padStart(2, "0")}/{viewYear}
        </span>
        <StepButton label="Tháng sau" onClick={() => setViewMonth(shiftMonthKey(viewMonth, 1))} />
      </div>
      <div className="grid grid-cols-7 gap-y-0.5 text-center">
        {WEEKDAY_LABELS.map((label) => (
          <span key={label} className="py-1 text-xs font-semibold text-muted">
            {label}
          </span>
        ))}
        {calendarCells(viewMonth).map((day, index) => {
          if (!day) return <span key={`empty-${index}`} />;
          const active = day === value;
          return (
            <button
              key={day}
              type="button"
              disabled={!allowed(day)}
              onClick={() => onPick(day)}
              className={`h-8 rounded-lg text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
                active
                  ? "bg-brand text-white"
                  : day === today
                    ? "text-brand ring-1 ring-emerald-300 ring-inset hover:bg-subtle"
                    : "text-ink-2 hover:bg-subtle"
              }`}
            >
              {Number(day.slice(8, 10))}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
        {onClear ? (
          <button type="button" onClick={onClear} className="rounded-md px-2 py-1 text-xs font-semibold text-muted hover:bg-subtle hover:text-ink">
            Xoá
          </button>
        ) : (
          <span />
        )}
        <button
          type="button"
          disabled={!allowed(today)}
          onClick={() => {
            setViewMonth(today.slice(0, 7));
            onPick(today);
          }}
          className="rounded-md px-2 py-1 text-xs font-semibold text-brand hover:bg-brand-soft disabled:opacity-40"
        >
          Hôm nay
        </button>
      </div>
    </div>
  );
}

/**
 * Ô chọn ngày (giá trị YYYY-MM-DD, hiển thị dd/mm/yyyy).
 * `triggerClassName` quyết định kiểu nút; mặc định giống ô nhập `.input` của form.
 */
export function DatePicker({
  value,
  onChange,
  min,
  max,
  required = false,
  clearable = false,
  placeholder = "Chọn ngày",
  ariaLabel = "Chọn ngày",
  triggerClassName,
  className = "",
  align = "left",
  icon,
}: {
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  clearable?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  triggerClassName?: string;
  className?: string;
  align?: "left" | "right" | "center";
  icon?: ReactNode;
}) {
  const { open, setOpen, rootRef } = usePopover();
  const day = value.slice(0, 10);
  const position =
    align === "right" ? "right-0" : align === "center" ? "left-1/2 -translate-x-1/2" : "left-0";

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-label={ariaLabel}
        data-date-picker
        className={
          triggerClassName ??
          "input flex cursor-pointer items-center justify-between gap-2 text-left"
        }
      >
        {icon ?? null}
        <span className={isDay(day) ? "" : "text-muted"}>{isDay(day) ? formatCivilDate(day) : placeholder}</span>
        {icon ? null : <CalendarSmallIcon className="h-4 w-4 shrink-0 text-muted" />}
      </button>
      {required ? (
        // Giữ kiểm tra "bắt buộc" của form như ô ngày gốc.
        <input
          tabIndex={-1}
          aria-hidden
          required
          value={day}
          onChange={() => undefined}
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px opacity-0"
        />
      ) : null}
      {open ? (
        <div className={`absolute top-full z-50 mt-1.5 w-[268px] ${position} ${PICKER_PANEL_CLASS}`}>
          <DayCalendar
            value={day}
            min={min?.slice(0, 10)}
            max={max?.slice(0, 10)}
            onPick={(next) => {
              onChange(next);
              setOpen(false);
            }}
            onClear={
              clearable
                ? () => {
                    onChange("");
                    setOpen(false);
                  }
                : undefined
            }
          />
        </div>
      ) : null}
    </div>
  );
}
