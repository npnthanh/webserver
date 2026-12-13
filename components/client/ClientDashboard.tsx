"use client";

import { useEffect, useRef, useState } from "react";
import { DashboardView } from "@/components/client/dashboard/DashboardView";
import { MonthPicker } from "@/components/client/dashboard/MonthPicker";
import { useDashboardBase, useDashboardContext } from "@/components/client/dashboard/useDashboardData";
import type { Project } from "@/lib/projects";
import { vietnamFromStored, vietnamNow } from "@/lib/vietnam-time";

/** Sóng điện 3 pha (L1, L2, L3 lệch nhau 120°) vẽ trên khung tên dự án: 4 chu kỳ trên bề rộng 1200. */
const PHASE_PATHS = [0, 1, 2].map((phase) => {
  const points: string[] = [];
  for (let x = 0; x <= 1200; x += 8) {
    const y = 80 - 38 * Math.sin((x / 300) * 2 * Math.PI - (phase * 2 * Math.PI) / 3);
    points.push(`${x === 0 ? "M" : "L"}${x} ${y.toFixed(1)}`);
  }
  return points.join(" ");
});
/**
 * Độ dài thật của sóng (đơn vị viewBox) cho xung sáng: không dùng pathLength vì cùng vector-effect="non-scaling-stroke"
 * thì trình duyệt tính sai độ dài nét đứt trên màn hình rộng (sóng bị đứt giữa chừng).
 */
const PULSE_LEN = (() => {
  let total = 0;
  let prev: [number, number] | null = null;
  for (let x = 0; x <= 1200; x += 8) {
    const y = 80 - 38 * Math.sin((x / 300) * 2 * Math.PI);
    if (prev) total += Math.hypot(x - prev[0], y - prev[1]);
    prev = [x, y];
  }
  return Math.round(total);
})();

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
        {/* Khung tên dự án: nền xanh lưới điện + sóng điện 3 pha (chỉ trang trí, không đổi nội dung). */}
        <div className="relative isolate flex min-h-[104px] flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-6 shadow-[0_14px_34px_-18px_rgba(6,40,28,0.7)] sm:min-h-[120px] sm:px-8">
          <div aria-hidden className="hero-banner pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-2xl">
            <svg className="hero-waves absolute inset-0 h-full w-full" viewBox="0 0 1200 160" preserveAspectRatio="none" fill="none">
              <line x1="0" y1="80" x2="1200" y2="80" stroke="rgba(255,255,255,0.08)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
              <g className="hero-phases">
                {PHASE_PATHS.map((d, index) => (
                  <path
                    key={index}
                    d={d}
                    stroke={`rgba(255,255,255,${[0.34, 0.2, 0.12][index]})`}
                    strokeWidth="1.5"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </g>
              <path
                className="hero-pulse"
                d={PHASE_PATHS[0]}
                style={{ "--hero-len": `${PULSE_LEN}px` } as React.CSSProperties}
                stroke="#86efac"
                strokeWidth="2.2"
                strokeLinecap="round"
              />
            </svg>
          </div>
          <h1 className="text-2xl font-extrabold tracking-[-0.02em] text-white sm:text-[32px]">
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
