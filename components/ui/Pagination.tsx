"use client";

import { useState, useSyncExternalStore } from "react";
import { CustomSelect } from "@/components/ui/CustomSelect";

/** Các lựa chọn "Số dòng / trang" dùng chung cho mọi danh sách. */
export const PAGE_SIZE_OPTIONS = [10, 20, 50, 100] as const;
const STORE_PREFIX = "ems-page-size:";
const EVENT = "ems-page-size-changed";

function readSize(key: string, fallback: number) {
  try {
    const value = Number(localStorage.getItem(STORE_PREFIX + key));
    return (PAGE_SIZE_OPTIONS as readonly number[]).includes(value) ? value : fallback;
  } catch {
    return fallback;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  return () => window.removeEventListener(EVENT, onChange);
}

/** Số dòng / trang của một danh sách, nhớ theo từng danh sách trên máy người dùng. */
export function usePageSize(storageKey: string, defaultSize = 20) {
  const size = useSyncExternalStore(
    subscribe,
    () => readSize(storageKey, defaultSize),
    () => defaultSize,
  );
  const setSize = (next: number) => {
    try {
      localStorage.setItem(STORE_PREFIX + storageKey, String(next));
    } catch {}
    window.dispatchEvent(new Event(EVENT));
  };
  return [size, setSize] as const;
}

/**
 * Phân trang phía trình duyệt cho một mảng đã lọc.
 * `storageKey` đặt tên riêng cho từng danh sách để nhớ lựa chọn số dòng / trang.
 */
export function usePagination<T>(items: readonly T[], storageKey: string, defaultSize = 20) {
  const [size, saveSize] = usePageSize(storageKey, defaultSize);
  const [rawPage, setPage] = useState(1);
  const total = items.length;
  const pages = Math.max(1, Math.ceil(total / size));
  // Lọc bớt làm số trang giảm: tự lùi về trang cuối còn dữ liệu.
  const page = Math.min(Math.max(1, rawPage), pages);
  const start = (page - 1) * size;
  return {
    page,
    pages,
    size,
    total,
    start,
    rows: items.slice(start, start + size),
    setPage,
    setSize: (next: number) => {
      saveSize(next);
      setPage(1);
    },
  };
}

type PaginationProps = {
  page: number;
  /** Tổng số dòng (sau khi lọc). */
  total: number;
  size: number;
  onPage: (page: number) => void;
  onSize: (size: number) => void;
  /** Đơn vị đếm, VD "dự án", "đồng hồ". */
  unit?: string;
  /** Ghi chú thêm, VD "chỉ giữ 1.000 bản tin mới nhất". */
  note?: string;
  className?: string;
};

const number = (value: number) => value.toLocaleString("vi-VN");

/** Chân danh sách: "Hiển thị a–b trên tổng số N", chọn số dòng / trang và nút chuyển trang. */
export function Pagination({ page, total, size, onPage, onSize, unit = "dòng", note, className = "" }: PaginationProps) {
  const pages = Math.max(1, Math.ceil(total / size));
  const current = Math.min(Math.max(1, page), pages);
  const from = total === 0 ? 0 : (current - 1) * size + 1;
  const to = Math.min(current * size, total);

  return (
    <div
      data-pagination
      className={`flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 text-xs text-muted ${className}`}
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p>
          Hiển thị{" "}
          <b className="font-semibold text-ink-2 tabular-nums">
            {number(from)}–{number(to)}
          </b>{" "}
          trên tổng số <b className="font-semibold text-ink-2 tabular-nums">{number(total)}</b> {unit}
          {note ? <span className="text-muted"> · {note}</span> : null}
        </p>
        <label className="flex items-center gap-2">
          <span>Số dòng / trang</span>
          <CustomSelect
            value={String(size)}
            onChange={(event) => onSize(Number(event.target.value))}
            aria-label="Số dòng mỗi trang"
            className="h-8 rounded-control border border-line bg-surface px-2.5 text-xs font-semibold text-ink-2 hover:border-line-strong"
          >
            {PAGE_SIZE_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </CustomSelect>
        </label>
      </div>
      <PageButtons page={current} pages={pages} onPage={onPage} />
    </div>
  );
}

function PageButtons({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  const items: Array<number | "…"> = [];
  if (pages <= 7) {
    for (let i = 1; i <= pages; i++) items.push(i);
  } else if (page <= 4) {
    items.push(1, 2, 3, 4, 5, "…", pages);
  } else if (page >= pages - 3) {
    items.push(1, "…", pages - 4, pages - 3, pages - 2, pages - 1, pages);
  } else {
    items.push(1, "…", page - 1, page, page + 1, "…", pages);
  }
  const arrow =
    "flex h-8 w-8 items-center justify-center rounded-control border border-line bg-surface text-ink-2 transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-35";

  return (
    <nav className="flex items-center gap-1" aria-label="Phân trang">
      <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} aria-label="Trang trước" className={arrow}>
        ‹
      </button>
      {items.map((item, index) =>
        item === "…" ? (
          <span key={`gap-${index}`} className="px-1 text-muted">
            …
          </span>
        ) : (
          <button
            key={item}
            type="button"
            onClick={() => onPage(item)}
            aria-current={item === page ? "page" : undefined}
            className={`h-8 min-w-8 rounded-control px-2 text-xs font-semibold tabular-nums transition-colors ${
              item === page ? "bg-brand text-white" : "border border-line bg-surface text-ink-2 hover:bg-subtle"
            }`}
          >
            {item}
          </button>
        ),
      )}
      <button type="button" disabled={page >= pages} onClick={() => onPage(page + 1)} aria-label="Trang sau" className={arrow}>
        ›
      </button>
    </nav>
  );
}
