"use client";

import { PAGE_CONTAINER, PageHeader } from "@/components/ui/PageHeader";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/useAuth";
import { BoltIcon, useSite } from "@/components/site/SiteProvider";
import type { ChangeKind, Release } from "@/lib/changelog";
import { dbFetch } from "@/lib/db-client";
import { isAdminRole } from "@/lib/permissions";
import { APP_RELEASE_DATE, APP_VERSION } from "@/lib/version";
import { assetUrl, copyrightText } from "@/lib/site-settings";
import { formatCivilDate, vietnamNow } from "@/lib/vietnam-time";

const KIND: Record<ChangeKind, { label: string; className: string }> = {
  new: { label: "Mới", className: "bg-brand-soft text-brand" },
  improve: { label: "Cải tiến", className: "bg-info-soft text-info" },
  fix: { label: "Sửa lỗi", className: "bg-caution-soft text-caution" },
};
/** Số bản hiện lúc đầu. */
const FIRST = 5;

export function AboutPage() {
  const site = useSite();
  const { session } = useAuth();
  const admin = isAdminRole(session);
  const [all, setAll] = useState(false);
  /** Lịch sử cập nhật: chỉ Admin, server mới gửi. */
  const [history, setHistory] = useState<Release[] | null>(null);
  const logo = assetUrl(site, "logo");
  const releases = all ? (history ?? []) : (history ?? []).slice(0, FIRST);

  useEffect(() => {
    if (!admin) return;
    let active = true;
    dbFetch<Release[]>("changelog")
      .then((list) => {
        if (active) setHistory(list);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [admin]);
  const info = [
    { label: "Phiên bản", value: APP_VERSION },
    { label: "Ngày phát hành", value: formatCivilDate(APP_RELEASE_DATE) },
    ...(site.hotline ? [{ label: "Hotline", value: site.hotline }] : []),
    ...(site.email ? [{ label: "Email hỗ trợ", value: site.email }] : []),
  ];

  return (
    <div className={PAGE_CONTAINER}>
      <PageHeader title="About" />

      {/* Cùng độ rộng các trang khác: thông tin bên trái, lịch sử cập nhật bên phải (màn hình rộng). */}
      <div className={`grid items-start gap-5 ${admin && history ? "xl:grid-cols-[minmax(0,400px)_minmax(0,1fr)]" : ""}`}>

      <section className="rounded-card border border-line/70 bg-surface p-5 shadow-card">
        <div className="flex flex-wrap items-center gap-4">
          {logo ? (
            <img src={logo} alt={site.name} className="h-14 max-w-[160px] shrink-0 object-contain" />
          ) : (
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-brand text-white">
              <BoltIcon className="h-7 w-7" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-lg leading-tight font-semibold break-words text-ink">{site.name}</p>
            {site.tagline ? <p className="text-sm text-muted">{site.tagline}</p> : null}
          </div>
          <span className="rounded-full bg-ok-soft px-3 py-1 text-sm font-semibold text-ok tabular-nums">v{APP_VERSION}</span>
        </div>
        {site.description ? <p className="mt-4 text-sm leading-relaxed text-ink-2">{site.description}</p> : null}
        <dl className={`mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-3 ${admin && history ? "xl:grid-cols-2" : ""}`}>
          {info.map((item) => (
            <div key={item.label} className="min-w-0">
              <dt className="text-xs font-semibold text-muted">{item.label}</dt>
              <dd className="mt-0.5 text-sm font-medium break-words text-ink tabular-nums">{item.value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs text-muted">{copyrightText(site, vietnamNow().year)}</p>
      </section>

      {admin && history ? (
      <section className="rounded-card border border-line/70 bg-surface p-5 shadow-card">
        <h2 className="mb-4 text-[17px] leading-6 font-semibold text-ink">Lịch sử cập nhật</h2>
        <ol className="divide-y divide-line">
          {releases.map((release, index) => (
            <li key={release.version} className="grid gap-2 py-4 first:pt-0 last:pb-0 sm:grid-cols-[130px_minmax(0,1fr)]">
              <div>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-semibold text-ink tabular-nums">
                  v{release.version}
                  {index === 0 ? (
                    <span className="rounded-full bg-ok-soft px-2 py-0.5 text-xs font-medium whitespace-nowrap text-ok">Đang dùng</span>
                  ) : null}
                </p>
                <p className="text-xs text-muted tabular-nums">{formatCivilDate(release.date)}</p>
              </div>
              <ul className="space-y-1.5">
                {release.changes.map((change) => (
                  <li key={change.text} className="flex items-start gap-2 text-sm leading-relaxed text-ink-2">
                    <span
                      className={`mt-0.5 w-16 shrink-0 rounded-full px-1.5 py-0.5 text-center text-xs leading-4 font-semibold ${KIND[change.kind].className}`}
                    >
                      {KIND[change.kind].label}
                    </span>
                    <span className="min-w-0">{change.text}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
        {history.length > FIRST ? (
          <button
            type="button"
            onClick={() => setAll((value) => !value)}
            className="mt-4 h-9 rounded-control border border-line px-3 text-[13px] font-medium text-ink hover:bg-subtle bg-surface shadow-xs"
          >
            {all ? "Thu gọn" : `Xem tất cả ${history.length} phiên bản`}
          </button>
        ) : null}
      </section>
      ) : null}
      </div>
    </div>
  );
}
