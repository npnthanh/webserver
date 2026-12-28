"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { logout } from "@/lib/auth";
import { useAuth } from "@/components/auth/useAuth";
import { SidebarBrand, useSite } from "@/components/site/SiteProvider";
import { useSidebar } from "@/components/layout/SidebarContext";
import { hasPermission, isAdminRole, type Permission } from "@/lib/permissions";
import { matchProjectConfig, projectConfigPath, type ProjectConfigModule } from "@/lib/project-config";
import { APP_VERSION } from "@/lib/version";
import { getProject, hydrateProjects, type Project } from "@/lib/projects";

type NavTone = "ops" | "lib" | "admin";

/** Ô biểu tượng: màu theo nhóm menu (biến --nav-* trong globals.css). */
const TONE_ICON: Record<NavTone, string> = {
  ops: "bg-nav-ops-soft text-nav-ops",
  lib: "bg-nav-lib-soft text-nav-lib",
  admin: "bg-nav-admin-soft text-nav-admin",
};

const navGroups: {
  group: string;
  /** Tên nhóm ngắn hiện trên đầu trang: "Vận hành / Danh sách dự án". */
  crumb: string;
  tone: NavTone;
  items: { href: string; label: string; icon: typeof ChartIcon; permission?: Permission; staffHref?: string; badge?: string }[];
}[] = [
  {
    group: "VẬN HÀNH & GIÁM SÁT",
    crumb: "Vận hành",
    tone: "ops",
    items: [
      {
        href: "/",
        label: "Danh sách dự án",
        icon: FolderIcon,
      },
      {
        href: "/thiet-bi",
        label: "Danh sách đồng hồ",
        icon: GaugeIcon,
        permission: "devices.view",
      },
      {
        href: "/gateway",
        label: "Danh sách Gateway",
        icon: GatewayIcon,
        permission: "gateway.view",
      },
    ],
  },
  {
    group: "CẤU HÌNH & THƯ VIỆN",
    crumb: "Cấu hình & thư viện",
    tone: "lib",
    items: [
      {
        href: "/cau-hinh/loai-diem-do",
        label: "Loại đồng hồ (MT)",
        icon: ShapesIcon,
        permission: "meterTypes.view",
      },
      {
        href: "/cau-hinh/loai-dong-ho",
        label: "Thư viện đồng hồ (MM)",
        icon: BookIcon,
        permission: "libraries.view",
      },
      {
        href: "/cau-hinh/ma-canh-bao",
        label: "Mã cảnh báo gateway",
        icon: CodeIcon,
        permission: "libraries.view",
      },
      {
        href: "/cau-hinh/thu-vien-canh-bao",
        label: "Thư viện cảnh báo",
        icon: AlertLibraryIcon,
        permission: "libraries.view",
      },
      {
        href: "/cau-hinh/thu-vien-chi-phi",
        label: "Thư viện chi phí",
        icon: CostLibraryIcon,
        permission: "libraries.view",
      },
      {
        href: "/cau-hinh/thu-vien-bao-cao",
        label: "Thư viện báo cáo",
        icon: ReportConfigIcon,
        permission: "libraries.view",
      },
      {
        href: "/he-so-phat-thai",
        label: "Hệ số phát thải",
        icon: EmissionIcon,
        permission: "emissionFactors.view",
      },
    ],
  },
  {
    group: "QUẢN TRỊ",
    crumb: "Quản trị",
    tone: "admin",
    items: [
      {
        href: "/tai-khoan",
        label: "Quản trị người dùng",
        icon: AccountIcon,
        permission: "users.view",
      },
      {
        // Cấu hình chung + phân quyền: chỉ Admin. Vai trò chỉ có quyền thông báo thì vào thẳng tab đó.
        href: "/cau-hinh/website",
        label: "Cấu hình website",
        icon: PermissionIcon,
        permission: "notifications.view",
        staffHref: "/cau-hinh/website/thong-bao",
      },
      {
        href: "/about",
        label: "About",
        icon: InfoIcon,
        badge: `v${APP_VERSION}`,
      },
    ],
  },
];

