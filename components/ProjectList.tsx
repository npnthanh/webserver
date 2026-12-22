"use client";

import { BTN_PRIMARY } from "@/components/ui/buttons";
import { Pagination, usePagination } from "@/components/ui/Pagination";
import Link from "next/link";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth/useAuth";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FormModal } from "@/components/ui/FormModal";
import { PAGE_CONTAINER, PageHeader } from "@/components/ui/PageHeader";
import { AddProjectForm } from "@/components/AddProjectForm";
import { customerPassword, ensureCustomerAccount, hydrateCustomerAccounts } from "@/lib/customer-accounts";
import { canAccessAdminProject, hasPermission } from "@/lib/permissions";
import {
  emptyTelemetry,
  loadProjectsTelemetry,
  type ProjectTelemetry,
} from "@/lib/project-telemetry";
import { hydrateProjects, loadProjects, removeProject, type Project, type ProjectStatus } from "@/lib/projects";
import { decideProjectDeletion } from "@/lib/notifications";
import { normalizeAccountRole } from "@/lib/accounts";
import { modalButton } from "@/components/ui/FormModal";
import { SelectChevron } from "@/components/ui/SelectChevron";

const statusMeta: Record<
  ProjectStatus,
  { label: string; dot: string; pill: string }
> = {
  active: {
    label: "Hoạt động",
    dot: "bg-emerald-500",
    pill: "bg-brand-soft text-brand border-brand/30",
  },
  maintenance: {
    label: "Bảo trì",
    dot: "bg-amber-500",
    pill: "bg-amber-50 text-amber-700 border-amber-200/80",
  },
  paused: {
    label: "Tạm dừng",
    dot: "bg-slate-400",
    pill: "bg-subtle text-ink-2 border-line",
  },
};


