"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/useAuth";
import { useUnsaved } from "@/components/site/WebsiteTabs";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FormModal, modalButton } from "@/components/ui/FormModal";
import {
  PERMISSION_ACTIONS,
  PERMISSION_MODULES,
  isAdminRole,
  normalizePermissions,
  type Permission,
  type PermissionAction,
} from "@/lib/permissions";
import { deleteRole, hydrateRoles, saveRole, type RoleDefinition } from "@/lib/roles";

/** Vai trò đang sửa (id rỗng = vai trò mới chưa lưu). */
type Draft = { id: string; name: string; description: string; permissions: Permission[] };


function draftOf(role: RoleDefinition): Draft {
  return { id: role.id, name: role.name, description: role.description, permissions: [...role.permissions] };
}

function draftKey(draft: Draft | null) {
  return draft ? JSON.stringify([draft.name.trim(), draft.description.trim(), [...draft.permissions].sort()]) : "";
}

function permissionOf(moduleId: string, action: PermissionAction) {
  return `${moduleId}.${action}` as Permission;
}

/**
 * Cấu hình phân quyền (chỉ Admin): thêm / sửa / xoá vai trò và ma trận quyền Xem · Thêm · Sửa · Xoá theo chức năng.
 * Admin luôn đủ quyền nên không hiện ở đây.
 */
