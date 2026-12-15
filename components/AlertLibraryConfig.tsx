"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertConfig } from "@/components/AlertConfig";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FormModal, modalButton } from "@/components/ui/FormModal";
import { loadAlertTemplates, saveAlertTemplates, type AlertTemplate } from "@/lib/alert-library";
import { hydrateMeterTypeDefs } from "@/lib/meter-types";

/**
 * Trang Cấu hình → Thư viện cảnh báo: nhiều mẫu ngưỡng có tên cho từng loại điểm đo (Điện, Nước, …).
 * Dự án chọn mẫu cho từng loại ở trang Cảnh báo của dự án.
 */
export function AlertLibraryConfig() {
  const [types, setTypes] = useState<string[] | null>(null);
  const [activeType, setActiveType] = useState("");
  const [templates, setTemplates] = useState<AlertTemplate[]>([]);
  /** Mẫu đang sửa; id rỗng = mẫu mới chưa tạo. */
  const [draft, setDraft] = useState<AlertTemplate | null>(null);
  /** Đổi khi mở mẫu khác: tạo lại khung ngưỡng với dữ liệu của mẫu đó. */
  const [editorKey, setEditorKey] = useState(0);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** Ngưỡng của mẫu ngay khi mở (đã chuẩn hóa) — so với bản đang sửa để biết còn thay đổi chưa lưu. */
  const [baselineJson, setBaselineJson] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  /** Thao tác chờ xác nhận bỏ thay đổi chưa lưu (đổi mẫu / đổi loại). */
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  /** Hộp thoại đặt tên khi Thêm mẫu / Nhân bản; `base` = mẫu gốc để chép ngưỡng (null = mẫu trống). */
  const [nameForm, setNameForm] = useState<{ name: string; base: AlertTemplate | null; error: string } | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([hydrateMeterTypeDefs(), loadAlertTemplates()])
      .then(([defs, list]) => {
        if (!active) return;
        const names = defs.map((item) => item.name);
        setTypes(names);
        setTemplates(list);
        const first = names[0] ?? "";
        setActiveType(first);
        setDraft(list.find((item) => item.meterType === first) ?? null);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Không tải được thư viện cảnh báo.");
      });
    return () => {
      active = false;
    };
  }, []);

  const typeTemplates = useMemo(() => templates.filter((item) => item.meterType === activeType), [templates, activeType]);

  function flash(kind: "ok" | "error", text: string) {
    setMessage({ kind, text });
    window.setTimeout(() => setMessage(null), 3000);
  }

  const savedTemplate = draft?.id ? templates.find((item) => item.id === draft.id) : undefined;
  /** Còn thay đổi chưa lưu: ngưỡng khác lúc mở, hoặc tên khác bản đã lưu. */
  const dirty = Boolean(
    draft &&
      draft.id &&
      ((baselineJson !== null && JSON.stringify(draft.alarmsByCategory) !== baselineJson) ||
        draft.name.trim() !== (savedTemplate?.name ?? "")),
  );

  // Rời trang khi còn thay đổi chưa lưu: trình duyệt hỏi lại.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function open(template: AlertTemplate | null) {
    setDraft(template);
    setBaselineJson(null);
    setSavedAt("");
    setEditorKey((value) => value + 1);
  }

  /** Đổi mẫu / loại: còn thay đổi chưa lưu thì hỏi trước. */
  function guard(action: () => void) {
    if (dirty) setPendingLeave(() => action);
    else action();
  }

  function selectType(type: string) {
    guard(() => {
      setActiveType(type);
      open(templates.find((item) => item.meterType === type) ?? null);
    });
  }

  /** Lưu cả danh sách mẫu. */
  const persist = useCallback(async (next: AlertTemplate[], notice?: string) => {
    try {
      const saved = await saveAlertTemplates(next);
      setTemplates(saved);
      if (notice) flash("ok", notice);
      return saved;
    } catch (err) {
      flash("error", err instanceof Error ? err.message : "Không lưu được thư viện cảnh báo.");
      return null;
    }
  }, []);

  // Khung ngưỡng báo mỗi lần sửa; lần báo đầu tiên sau khi mở mẫu là mốc "chưa thay đổi".
  // Không tự lưu: bấm "Lưu mẫu" (tự lưu cũ có thể mất lần sửa cuối khi chuyển mẫu / rời trang quá nhanh).
  const handleAlarmsChange = useCallback((alarmsByCategory: Record<string, unknown[]>) => {
    const json = JSON.stringify(alarmsByCategory);
    setBaselineJson((current) => current ?? json);
    // Không đổi gì thì giữ nguyên draft (tránh render lại vô ích).
    setDraft((current) =>
      current && JSON.stringify(current.alarmsByCategory) !== json ? { ...current, alarmsByCategory } : current,
    );
  }, []);
  /** Loại điểm đo của mẫu đang sửa: mảng cố định theo loại (không tạo mảng mới mỗi lần render). */
  const draftMeterType = draft?.meterType ?? "";
  const editorUtilities = useMemo(() => (draftMeterType ? [draftMeterType] : []), [draftMeterType]);

  function nameTaken(name: string, id: string) {
    return templates.some(
      (item) => item.meterType === activeType && item.id !== id && item.name.toLowerCase() === name.toLowerCase(),
    );
  }

  async function create() {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) return flash("error", "Vui lòng nhập tên mẫu cảnh báo.");
    if (nameTaken(name, "")) return flash("error", `Loại ${activeType} đã có mẫu tên "${name}".`);
    const created: AlertTemplate = { ...draft, id: `atpl-${Date.now()}`, name };
    const saved = await persist([...templates, created], "Đã tạo mẫu cảnh báo.");
    if (saved) setDraft(saved.find((item) => item.id === created.id) ?? created);
  }

  /** Tạo mẫu từ hộp thoại đặt tên (mẫu trống hoặc bản sao), lưu luôn rồi mở mẫu vừa tạo. */
  async function createFromForm() {
    if (!nameForm) return;
    const name = nameForm.name.trim();
    if (!name) return setNameForm({ ...nameForm, error: "Vui lòng nhập tên mẫu cảnh báo." });
    if (nameTaken(name, "")) return setNameForm({ ...nameForm, error: `Loại ${activeType} đã có mẫu tên "${name}".` });
    setSaving(true);
    const created: AlertTemplate = {
      id: `atpl-${Date.now()}`,
      name,
      meterType: activeType,
      alarmsByCategory: nameForm.base ? nameForm.base.alarmsByCategory : {},
    };
    const saved = await persist([...templates, created], "Đã tạo mẫu cảnh báo.");
    setSaving(false);
    if (!saved) return;
    setNameForm(null);
    open(saved.find((item) => item.id === created.id) ?? created);
  }

  function rename(name: string) {
    if (!draft) return;
    setDraft({ ...draft, name });
  }

  /** Lưu tên + ngưỡng của mẫu đang sửa. */
  async function saveDraft() {
    if (!draft?.id) return;
    const name = draft.name.trim();
    if (!name) return flash("error", "Vui lòng nhập tên mẫu cảnh báo.");
    if (nameTaken(name, draft.id)) return flash("error", `Loại ${activeType} đã có mẫu tên "${name}".`);
    setSaving(true);
    const next = { ...draft, name };
    const saved = await persist(templates.map((item) => (item.id === draft.id ? next : item)), "Đã lưu mẫu cảnh báo.");
    setSaving(false);
    if (!saved) return;
    setDraft(next);
    setBaselineJson(JSON.stringify(next.alarmsByCategory));
    setSavedAt(new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
  }

  async function remove() {
    if (!draft?.id) return;
    setConfirmDelete(false);
    const saved = await persist(templates.filter((item) => item.id !== draft.id), "Đã xoá mẫu cảnh báo.");
    if (saved) open(saved.find((item) => item.meterType === activeType) ?? null);
  }

  function duplicate() {
    if (!draft) return;
    guard(() => setNameForm({ name: `${draft.name} (bản sao)`, base: draft, error: "" }));
  }

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-4 sm:p-6 lg:p-8">
      <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">Thư viện cảnh báo</h1>

      {message ? (
        <p
          className={`rounded-xl border px-4 py-2.5 text-sm font-medium ${
            message.kind === "ok" ? "border-brand/30 bg-brand-soft text-brand" : "border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {message.text}
        </p>
      ) : null}

      {error ? (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</p>
      ) : types === null ? (
        <p className="text-sm text-muted">Đang tải…</p>
      ) : types.length === 0 ? (
        <p className="text-sm text-muted">Chưa có loại điểm đo nào. Thêm tại Cấu hình → Cấu hình loại đồng hồ (MT).</p>
      ) : (
        <>
          <section className="rounded-card border border-line bg-canvas/70 p-3">
            <div className="mb-2 px-1 text-xs font-bold uppercase tracking-[0.16em] text-muted">Loại điểm đo</div>
            <div className="flex flex-wrap gap-2" role="tablist" aria-label="Loại điểm đo">
              {types.map((type) => {
                const count = templates.filter((item) => item.meterType === type).length;
                const selected = type === activeType;
                return (
                  <button
                    key={type}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => selectType(type)}
                    className={`inline-flex h-10 items-center gap-2 rounded-xl border px-3.5 text-sm font-bold transition-all ${
                      selected
                        ? "border-brand bg-surface text-brand shadow-sm ring-1 ring-brand/20"
                        : "border-line bg-surface text-ink-2 hover:border-brand/40 hover:text-brand"
                    }`}
                  >
                    {type}
                    <span className="rounded-md bg-subtle px-1.5 text-xs font-semibold text-muted">{count}</span>
                  </button>
                );
              })}
            </div>
          </section>

          <div className="grid gap-5 lg:grid-cols-[260px_minmax(0,1fr)]">
            <aside className="h-fit space-y-2 rounded-card border border-line bg-surface p-3">
              <span className="block px-1 pb-1 text-xs font-bold uppercase tracking-wider text-muted">
                Mẫu · {activeType}
              </span>
              {typeTemplates.length === 0 ? (
                <p className="px-1 py-4 text-sm text-muted">Chưa có mẫu nào cho loại này.</p>
              ) : (
                typeTemplates.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      if (item.id !== draft?.id) guard(() => open(item));
                    }}
                    className={`block w-full rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                      draft?.id === item.id
                        ? "border-brand bg-brand-soft font-semibold text-brand"
                        : "border-line text-ink-2 hover:bg-canvas"
                    }`}
                  >
                    {item.name}
                    <span className="mt-0.5 block text-xs font-normal text-muted">
                      {Object.values(item.alarmsByCategory).reduce((sum, list) => sum + list.length, 0)} ngưỡng
                    </span>
                  </button>
                ))
              )}
              <button
                type="button"
                onClick={() => guard(() => setNameForm({ name: "", base: null, error: "" }))}
                className="mt-1 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-line-strong py-2.5 text-sm font-semibold text-ink-2 hover:border-brand hover:text-brand"
              >
                <span className="text-brand">+</span> Thêm mẫu
              </button>
            </aside>

            {draft ? (
              <div className="min-w-0 space-y-4">
                <section className="sticky top-2 z-20 flex flex-wrap items-end justify-between gap-3 rounded-card border border-line bg-surface/95 p-4 shadow-sm backdrop-blur sm:p-5">
                  <label className="block w-full min-w-0 flex-1 sm:w-auto sm:min-w-[260px]">
                    <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted">TÊN MẪU CẢNH BÁO</span>
                    <input
                      className="input"
                      value={draft.name}
                      onChange={(e) => rename(e.target.value)}
                      placeholder={`VD: ${activeType} - tiêu chuẩn nhà máy`}
                    />
                  </label>
                  <div className="flex w-full gap-2 sm:w-auto [&>*]:flex-1 sm:[&>*]:flex-none">
                    {draft.id ? (
                      <>
                        <button
                          type="button"
                          onClick={duplicate}
                          className="h-10 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-ink-2 hover:bg-canvas"
                        >
                          Nhân bản
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(true)}
                          className="h-10 rounded-lg border border-rose-200 bg-surface px-3 text-sm font-semibold text-rose-600 hover:bg-rose-50"
                        >
                          Xoá mẫu
                        </button>
                        <button
                          type="button"
                          onClick={() => void saveDraft()}
                          disabled={saving || !dirty}
                          className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {saving ? "Đang lưu..." : "Lưu mẫu"}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void create()}
                        className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-hover"
                      >
                        Tạo mẫu
                      </button>
                    )}
                  </div>
                  <p className="w-full text-xs text-muted">
                    {draft.id ? (
                      <>
                        {dirty ? (
                          <span className="font-semibold text-amber-700">● Có thay đổi chưa lưu — bấm Lưu mẫu. </span>
                        ) : savedAt ? (
                          <span className="font-semibold text-brand">✓ Đã lưu lúc {savedAt}. </span>
                        ) : null}
                        Dự án đã áp dụng mẫu này cần chọn lại mẫu để nhận ngưỡng mới.
                      </>
                    ) : (
                      "Đặt tên rồi bấm Tạo mẫu để lưu vào thư viện."
                    )}
                  </p>
                </section>

                <AlertConfig
                  key={editorKey}
                  mode="library"
                  initialUtilities={editorUtilities}
                  libraryAlarms={draft.alarmsByCategory}
                  onLibraryAlarmsChange={handleAlarmsChange}
                />
              </div>
            ) : (
              <section className="flex items-center justify-center rounded-card border border-dashed border-line-strong bg-surface p-10 text-sm text-muted">
                Chọn một mẫu bên trái hoặc bấm “Thêm mẫu”.
              </section>
            )}
          </div>
        </>
      )}

      <ConfirmDialog
        open={Boolean(pendingLeave)}
        title="Bỏ thay đổi chưa lưu?"
        description={`Mẫu "${draft?.name ?? ""}" còn thay đổi chưa lưu. Chuyển đi sẽ mất các thay đổi này.`}
        confirmText="Bỏ thay đổi"
        onConfirm={() => {
          const action = pendingLeave;
          setPendingLeave(null);
          action?.();
        }}
        onCancel={() => setPendingLeave(null)}
      />

      <FormModal
        open={nameForm !== null}
        title={nameForm?.base ? "Nhân bản mẫu cảnh báo" : "Thêm mẫu cảnh báo"}
        description={`Loại điểm đo: ${activeType}. Tạo xong mẫu được mở để cài ngưỡng.`}
        size="sm"
        onClose={() => setNameForm(null)}
        footer={
          <>
            <button type="button" onClick={() => setNameForm(null)} className={modalButton.secondary}>
              Hủy bỏ
            </button>
            <button type="button" onClick={() => void createFromForm()} disabled={saving} className={modalButton.primary}>
              {saving ? "Đang tạo..." : "Tạo mẫu"}
            </button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void createFromForm();
          }}
        >
          <label className="block">
            <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted">TÊN MẪU CẢNH BÁO</span>
            <input
              autoFocus
              className="input"
              value={nameForm?.name ?? ""}
              onChange={(e) => nameForm && setNameForm({ ...nameForm, name: e.target.value, error: "" })}
              placeholder={`VD: ${activeType} - tiêu chuẩn nhà máy`}
            />
          </label>
          {nameForm?.error ? (
            <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{nameForm.error}</p>
          ) : null}
        </form>
      </FormModal>

      <ConfirmDialog
        open={confirmDelete}
        title="Xoá mẫu cảnh báo"
        description={`Xoá mẫu "${draft?.name ?? ""}" khỏi thư viện? Ngưỡng đã chép vào các dự án vẫn giữ nguyên.`}
        confirmText="Xoá mẫu"
        onConfirm={() => void remove()}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
