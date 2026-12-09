"use client";

import {
  CalendarSmallIcon,
  PICKER_PANEL_CLASS,
  StepButton,
  usePopover,
} from "@/components/ui/DatePicker";
import { vietnamNow } from "@/lib/vietnam-time";

const MONTH_LABELS = ["Th1", "Th2", "Th3", "Th4", "Th5", "Th6", "Th7", "Th8", "Th9", "Th10", "Th11", "Th12"];

/** Ô chọn tháng của trang chủ — cùng kiểu với bộ chọn tháng ở các trang biểu đồ. */
export function MonthPicker({
  month,
  year,
  onChange,
}: {
  month: number;
  year: number;
  onChange: (month: number, year: number) => void;
}) {
  const { open, setOpen, rootRef } = usePopover();
  const maxYear = Math.max(vietnamNow().year, year);
  const minYear = Math.min(2024, year);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Chọn tháng"
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-line bg-surface px-3.5 text-sm font-semibold whitespace-nowrap text-ink shadow-xs transition-colors hover:border-line-strong"
      >
        <CalendarSmallIcon className="h-4 w-4 shrink-0 text-brand" />
        Tháng {String(month).padStart(2, "0")}/{year}
      </button>
      {open ? (
        <div className={`absolute top-full right-0 z-50 mt-1.5 w-[232px] ${PICKER_PANEL_CLASS}`}>
          <div className="mb-2 flex items-center justify-between">
            <StepButton label="Năm trước" onClick={() => onChange(month, Math.max(minYear, year - 1))} />
            <span className="text-sm font-semibold text-ink">{year}</span>
            <StepButton label="Năm sau" onClick={() => onChange(month, Math.min(maxYear, year + 1))} />
          </div>
          <div className="grid grid-cols-3 gap-1">
            {MONTH_LABELS.map((label, index) => (
              <button
                key={label}
                type="button"
                aria-pressed={index + 1 === month}
                onClick={() => {
                  onChange(index + 1, year);
                  setOpen(false);
                }}
                className={`h-8 rounded-lg text-xs font-semibold ${
                  index + 1 === month ? "bg-brand text-white" : "text-ink-2 hover:bg-subtle"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
