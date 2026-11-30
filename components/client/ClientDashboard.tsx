"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth/useAuth";
import { DashboardView } from "@/components/client/dashboard/DashboardView";
import { MonthPicker } from "@/components/client/dashboard/MonthPicker";
import { useDashboardBase, useDashboardContext } from "@/components/client/dashboard/useDashboardData";
import { hasPermission } from "@/lib/permissions";
import type { Project } from "@/lib/projects";
import { vietnamFromStored, vietnamNow } from "@/lib/vietnam-time";

/** Trang chủ dự án: bố cục và dữ liệu theo cấu hình quản trị viên đặt ở Sửa dự án → Cấu hình trang chủ. */
export function ClientDashboard({ project }: { project: Project }) {
  const { session } = useAuth();
  const canConfigure = session?.portal === "admin" && hasPermission(session, "projects.update");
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

  const today = vietnamNow().date;
  return (
    <div className="min-h-full bg-[#f4f6f8]">
      <div className="mx-auto flex max-w-[1320px] flex-col gap-4 px-3 py-4 sm:px-6 sm:py-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-extrabold tracking-[-0.02em] text-slate-900 sm:text-[30px]">{project.customer}</h1>
          <div className="flex flex-wrap items-center gap-2.5">
            {last ? (
              <span className="text-[13px] text-slate-500">
                Cập nhật {last.date === today ? last.label.slice(11, 16) : last.label.slice(0, 16)}
              </span>
            ) : null}
            {canConfigure ? (
              <Link
                href={`/chinh-sua-du-an/${encodeURIComponent(project.id)}/trang-chu`}
                className="inline-flex h-10 items-center rounded-[10px] border border-slate-200 bg-white px-3.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cấu hình
              </Link>
            ) : null}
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
          <p className="py-20 text-center text-sm text-slate-400">Đang tải trang chủ...</p>
        )}
      </div>
    </div>
  );
}
