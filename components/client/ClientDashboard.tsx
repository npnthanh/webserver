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
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-extrabold tracking-[-0.02em] text-ink sm:text-[30px]">{project.customer}</h1>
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
