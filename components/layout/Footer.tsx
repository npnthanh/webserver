"use client";

import { useSite } from "@/components/site/SiteProvider";
import { copyrightText } from "@/lib/site-settings";
import { vietnamNow } from "@/lib/vietnam-time";

export function Footer() {
  const site = useSite();
  const links = [
    { label: "Chính sách bảo mật", href: site.privacyUrl },
    { label: "Điều khoản sử dụng", href: site.termsUrl },
    { label: "Hỗ trợ kỹ thuật", href: site.supportUrl },
    { label: site.hotline ? `Hotline: ${site.hotline}` : "", href: site.hotline ? `tel:${site.hotline.replace(/[^\d+]/g, "")}` : "" },
    { label: site.email, href: site.email ? `mailto:${site.email}` : "" },
  ].filter((item) => item.label && item.href);
  return (
    <footer className="flex flex-col sm:flex-row shrink-0 items-center justify-between gap-2 py-3 sm:py-0 sm:min-h-12 border-t border-line bg-surface px-4 sm:px-6 lg:px-8 text-xs text-muted text-center sm:text-left">
      <p>{copyrightText(site, vietnamNow().year)}</p>
      {links.length ? (
        <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-5 text-xs">
          {links.map((item) => (
            <a
              key={item.label}
              href={item.href}
              {...(/^https?:/i.test(item.href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}
              className="hover:text-brand transition-colors"
            >
              {item.label}
            </a>
          ))}
        </div>
      ) : null}
    </footer>
  );
}
