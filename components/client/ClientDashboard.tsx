"use client";

import { useEffect, useRef, useState } from "react";
import { DashboardView } from "@/components/client/dashboard/DashboardView";
import { MonthPicker } from "@/components/client/dashboard/MonthPicker";
import { useDashboardBase, useDashboardContext } from "@/components/client/dashboard/useDashboardData";
import type { Project } from "@/lib/projects";
import { vietnamFromStored, vietnamNow } from "@/lib/vietnam-time";

/** Trang chủ dự án: bố cục và dữ liệu theo cấu hình quản trị viên đặt ở Sửa dự án → Cấu hình trang chủ. */
export function ClientDashboard({ project }: { project: Project }) {
  const { base, failed, tick } = useDashboardBase(project);
  const [period, setPeriod] = useState(() => {
    const now = vietnamNow();
    return { year: now.year, month: now.month };
  });
  const aligned = useRef(false);
  const { context, error } = useDashboardContext(project.id, base, base?.config ?? null, period.year, period.month, tick);

  const lastAt = base ? Object.values(base.latest).map((sample) => sample.at).sort().at(-1) : undefined;
  const last = lastAt ? vietnamFromStored(lastAt) : null;

  // Dự án ngừng gửi dữ liệu từ tháng trước: mở thẳng tháng có dữ liệu cuối cùng.
  useEffect(() => {
    if (aligned.current || !base) return;
    aligned.current = true;
    if (!last) return;
    const timer = window.setTimeout(
      () => setPeriod((current) => (current.year === last.year && current.month === last.month ? current : { year: last.year, month: last.month })),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [base, last]);

  return (
    <div className="min-h-full bg-canvas">
      <div className="mx-auto flex w-full max-w-[1920px] flex-col gap-4 px-3 py-4 sm:px-6 sm:py-7 lg:px-8">
        {/* Khung tên dự án: nền gradient xanh đậm, đường cong và quầng sáng mờ (chỉ trang trí, không đổi nội dung). */}
        <div className="relative isolate flex min-h-[96px] flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-5 shadow-[0_10px_30px_-12px_rgba(10,60,40,0.55)] sm:min-h-[112px] sm:px-8">
          <div aria-hidden className="hero-banner pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-2xl">
            <div className="hero-glow absolute -top-24 -left-16 h-64 w-64 rounded-full bg-emerald-300/30 blur-3xl" />
            <div className="hero-sheen absolute inset-y-0 left-0 w-1/4 bg-gradient-to-r from-transparent via-white/10 to-transparent" />
            <svg className="absolute inset-y-0 right-0 h-full w-[60%]" viewBox="0 0 600 160" preserveAspectRatio="none" fill="none">
              <path d="M120 170 C 220 60, 360 -10, 620 20" stroke="rgba(255,255,255,0.14)" strokeWidth="1.2" />
              <path d="M260 170 C 330 90, 450 40, 620 70" stroke="rgba(255,255,255,0.10)" strokeWidth="1.2" />
              <path d="M400 -10 C 440 60, 520 130, 620 150" stroke="rgba(255,255,255,0.12)" strokeWidth="1.2" />
              <ellipse cx="560" cy="80" rx="150" ry="190" stroke="rgba(255,255,255,0.07)" strokeWidth="1.2" />
            </svg>
          </div>
          <h1 className="text-2xl font-extrabold tracking-[-0.02em] text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.25)] sm:text-[30px]">
            {project.customer}
          </h1>
          <div className="flex flex-wrap items-center gap-2.5">
            <MonthPicker month={period.month} year={period.year} onChange={(month, year) => setPeriod({ month, year })} />
          </div>
        </div>
        {failed || error ? (
          <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
            Không tải được số liệu mới nhất. Hệ thống sẽ tự thử lại.
          </p>
        ) : null}
        {base ? (
          <DashboardView projectId={project.id} config={base.config} base={base} context={context} />
        ) : (
          <p className="py-20 text-center text-sm text-muted">Đang tải trang chủ...</p>
        )}
      </div>
    </div>
  );
}
