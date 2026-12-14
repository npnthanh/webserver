"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/components/auth/useAuth";
import { logout } from "@/lib/auth";
import { useSite } from "@/components/site/SiteProvider";
import { ThemeToggle } from "@/components/ui/ThemeToggle";
import { hydrateProjects, type Project } from "@/lib/projects";
import { vietnamNow } from "@/lib/vietnam-time";

const navItems = [
  { href: "", label: "Trang chủ", icon: HomeIcon },
  { href: "/so-do", label: "Sơ đồ", icon: DiagramIcon },
  { href: "/bieu-do", label: "Biểu đồ", icon: TrendIcon },
  { href: "/chi-phi", label: "Chi phí", icon: CostIcon },
  { href: "/khi-nha-kinh", label: "Khí nhà kính", icon: LeafIcon },
  { href: "/canh-bao", label: "Cảnh báo", icon: AlertIcon },
  { href: "/bao-cao", label: "Báo cáo", icon: ReportIcon },
  { href: "/cau-hinh", label: "Cấu hình", icon: ConfigIcon },
];

export function ClientShell({
  project,
  children,
}: {
  project: Project;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { session } = useAuth();
  const site = useSite();
  const [resolved, setResolved] = useState(project);
  // Lưới chuyển trang nhớ trang lúc mở: sang trang khác là tự đóng (không cần effect đặt lại state).
  const [menuOpenedAt, setMenuOpenedAt] = useState<string | null>(null);
  const mobileMenuOpen = menuOpenedAt === pathname;
  const setMobileMenuOpen = (next: boolean | ((open: boolean) => boolean)) => {
    const open = typeof next === "function" ? next(mobileMenuOpen) : next;
    setMenuOpenedAt(open ? pathname : null);
  };
  const base = `/du-an/${project.id}`;
  const isActive = (href: string) =>
    href === "" ? pathname === base : pathname === `${base}${href}` || pathname.startsWith(`${base}${href}/`);
  const currentItem = navItems.find((item) => isActive(item.href)) ?? navItems[0];
  const CurrentIcon = currentItem.icon;

  useEffect(() => {
    let active = true;
    void hydrateProjects().then((projects) => {
      if (active) setResolved(projects.find((item) => item.id === project.id) ?? project);
    });
    return () => {
      active = false;
    };
  }, [project]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col bg-canvas font-sans">
      <header className="flex min-h-14 sm:min-h-16 shrink-0 items-center justify-between gap-2 sm:gap-4 border-b border-line bg-surface px-3 sm:px-6 lg:px-8">
        <div className="flex items-center gap-2.5 sm:gap-5 min-w-0">
          <Link
            href={base}
            title={resolved.customer}
            aria-label={resolved.customer}
            className="flex items-center gap-2 min-w-0 sm:shrink-0"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-[10px] bg-brand text-[13px] font-bold text-white">
              {resolved.logoUrl ? (
                <img
                  src={resolved.logoUrl}
                  alt={`Logo ${resolved.customer}`}
                  className="h-full w-full bg-white object-contain"
                />
              ) : (
                resolved.initials
              )}
            </div>
            <span className="min-w-0 truncate text-sm font-semibold text-ink sm:hidden">
              {resolved.customer}
            </span>
          </Link>

          {/* Desktop/Tablet Nav */}
          <nav
            className="hidden sm:flex min-w-0 items-center gap-0.5 overflow-x-auto py-2 scrollbar-none xl:gap-1"
            aria-label="Điều hướng dự án"
          >
            {navItems.map((item) => {
              const href = `${base}${item.href}`;
              const active =
                item.href === ""
                  ? pathname === base
                  : pathname === href || pathname.startsWith(`${href}/`);
              const Icon = item.icon;

              return (
                <Link
                  key={item.href || "home"}
                  href={href}
                  title={item.label}
                  aria-label={item.label}
                  className={`flex shrink-0 items-center gap-1.5 rounded-control px-2.5 py-2 text-sm whitespace-nowrap transition-colors 2xl:px-3 ${
                    active
                      ? "bg-brand-soft text-brand font-semibold"
                      : "font-medium text-ink-2 hover:bg-subtle hover:text-ink"
                  }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${active ? "text-brand" : "text-muted"}`} />
                  {/* Màn hình dưới 1280px: mục đang xem hiện chữ, các mục khác chỉ biểu tượng (rê chuột xem tên). */}
                  <span className={active ? "" : "hidden xl:inline"}>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
          {session?.portal === "admin" ? (
            <Link
              href="/"
              title="Quay lại danh sách dự án"
              aria-label="Quay lại danh sách dự án"
              className="inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-control border border-line-strong bg-surface px-2 sm:px-2.5 text-[13px] font-medium text-ink-2 transition-colors hover:border-brand/30 hover:bg-brand-soft hover:text-brand"
            >
              <ArrowLeftIcon className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden 2xl:inline">Quay lại danh sách dự án</span>
              <span className="hidden sm:inline 2xl:hidden">Dự án</span>
            </Link>
          ) : null}

          <ThemeToggle className="h-9 w-9" />

          <div className="h-8 w-px bg-line hidden sm:block" />

          <div className="flex items-center gap-1.5 sm:gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ink font-semibold text-surface text-xs">
              {(session?.displayName ?? session?.username ?? resolved.customer).slice(0, 2).toUpperCase()}
            </div>
            <div className="hidden text-left leading-tight 2xl:block">
              <p className="text-sm font-semibold text-ink truncate max-w-[150px]">
                {session?.displayName ?? session?.username ?? resolved.customer}
              </p>
              <p className="text-xs text-muted">
                {session?.portal === "admin"
                  ? "Quản trị viên"
                  : session?.role === "Admin" || session?.userId === `cus-${project.id}`
                    ? "Admin khách hàng"
                    : session?.role || "Khách hàng"}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const portal = session?.portal;
                logout();
                if (portal === "admin") router.replace("/");
              }}
              title="Đăng xuất"
              className="inline-flex h-9 min-w-9 items-center justify-center rounded-control border border-line-strong bg-surface px-2 text-[13px] font-medium text-ink-2 hover:bg-danger-soft hover:text-danger hover:border-danger/30 transition-colors sm:ml-0.5 sm:px-2.5"
            >
              {/* Dưới 1536px: chỉ biểu tượng để thanh menu đủ chỗ. */}
              <svg className="h-4 w-4 2xl:hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <path d="m16 17 5-5-5-5M21 12H9" />
              </svg>
              <span className="sr-only 2xl:not-sr-only">Đăng xuất</span>
            </button>
          </div>
        </div>
      </header>

      {/* Điện thoại: một nút ghi tên trang hiện tại, bấm mở lưới chọn đủ 8 trang
          (thanh tab trượt ngang cũ chỉ hiện được ~3/8 mục nên đã bỏ). */}
      <div className="relative z-40 shrink-0 border-b border-line bg-surface px-3 py-2 sm:hidden">
        <button
          type="button"
          onClick={() => setMobileMenuOpen((v) => !v)}
          aria-expanded={mobileMenuOpen}
          aria-label="Chọn trang"
          className={`flex h-10 w-full items-center gap-2 rounded-control border px-3 text-sm font-semibold transition-colors ${
            mobileMenuOpen
              ? "border-brand bg-brand-soft text-brand"
              : "border-line bg-canvas text-ink"
          }`}
        >
          <CurrentIcon className="h-4 w-4 shrink-0 text-brand" />
          <span className="min-w-0 flex-1 truncate text-left">{currentItem.label}</span>
          <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-muted">
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
              <rect x="3" y="3" width="7" height="7" rx="1.5" />
              <rect x="14" y="3" width="7" height="7" rx="1.5" />
              <rect x="3" y="14" width="7" height="7" rx="1.5" />
              <rect x="14" y="14" width="7" height="7" rx="1.5" />
            </svg>
            Chuyển trang
          </span>
        </button>

        {mobileMenuOpen ? (
          <>
            <div
              className="fixed inset-0 z-40 bg-ink/35"
              onClick={() => setMobileMenuOpen(false)}
              aria-hidden
            />
            <div className="absolute inset-x-0 top-full z-50 border-b border-line bg-surface p-3 shadow-pop">
              <div className="mb-2 flex items-center justify-between px-1">
                <span className="text-xs font-semibold text-muted">Chuyển trang</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-md px-2 py-1 text-xs font-semibold text-muted hover:bg-subtle"
                >
                  Đóng ✕
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {navItems.map((item) => {
                  const href = `${base}${item.href}`;
                  const active = isActive(item.href);
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href || "home"}
                      href={href}
                      onClick={() => setMobileMenuOpen(false)}
                      className={`flex items-center gap-2.5 rounded-control border px-3 py-2.5 text-sm font-semibold transition-colors ${
                        active
                          ? "border-brand/30 bg-brand-soft text-brand"
                          : "border-line bg-canvas text-ink-2 hover:bg-subtle"
                      }`}
                    >
                      <Icon className={`h-4 w-4 shrink-0 ${active ? "text-brand" : "text-muted"}`} />
                      <span className="truncate">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          </>
        ) : null}
      </div>

      {resolved.status === "paused" ? (
        <div
          data-project-paused
          className="shrink-0 border-b border-warning/30 bg-warning-soft px-3 py-2 text-[13px] font-medium text-warning sm:px-6 lg:px-8"
        >
          Dự án đang tạm dừng: hệ thống vẫn ghi số liệu nhưng không phát sinh cảnh báo mới và không gửi thông báo.
        </div>
      ) : null}
      <main className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">{children}</main>

      <footer className="hidden sm:flex h-10 shrink-0 items-center justify-between gap-4 border-t border-line bg-surface px-4 text-xs text-muted sm:px-6 lg:px-8">
        <p className="truncate">
          © {vietnamNow().year} {resolved.customer} • {site.name}
          {site.tagline ? ` – ${site.tagline}` : ""}
        </p>
        <p className="hidden shrink-0 items-center gap-1.5 sm:flex">
          <span className="h-2 w-2 rounded-full bg-band-normal" />
          Dữ liệu thời gian thực
        </p>
      </footer>
    </div>
  );
}

function HomeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4 11 12 4l8 7v8a1 1 0 0 1-1 1h-5v-5H10v5H5a1 1 0 0 1-1-1v-8Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
    </svg>
  );
}

function ArrowLeftIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M19 12H5M11 18l-6-6 6-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function DiagramIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="5.5" r="2" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="6" cy="18.5" r="2" stroke="currentColor" strokeWidth="1.7" />
      <circle cx="18" cy="18.5" r="2" stroke="currentColor" strokeWidth="1.7" />
      <path d="M12 7.5v3M12 10.5H6v6M12 10.5h6v6" stroke="currentColor" strokeWidth="1.7" />
    </svg>
  );
}

function TrendIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M4 16.5 9 11l4 3.5 7-8" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M15 6.5h5v5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function CostIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.7" />
      <path d="M12 8v8M9.5 10.2c.6-.8 1.4-1.2 2.5-1.2 1.6 0 2.5.8 2.5 1.8s-.9 1.7-2.6 2.1c-1.8.4-2.6 1.1-2.6 2.2 0 1 .9 1.9 2.6 1.9 1.2 0 2-.4 2.6-1.2" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function LeafIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M5 19c3-1 8-6 8-13 6 2 8 8 6 13-4 0-9 1-14 0Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M9 16c2-3 4-7 5-11" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function AlertIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M12 4 3.5 19h17L12 4Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M12 10v5M12 17.4v.01" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function ReportIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M7 3.5h7l5 5V20a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
      <path d="M14 3.5V9h5.5M9 13h6M9 16.5h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
    </svg>
  );
}

function ConfigIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="3" stroke="currentColor" strokeWidth="1.7" />
      <path
        d="M12 4.5v1.4M12 18.1v1.4M19.5 12h-1.4M5.9 12H4.5M17.3 6.7l-1 1M7.7 16.3l-1 1M17.3 17.3l-1-1M7.7 7.7l-1-1"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}
