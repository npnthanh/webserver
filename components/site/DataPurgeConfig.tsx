"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { DatePicker } from "@/components/ui/DatePicker";
import {
  DATA_PURGE_REASON_MAX,
  DATA_PURGE_STATUS_LABEL,
  type DataPurgeEstimate,
  type DataPurgeRequest,
} from "@/lib/data-purge";
import { dbFetch, emitDbChange } from "@/lib/db-client";
import type { Project } from "@/lib/projects";
import { formatStoredVietnam, vietnamNow } from "@/lib/vietnam-time";

/** Cấu hình website → Xoá dữ liệu (chỉ Admin): xoá số liệu của một dự án theo khoảng ngày, cần Admin khác xác nhận. */
export function DataPurgeConfig() {
  const today = vietnamNow().date;
  const [projects, setProjects] = useState<Project[]>([]);
  const [requests, setRequests] = useState<DataPurgeRequest[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [projectId, setProjectId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [includeAlerts, setIncludeAlerts] = useState(false);
  const [reason, setReason] = useState("");
  const [estimate, setEstimate] = useState<DataPurgeEstimate | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [sending, setSending] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [approving, setApproving] = useState<DataPurgeRequest | null>(null);
  const [confirmCode, setConfirmCode] = useState("");
  const [rejecting, setRejecting] = useState<DataPurgeRequest | null>(null);

  const refresh = useCallback(async () => {
    try {
      setRequests(await dbFetch<DataPurgeRequest[]>("data-purges", { silent: true }));
      setLoadError("");
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : "Không tải được danh sách yêu cầu.");
    }
  }, []);

  useEffect(() => {
    let alive = true;
    dbFetch<DataPurgeRequest[]>("data-purges", { silent: true })
      .then((list) => {
        if (alive) setRequests(list);
      })
      .catch((error) => {
        if (alive) setLoadError(error instanceof Error ? error.message : "Không tải được danh sách yêu cầu.");
      });
    dbFetch<Project[]>("projects", { silent: true })
      .then((list) => {
        if (alive) setProjects([...list].sort((a, b) => a.name.localeCompare(b.name, "vi")));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // Đang xoá: cập nhật tiến độ mỗi 4 giây.
  const active = requests?.some((item) => item.status === "approved" || item.status === "running") ?? false;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => void refresh(), 4000);
    return () => window.clearInterval(timer);
  }, [active, refresh]);

  const rangeReady = Boolean(projectId && from && to && from <= to);
  useEffect(() => {
    if (!rangeReady) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setEstimating(true);
      dbFetch<DataPurgeEstimate>("data-purges", {
        silent: true,
        query: { estimate: "1", projectId, from, to, alerts: includeAlerts ? "1" : "0" },
      })
        .then((result) => {
          if (!cancelled) setEstimate(result);
        })
        .catch(() => {
          if (!cancelled) setEstimate(null);
        })
        .finally(() => {
          if (!cancelled) setEstimating(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [rangeReady, projectId, from, to, includeAlerts]);

  const problem = !projectId
    ? "Chọn dự án."
    : !from || !to
      ? "Chọn khoảng ngày cần xoá."
      : from > to
        ? "Ngày bắt đầu phải trước hoặc bằng ngày kết thúc."
        : reason.trim().length < 5
          ? "Ghi lý do xoá (ít nhất 5 ký tự)."
          : "";

  async function submit() {
    if (problem) return;
    setSending(true);
    try {
      await dbFetch("data-purges", {
        method: "POST",
        body: JSON.stringify({ action: "create", projectId, from, to, includeAlerts, reason }),
      });
      setReason("");
      setEstimate(null);
      setFrom("");
      setTo("");
      emitDbChange("notifications");
      await refresh();
    } catch {
      // Lỗi đã hiện ở góc phải.
    } finally {
      setSending(false);
    }
  }

  async function act(item: DataPurgeRequest, action: "approve" | "reject" | "cancel" | "retry", confirmProjectId = "") {
    setBusyId(item.id);
    try {
      await dbFetch("data-purges", {
        method: "POST",
        body: JSON.stringify({ action, id: item.id, confirmProjectId }),
      });
      emitDbChange("notifications");
      await refresh();
    } catch {
      // Lỗi đã hiện ở góc phải.
    } finally {
      setBusyId(null);
    }
  }

  const selectedProject = useMemo(() => projects.find((project) => project.id === projectId), [projects, projectId]);

  return (
    <div className="space-y-5">
      <Section title="Tạo yêu cầu xoá dữ liệu">
        <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs leading-relaxed text-rose-800 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
          <p className="font-semibold">Dữ liệu đã xoá không khôi phục được.</p>
          <p className="mt-1">
            Yêu cầu chỉ được thực hiện khi <b>một Admin khác</b> xác nhận (gõ lại mã dự án). Xoá: số liệu đo của các
            điểm đo trong dự án (biểu đồ, điện năng, chi phí, báo cáo, khí nhà kính của khoảng ngày này đều về trống),
            nhật ký gói tin. Giữ nguyên: cấu hình dự án, điểm đo, đồng hồ, biên bản thay đồng hồ, tài khoản.
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Dự án *">
            <CustomSelect
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              searchable
              searchPlaceholder="Tìm dự án..."
              aria-label="Dự án"
              className="input appearance-none pr-9"
            >
              <option value="">Chọn dự án</option>
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name} ({project.id})
                </option>
              ))}
            </CustomSelect>
          </Field>
          <Field label="Từ ngày *">
            <DatePicker value={from} onChange={setFrom} max={to || today} ariaLabel="Từ ngày" />
          </Field>
          <Field label="Đến ngày *">
            <DatePicker value={to} onChange={setTo} min={from || undefined} max={today} ariaLabel="Đến ngày" />
          </Field>
        </div>
        <label className="mt-4 flex cursor-pointer items-start gap-2.5">
          <input
            type="checkbox"
            checked={includeAlerts}
            onChange={(event) => setIncludeAlerts(event.target.checked)}
            className="mt-0.5 h-4 w-4 accent-emerald-600"
          />
          <span>
            <span className="block text-sm font-medium text-ink">Xoá cả lịch sử cảnh báo trong khoảng này</span>
            <span className="block text-xs text-muted">Không tích: lịch sử cảnh báo của dự án được giữ lại.</span>
          </span>
        </label>
        <Field label="Lý do xoá *" className="mt-4">
          <textarea
            value={reason}
            maxLength={DATA_PURGE_REASON_MAX}
            onChange={(event) => setReason(event.target.value)}
            rows={2}
            placeholder="VD: Dự án đã kết thúc hợp đồng, dữ liệu quá 3 năm không còn dùng"
            className="input min-h-[64px] py-2"
          />
        </Field>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-ink-2">
            {!rangeReady ? (
              <span className="text-muted">Chọn dự án và khoảng ngày để xem ước tính số dữ liệu sẽ xoá.</span>
            ) : estimating && !estimate ? (
              "Đang ước tính..."
            ) : estimate ? (
              <>
                Ước tính: <b className="tabular-nums">{estimate.samples.toLocaleString("vi-VN")}</b> bản ghi số liệu của{" "}
                <b className="tabular-nums">{estimate.points}</b> điểm đo
                {includeAlerts ? (
                  <>
                    , <b className="tabular-nums">{estimate.alerts.toLocaleString("vi-VN")}</b> cảnh báo
                  </>
                ) : null}
                {selectedProject ? <> · dự án {selectedProject.name}</> : null}.
              </>
            ) : null}
          </p>
          <div className="flex items-center gap-3">
            {problem ? <span className="text-xs text-muted">{problem}</span> : null}
            <button
              type="button"
              disabled={Boolean(problem) || sending}
              onClick={() => void submit()}
              className="h-10 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {sending ? "Đang gửi..." : "Gửi yêu cầu xoá"}
            </button>
          </div>
        </div>
      </Section>

      <Section title="Yêu cầu xoá dữ liệu">
        {loadError ? <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{loadError}</p> : null}
        {requests === null ? (
          <p className="py-6 text-sm text-muted">Đang tải...</p>
        ) : requests.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted">Chưa có yêu cầu xoá dữ liệu nào.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] table-fixed text-left text-xs">
              <colgroup>
                <col className="w-[18%]" />
                <col className="w-[14%]" />
                <col className="w-[14%]" />
                <col />
                <col className="w-[19%]" />
                <col className="w-[150px]" />
              </colgroup>
              <thead>
                <tr className="border-b border-line text-[11px] font-semibold tracking-wide text-muted uppercase">
                  <th className="py-2 pr-3">Dự án</th>
                  <th className="py-2 pr-3">Khoảng ngày</th>
                  <th className="py-2 pr-3">Người gửi</th>
                  <th className="py-2 pr-3">Lý do</th>
                  <th className="py-2 pr-3">Trạng thái</th>
                  <th className="py-2 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {requests.map((item) => (
                  <tr key={item.id} className="align-top">
                    <td className="py-3 pr-3">
                      <p className="truncate font-semibold text-ink" title={item.projectName}>
                        {item.projectName}
                      </p>
                      <p className="text-muted">{item.projectId}</p>
                    </td>
                    <td className="py-3 pr-3 tabular-nums text-ink-2">
                      <p>
                        {formatDay(item.fromDay)} → {formatDay(item.toDay)}
                      </p>
                      <p className="text-muted">
                        ~{item.estimateSamples.toLocaleString("vi-VN")} bản ghi
                        {item.includeAlerts ? ` · ${item.estimateAlerts.toLocaleString("vi-VN")} cảnh báo` : ""}
                      </p>
                    </td>
                    <td className="py-3 pr-3 text-ink-2">
                      <p className="truncate font-medium">{item.requestedByName}</p>
                      <p className="tabular-nums text-muted">{formatStoredVietnam(item.createdAt) ?? item.createdAt}</p>
                    </td>
                    <td className="py-3 pr-3 text-ink-2">
                      <p className="line-clamp-3 break-words" title={item.reason}>
                        {item.reason}
                      </p>
                    </td>
                    <td className="py-3 pr-3">
                      <StatusCell item={item} />
                    </td>
                    <td className="py-3 text-right">
                      <div className="flex flex-col items-end gap-1.5">
                        {item.canDecide ? (
                          <>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => {
                                setConfirmCode("");
                                setApproving(item);
                              }}
                              className="rounded-lg bg-rose-600 px-3 py-1.5 font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                            >
                              Xác nhận xoá
                            </button>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => setRejecting(item)}
                              className="rounded-lg border border-line px-3 py-1.5 font-semibold text-ink-2 hover:bg-subtle disabled:opacity-50"
                            >
                              Từ chối
                            </button>
                          </>
                        ) : null}
                        {item.canCancel ? (
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => void act(item, "cancel")}
                            className="rounded-lg border border-line px-3 py-1.5 font-semibold text-ink-2 hover:bg-subtle disabled:opacity-50"
                          >
                            Huỷ yêu cầu
                          </button>
                        ) : null}
                        {item.canRetry ? (
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => void act(item, "retry")}
                            className="rounded-lg border border-rose-200 px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                          >
                            Chạy tiếp
                          </button>
                        ) : null}
                        {!item.canDecide && !item.canCancel && !item.canRetry ? <span className="text-muted">—</span> : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <ConfirmDialog
        open={approving !== null}
        title="Xác nhận xoá dữ liệu"
        description={
          approving ? (
            <div className="space-y-2">
              <p>
                Xoá vĩnh viễn dữ liệu của dự án <b className="text-ink">{approving.projectName}</b> từ{" "}
                <b className="text-ink">{formatDay(approving.fromDay)}</b> đến{" "}
                <b className="text-ink">{formatDay(approving.toDay)}</b>
                {approving.includeAlerts ? " (kèm lịch sử cảnh báo)" : ""}, theo yêu cầu của {approving.requestedByName}.
                Không thể hoàn tác.
              </p>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-ink-2">
                  Gõ mã dự án <b className="text-ink">{approving.projectId}</b> để xác nhận
                </span>
                <input
                  autoFocus
                  value={confirmCode}
                  onChange={(event) => setConfirmCode(event.target.value)}
                  className="input"
                  placeholder={approving.projectId}
                />
              </label>
            </div>
          ) : null
        }
        confirmText="Xoá vĩnh viễn"
        confirmDisabled={!approving || confirmCode.trim() !== approving.projectId || busyId === approving.id}
        onConfirm={() => {
          const item = approving;
          setApproving(null);
          if (item) void act(item, "approve", confirmCode.trim());
        }}
        onCancel={() => setApproving(null)}
      />
      <ConfirmDialog
        open={rejecting !== null}
        danger={false}
        title="Từ chối yêu cầu xoá dữ liệu?"
        description={
          rejecting ? (
            <>
              Từ chối yêu cầu xoá dữ liệu dự án <b className="text-ink">{rejecting.projectName}</b> của{" "}
              {rejecting.requestedByName}. Dữ liệu được giữ nguyên.
            </>
          ) : null
        }
        confirmText="Từ chối"
        onConfirm={() => {
          const item = rejecting;
          setRejecting(null);
          if (item) void act(item, "reject");
        }}
        onCancel={() => setRejecting(null)}
      />
    </div>
  );
}