export function ProjectList() {
  const { session } = useAuth();
  const canCreateProjects = hasPermission(session, "projects.create");
  const canEditProjects = hasPermission(session, "projects.update");
  const canDeleteProjects = hasPermission(session, "projects.delete");
  const [items, setItems] = useState<Project[]>([]);
  const [telemetry, setTelemetry] = useState<Record<string, ProjectTelemetry>>({});
  const [searchQuery, setSearchQuery] = useState("");
  /** "all" | "none" (chưa phân công) | id tài khoản Manage. */
  const [technician, setTechnician] = useState("all");
  const [status, setStatus] = useState<"all" | ProjectStatus>("all");
  const [copiedId, setCopiedId] = useState("");
  const [projectToDelete, setProjectToDelete] = useState<Project | null>(null);
  /** Hộp thoại Tạo (project = null) / Sửa thông tin dự án. */
  const [projectForm, setProjectForm] = useState<{ project: Project | null } | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [requestNotice, setRequestNotice] = useState("");
  /** Dự án đang chờ duyệt xoá được mở để duyệt / từ chối / huỷ yêu cầu. */
  const [reviewing, setReviewing] = useState<Project | null>(null);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewError, setReviewError] = useState("");
  const isAdmin = normalizeAccountRole(session?.role) === "Admin";
  /** Người đang đăng nhập có phải người gửi yêu cầu xoá dự án này không. */
  const isRequesterOf = (project: Project) =>
    Boolean(session && project.pendingDeletion?.requestedBy === session.userId);

  // Dự án bị xoá / yêu cầu xoá thay đổi (duyệt từ chuông thông báo): tải lại danh sách.
  useEffect(() => {
    const onChanged = () => {
      void hydrateProjects().then((projects) => setItems(projects));
    };
    window.addEventListener("ems-projects-changed", onChanged);
    return () => window.removeEventListener("ems-projects-changed", onChanged);
  }, []);

  useEffect(() => {
    let active = true;
    void hydrateProjects()
      .then((projects) => {
        if (active) setItems(projects);
      })
      .catch(() => {
        if (active) setItems(loadProjects());
      });
    // Nạp sẵn tài khoản khách hàng để nút "Sao chép thông tin đăng nhập" dùng đúng tài khoản đã có
    // (ensureCustomerAccount sẽ tạo tài khoản mặc định nếu bộ nhớ đệm còn trống).
    void hydrateCustomerAccounts().catch(() => undefined);
    void loadProjectsTelemetry().then((rows) => {
      if (active) setTelemetry(rows);
    });
    return () => {
      active = false;
    };
  }, []);

  const accessibleItems = useMemo(() => {
    if (!session || session.portal !== "admin") return items;
    return items.filter((p) => canAccessAdminProject(session, p.id));
  }, [items, session]);

  /** Danh sách kỹ thuật phụ trách (tài khoản Manage) xuất hiện trong các dự án, dùng cho bộ lọc. */
  const technicians = useMemo(() => {
    const byId = new Map<string, string>();
    for (const p of accessibleItems) for (const m of p.managers ?? []) byId.set(m.id, m.fullName || m.username);
    return [...byId.entries()].sort((a, b) => a[1].localeCompare(b[1], "vi"));
  }, [accessibleItems]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return accessibleItems.filter((p) => {
      const managers = p.managers ?? [];
      const matchTechnician =
        technician === "all" ||
        (technician === "none" ? managers.length === 0 : managers.some((m) => m.id === technician));
      const matchStatus = status === "all" || p.status === status;
      const matchSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.id.toLowerCase().includes(q) ||
        p.customer.toLowerCase().includes(q) ||
        managers.some(
          (m) =>
            m.username.toLowerCase().includes(q) ||
            (m.fullName ?? "").toLowerCase().includes(q) ||
            m.email.toLowerCase().includes(q),
        );
      return matchTechnician && matchStatus && matchSearch;
    });
  }, [technician, status, searchQuery, accessibleItems]);

  const paging = usePagination(filtered, "projects", 20);
  const { rows, setPage } = paging;

  async function confirmDelete() {
    if (!projectToDelete) return;
    setDeleteError("");
    try {
      setItems(await removeProject(projectToDelete.id));
      setRequestNotice(`Đã gửi yêu cầu xoá dự án "${projectToDelete.name}". Dự án chỉ bị xoá khi một Admin khác duyệt trong mục Thông báo.`);
      window.setTimeout(() => setRequestNotice(""), 6000);
      setProjectToDelete(null);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "Không xóa được dự án.");
    }
  }

  async function decideReview(decision: "approve" | "reject" | "cancel") {
    const request = reviewing?.pendingDeletion;
    if (!reviewing || !request) return;
    setReviewBusy(true);
    setReviewError("");
    try {
      await decideProjectDeletion(request.requestId, decision);
      setItems(await hydrateProjects());
      setReviewing(null);
    } catch (error) {
      setReviewError(error instanceof Error ? error.message : "Không xử lý được yêu cầu xoá.");
    } finally {
      setReviewBusy(false);
    }
  }

  return (
    <div className={`relative ${PAGE_CONTAINER} space-y-6`}>
      <PageHeader
        title="Danh sách dự án"
        actions={
          canCreateProjects ? (
            <button
              type="button"
              onClick={() => setProjectForm({ project: null })}
              className={BTN_PRIMARY}
            >
              <span className="text-base leading-none font-bold">+</span>
              Thêm Dự Án Mới
            </button>
          ) : null
        }
      />

      {/* 4. INDUSTRIAL PROJECT DIRECTORY TABLE WITH LIVE TELEMETRY */}
      <section className="rounded-card border border-line bg-surface shadow-sm overflow-hidden">
        {/* Search & Filter Bar */}
        <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center justify-between gap-3 border-b border-line p-3.5 sm:p-4 bg-canvas/50">
          <div className="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3 flex-1 min-w-0 max-w-3xl">
            {/* Search Input */}
            <div className="relative flex-1 min-w-0">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted">
                <SearchIcon className="h-4 w-4" />
              </span>
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Tìm kiếm dự án, khách hàng hoặc mã PRJ..."
                className="h-10 w-full rounded-xl border border-line bg-surface pl-10 pr-4 text-xs text-ink placeholder:text-muted outline-none focus:border-brand focus:ring-2 focus:ring-brand/15 transition-all shadow-xs"
              />
            </div>

            {/* Lọc theo kỹ thuật phụ trách */}
            <FilterSelect
              value={technician}
              onChange={(v) => {
                setTechnician(v);
                setPage(1);
              }}
              options={[
                { value: "all", label: "Tất cả kỹ thuật phụ trách" },
                ...technicians.map(([id, name]) => ({ value: id, label: name })),
                { value: "none", label: "Chưa phân công" },
              ]}
            />

            {/* Status Filter */}
            <FilterSelect
              value={status}
              onChange={(v) => {
                setStatus(v as "all" | ProjectStatus);
                setPage(1);
              }}
              options={[
                { value: "all", label: "Trạng thái: Tất cả" },
                { value: "active", label: "Trạng thái: Hoạt động" },
                { value: "maintenance", label: "Trạng thái: Bảo trì" },
                { value: "paused", label: "Trạng thái: Tạm dừng" },
              ]}
            />
          </div>
        </div>

        {/* Project Table */}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs">
            <thead>
              <tr className="border-b border-line bg-canvas/80 text-xs font-semibold tracking-wider text-muted uppercase">
                <th className="px-5 py-3.5">Cơ sở / Dự án</th>
                <th className="px-5 py-3.5">Kỹ thuật phụ trách</th>
                <th className="px-5 py-3.5">Hạ tầng đo</th>
                <th className="px-5 py-3.5">Trạng thái</th>
                <th className="px-5 py-3.5 text-right">Điều hành</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-5 py-14 text-center text-muted">
                    Không tìm thấy dự án nào phù hợp với bộ lọc tìm kiếm.
                  </td>
                </tr>
              ) : (
                rows.map((project) => {
                  const telem = telemetry[project.id] ?? emptyTelemetry(project.id);
                  const meterDot =
                    telem.meterCount === 0
                      ? "bg-slate-300"
                      : telem.onlineCount === 0
                        ? "bg-slate-400"
                        : telem.onlineCount >= telem.meterCount
                          ? "bg-emerald-500"
                          : "bg-amber-500";
                  const meterLabel =
                    telem.meterCount === 0
                      ? "Chưa có điểm đo"
                      : telem.hasGatewayData
                        ? `${telem.onlineCount}/${telem.meterCount} online`
                        : `${telem.meterCount} điểm đo`;
                  return (
                    <tr
                      key={project.id}
                      className="hover:bg-canvas/90 transition-colors group"
                    >
                      {/* Project Name & Code */}
                      <td className="px-5 py-4">
                        <div className="flex items-center gap-3.5">
                          <span
                            className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl text-xs font-bold text-white shadow-xs"
                            style={{ backgroundColor: project.accent || "#059669" }}
                          >
                            {project.logoUrl ? (
                              <img
                                src={project.logoUrl}
                                alt={`Logo ${project.customer}`}
                                className="h-full w-full bg-surface object-contain"
                              />
                            ) : (
                              project.initials
                            )}
                          </span>
                          <div>
                            {canEditProjects ? (
                              <button
                                type="button"
                                onClick={() => setProjectForm({ project })}
                                title="Sửa thông tin dự án"
                                className="text-left font-bold text-ink group-hover:text-brand transition-colors text-[13px]"
                              >
                                {project.name}
                              </button>
                            ) : (
                              <Link
                                href={`/du-an/${project.id}`}
                                title="Xem dự án"
                                className="font-bold text-ink group-hover:text-brand transition-colors text-[13px]"
                              >
                                {project.name}
                              </Link>
                            )}
                          </div>
                        </div>
                      </td>

                      {/* Kỹ thuật phụ trách: tên + email các tài khoản Manage được giao */}
                      <td className="px-5 py-4">
                        {(() => {
                          const managers = project.managers ?? [];
                          return (
                            <div className="flex w-full max-w-[260px] items-center justify-between gap-2.5">
                              <div className="min-w-0 flex-1 space-y-1">
                                {managers.length === 0 ? (
                                  <span className="text-xs italic text-muted">Chưa phân công</span>
                                ) : (
                                  managers.map((m) => (
                                    <div key={m.id} className="min-w-0">
                                      <span className="block truncate text-xs font-bold text-ink" title={m.fullName || m.username}>
                                        {m.fullName || m.username}
                                      </span>
                                      <span className="block truncate font-mono text-xs text-muted" title={m.email}>
                                        {m.email}
                                      </span>
                                    </div>
                                  ))
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => copyCustomerInvite(project, setCopiedId)}
                                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:border-brand/30 hover:bg-brand-soft hover:text-brand transition-colors"
                                title="Sao chép link dự án và tài khoản đăng nhập của khách hàng"
                              >
                                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                                  <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                                  <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                                </svg>
                              </button>
                            </div>
                          );
                        })()}
                      </td>

                      {/* Meters status */}
                      <td className="px-5 py-4">
                        <span className="inline-flex items-center gap-1.5 font-medium text-ink-2">
                          <span className={`h-1.5 w-1.5 rounded-full ${meterDot}`} />
                          {meterLabel}
                        </span>
                      </td>

                      {/* Status */}
                      <td className="px-5 py-4">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${statusMeta[project.status].pill}`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${statusMeta[project.status].dot}`} />
                          {statusMeta[project.status].label}
                        </span>
                        {project.pendingDeletion ? (
                          isAdmin || isRequesterOf(project) ? (
                            <button
                              type="button"
                              onClick={() => {
                                setReviewError("");
                                setReviewing(project);
                              }}
                              className="mt-1 block text-xs font-semibold text-rose-600 underline decoration-rose-300 decoration-dotted underline-offset-2 hover:text-rose-700 hover:decoration-solid"
                              title={
                                isRequesterOf(project)
                                  ? "Bạn đã yêu cầu xoá dự án này. Bấm để xem hoặc huỷ yêu cầu."
                                  : `${project.pendingDeletion.requestedByName} đã yêu cầu xoá. Bấm để duyệt hoặc từ chối.`
                              }
                            >
                              Chờ duyệt xoá
                            </button>
                          ) : (
                            <span
                              className="mt-1 block text-xs font-semibold text-rose-600"
                              title={`${project.pendingDeletion.requestedByName} đã yêu cầu xoá, đang chờ Admin duyệt`}
                            >
                              Chờ duyệt xoá
                            </span>
                          )
                        ) : null}
                      </td>

                      {/* Actions */}
                      <td className="px-5 py-4 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link
                            href={`/du-an/${project.id}`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-brand/30 bg-brand-soft text-brand hover:bg-emerald-100 hover:text-brand transition-colors"
                            title="Xem chi tiết dự án"
                          >
                            <EyeSmallIcon className="h-4 w-4" />
                          </Link>
                          {canEditProjects ? (
                          <button
                            type="button"
                            onClick={() => setProjectForm({ project })}
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-canvas hover:text-ink transition-colors"
                            title="Sửa thông tin dự án"
                          >
                            <EditIcon className="h-3.5 w-3.5" />
                          </button>
                          ) : null}
                          {canEditProjects ? (
                          <Link
                            href={`/chinh-sua-du-an/${encodeURIComponent(project.id)}/trang-chu`}
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-canvas hover:text-ink transition-colors"
                            title="Cấu hình trang chủ và các mục cấu hình dự án"
                            aria-label={`Cấu hình dự án ${project.name}`}
                          >
                            <GearIcon className="h-3.5 w-3.5" />
                          </Link>
                          ) : null}
                          {canDeleteProjects ? (
                          <button
                            type="button"
                            onClick={() => {
                              if (project.pendingDeletion) {
                                setReviewError("");
                                setReviewing(project);
                                return;
                              }
                              setDeleteError("");
                              setProjectToDelete(project);
                            }}
                            // Đang chờ duyệt: Admin khác bấm để duyệt / từ chối, người gửi bấm để huỷ yêu cầu.
                            disabled={Boolean(project.pendingDeletion) && !isAdmin && !isRequesterOf(project)}
                            className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 transition-colors disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-surface disabled:hover:text-muted disabled:hover:border-line"
                            title={
                              project.pendingDeletion
                                ? isRequesterOf(project)
                                  ? "Đang chờ Admin khác duyệt. Bấm để xem hoặc huỷ yêu cầu."
                                  : isAdmin
                                    ? "Duyệt hoặc từ chối yêu cầu xoá dự án"
                                    : "Đã có yêu cầu xoá, đang chờ Admin duyệt"
                                : "Gửi yêu cầu xoá dự án"
                            }
                          >
                            <TrashIcon className="h-3.5 w-3.5" />
                          </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Footer */}
        <Pagination
            page={paging.page}
            total={paging.total}
            size={paging.size}
            onPage={paging.setPage}
            onSize={paging.setSize}
            unit="dự án"
            className="border-t border-line bg-surface px-5 py-3.5"
          />
      </section>

      <FormModal
        open={projectForm !== null}
        title={projectForm?.project ? "Sửa thông tin dự án" : "Tạo dự án mới"}
        size="xl"
        onClose={() => setProjectForm(null)}
      >
        {projectForm ? (
          <AddProjectForm
            key={projectForm.project?.id ?? "new"}
            initialProject={projectForm.project ?? undefined}
            onClose={(saved) => {
              setProjectForm(null);
              if (saved) void hydrateProjects().then(setItems);
            }}
          />
        ) : null}
      </FormModal>

      <ConfirmDialog
        open={Boolean(projectToDelete)}
        title="Gửi yêu cầu xoá dự án"
        description={
          deleteError ||
          `Gửi yêu cầu xoá dự án "${projectToDelete?.name}" (${projectToDelete?.id})? Dự án chỉ bị xoá khi một Admin khác duyệt. Khi đã duyệt, điểm đo và cấu hình của dự án cũng bị xoá.`
        }
        confirmText="Gửi yêu cầu xoá"
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          setProjectToDelete(null);
          setDeleteError("");
        }}
      />

      <FormModal
        open={Boolean(reviewing)}
        size="sm"
        title={reviewing && isRequesterOf(reviewing) ? "Yêu cầu xoá đang chờ duyệt" : "Duyệt xoá dự án"}
        onClose={() => setReviewing(null)}
        footer={
          reviewing ? (
            isRequesterOf(reviewing) ? (
              <>
                <button type="button" className={modalButton.secondary} onClick={() => setReviewing(null)}>
                  Đóng
                </button>
                <button
                  type="button"
                  disabled={reviewBusy}
                  className={modalButton.primary}
                  onClick={() => void decideReview("cancel")}
                >
                  Huỷ yêu cầu xoá
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={reviewBusy}
                  className={modalButton.secondary}
                  onClick={() => void decideReview("reject")}
                >
                  Từ chối
                </button>
                <button
                  type="button"
                  disabled={reviewBusy}
                  onClick={() => void decideReview("approve")}
                  className="inline-flex h-10 items-center justify-center rounded-control bg-[#D92D20] px-5 text-sm font-semibold text-white transition-colors hover:bg-danger disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Duyệt xoá
                </button>
              </>
            )
          ) : null
        }
      >
        {reviewing?.pendingDeletion ? (
          <div className="space-y-3 text-sm text-ink-2">
            <p>
              <strong className="text-ink">{reviewing.pendingDeletion.requestedByName}</strong> đã yêu cầu xoá dự án{" "}
              <strong className="text-ink">{reviewing.name}</strong> ({reviewing.id}).
            </p>
            {isRequesterOf(reviewing) ? (
              <p className="text-muted">Dự án chỉ bị xoá khi một Admin khác duyệt. Bạn có thể huỷ yêu cầu nếu đổi ý.</p>
            ) : (
              <p className="rounded-lg border border-danger/25 bg-danger-soft px-3 py-2 text-xs font-medium text-danger">
                Duyệt xoá sẽ xoá dự án cùng điểm đo và cấu hình của dự án. Không hoàn tác được.
              </p>
            )}
            {reviewError ? <p className="text-xs font-medium text-danger">{reviewError}</p> : null}
          </div>
        ) : null}
      </FormModal>

      {requestNotice ? (
        <div className="fixed bottom-8 right-8 z-50 max-w-sm rounded-xl bg-ink px-4 py-3 text-xs font-medium text-surface shadow-2xl">
          {requestNotice}
        </div>
      ) : null}

      {/* Copy Alert Toast */}
      {copiedId && (
        <div className="fixed bottom-8 right-8 z-50 flex items-center gap-2 rounded-xl bg-ink px-4 py-3 text-xs font-medium text-surface shadow-2xl animate-fadeIn">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          <span>Đã sao chép link và tài khoản khách hàng vào clipboard!</span>
        </div>
      )}
    </div>
  );
}

// ---------------- Helpers & Subcomponents ----------------

function copyCustomerInvite(project: Project, setCopiedId: (id: string) => void) {
  const account = ensureCustomerAccount(project);
  const link = `${window.location.origin}/du-an/${project.id}`;
  const text = [
    `Link dự án: ${link}`,
    `Tài khoản: ${account.username}`,
    `Mật khẩu: ${customerPassword(account)}`,
  ].join("\n");

  void navigator.clipboard.writeText(text).then(() => {
    setCopiedId(project.id);
    window.setTimeout(() => setCopiedId(""), 2500);
  });
}

function FilterSelect({
  value,
  onChange,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="relative w-full sm:w-auto">
      <CustomSelect
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-10 w-full sm:w-auto appearance-none rounded-xl border border-line bg-surface py-0 pr-8 pl-3 text-xs font-medium text-ink-2 outline-none hover:border-line-strong focus:border-brand focus:ring-2 focus:ring-brand/15 transition-all shadow-xs"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </CustomSelect>
      <SelectChevron className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted" />
    </div>
  );
}


// ---------------- SVG Icons ----------------

function SearchIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

function BoltIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  );
}

function ZapIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2" />
    </svg>
  );
}

function LeafIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.48 19 2c1 2 2 4.18 2 8 0 5.5-4.78 10-10 10Z" />
      <path d="M2 21c0-3 1.85-5.36 5.08-6C9.5 14.52 12 13 13 12" />
    </svg>
  );
}

function ActivityIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
    </svg>
  );
}


function EyeSmallIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function LinkIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

function TrashIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
    </svg>
  );
}

function GearIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EditIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
      <path d="m15 5 4 4" />
    </svg>
  );
}
