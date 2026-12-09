"use client";

import { useAuth } from "@/components/auth/useAuth";
import { useSidebar } from "@/components/layout/SidebarContext";
import { NotificationBell } from "@/components/layout/NotificationBell";
import { ThemeToggle } from "@/components/ui/ThemeToggle";

export function Header() {
  const { session } = useAuth();
  const { toggleMobile, collapsed, toggleCollapsed } = useSidebar();

  return (
    <header className="flex h-16 shrink-0 items-center justify-between gap-2.5 sm:gap-6 border-b border-line bg-surface px-3 sm:px-6 lg:px-8 font-sans">
      {/* Left Area: Hamburger (Mobile) / Collapse Toggle (Desktop) + Search Bar */}
      <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
        {/* Mobile Hamburger Toggle */}
        <button
          type="button"
          onClick={toggleMobile}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control border border-line text-ink-2 hover:bg-subtle hover:text-ink transition-colors lg:hidden"
          aria-label="Mở menu"
          title="Mở menu điều hướng"
        >
          <MenuIcon className="h-5 w-5" />
        </button>

        {/* Laptop / Desktop Collapse Toggle */}
        <button
          type="button"
          onClick={toggleCollapsed}
          className="hidden lg:flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-muted hover:bg-subtle hover:text-ink transition-colors"
          aria-label={collapsed ? "Mở rộng thanh bên" : "Thu gọn thanh bên"}
          title={collapsed ? "Mở rộng thanh bên (Alt+B)" : "Thu gọn thanh bên để mở rộng không gian"}
        >
          {collapsed ? <PanelOpenIcon className="h-[18px] w-[18px]" /> : <PanelCloseIcon className="h-[18px] w-[18px]" />}
        </button>

        {/* Search Bar with Shortcut */}
        <div className="relative flex min-w-0 max-w-xs sm:max-w-[420px] flex-1 items-center">
          <span className="pointer-events-none absolute left-3 text-muted">
            <SearchIcon className="h-4 w-4" />
          </span>
          <input
            type="search"
            placeholder="Tìm kiếm dự án, mã PRJ..."
            className="h-10 w-full rounded-[10px] border border-line bg-canvas pl-9 pr-3 sm:pr-14 text-base sm:text-sm text-ink outline-none placeholder:text-muted focus:bg-surface focus:border-brand focus:ring-3 focus:ring-brand/15 transition-all"
          />
          <span className="pointer-events-none absolute right-2.5 hidden sm:inline-block rounded-md border border-line bg-surface px-1.5 py-0.5 text-xs text-muted">
            ⌘K
          </span>
        </div>
      </div>

      {/* Right Actions & Status */}
      <div className="flex shrink-0 items-center gap-2 sm:gap-3.5">
        {/* Thông báo: dự án khởi tạo / yêu cầu xoá cần Admin khác duyệt / dự án đã xoá */}
        <ThemeToggle className="h-10 w-10" />
        {session?.portal === "admin" ? <NotificationBell /> : null}

        <div className="h-8 w-px bg-line hidden sm:block" />

        {/* User Badge */}
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-soft font-bold text-brand text-[13px]">
            {session?.username ? session.username.slice(0, 2).toUpperCase() : "AD"}
          </div>
          <div className="hidden text-left leading-tight md:block">
            <p className="text-sm font-semibold text-ink truncate max-w-[150px]">{session?.username ?? "Quản trị viên"}</p>
            <p className="text-xs text-muted">{session?.role ?? "Vận hành hệ thống"}</p>
          </div>
        </div>
      </div>
    </header>
  );
}

function MenuIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="18" x2="20" y2="18" />
    </svg>
  );
}

function PanelCloseIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <path d="M9 3v18" />
      <path d="m16 15-3-3 3-3" />
    </svg>
  );
}

function PanelOpenIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect width="18" height="18" x="3" y="3" rx="2" />
      <path d="M9 3v18" />
      <path d="m14 9 3 3-3 3" />
    </svg>
  );
}

function SearchIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}