export function RolePermissionConfig() {
  const { session } = useAuth();
  const isAdmin = isAdminRole(session);
  const [roles, setRoles] = useState<RoleDefinition[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [baseline, setBaseline] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  /** Việc chờ xác nhận bỏ thay đổi chưa lưu (đổi vai trò / thêm vai trò). */
  const [pendingSwitch, setPendingSwitch] = useState<(() => void) | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** Hộp thoại Thêm vai trò (tên + mô tả); tạo xong mở vai trò để tích quyền. */
  const [newRole, setNewRole] = useState<{ name: string; description: string; error: string } | null>(null);

  useEffect(() => {
    let active = true;
    void hydrateRoles()
      .then((list) => {
        if (!active) return;
        setRoles(list);
        const first = list[0] ? draftOf(list[0]) : null;
        setDraft(first);
        setBaseline(draftKey(first));
      })
      .catch((error) => {
        if (active) setNotice({ ok: false, text: error instanceof Error ? error.message : "Không tải được vai trò." });
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const dirty = draft !== null && draftKey(draft) !== baseline;
  useUnsaved(dirty);

  function open(next: Draft | null) {
    setDraft(next);
    setBaseline(next && next.id ? draftKey(next) : "");
    setNotice(null);
  }

  /** Còn thay đổi chưa lưu thì hỏi trước khi chuyển. */
  function guard(action: () => void) {
    if (dirty) setPendingSwitch(() => action);
    else action();
  }

  function patch(next: Partial<Draft>) {
    setDraft((current) => (current ? { ...current, ...next } : current));
  }

  function setPermissions(next: Permission[]) {
    patch({ permissions: normalizePermissions(next) });
  }

  function toggle(moduleId: string, action: PermissionAction) {
    if (!draft) return;
    const key = permissionOf(moduleId, action);
    const has = draft.permissions.includes(key);
    if (has && action === "view") {
      // Bỏ Xem = bỏ mọi quyền của chức năng đó.
      setPermissions(draft.permissions.filter((item) => !item.startsWith(`${moduleId}.`)));
      return;
    }
    setPermissions(has ? draft.permissions.filter((item) => item !== key) : [...draft.permissions, key]);
  }

  function toggleModule(moduleId: string, actions: readonly PermissionAction[]) {
    if (!draft) return;
    const all = actions.every((action) => draft.permissions.includes(permissionOf(moduleId, action)));
    const rest = draft.permissions.filter((item) => !item.startsWith(`${moduleId}.`));
    setPermissions(all ? rest : [...rest, ...actions.map((action) => permissionOf(moduleId, action))]);
  }

  function toggleAction(action: PermissionAction) {
    if (!draft) return;
    const modules = PERMISSION_MODULES.filter((module) => (module.actions as readonly string[]).includes(action));
    const keys = modules.map((module) => permissionOf(module.id, action));
    const all = keys.every((key) => draft.permissions.includes(key));
    if (all) {
      // Bỏ cả cột Xem = bỏ hết quyền.
      setPermissions(action === "view" ? [] : draft.permissions.filter((item) => !keys.includes(item)));
      return;
    }
    setPermissions([...draft.permissions, ...keys]);
  }

  async function createRole() {
    if (!newRole) return;
    const name = newRole.name.trim();
    if (!name) return setNewRole({ ...newRole, error: "Vui lòng nhập tên vai trò." });
    setSaving(true);
    try {
      const list = await saveRole({ name, description: newRole.description.trim(), permissions: [] });
      setRoles(list);
      const saved = list.find((item) => item.name.toLowerCase() === name.toLowerCase()) ?? null;
      setNewRole(null);
      open(saved ? draftOf(saved) : null);
      setNotice({ ok: true, text: `Đã tạo vai trò "${name}". Tích các quyền rồi bấm Lưu vai trò.` });
    } catch (error) {
      setNewRole({ ...newRole, error: error instanceof Error ? error.message : "Không tạo được vai trò." });
    } finally {
      setSaving(false);
    }
  }

  async function save() {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) {
      setNotice({ ok: false, text: "Vui lòng nhập tên vai trò." });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const list = await saveRole({
        ...(draft.id ? { id: draft.id } : {}),
        name,
        description: draft.description.trim(),
        permissions: draft.permissions,
      });
      setRoles(list);
      const saved =
        list.find((item) => item.id === draft.id) ??
        list.find((item) => item.name.toLowerCase() === name.toLowerCase()) ??
        null;
      const next = saved ? draftOf(saved) : null;
      setDraft(next);
      setBaseline(draftKey(next));
      setNotice({
        ok: true,
        text: `Đã lưu vai trò "${name}". Tài khoản mang vai trò này nhận quyền mới khi tải lại trang.`,
      });
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : "Không lưu được vai trò." });
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setConfirmDelete(false);
    if (!draft?.id) return;
    try {
      const list = await deleteRole(draft.id);
      setRoles(list);
      const first = list[0] ? draftOf(list[0]) : null;
      setDraft(first);
      setBaseline(draftKey(first));
      setNotice({ ok: true, text: "Đã xoá vai trò." });
    } catch (error) {
      setNotice({ ok: false, text: error instanceof Error ? error.message : "Không xoá được vai trò." });
    }
  }

  if (!isAdmin) {
    return (
      <div className="mx-auto max-w-[640px] p-6 lg:p-8">
        <div className="rounded-card border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
          Chỉ Admin được cấu hình phân quyền.
        </div>
      </div>
    );
  }

  const current = draft?.id ? roles.find((item) => item.id === draft.id) : undefined;
  const totalPermissions = PERMISSION_MODULES.reduce((sum, module) => sum + module.actions.length, 0);

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted">
        Tạo vai trò và tích quyền Xem / Thêm / Sửa / Xoá cho từng chức năng. Admin luôn có toàn quyền nên không hiện ở đây.
        Vai trò khác Admin chỉ thấy các dự án được giao.
      </p>

      {notice ? (
        <p
          className={`rounded-lg px-3 py-2 text-xs font-medium ${
            notice.ok ? "bg-brand-soft text-brand" : "bg-rose-50 text-rose-700"
          }`}
        >
          {notice.text}
        </p>
      ) : null}

      <div className="grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
        {/* Danh sách vai trò */}
        <aside className="self-start rounded-card border border-line bg-surface p-3 shadow-xs">
          <p className="px-1 pb-2 text-xs font-bold tracking-wider text-muted uppercase">Vai trò</p>
          {loading ? (
            <p className="px-1 py-4 text-sm text-muted">Đang tải...</p>
          ) : (
            <div className="space-y-1.5">
              {roles.map((role) => (
                <button
                  key={role.id}
                  type="button"
                  onClick={() => {
                    if (role.id !== draft?.id) guard(() => open(draftOf(role)));
                  }}
                  className={`block w-full rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                    draft?.id === role.id
                      ? "border-brand bg-brand-soft font-semibold text-brand"
                      : "border-line text-ink-2 hover:bg-canvas"
                  }`}
                >
                  {role.name}
                  <span className="mt-0.5 block text-xs font-normal text-muted">
                    {role.permissions.length}/{totalPermissions} quyền · {role.accountCount} tài khoản
                  </span>
                </button>
              ))}
              {roles.length === 0 ? <p className="px-1 py-2 text-sm text-muted">Chưa có vai trò nào.</p> : null}
              <button
                type="button"
                onClick={() => guard(() => setNewRole({ name: "", description: "", error: "" }))}
                className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-line-strong py-2.5 text-sm font-semibold text-ink-2 hover:border-brand hover:text-brand"
              >
                <span className="text-brand">+</span> Thêm vai trò
              </button>
            </div>
          )}
        </aside>

        {draft ? (
          <div className="min-w-0 space-y-4">
            {/* Tên + mô tả + thao tác */}
            <section className="rounded-card border border-line bg-surface p-4 shadow-xs sm:p-5">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted uppercase">
                    Tên vai trò
                  </span>
                  <input
                    value={draft.name}
                    onChange={(e) => patch({ name: e.target.value })}
                    placeholder="VD: Kỹ thuật viên, Kế toán"
                    maxLength={120}
                    className="h-10 w-full rounded-xl border border-line px-3 text-sm text-ink outline-none focus:border-brand"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted uppercase">
                    Mô tả
                  </span>
                  <input
                    value={draft.description}
                    onChange={(e) => patch({ description: e.target.value })}
                    placeholder="VD: Chỉ xem dự án và đồng hồ"
                    maxLength={255}
                    className="h-10 w-full rounded-xl border border-line px-3 text-sm text-ink outline-none focus:border-brand"
                  />
                </label>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-muted">
                  {dirty ? (
                    <span className="font-medium text-amber-700">● Có thay đổi chưa lưu — bấm Lưu vai trò.</span>
                  ) : current ? (
                    `${current.accountCount} tài khoản đang mang vai trò này.`
                  ) : (
                    "Vai trò mới: đặt tên, tích quyền rồi bấm Lưu vai trò."
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  {draft.id ? (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      disabled={(current?.accountCount ?? 0) > 0}
                      title={
                        (current?.accountCount ?? 0) > 0
                          ? "Đổi vai trò các tài khoản đang dùng trước khi xoá"
                          : "Xoá vai trò"
                      }
                      className="h-10 rounded-xl border border-rose-200 bg-surface px-4 text-sm font-semibold text-rose-600 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Xoá vai trò
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => void save()}
                    disabled={saving || (!dirty && Boolean(draft.id))}
                    className="h-10 rounded-xl bg-brand px-5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
                  >
                    {saving ? "Đang lưu..." : "Lưu vai trò"}
                  </button>
                </div>
              </div>
            </section>

            {/* Ma trận phân quyền */}
            <section className="overflow-hidden rounded-card border border-line bg-surface shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="bg-canvas text-xs font-semibold tracking-wide text-muted uppercase">
                    <tr>
                      <th className="px-4 py-3">Chức năng</th>
                      {PERMISSION_ACTIONS.map((action) => {
                        const modules = PERMISSION_MODULES.filter((module) =>
                          (module.actions as readonly string[]).includes(action.id),
                        );
                        const all = modules.every((module) =>
                          draft.permissions.includes(permissionOf(module.id, action.id)),
                        );
                        return (
                          <th key={action.id} className="w-24 px-2 py-3 text-center">
                            <label className="inline-flex cursor-pointer flex-col items-center gap-1.5">
                              <span>{action.label}</span>
                              <input
                                type="checkbox"
                                checked={all}
                                onChange={() => toggleAction(action.id)}
                                title={`Chọn / bỏ cột ${action.label}`}
                                className="h-4 w-4 accent-emerald-600"
                              />
                            </label>
                          </th>
                        );
                      })}
                      <th className="w-24 px-2 py-3 text-center">Tất cả</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {PERMISSION_MODULES.map((module) => {
                      const actions = module.actions as readonly PermissionAction[];
                      const all = actions.every((action) => draft.permissions.includes(permissionOf(module.id, action)));
                      return (
                        <tr key={module.id} className="hover:bg-canvas/60">
                          <td className="px-4 py-3">
                            <p className="font-semibold text-ink">{module.label}</p>
                            <p className="mt-0.5 text-xs text-muted">{module.description}</p>
                          </td>
                          {PERMISSION_ACTIONS.map((action) =>
                            actions.includes(action.id) ? (
                              <td key={action.id} className="px-2 py-3 text-center">
                                <input
                                  type="checkbox"
                                  checked={draft.permissions.includes(permissionOf(module.id, action.id))}
                                  onChange={() => toggle(module.id, action.id)}
                                  aria-label={`${action.label} ${module.label}`}
                                  className="h-4 w-4 cursor-pointer accent-emerald-600"
                                />
                              </td>
                            ) : (
                              <td key={action.id} className="px-2 py-3 text-center text-slate-300">
                                —
                              </td>
                            ),
                          )}
                          <td className="px-2 py-3 text-center">
                            <input
                              type="checkbox"
                              checked={all}
                              onChange={() => toggleModule(module.id, actions)}
                              aria-label={`Tất cả quyền ${module.label}`}
                              className="h-4 w-4 cursor-pointer accent-emerald-600"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="border-t border-line px-4 py-3 text-xs text-muted">
                Tích Thêm / Sửa / Xoá thì tự có quyền Xem của chức năng đó; bỏ Xem thì bỏ hết quyền của chức năng.
              </p>
            </section>
          </div>
        ) : (
          <section className="flex items-center justify-center rounded-card border border-dashed border-line-strong bg-surface p-10 text-sm text-muted">
            {loading ? "Đang tải..." : "Chọn một vai trò bên trái hoặc bấm “Thêm vai trò”."}
          </section>
        )}
      </div>

      <FormModal
        open={newRole !== null}
        title="Thêm vai trò"
        description="Tạo xong vai trò được mở để tích các quyền."
        size="md"
        onClose={() => setNewRole(null)}
        footer={
          <>
            <button type="button" onClick={() => setNewRole(null)} className={modalButton.secondary}>
              Hủy bỏ
            </button>
            <button type="button" onClick={() => void createRole()} disabled={saving} className={modalButton.primary}>
              {saving ? "Đang tạo..." : "Tạo vai trò"}
            </button>
          </>
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void createRole();
          }}
        >
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted uppercase">Tên vai trò</span>
            <input
              autoFocus
              value={newRole?.name ?? ""}
              onChange={(e) => newRole && setNewRole({ ...newRole, name: e.target.value, error: "" })}
              placeholder="VD: Kỹ thuật viên, Kế toán"
              maxLength={120}
              className="input"
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted uppercase">Mô tả</span>
            <input
              value={newRole?.description ?? ""}
              onChange={(e) => newRole && setNewRole({ ...newRole, description: e.target.value })}
              placeholder="VD: Chỉ xem dự án và đồng hồ"
              maxLength={255}
              className="input"
            />
          </label>
          {newRole?.error ? (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{newRole.error}</p>
          ) : null}
          <button type="submit" hidden aria-hidden />
        </form>
      </FormModal>

      <ConfirmDialog
        open={confirmDelete}
        title="Xoá vai trò"
        description={`Xoá vai trò "${draft?.name ?? ""}"? Thao tác này không hoàn tác được.`}
        confirmText="Xoá vai trò"
        onConfirm={() => void remove()}
        onCancel={() => setConfirmDelete(false)}
      />
      <ConfirmDialog
        open={pendingSwitch !== null}
        title="Bỏ thay đổi chưa lưu?"
        description="Vai trò đang sửa còn thay đổi chưa lưu. Chuyển đi sẽ mất các thay đổi này."
        confirmText="Bỏ thay đổi"
        onConfirm={() => {
          const action = pendingSwitch;
          setPendingSwitch(null);
          action?.();
        }}
        onCancel={() => setPendingSwitch(null)}
      />
    </div>
  );
}
