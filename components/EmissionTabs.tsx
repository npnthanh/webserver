"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const TABS = [
  { href: "/he-so-phat-thai", label: "Hệ số phát thải" },
  { href: "/he-so-phat-thai/cong-thuc", label: "Công thức phát thải" },
];

/**
 * Chuyển giữa thư viện hệ số phát thải và cấu hình công thức phát thải.
 * Hàng tab luôn cao 40px ở cả hai trang (ô tìm kiếm, nếu có, nằm cùng hàng bên phải)
 * để bảng bên dưới không bị nhảy lên xuống khi đổi tab.
 */
export function EmissionTabs({ right }: { right?: ReactNode }) {
  const pathname = usePathname();
  const current = pathname.startsWith("/he-so-phat-thai/cong-thuc") ? TABS[1].href : TABS[0].href;
  return (
    <div className="mb-5 flex min-h-10 flex-wrap items-center justify-between gap-3">
    <div className="inline-flex rounded-xl border border-line bg-surface p-1 shadow-xs">
      {TABS.map((tab) => {
        const active = tab.href === current;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={active ? "page" : undefined}
            className={`rounded-lg px-4 py-1.5 text-sm font-semibold transition-colors ${
              active ? "bg-brand text-white shadow-xs" : "text-ink-2 hover:bg-canvas hover:text-ink"
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </div>
    {right}
    </div>
  );
}
