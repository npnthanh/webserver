"use client";

import type { ReactNode } from "react";

/** Màu ô biểu tượng theo loại điểm đo. */
function typeTint(type: string) {
  const value = type.toLowerCase();
  if (value.includes("nước") || value.includes("nuoc")) return "bg-info-soft text-info";
  if (value.includes("nhiệt") || value.includes("nhiet")) return "bg-bad-soft text-bad";
  if (value.includes("hơi") || value.includes("hoi")) return "bg-caution-soft text-caution";
  return "bg-ok-soft text-ok";
}

/** Hàng chọn loại điểm đo / loại năng lượng dạng thẻ (thư viện cảnh báo, chi phí, báo cáo, cấu hình dự án). */
export function TypeTabs({
  types,
  active,
  onSelect,
  iconOf,
  countOf,
  label,
  className = "",
}: {
  types: string[];
  active: string;
  onSelect: (type: string) => void;
  iconOf: (type: string) => (props: { className?: string }) => ReactNode;
  countOf?: (type: string) => number;
  label: string;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap gap-2.5 sm:gap-3.5 ${className}`} role="tablist" aria-label={label}>
      {types.map((type) => {
        const selected = type === active;
        const Icon = iconOf(type);
        return (
          <button
            key={type}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onSelect(type)}
            className={`inline-flex h-12 items-center gap-3 rounded-card border px-3 text-[15px] shadow-card transition-colors sm:h-14 sm:px-4 ${
              selected
                ? "border-brand bg-ok-soft font-semibold text-ink"
                : "border-line/70 bg-surface font-medium text-ink hover:border-brand/40"
            }`}
          >
            <span
              aria-hidden
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${selected ? "bg-surface text-brand" : typeTint(type)}`}
            >
              <Icon className="h-[18px] w-[18px]" />
            </span>
            {type}
            {countOf ? (
              <span
                className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-semibold tabular-nums ${
                  selected ? "bg-brand text-white" : "bg-subtle text-ink-2"
                }`}
              >
                {countOf(type)}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
