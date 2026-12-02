"use client";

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
  new: { label: "Mới", className: "bg-emerald-50 text-emerald-700" },
  improve: { label: "Cải tiến", className: "bg-sky-50 text-sky-700" },
  fix: { label: "Sửa lỗi", className: "bg-amber-50 text-amber-700" },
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
    <div className="mx-auto max-w-[900px] space-y-5 p-4 font-sans sm:p-6 lg:p-8">
      <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">About</h1>

      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center gap-4">
          {logo ? (
            <img src={logo} alt={site.name} className="h-14 max-w-[160px] shrink-0 object-contain" />
          ) : (
            <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white">
              <BoltIcon className="h-7 w-7" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-lg leading-tight font-bold break-words text-slate-900">{site.name}</p>
            {site.tagline ? <p className="text-sm text-slate-500">{site.tagline}</p> : null}
          </div>
          <span className="rounded-full bg-slate-900 px-3 py-1 text-sm font-semibold text-white tabular-nums">v{APP_VERSION}</span>
        </div>
        {site.description ? <p className="mt-4 text-sm leading-relaxed text-slate-600">{site.description}</p> : null}
        <dl className="mt-4 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-3">
          {info.map((item) => (
            <div key={item.label} className="min-w-0">
              <dt className="text-xs font-semibold text-slate-400">{item.label}</dt>
              <dd className="mt-0.5 text-sm font-medium break-words text-slate-800 tabular-nums">{item.value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 text-xs text-slate-400">{copyrightText(site, vietnamNow().year)}</p>
      </section>

      {admin && history ? (
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
        <h2 className="mb-4 text-[15px] font-semibold text-slate-800">Lịch sử cập nhật</h2>
        <ol className="divide-y divide-slate-100">
          {releases.map((release, index) => (
            <li key={release.version} className="grid gap-2 py-4 first:pt-0 last:pb-0 sm:grid-cols-[130px_minmax(0,1fr)]">
              <div>
                <p className="flex items-center gap-2 text-sm font-bold text-slate-900 tabular-nums">
                  v{release.version}
                  {index === 0 ? (
                    <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-white">Đang dùng</span>
                  ) : null}
                </p>
                <p className="text-xs text-slate-400 tabular-nums">{formatCivilDate(release.date)}</p>
              </div>
              <ul className="space-y-1.5">
                {release.changes.map((change) => (
                  <li key={change.text} className="flex items-start gap-2 text-sm leading-relaxed text-slate-700">
                    <span
                      className={`mt-0.5 w-16 shrink-0 rounded-md px-1.5 py-0.5 text-center text-[11px] leading-4 font-semibold ${KIND[change.kind].className}`}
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
            className="mt-4 h-9 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            {all ? "Thu gọn" : `Xem tất cả ${history.length} phiên bản`}
          </button>
        ) : null}
      </section>
      ) : null}
    </div>
  );
}
