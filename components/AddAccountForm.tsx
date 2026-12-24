"use client";

import { PAGE_CONTAINER, PageHeader } from "@/components/ui/PageHeader";
import Link from "next/link";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { modalButton, modalStickyFooter } from "@/components/ui/FormModal";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth/useAuth";
import {
  ACCOUNT_ROLE_LABELS,
  hydrateAccounts,
  normalizeAccountRole,
  todayLabel,
  upsertAccount,
  type Account,
  type AccountRole,
} from "@/lib/accounts";
import { DEFAULT_PASSWORD } from "@/lib/auth";
import { canManageAccountRole, hasPermission, isAdminRole } from "@/lib/permissions";
import { hydrateProjects, loadProjects, type Project } from "@/lib/projects";
import { hydrateRoles, type RoleDefinition } from "@/lib/roles";
import { SelectChevron } from "@/components/ui/SelectChevron";

/** Trang /tai-khoan/them-moi (đường dẫn cũ): đọc ?id= để sửa. */
export function AddAccountForm() {
  const searchParams = useSearchParams();
  return <AccountForm editId={searchParams.get("id")} />;
}

/** Form thêm / sửa tài khoản. Có `onClose` thì chạy trong hộp thoại (FormModal) thay vì trang riêng. */
export function AccountForm({ editId, onClose }: { editId?: string | null; onClose?: (saved: boolean) => void }) {
  const router = useRouter();
  const { session } = useAuth();
  const editingId = editId ?? null;
  const inModal = Boolean(onClose);
  const finish = (saved: boolean) => (onClose ? onClose(saved) : router.push("/tai-khoan"));
  // Tạo mới cần quyền Thêm, sửa tài khoản có sẵn cần quyền Sửa (Cấu hình phân quyền → Quản trị người dùng).
  const canManage = hasPermission(session, editingId ? "users.update" : "users.create");

  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<AccountRole>("Manage");
  /** Vai trò đã tạo ở Cấu hình phân quyền (Admin luôn có sẵn). */
  const [roles, setRoles] = useState<RoleDefinition[]>([]);
  useEffect(() => {
    let active = true;
    void hydrateRoles()
      .then((items) => {
        if (!active) return;
        setRoles(items);
        // Tạo mới: vai trò mặc định "Manage" đã bị xoá thì chọn vai trò đầu tiên còn lại.
        if (!editingId) setRole((current) => (items.some((item) => item.id === current) ? current : items[0]?.id ?? current));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [editingId]);
  const [selectedProjectIds, setSelectedProjectIds] = useState<string[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [projectSearch, setProjectSearch] = useState("");
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  /** true = Admin đặt lại mật khẩu, không cần mật khẩu cũ. */
  const [resetMode, setResetMode] = useState(false);
  const [createdAt, setCreatedAt] = useState(todayLabel());
  const [isEdit, setIsEdit] = useState(false);
  const [existing, setExisting] = useState<Account | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // Khoá ô vai trò: không tự đổi vai trò của mình, người cùng cấp không đổi vai trò của nhau.
  const isSelf = isEdit && existing !== null && existing.id === session?.userId;
  const roleLocked = isEdit && existing !== null && !canManageAccountRole(session, existing);
  // Tự sửa tài khoản của mình: ô vai trò vẫn khoá nhưng không hiện dòng giải thích.
  const roleLockReason =
    !roleLocked || isSelf ? "" : "Chỉ người có cấp cao hơn mới được thay đổi vai trò của tài khoản này.";

  useEffect(() => {
    setProjects(loadProjects());
    let active = true;
    void hydrateProjects().then((items) => {
      if (active) setProjects(items);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!editingId) {
      setIsEdit(false);
      setExisting(null);
      setSelectedProjectIds([]);
      return;
    }
    let active = true;
    void hydrateAccounts().then((accounts) => {
      if (!active) return;
      const found = accounts.find((item) => item.id === editingId);
      if (!found) {
        setIsEdit(false);
        setExisting(null);
        setSelectedProjectIds([]);
        return;
      }
      setIsEdit(true);
      setExisting(found);
      setUsername(found.username);
      setFullName(found.fullName ?? "");
      setPhone(found.phone ?? "");
      setEmail(found.email);
      setRole(normalizeAccountRole(found.role));
      setSelectedProjectIds(found.projectIds ?? []);
      setCreatedAt(found.createdAt);
      setPassword("");
      setCurrentPassword("");
      setConfirmPassword("");
      setResetMode(false);
    });
    return () => {
      active = false;
    };
  }, [editingId]);

  const filteredProjects = useMemo(() => {
    const q = projectSearch.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (item) =>
        item.id.toLowerCase().includes(q) ||
        item.name.toLowerCase().includes(q) ||
        item.customer.toLowerCase().includes(q),
    );
  }, [projects, projectSearch]);

  function toggleProject(projectId: string) {
    setSelectedProjectIds((current) =>
      current.includes(projectId)
        ? current.filter((id) => id !== projectId)
        : [...current, projectId],
    );
  }

  function selectAllFiltered() {
    setSelectedProjectIds((current) => {
      const next = new Set(current);
      for (const item of filteredProjects) next.add(item.id);
      return [...next];
    });
  }

  function clearAllProjects() {
    setSelectedProjectIds([]);
  }

  async function handleSubmit() {
    if (!canManage || saving) return;
    const name = username.trim();
    const mail = email.trim();
    if (!name || !mail) return;

    const nextPassword = password.trim();
    // Đổi mật khẩu (chế độ sửa): điền một ô thì phải điền đủ các ô của chế độ đang chọn.
    const changingPassword =
      isEdit && Boolean((resetMode ? "" : currentPassword) || password || confirmPassword);
    if (changingPassword) {
      if (resetMode && (!nextPassword || !confirmPassword)) {
        setError("Để đặt lại mật khẩu, vui lòng nhập mật khẩu mới và xác nhận mật khẩu mới.");
        return;
      }
      if (!resetMode && (!currentPassword || !nextPassword || !confirmPassword)) {
        setError("Để đổi mật khẩu, vui lòng nhập đủ mật khẩu cũ, mật khẩu mới và xác nhận mật khẩu mới.");
        return;
      }
      if (nextPassword.length < 6) {
        setError("Mật khẩu mới phải có ít nhất 6 ký tự.");
        return;
      }
      if (nextPassword !== confirmPassword.trim()) {
        setError("Xác nhận mật khẩu mới không khớp.");
        return;
      }
      if (!resetMode && nextPassword === currentPassword) {
        setError("Mật khẩu mới phải khác mật khẩu cũ.");
        return;
      }
    }

    setError("");
    setSaving(true);
    try {
      await upsertAccount({
        id: editingId && isEdit ? editingId : `acc-${Date.now()}`,
        username: name,
        fullName: fullName.trim(),
        phone: phone.trim(),
        email: mail,
        role,
        projectIds: role === "Admin" ? [] : selectedProjectIds,
        createdAt: isEdit && existing ? createdAt : todayLabel(),
        password: isEdit ? (changingPassword ? nextPassword : undefined) : nextPassword || DEFAULT_PASSWORD,
        currentPassword: changingPassword && !resetMode ? currentPassword : undefined,
        resetPassword: changingPassword && resetMode ? true : undefined,
      });
      finish(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Không thể lưu tài khoản.");
    } finally {
      setSaving(false);
    }
  }

  if (!canManage) {
    return (
      <div className={inModal ? "" : "mx-auto max-w-[640px] p-6 lg:p-8"}>
        <div className="rounded-card border border-caution/30 bg-caution-soft p-6 text-sm text-caution">
          Vai trò của bạn không có quyền {editingId ? "sửa" : "thêm"} tài khoản người dùng.
          <div className="mt-4">
            <Link href="/" className="font-semibold text-brand hover:underline">
              Về danh sách dự án
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={inModal ? "" : PAGE_CONTAINER}>
      {inModal ? null : <PageHeader title={isEdit ? "Cập nhật tài khoản" : "Thêm tài khoản"} />}
      <div className={inModal ? "" : "max-w-[980px]"}>

      <form
        className={inModal ? "" : "rounded-card border border-line/70 bg-surface p-6 lg:p-8 shadow-card"}
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
      >
        {inModal ? null : (
        <div className="mb-6">
          <h2 className="text-[17px] leading-6 font-semibold text-ink">
            {isEdit ? "Thông tin tài khoản nội bộ" : "Thêm tài khoản nội bộ mới"}
          </h2>
        </div>
        )}

        {error ? (
          <div className="mb-4 rounded-xl border border-bad/30 bg-bad-soft px-4 py-3 text-[13px] font-medium text-bad">
            {error}
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Tên người dùng">
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Ví dụ: admin_vanhanh"
              className="input"
              required
            />
          </Field>
          <Field label="Email">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Ví dụ: admin@ems-precision.com"
              className="input"
              required
            />
          </Field>
          <Field label="Họ tên">
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ví dụ: Nguyễn Văn A"
              maxLength={150}
              className="input"
            />
          </Field>
          <Field label="Số điện thoại">
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Ví dụ: 0901 234 567"
              maxLength={40}
              className="input"
            />
          </Field>
          <Field label="Vai trò phân cấp">
            <div className="relative">
              <CustomSelect
                value={role}
                onChange={(e) => setRole(e.target.value as AccountRole)}
                className="input appearance-none pr-9!"
                disabled={roleLocked}
                title={roleLockReason || undefined}
              >
                {isAdminRole(session) || role === "Admin" ? (
                  <option value="Admin">{ACCOUNT_ROLE_LABELS.Admin}</option>
                ) : null}
                {roles.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                    {item.description ? ` (${item.description})` : ""}
                  </option>
                ))}
                {role !== "Admin" && !roles.some((item) => item.id === role) ? (
                  <option value={role}>{role}</option>
                ) : null}
              </CustomSelect>
              <SelectChevron className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-muted" />
            </div>
            {roleLockReason ? <p className="mt-1.5 text-xs font-medium text-caution">{roleLockReason}</p> : null}
          </Field>
          {!isEdit ? (
            <Field label="Mật khẩu">
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Nhập mật khẩu"
                className="input"
                autoComplete="new-password"
                required
              />
            </Field>
          ) : null}
        </div>

        {isEdit ? (
          <div className="mt-6 border-t border-line pt-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-[14px] font-semibold text-ink">
                  {resetMode ? "Đặt lại mật khẩu" : "Đổi mật khẩu"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setResetMode((current) => !current);
                  setCurrentPassword("");
                  setPassword("");
                  setConfirmPassword("");
                  setError("");
                }}
                className="text-xs font-semibold text-brand hover:underline"
              >
                {resetMode ? "Đổi bằng mật khẩu cũ" : "Quên mật khẩu cũ? Đặt lại mật khẩu"}
              </button>
            </div>
            <div className={`mt-4 grid gap-4 ${resetMode ? "sm:grid-cols-2" : "sm:grid-cols-3"}`}>
              {!resetMode ? (
                <Field label="Mật khẩu cũ">
                  <input
                    type="password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    placeholder="Nhập mật khẩu hiện tại"
                    className="input"
                    autoComplete="current-password"
                  />
                </Field>
              ) : null}
              <Field label="Mật khẩu mới">
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Ít nhất 6 ký tự"
                  className="input"
                  autoComplete="new-password"
                />
              </Field>
              <Field label="Xác nhận mật khẩu mới">
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Nhập lại mật khẩu mới"
                  className="input"
                  autoComplete="new-password"
                />
              </Field>
            </div>
            {confirmPassword && password.trim() !== confirmPassword.trim() ? (
              <p className="mt-2 text-xs font-medium text-bad">Xác nhận mật khẩu mới không khớp.</p>
            ) : null}
          </div>
        ) : null}

        {/* Danh sách các dự án / khách hàng được quản trị */}
        <div className="mt-6 border-t border-line pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-[14px] font-semibold text-ink">
                Các dự án / khách hàng được quản trị
              </h3>
            </div>
            {role === "Admin" ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-nav-admin-soft px-3 py-1 text-xs font-medium text-nav-admin">
                Toàn bộ dự án ({projects.length})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/30 bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
                Đã chọn {selectedProjectIds.length} / {projects.length} dự án
              </span>
            )}
          </div>

          {role === "Admin" ? (
            // Admin luôn quản trị mọi dự án: không liệt kê từng dự án (100 dự án sẽ rất dài).
            <p className="mt-3 rounded-xl border border-line bg-subtle px-4 py-3 text-xs text-ink-2">
              {projects.length === 0
                ? "Hiện chưa có dự án nào trên hệ thống."
                : "Vai trò Admin quản trị toàn bộ dự án hiện có và các dự án tạo sau này."}
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <label className="relative min-w-[220px] flex-1">
                  <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted">
                    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      <circle cx="11" cy="11" r="8" />
                      <path d="m21 21-4.3-4.3" />
                    </svg>
                  </span>
                  <input
                    type="search"
                    value={projectSearch}
                    onChange={(e) => setProjectSearch(e.target.value)}
                    placeholder="Tìm theo mã, tên dự án hoặc khách hàng"
                    aria-label="Tìm dự án"
                    className="h-10 w-full rounded-control border border-line bg-surface pr-3 pl-9 text-sm text-ink outline-none placeholder:text-muted focus:border-brand focus:ring-3 focus:ring-brand/15"
                  />
                </label>
                <button
                  type="button"
                  onClick={selectAllFiltered}
                  className="h-10 shrink-0 rounded-control border border-line bg-surface px-3 text-sm font-medium text-ink transition-colors hover:bg-subtle shadow-xs"
                >
                  Chọn tất cả
                </button>
                <button
                  type="button"
                  onClick={clearAllProjects}
                  className="h-10 shrink-0 rounded-control border border-line bg-surface px-3 text-sm font-medium text-muted transition-colors hover:bg-subtle hover:text-ink-2 shadow-xs"
                >
                  Bỏ chọn hết
                </button>
              </div>

              {filteredProjects.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line p-6 text-center text-xs text-muted">
                  Không tìm thấy dự án nào phù hợp.
                </div>
              ) : (
                // Danh sách gọn mỗi dự án một dòng, khung cao cố định cuộn bên trong: 100 dự án vẫn không kéo dài hộp thoại.
                <div className="max-h-[300px] divide-y divide-line overflow-y-auto rounded-xl border border-line" data-project-picker>
                  {filteredProjects.map((project) => {
                    const checked = selectedProjectIds.includes(project.id);
                    const title = project.customer || project.name;
                    return (
                      <label
                        key={project.id}
                        className={`flex cursor-pointer items-center gap-3 px-3 py-2.5 transition-colors ${
                          checked ? "bg-brand-soft/50" : "bg-surface hover:bg-subtle/60"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleProject(project.id)}
                          className="shrink-0 cursor-pointer check-box"
                        />
                        {/* Màn rộng: Mã | Tên khách · Dự án trên một dòng. Điện thoại: tên khách dòng 1, mã · dự án dòng 2. */}
                        <span className="hidden w-[72px] shrink-0 tabular-nums text-xs font-semibold text-muted sm:block">{project.id}</span>
                        <span className="min-w-0 flex-1 text-sm sm:truncate">
                          <span className="block truncate font-semibold text-ink sm:inline">{title}</span>
                          <span className="block truncate text-xs text-muted sm:inline sm:text-sm">
                            <span className="tabular-nums font-semibold sm:hidden">{project.id}</span>
                            {project.customer && project.name !== project.customer ? (
                              <span> · Dự án: {project.name}</span>
                            ) : null}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {inModal ? (
          <div className={modalStickyFooter}>
            <button type="button" onClick={() => finish(false)} className={modalButton.secondary}>
              Hủy bỏ
            </button>
            <button type="submit" disabled={saving} className={modalButton.primary}>
              {saving ? "Đang lưu..." : isEdit ? "Cập nhật tài khoản" : "Lưu tài khoản"}
            </button>
          </div>
        ) : (
        <div className="mt-8 flex flex-wrap justify-end gap-3">
          <Link
            href="/tai-khoan"
            className="inline-flex h-10 items-center rounded-control border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-subtle transition-colors shadow-xs"
          >
            Quay lại danh sách
          </Link>
          <button
            type="submit"
            disabled={saving}
            className="h-10 rounded-control bg-brand px-5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-60 transition-colors"
          >
            {saving ? "Đang lưu..." : isEdit ? "Cập nhật tài khoản" : "Lưu tài khoản"}
          </button>
        </div>
        )}
      </form>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-ink">
        {label}
      </span>
      {children}
    </label>
  );
}

