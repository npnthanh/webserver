"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/auth/useAuth";
import { navCrumb, ShellBrand } from "@/components/layout/Sidebar";
import { ProjectsButton } from "@/components/layout/ProjectsButton";
import { useSidebar } from "@/components/layout/SidebarContext";
import { NotificationBell } from "@/components/layout/NotificationBell";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { matchProjectConfig } from "@/lib/project-config";

export function Header() {
  const { session } = useAuth();
  const pathname = usePathname();
  const crumb = navCrumb(pathname);
  const { toggleMobile, collapsed, toggleCollapsed } = useSidebar();

  return (
    <header className="flex h-16 shrink-0 items-center gap-2 pr-3 lg:h-[72px] font-sans sm:pr-6">
      {/* Khối logo rộng đúng bằng thanh bên (272px, thu gọn 72px) để logo thẳng cột với biểu tượng menu bên dưới. */}
      <div
        className={`flex h-full min-w-0 items-center gap-1 pl-3 sm:pl-6 lg:shrink-0 lg:transition-[width] lg:duration-200 ${
          collapsed ? "lg:w-[72px] lg:justify-center lg:pl-0" : "lg:w-[272px] lg:justify-between lg:pr-3 lg:pl-[31px]"
        }`}
      >
        {/* Mobile Hamburger Toggle */}
        <button
          type="button"
          onClick={toggleMobile}
          className="-ml-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-control text-shell-ink hover:bg-shell-hover transition-colors lg:hidden"
          aria-label="Mở menu"
          title="Mở menu điều hướng"
        >
          <MenuIcon className="h-5 w-5" />
        </button>
        <ShellBrand collapsed={collapsed} />
        {!collapsed ? <CollapseButton collapsed={false} onClick={toggleCollapsed} /> : null}
      </div>

      {/* Vị trí trang (nhóm / trang), bắt đầu đúng mép trái vùng nội dung */}
      <div className="hidden min-w-0 flex-1 items-center gap-2 sm:flex lg:pl-4">
        {collapsed ? <CollapseButton collapsed onClick={toggleCollapsed} /> : null}
        {crumb ? (
          <nav aria-label="Vị trí trang" className="hidden min-w-0 items-center gap-1.5 text-sm sm:flex">
            {crumb.href ? (
              <Link
                href={crumb.href}
                title={crumb.href === "/" ? "Về danh sách dự án" : "Về thông tin dự án"}
                className="shrink-[9999] truncate rounded-sm py-1 text-shell-muted underline-offset-4 transition-colors hover:text-brand hover:underline"
              >
                {crumb.group}
              </Link>
            ) : (
              <span className="shrink-[9999] truncate text-shell-muted">{crumb.group}</span>
            )}
            <span className="text-shell-muted" aria-hidden>/</span>
            <span className="truncate font-semibold text-brand" aria-current="page">{crumb.page}</span>
          </nav>
        ) : null}
      </div>

      {/* Right Actions & Status */}
      <div className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
        {/* Máy tính bảng chỉ hiện mũi tên để dòng vị trí trang không bị cắt chữ. */}
        {matchProjectConfig(pathname) ? <ProjectsButton labelClass="hidden lg:inline" /> : null}
        <ThemeToggle variant="ghost" className="h-10 w-10" />
        {/* Thông báo: dự án khởi tạo / yêu cầu xoá cần Admin khác duyệt / dự án đã xoá */}
        {session?.portal === "admin" ? <NotificationBell /> : null}

        {/* User Badge */}
        <div className="ml-1 flex items-center gap-2.5 sm:ml-2">
          <div className="flex h-9 w-9 items-center justify-center rounded-full bg-brand font-bold text-white text-[13px]">
            {session?.username ? session.username.slice(0, 2).toUpperCase() : "AD"}
          </div>
          <div className="hidden text-left leading-tight md:block">
            <p className="text-sm font-medium text-shell-ink truncate max-w-[150px]">{session?.username ?? "Quản trị viên"}</p>
            <p className="text-xs text-shell-muted">{session?.role ?? "Vận hành hệ thống"}</p>
          </div>
        </div>
      </div>
    </header>
  );
}

/** Nút thu gọn / mở rộng thanh bên (chỉ màn hình lớn). */
function CollapseButton({ collapsed, onClick }: { collapsed: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="hidden lg:flex h-9 w-9 shrink-0 items-center justify-center rounded-control text-shell-ink hover:bg-shell-hover transition-colors"
      aria-label={collapsed ? "Mở rộng thanh bên" : "Thu gọn thanh bên"}
      title={collapsed ? "Mở rộng thanh bên (Alt+B)" : "Thu gọn thanh bên để mở rộng không gian"}
    >
      {collapsed ? <PanelOpenIcon className="h-[18px] w-[18px]" /> : <PanelCloseIcon className="h-[18px] w-[18px]" />}
    </button>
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
