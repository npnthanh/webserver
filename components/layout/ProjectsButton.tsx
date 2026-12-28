import Link from "next/link";

/** Nút "← Dự án" trên đầu trang: về danh sách dự án. Dùng chung cho trang xem dự án và trang quản lý / cấu hình dự án. */
export function ProjectsButton({ labelClass = "hidden md:inline" }: { labelClass?: string }) {
  return (
    <Link
      href="/"
      title="Quay lại danh sách dự án"
      aria-label="Quay lại danh sách dự án"
      className="inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-control border border-line/70 bg-surface px-2 text-[13px] font-medium text-ink shadow-xs transition-colors hover:bg-brand-soft hover:text-brand sm:px-3"
    >
      <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" aria-hidden>
        <path d="M19 12H5M11 18l-6-6 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className={labelClass}>Dự án</span>
    </Link>
  );
}