function formatDay(day: string) {
  const [y, m, d] = day.split("-");
  return `${d}/${m}/${y}`;
}

const STATUS_TONE: Record<DataPurgeRequest["status"], string> = {
  pending: "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300",
  approved: "bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300",
  running: "bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300",
  done: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300",
  failed: "bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300",
  rejected: "bg-subtle text-muted",
  cancelled: "bg-subtle text-muted",
};

function StatusCell({ item }: { item: DataPurgeRequest }) {
  const decided = item.decidedByName ? (
    <p className="mt-1 text-muted">
      {item.status === "rejected" ? "Từ chối" : item.status === "cancelled" ? "Huỷ" : "Xác nhận"} bởi{" "}
      <span className="font-medium text-ink-2">{item.decidedByName}</span>
    </p>
  ) : null;
  return (
    <div className="min-w-0">
      <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${STATUS_TONE[item.status]}`}>
        {DATA_PURGE_STATUS_LABEL[item.status]}
        {item.status === "running" && item.progress != null ? ` ${Math.round(item.progress * 100)}%` : ""}
      </span>
      {decided}
      {item.status === "running" || item.status === "done" || item.status === "failed" ? (
        <p className="mt-1 tabular-nums text-muted">
          Đã xoá {item.deletedRows.toLocaleString("vi-VN")} dòng
          {item.status === "done" && item.finishedAt ? ` · ${formatStoredVietnam(item.finishedAt) ?? ""}` : ""}
        </p>
      ) : null}
      {item.status === "failed" && item.error ? (
        <p className="mt-1 line-clamp-2 break-words text-rose-600" title={item.error}>
          {item.error}
        </p>
      ) : null}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-surface p-4 shadow-sm sm:p-5">
      <h2 className="mb-4 text-[15px] font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function Field({ label, className = "", children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={`block min-w-0 ${className}`}>
      <span className="mb-1.5 block text-xs font-semibold text-ink-2">{label}</span>
      {children}
    </div>
  );
}