const configItems: { module: ProjectConfigModule; label: string; icon: typeof ChartIcon }[] = [
  { module: "project-info", label: "Thông tin dự án", icon: EditProjectIcon },
  { module: "home", label: "Cấu hình trang chủ", icon: ChartIcon },
  { module: "points", label: "Cấu hình điểm đo", icon: MeterConfigIcon },
  { module: "ghg", label: "Cấu hình khí nhà kính", icon: EmissionIcon },
  { module: "alerts", label: "Cấu hình cảnh báo", icon: AlertConfigIcon },
  { module: "cost", label: "Cấu hình chi phí", icon: CostLibraryIcon },
  { module: "reports", label: "Cấu hình báo cáo", icon: ReportConfigIcon },
];

function isNavActive(href: string, pathname: string) {
  return href === "/"
    ? pathname === "/" || pathname.startsWith("/tao-du-an")
    : pathname === href || pathname.startsWith(`${href}/`);
}

/**
 * Vị trí trang hiện tại theo menu (nhóm / trang), hiện trên đầu trang. Không khớp mục nào thì trả null.
 * `href` là trang cấp trên để bấm về; nhóm menu thường không có trang riêng nên không có.
 */
export function navCrumb(pathname: string): { group: string; page: string; href?: string } | null {
  const config = matchProjectConfig(pathname);
  if (config) {
    const item = configItems.find((entry) => entry.module === config.module);
    if (!item) return null;
    return config.module === "project-info"
      ? { group: "Quản lý dự án", page: item.label, href: "/" }
      : { group: "Cấu hình dự án", page: item.label, href: projectConfigPath(config.projectId, "project-info") };
  }
  for (const group of navGroups) {
    const item = group.items.find((entry) => isNavActive(entry.href, pathname));
    if (item) return { group: group.crumb, page: item.label };
  }
  return null;
}

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const { session } = useAuth();
  const { mobileOpen, setMobileOpen, collapsed, toggleCollapsed } = useSidebar();
  const config = matchProjectConfig(pathname);
  const [project, setProject] = useState<Project | undefined>(() =>
    config ? getProject(config.projectId) : undefined,
  );

  useEffect(() => {
    if (!config) {
      setProject(undefined);
      return;
    }
    let active = true;
    void hydrateProjects().then((projects) => {
      if (active) setProject(projects.find((item) => item.id === config.projectId) ?? getProject(config.projectId));
    });
    return () => {
      active = false;
    };
  }, [config?.projectId]);

  const handleLinkClick = () => {
    setMobileOpen(false);
  };

  const handleLogout = () => {
    logout();
    router.replace("/dang-nhap");
  };

  return (
    <>
      {/* Mobile Backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-ink/50 backdrop-blur-xs transition-opacity lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Mobile Drawer */}
      <aside
        className={`app-shell fixed inset-y-0 left-0 z-50 flex w-[280px] max-w-[85vw] flex-col font-sans shadow-2xl transition-transform duration-300 ease-in-out lg:hidden ${
          mobileOpen ? "translate-x-0" : "-translate-x-full pointer-events-none"
        }`}
      >
        <SidebarBody
          pathname={pathname}
          config={config}
          project={project}
          session={session}
          isMobile={true}
          collapsed={false}
          onClose={() => setMobileOpen(false)}
          onLinkClick={handleLinkClick}
          onLogout={handleLogout}
        />
      </aside>

      {/* Desktop / Laptop Static Sidebar */}
      <aside
        className={`hidden lg:flex h-full shrink-0 flex-col font-sans transition-[width] duration-200 ease-in-out ${
          collapsed ? "w-[72px]" : "w-[272px]"
        }`}
      >
        <SidebarBody
          pathname={pathname}
          config={config}
          project={project}
          session={session}
          isMobile={false}
          collapsed={collapsed}
          onToggleCollapse={toggleCollapsed}
          onLinkClick={handleLinkClick}
          onLogout={handleLogout}
        />
      </aside>
    </>
  );
}

