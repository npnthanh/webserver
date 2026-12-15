"use client";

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
        <div className="rounded-card border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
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
    <div className={inModal ? "" : "mx-auto max-w-[980px] p-6 lg:p-8"}>
      {inModal ? null : (
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink">
          {isEdit ? "Cập nhật tài khoản" : "Thêm tài khoản"}
        </h1>
      </div>
      )}

      <form
        className={inModal ? "" : "rounded-xl border border-line bg-surface p-6 shadow-[0_1px_2px_rgba(16,24,40,0.04)] lg:p-8"}
        onSubmit={(e) => {
          e.preventDefault();
          handleSubmit();
        }}
      >
        {inModal ? null : (
        <div className="mb-6">
          <h2 className="text-[15px] font-semibold text-ink">
            {isEdit ? "Thông tin tài khoản nội bộ" : "Thêm tài khoản nội bộ mới"}
          </h2>
        </div>
        )}

        {error ? (
          <div className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-700">
            {error}
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="TÊN NGƯỜI DÙNG">
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="Ví dụ: admin_vanhanh"
              className="input"
              required
            />
          </Field>
          <Field label="EMAIL">
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Ví dụ: admin@ems-precision.com"
              className="input"
              required
            />
          </Field>
          <Field label="HỌ TÊN">
            <input
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ví dụ: Nguyễn Văn A"
              maxLength={150}
              className="input"
            />
          </Field>
          <Field label="SỐ ĐIỆN THOẠI">
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Ví dụ: 0901 234 567"
              maxLength={40}
              className="input"
            />
          </Field>
          <Field label="VAI TRÒ PHÂN CẤP">
            <div className="relative">
              <CustomSelect
                value={role}
                onChange={(e) => setRole(e.target.value as AccountRole)}
                className="input appearance-none pr-9"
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
              <ChevronIcon className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-muted" />
            </div>
            {roleLockReason ? <p className="mt-1.5 text-xs font-medium text-amber-700">{roleLockReason}</p> : null}
          </Field>
          {!isEdit ? (
            <Field label="MẬT KHẨU">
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
                <Field label="MẬT KHẨU CŨ">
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
              <Field label="MẬT KHẨU MỚI">
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Ít nhất 6 ký tự"
                  className="input"
                  autoComplete="new-password"
                />
              </Field>
              <Field label="XÁC NHẬN MẬT KHẨU MỚI">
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
              <p className="mt-2 text-xs font-medium text-rose-600">Xác nhận mật khẩu mới không khớp.</p>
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
              <span className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1 text-xs font-semibold text-surface">
                Toàn bộ dự án ({projects.length})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-brand/30 bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
                Đã chọn {selectedProjectIds.length} / {projects.length} dự án
              </span>
            )}
          </div>

          {role === "Admin" ? (
            <div className="mt-4 rounded-xl border border-line bg-canvas/70 p-4">
              {projects.length === 0 ? (
                <p className="text-xs text-muted">Hiện chưa có dự án nào trên hệ thống.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {projects.map((project) => (
                    <span
                      key={project.id}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-2 shadow-2xs"
                    >
                      <span className="font-mono font-semibold text-brand">{project.id}</span>
                      <span className="text-slate-300">•</span>
                      <span>{project.customer || project.name}</span>
                    </span>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  type="search"
                  value={projectSearch}
                  onChange={(e) => setProjectSearch(e.target.value)}
                  placeholder="Tìm kiếm mã dự án, tên dự án hoặc khách hàng..."
                  className="h-9 w-full max-w-sm rounded-lg border border-line bg-surface px-3 text-xs text-ink outline-none placeholder:text-muted focus:border-brand"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={selectAllFiltered}
                    className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink-2 hover:bg-canvas transition-colors"
                  >
                    Chọn tất cả
                  </button>
                  <button
                    type="button"
                    onClick={clearAllProjects}
                    className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs font-semibold text-muted hover:bg-canvas transition-colors"
                  >
                    Bỏ chọn hết
                  </button>
                </div>
              </div>

              {filteredProjects.length === 0 ? (
                <div className="rounded-xl border border-dashed border-line p-6 text-center text-xs text-muted">
                  Không tìm thấy dự án nào phù hợp.
                </div>
              ) : (
                <div className="grid max-h-[320px] gap-2.5 overflow-y-auto pr-1 sm:grid-cols-2">
                  {filteredProjects.map((project) => {
                    const checked = selectedProjectIds.includes(project.id);
                    return (
                      <label
                        key={project.id}
                        className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-all ${
                          checked
                            ? "border-brand bg-brand-soft/50 shadow-2xs"
                            : "border-line bg-surface hover:border-line-strong hover:bg-canvas/60"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleProject(project.id)}
                          className="mt-0.5 h-4 w-4 rounded border-line-strong text-brand focus:ring-brand"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate text-xs font-bold text-ink">
                              {project.customer || project.name}
                            </span>
                            <span className="shrink-0 rounded bg-subtle px-1.5 py-0.5 font-mono text-xs font-semibold text-ink-2">
                              {project.id}
                            </span>
                          </div>
                          <p className="mt-0.5 truncate text-xs text-muted">
                            Dự án: {project.name}
                          </p>
                        </div>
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
            className="inline-flex h-10 items-center rounded-xl border border-line bg-surface px-4 text-sm font-semibold text-ink-2 hover:bg-canvas transition-colors shadow-xs"
          >
            Quay lại danh sách
          </Link>
          <button
            type="submit"
            disabled={saving}
            className="h-10 rounded-xl bg-brand px-5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover disabled:opacity-60 transition-colors"
          >
            {saving ? "Đang lưu..." : isEdit ? "Cập nhật tài khoản" : "Lưu tài khoản"}
          </button>
        </div>
        )}
      </form>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted">
        {label}
      </span>
      {children}
    </label>
  );
}

function ChevronIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M7 10l5 5 5-5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
