"use client";

import { useEffect, useRef, useState } from "react";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { vietnamNow } from "@/lib/vietnam-time";

const MONTHS = Array.from({ length: 12 }, (_, index) => index + 1);

export function MonthPicker({
  month,
  year,
  onChange,
}: {
  month: number;
  year: number;
  onChange: (month: number, year: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const thisYear = Math.max(vietnamNow().year, year);
  const years = Array.from({ length: thisYear - Math.min(2024, year) + 1 }, (_, index) => thisYear - index);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Element;
      // Danh sách năm của CustomSelect nằm ngoài khung này (portal).
      if (!rootRef.current?.contains(target) && !target.closest?.('[role="listbox"]')) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-10 items-center gap-2 rounded-[10px] border border-slate-200 bg-white px-3.5 text-sm font-semibold text-slate-900 hover:bg-slate-50"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#475569" strokeWidth="2" strokeLinecap="round" aria-hidden>
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" />
        </svg>
        Tháng {String(month).padStart(2, "0")}/{year}
      </button>
      {open ? (
        <div className="absolute top-11 right-0 z-30 w-[220px] rounded-xl border border-slate-200 bg-white p-3 shadow-md">
          <CustomSelect
            value={year}
            onChange={(event) => onChange(month, Number(event.target.value))}
            className="mb-2 h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm text-slate-700"
            aria-label="Năm"
          >
            {years.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </CustomSelect>
          <div className="grid grid-cols-3 gap-1.5">
            {MONTHS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={value === month}
                onClick={() => {
                  onChange(value, year);
                  setOpen(false);
                }}
                className={`h-9 rounded-lg text-xs font-medium ${
                  value === month ? "bg-emerald-600 text-white" : "bg-slate-50 text-slate-600 hover:bg-slate-100"
                }`}
              >
                {String(value).padStart(2, "0")}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