// ---------------- Reusable Sidebar Body ----------------

function SidebarBody({
  pathname,
  config,
  project,
  session,
  isMobile,
  collapsed,
  onClose,
  onToggleCollapse,
  onLinkClick,
  onLogout,
}: {
  pathname: string;
  config: ReturnType<typeof matchProjectConfig>;
  project?: Project;
  session: ReturnType<typeof useAuth>["session"];
  isMobile: boolean;
  collapsed: boolean;
  onClose?: () => void;
  onToggleCollapse?: () => void;
  onLinkClick: () => void;
  onLogout: () => void;
}) {
  const card = `flex shrink-0 flex-col gap-[calc(var(--sb)*2)] rounded-2xl border border-shell-card-line bg-shell-card py-[calc(var(--sb)*10)] shadow-[0_2px_8px_rgb(15_31_26_/_0.04)] ${
    collapsed ? "px-1.5" : "px-2.5"
  }`;
  const groupLabel = "px-2 pb-[calc(var(--sb)*6)] text-[clamp(10px,calc(var(--sb)*11),11px)] leading-[calc(var(--sb)*18)] font-semibold tracking-[0.03em] text-shell-muted";
  const link = (item: { href: string; label: string; icon: typeof ChartIcon }, active: boolean, tone: NavTone) => {
    const Icon = item.icon;
    return (
      <Link
        key={item.href}
        href={item.href}
        onClick={onLinkClick}
        title={collapsed ? item.label : undefined}
        aria-current={active ? "page" : undefined}
        className={`flex h-[calc(var(--sb)*40)] items-center rounded-xl text-[clamp(12px,calc(var(--sb)*15.5),14px)] transition-colors ${
          collapsed ? "justify-center" : "gap-2.5 px-2"
        } ${active ? "nav-active font-medium text-white" : "text-shell-ink hover:bg-shell-item-hover"}`}
      >
        <span
          className={`flex size-[min(28px,calc(var(--sb)*32))] shrink-0 items-center justify-center rounded-lg ${active ? "bg-white/20 text-white" : TONE_ICON[tone]}`}
        >
          <Icon className="size-[60%]" />
        </span>
        {!collapsed && <span className="min-w-0 truncate">{item.label}</span>}
      </Link>
    );
  };
  return (
    <div className="flex h-full flex-col">
      {/* Menu điện thoại: logo + nút đóng. Máy tính: logo nằm trên đầu trang (Header). */}
      {isMobile ? (
        <div className="flex h-16 shrink-0 items-center justify-between pl-6 pr-3">
          <ShellBrand onClick={onLinkClick} />
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-control text-shell-ink hover:bg-shell-hover transition-colors"
            aria-label="Đóng menu"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>
      ) : null}

      {/* Menu cố định, không cuộn: --sb là "1px co giãn" theo chiều cao còn lại (container size), mọi kích thước dọc nhân với nó.
          Chỉ khi màn hình quá thấp (dưới khoảng 490px) mới cho cuộn để không mất mục nào. */}
      <div className="min-h-0 flex-1 [container-type:size]">
      <div className="flex h-full flex-col [--sb:clamp(0.5px,calc((100cqh-32px)/775),1.1px)]">
      {/* Navigation: mỗi nhóm một thẻ trắng mờ */}
      <div className={`flex min-h-0 flex-1 flex-col gap-[calc(var(--sb)*12)] overflow-y-auto scrollbar-none pt-1 pb-[calc(var(--sb)*8)] ${collapsed ? "px-2" : "px-3"}`}>
        {config ? (
          <>
            {!collapsed && project && (
              <div className={`${card} px-4! py-3!`}>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-brand">Dự án hiện tại</span>
                  <span className="font-mono text-xs text-shell-muted">{project.id}</span>
                </div>
                <p className="mt-0.5 truncate text-sm font-semibold text-shell-ink">{project.name}</p>
              </div>
            )}
            <nav className={card} aria-label={config.module === "project-info" ? "Quản lý dự án" : "Module cấu hình"}>
              {!collapsed && (
                <p className={groupLabel}>{config.module === "project-info" ? "QUẢN LÝ DỰ ÁN" : "MODULE CẤU HÌNH"}</p>
              )}
              {configItems.map((item) =>
                link(
                  { ...item, href: projectConfigPath(config.projectId, item.module) },
                  config.module === item.module,
                  "lib",
                ),
              )}
            </nav>
          </>
        ) : (
          navGroups.map((group) => {
            // About nằm riêng ở chân thanh bên.
            const items = group.items.filter(
              (item) => !item.badge && (!item.permission || hasPermission(session, item.permission)),
            );
            if (!items.length) return null;
            return (
              <nav key={group.group} className={card} aria-label={group.crumb}>
                {!collapsed && <p className={groupLabel}>{group.group}</p>}
                {items.map((item) =>
                  link(
                    { ...item, href: item.staffHref && !isAdminRole(session) ? item.staffHref : item.href },
                    isNavActive(item.href, pathname),
                    group.tone,
                  ),
                )}
              </nav>
            );
          })
        )}
      </div>

      {/* Chân thanh bên: About + phiên bản (hoặc nút về danh sách khi đang cấu hình dự án), thẻ tài khoản */}
      <div className={`flex shrink-0 flex-col gap-[calc(var(--sb)*8)] pb-[calc(var(--sb)*12)] ${collapsed ? "px-2" : "px-3"}`}>
        {(() => {
          const foot = config
            ? { href: "/", label: "Về danh sách dự án", icon: FolderIcon, badge: undefined }
            : navGroups.flatMap((group) => group.items).find((item) => item.badge);
          if (!foot) return null;
          const active = !config && isNavActive(foot.href, pathname);
          const Icon = foot.icon;
          return (
            <Link
              href={foot.href}
              onClick={onLinkClick}
              title={collapsed ? foot.label : undefined}
              aria-current={active ? "page" : undefined}
              className={`flex h-[calc(var(--sb)*36)] items-center rounded-xl text-[clamp(12px,calc(var(--sb)*14.5),13px)] transition-colors ${collapsed ? "justify-center" : "gap-2 px-3"} ${
                active ? "nav-active font-medium text-white" : "text-shell-ink hover:bg-shell-hover"
              }`}
            >
              <Icon className="h-[18px] w-[18px] shrink-0" />
              {!collapsed && <span>{foot.label}</span>}
              {!collapsed && foot.badge ? (
                <span className={`ml-auto text-xs tabular-nums ${active ? "text-white/85" : "text-shell-muted"}`}>{foot.badge}</span>
              ) : null}
            </Link>
          );
        })()}

        {/* User Card with One-Click Logout */}
        <div
          className={`flex items-center rounded-2xl border border-shell-card-line bg-shell-card ${
            collapsed ? "justify-center p-[calc(var(--sb)*6)]" : "justify-between px-2.5 py-[calc(var(--sb)*8)]"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex size-[clamp(24px,calc(var(--sb)*34),32px)] shrink-0 items-center justify-center rounded-full bg-brand font-bold text-white text-xs uppercase">
              {session?.username ? session.username.slice(0, 2) : "AD"}
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <p className="truncate text-[13px] font-semibold text-shell-ink leading-tight">
                  {session?.username ?? "Quản trị viên"}
                </p>
                <p className="truncate text-xs leading-tight text-shell-muted">
                  {session?.role ?? "Hệ thống EMS"}
                </p>
              </div>
            )}
          </div>
          {!collapsed && (
            <button
              type="button"
              onClick={onLogout}
              className="flex size-[clamp(24px,calc(var(--sb)*34),32px)] items-center justify-center rounded-control text-shell-muted hover:bg-danger-soft hover:text-danger transition-colors"
              title="Đăng xuất"
              aria-label="Đăng xuất"
            >
              <LogoutIcon className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
      </div>
      </div>
    </div>
  );
}

/** Logo + tên website (bấm về danh sách dự án). Dòng phụ đổi theo khu đang mở: quản lý / cấu hình dự án. */
export function ShellBrand({ collapsed = false, onClick }: { collapsed?: boolean; onClick?: () => void }) {
  const site = useSite();
  const pathname = usePathname();
  const config = matchProjectConfig(pathname);
  return (
    <Link href="/" onClick={onClick} aria-label={`${site.name} – về trang chủ`} className="min-w-0 rounded-lg transition-opacity hover:opacity-80">
      <SidebarBrand
        site={site}
        collapsed={collapsed}
        subtitle={config?.module === "project-info" ? "QUẢN LÝ DỰ ÁN" : config ? "CẤU HÌNH DỰ ÁN" : site.tagline}
      />
    </Link>
  );
}

// ---------------- SVG Icons ----------------

function CloseIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

function ChartIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 3v18h18" />
      <path d="m19 9-5 5-4-4-3 3" />
    </svg>
  );
}

function FolderIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 7a2 2 0 0 1 2-2h4l2.5 2.5H19a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
    </svg>
  );
}

function GaugeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5.6 18.5a9 9 0 1 1 12.8 0" />
      <path d="m12 13.5 4-4.5" />
      <circle cx="12" cy="13.5" r="1.4" />
    </svg>
  );
}

function ShapesIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="m12 3 4.2 7H7.8L12 3Z" />
      <rect x="4" y="14" width="6.5" height="6.5" rx="1" />
      <circle cx="17" cy="17.25" r="3.4" />
    </svg>
  );
}

function BookIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 6.5C10 5 7 4.6 3 5v13c4-.4 7 0 9 1.5 2-1.5 5-1.9 9-1.5V5c-4-.4-7 0-9 1.5Z" />
      <path d="M12 6.5v13" />
    </svg>
  );
}

function CodeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="m8.5 7-5 5 5 5M15.5 7l5 5-5 5" />
    </svg>
  );
}

function EditProjectIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L8 18l-4 1 1-4Z" />
    </svg>
  );
}

function MeterConfigIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="4" y="5" width="16" height="14" rx="2" />
      <path d="M8 15V9M12 15v-4M16 15v-6" />
    </svg>
  );
}

function InfoIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

function AlertConfigIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 4 3.5 19h17L12 4Z" />
      <path d="M12 10v5M12 17.4v.01" />
    </svg>
  );
}

function AlertLibraryIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 8a6 6 0 0 1 12 0c0 6 2.5 8 2.5 8h-17S6 14 6 8Z" />
      <path d="M10.3 20a1.94 1.94 0 0 0 3.4 0" />
      <path d="M12 7v4M12 13.5v.01" />
    </svg>
  );
}

function CostLibraryIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.5" />
      <path d="M6.5 9.5v.01M17.5 14.5v.01" />
    </svg>
  );
}

function ReportConfigIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </svg>
  );
}

function GatewayIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="13" width="18" height="7" rx="2" />
      <path d="M7 16.5h.01M10.5 16.5h.01" strokeWidth="2.4" />
      <path d="M16.5 13V9.5M13.8 7.6a3.8 3.8 0 0 1 5.4 0M11.8 5a6.7 6.7 0 0 1 9.4 0" />
    </svg>
  );
}

function EmissionIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" />
      <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" />
    </svg>
  );
}

function AccountIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function PermissionIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3 5 6v5c0 4.4 3 8.3 7 9.5 4-1.2 7-5.1 7-9.5V6l-7-3Z" />
      <path d="m9.5 12 1.8 1.8 3.4-3.6" />
    </svg>
  );
}

function LogoutIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <polyline points="16 17 21 12 16 7" />
      <line x1="21" y1="12" x2="9" y2="12" />
    </svg>
  );
}
