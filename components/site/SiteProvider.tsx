"use client";

import { createContext, useContext, type ReactNode } from "react";
import { DEFAULT_SITE, assetUrl, type SiteInfo } from "@/lib/site-settings";

const SiteContext = createContext<SiteInfo>(DEFAULT_SITE);

/** Cấu hình chung của website do server đưa xuống (app/layout.tsx); lưu xong gọi router.refresh() là cập nhật. */
export function SiteProvider({ site, children }: { site: SiteInfo; children: ReactNode }) {
  return <SiteContext.Provider value={site}>{children}</SiteContext.Provider>;
}

export function useSite() {
  return useContext(SiteContext);
}

export function BoltIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  );
}

/** Logo + tên ở đầu menu quản trị. */
export function SidebarBrand({
  site,
  logoSrc = assetUrl(site, "logo"),
  subtitle,
  collapsed = false,
}: {
  site: SiteInfo;
  logoSrc?: string;
  subtitle: string;
  collapsed?: boolean;
}) {
  // Logo đã có sẵn chữ: hiện to theo chiều ngang, không kèm tên.
  const wide = Boolean(logoSrc) && !site.showName && !collapsed;
  return (
    <div className={`flex min-w-0 items-center gap-3 ${collapsed ? "justify-center" : ""}`}>
      {logoSrc ? (
        <img
          src={logoSrc}
          alt={site.name}
          title={site.name}
          className={wide ? "h-10 max-w-[190px] object-contain object-left" : "h-9 w-9 shrink-0 rounded-lg object-contain"}
        />
      ) : (
        <div
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-sm shadow-emerald-700/20"
          title={site.name}
        >
          <BoltIcon className="h-5 w-5" />
        </div>
      )}
      {!collapsed && !wide ? (
        <div className="min-w-0">
          <span className="block truncate text-base leading-tight font-bold tracking-tight text-slate-900">{site.name}</span>
          {subtitle ? <p className="mt-0.5 truncate text-[11px] font-medium tracking-wide text-slate-400">{subtitle}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Logo + tên ở trang đăng nhập (nền tối). */
export function LoginBrand({
  site,
  logoSrc = assetUrl(site, "logo"),
  darkSrc = assetUrl(site, "logoDark"),
}: {
  site: SiteInfo;
  logoSrc?: string;
  darkSrc?: string;
}) {
  const src = darkSrc || logoSrc;
  const wide = Boolean(src) && !site.showName;
  return (
    <div className="relative z-10 flex min-w-0 items-center gap-3">
      {src ? (
        <img
          src={src}
          alt={site.name}
          // Chưa có logo nền tối: lót nền trắng để logo thường vẫn đọc được.
          className={`${wide ? "h-12 max-w-[240px] object-left" : "h-10 w-10 shrink-0"} object-contain ${
            darkSrc ? "" : "rounded-xl bg-white p-1"
          }`}
        />
      ) : (
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-tr from-emerald-500 to-cyan-400 p-0.5">
          <div className="flex h-full w-full items-center justify-center rounded-[10px] bg-[#090d16]">
            <BoltIcon className="h-5 w-5 text-emerald-400" />
          </div>
        </div>
      )}
      {wide ? null : (
        <div className="min-w-0">
          <p className="truncate text-lg leading-tight font-bold tracking-tight text-white">{site.name}</p>
          {site.tagline ? <p className="truncate text-xs text-slate-400">{site.tagline}</p> : null}
        </div>
      )}
    </div>
  );
}
