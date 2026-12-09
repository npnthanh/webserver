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
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-brand text-white"
          title={site.name}
        >
          <BoltIcon className="h-5 w-5" />
        </div>
      )}
      {!collapsed && !wide ? (
        <div className="min-w-0">
          <span className="block truncate text-[15px] leading-tight font-bold tracking-tight text-ink">{site.name}</span>
          {subtitle ? <p className="mt-0.5 truncate text-xs text-muted">{subtitle}</p> : null}
        </div>
      ) : null}
    </div>
  );
}
