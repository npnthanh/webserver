"use client";

import type { ReactNode } from "react";
import { usePopover } from "@/components/ui/DatePicker";

export type ActionMenuItem = {
  label: string;
  hint?: string;
  icon?: ReactNode;
  onClick: () => void;
  disabled?: boolean;
};

/**
 * Một nút hành động có menu thả xuống (vd. "Xuất file" → Excel / PDF) thay cho nhiều nút đứng cạnh nhau.
 * Bấm nút lần 1 mở, lần 2 đóng; bấm ra ngoài hoặc Esc cũng đóng.
 */
export function ActionMenu({
  label,
  icon,
  items,
  align = "right",
  variant = "primary",
}: {
  label: string;
  icon?: ReactNode;
  items: ActionMenuItem[];
  align?: "left" | "right";
  variant?: "primary" | "outline";
}) {
  const { open, setOpen, rootRef } = usePopover();
  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3.5 text-xs font-semibold shadow-xs transition-colors ${
          variant === "primary"
            ? "bg-brand text-white hover:bg-brand-hover"
            : "border border-line bg-surface text-ink-2 hover:bg-canvas"
        }`}
      >
        {icon}
        {label}
        <svg
          className={`h-3.5 w-3.5 transition-transform ${open ? "rotate-180" : ""}`}
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open ? (
        <div
          role="menu"
          className={`absolute top-full z-50 mt-1.5 min-w-[220px] rounded-xl border border-line bg-surface p-1.5 shadow-pop ${
            align === "right" ? "right-0" : "left-0"
          }`}
        >
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                item.onClick();
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-xs text-ink-2 transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-50"
            >
              {item.icon ? <span className="shrink-0 text-brand">{item.icon}</span> : null}
              <span className="min-w-0">
                <span className="block font-semibold text-ink">{item.label}</span>
                {item.hint ? <span className="block text-muted">{item.hint}</span> : null}
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
