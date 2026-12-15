"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CostPanel, tariffInputs, type Slot, type TouPriceInputs } from "@/components/client/ClientConfig";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FormModal, modalButton } from "@/components/ui/FormModal";
import { loadCostTemplates, saveCostTemplates, type CostTemplate } from "@/lib/cost-library";
import { DEFAULT_VOLTAGE_LEVEL, evnTouSlots, type VoltageLevelId } from "@/lib/industrial-electricity";
import { DEFAULT_SLOT_GROUPS } from "@/lib/price-tiers";
import { hydrateMeterTypeDefs } from "@/lib/meter-types";
import { declaredParamsForType, hydrateDevices, loadDevices, type CatalogDevice } from "@/lib/devices";
import { defaultUtilityBands, type UtilityBand } from "@/lib/utility-tariff";

function blankTemplate(meterType: string): CostTemplate {
  return meterType === "Điện"
    ? {
        id: "",
        name: "",
        meterType,
        // Tạo sẵn 4 khung giờ theo lịch EVN để sửa lại theo biểu giá của mẫu.
        electricity: {
          voltageLevel: DEFAULT_VOLTAGE_LEVEL,
          prices: tariffInputs(DEFAULT_VOLTAGE_LEVEL),
          slots: evnTouSlots(tariffInputs(DEFAULT_VOLTAGE_LEVEL)),
        },
      }
    : { id: "", name: "", meterType, bands: defaultUtilityBands() };
}

/**
 * Trang Cấu hình → Thư viện chi phí: nhiều mẫu biểu giá có tên theo loại điểm đo.
 * Điện: khung giờ tự đặt (tên, giờ, nhóm, Chủ nhật, đơn giá) + đơn giá điện năng không xác định; tên mẫu tự đặt
 * theo biểu giá (VD "Biểu giá điện 2026 - Dưới 6 kV"), không phân biệt cấp điện áp.
 * Loại khác: khung giờ và đơn giá. Dự án chọn mẫu ở Cấu hình → Chi phí.
 */
export function CostLibraryConfig() {
  const [types, setTypes] = useState<string[] | null>(null);
  const [activeType, setActiveType] = useState("");
  const [templates, setTemplates] = useState<CostTemplate[]>([]);
  const [draft, setDraft] = useState<CostTemplate | null>(null);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [devices, setDevices] = useState<CatalogDevice[]>(loadDevices);

  useEffect(() => {
    void hydrateDevices().then(setDevices);
  }, []);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState("");
  const [pendingLeave, setPendingLeave] = useState<(() => void) | null>(null);
  /** Hộp thoại đặt tên khi Thêm mẫu / Nhân bản; `base` = mẫu gốc để chép biểu giá (null = mẫu trống). */
  const [nameForm, setNameForm] = useState<{ name: string; base: CostTemplate | null; error: string } | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([hydrateMeterTypeDefs(), loadCostTemplates()])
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
        if (active) setError(err instanceof Error ? err.message : "Không tải được thư viện chi phí.");
      });
    return () => {
      active = false;
    };
  }, []);

  const savedTemplate = draft?.id ? templates.find((item) => item.id === draft.id) : undefined;
  /** Mẫu đã tạo nhưng biểu giá / tên khác bản đã lưu. */
  const dirty = Boolean(
    draft?.id &&
      savedTemplate &&
      JSON.stringify({ ...draft, name: draft.name.trim() }) !== JSON.stringify(savedTemplate),
  );

  // Rời trang khi còn thay đổi chưa lưu: trình duyệt hỏi lại.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  function open(template: CostTemplate | null) {
    setDraft(template);
    setSavedAt("");
  }

  /** Đổi mẫu / loại: còn thay đổi chưa lưu thì hỏi trước. */
  function guard(action: () => void) {
    if (dirty) setPendingLeave(() => action);
    else action();
  }

  const typeTemplates = useMemo(() => templates.filter((item) => item.meterType === activeType), [templates, activeType]);

  function flash(kind: "ok" | "error", text: string) {
    setMessage({ kind, text });
    window.setTimeout(() => setMessage(null), 3000);
  }

  const persist = useCallback(async (next: CostTemplate[], notice?: string) => {
    try {
      const saved = await saveCostTemplates(next);
      setTemplates(saved);
      if (notice) flash("ok", notice);
      return saved;
    } catch (err) {
      flash("error", err instanceof Error ? err.message : "Không lưu được thư viện chi phí.");
      return null;
    }
  }, []);

  /** Sửa biểu giá của mẫu đang mở. Không tự lưu: bấm "Lưu thay đổi" (tự lưu cũ không báo gì nên người dùng tưởng chưa lưu). */
  function patch(next: Partial<CostTemplate>) {
    setDraft((current) => (current ? { ...current, ...next } : current));
  }

  /** Sửa phần Điện của mẫu, giữ nguyên các trường khác (nhóm, bậc, khung giờ…). */
  function patchElectric(next: Partial<NonNullable<CostTemplate["electricity"]>>) {
    setDraft((current) => {
      if (!current) return current;
      const base = current.electricity ?? {
        voltageLevel: DEFAULT_VOLTAGE_LEVEL,
        prices: tariffInputs(DEFAULT_VOLTAGE_LEVEL),
        slots: [],
      };
      return { ...current, electricity: { ...base, ...next } };
    });
  }

  function selectType(type: string) {
    guard(() => {
      setActiveType(type);
      open(templates.find((item) => item.meterType === type) ?? null);
    });
  }

  function nameTaken(name: string, id: string) {
    return templates.some(
      (item) => item.meterType === activeType && item.id !== id && item.name.toLowerCase() === name.toLowerCase(),
    );
  }

  async function create() {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) return flash("error", "Vui lòng nhập tên mẫu chi phí.");
    if (nameTaken(name, "")) return flash("error", `Loại ${activeType} đã có mẫu tên "${name}".`);
    const created = { ...draft, id: `ctpl-${Date.now()}`, name };
    const saved = await persist([...templates, created], "Đã tạo mẫu chi phí.");
    if (saved) setDraft(saved.find((item) => item.id === created.id) ?? created);
  }

  /** Tạo mẫu từ hộp thoại đặt tên (mẫu trống hoặc bản sao), lưu luôn rồi mở mẫu vừa tạo. */
  async function createFromForm() {
    if (!nameForm) return;
    const name = nameForm.name.trim();
    if (!name) return setNameForm({ ...nameForm, error: "Vui lòng nhập tên mẫu chi phí." });
    if (nameTaken(name, "")) return setNameForm({ ...nameForm, error: `Loại ${activeType} đã có mẫu tên "${name}".` });
    setSaving(true);
    const created: CostTemplate = { ...(nameForm.base ?? blankTemplate(activeType)), id: `ctpl-${Date.now()}`, name };
    const saved = await persist([...templates, created], "Đã tạo mẫu chi phí.");
    setSaving(false);
    if (!saved) return;
    setNameForm(null);
    open(saved.find((item) => item.id === created.id) ?? created);
  }

  /** Lưu tên + biểu giá của mẫu đang sửa. */
  async function saveDraft() {
    if (!draft?.id) return;
    const name = draft.name.trim();
    if (!name) return flash("error", "Vui lòng nhập tên mẫu chi phí.");
    if (nameTaken(name, draft.id)) return flash("error", `Loại ${activeType} đã có mẫu tên "${name}".`);
    setSaving(true);
    const next = { ...draft, name };
    const saved = await persist(templates.map((item) => (item.id === draft.id ? next : item)), "Đã lưu mẫu chi phí.");
    setSaving(false);
    if (!saved) return;
    setDraft(saved.find((item) => item.id === next.id) ?? next);
    setSavedAt(new Date().toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
  }

  function discard() {
    if (savedTemplate) open(savedTemplate);
  }

  async function remove() {
    if (!draft?.id) return;
    setConfirmDelete(false);
    const saved = await persist(templates.filter((item) => item.id !== draft.id), "Đã xoá mẫu chi phí.");
    if (saved) open(saved.find((item) => item.meterType === activeType) ?? null);
  }

  const electricity = draft?.electricity;
  const prices: TouPriceInputs = electricity
    ? { ...tariffInputs(electricity.voltageLevel), ...electricity.prices }
    : tariffInputs(DEFAULT_VOLTAGE_LEVEL);

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-4 sm:p-6 lg:p-8">
      <h1 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">Thư viện chi phí</h1>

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
                    onClick={() => guard(() => open(item))}
                    className={`block w-full rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                      draft?.id === item.id
                        ? "border-brand bg-brand-soft font-semibold text-brand"
                        : "border-line text-ink-2 hover:bg-canvas"
                    }`}
                  >
                    {item.name}
                    <span className="mt-0.5 block text-xs font-normal text-muted">
                      {item.electricity
                        ? item.electricity.pricingMode === "tiered"
                          ? `Bậc thang ${item.electricity.tiers?.length ?? 0} bậc`
                          : `${item.electricity.slots.length || 4} khung giờ${item.electricity.groups?.length ? ` · ${item.electricity.groups.length} nhóm` : ""}${item.electricity.prices.none ? ` · không xác định ${item.electricity.prices.none} đ` : ""}`
                        : `${item.pricingMode === "tiered" ? `Bậc thang ${item.tiers?.length ?? 0} bậc` : `${item.bands?.length ?? 0} khung giờ`}${item.indexKey ? ` · theo ${item.indexKey}` : " · chưa chọn chỉ số"}`}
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
                    <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted">TÊN MẪU CHI PHÍ</span>
                    <input
                      className="input"
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      placeholder={`VD: ${activeType} - biểu giá 2026`}
                    />
                  </label>
                  <div className="flex w-full gap-2 sm:w-auto [&>*]:flex-1 sm:[&>*]:flex-none">
                    {draft.id ? (
                      <>
                        <button
                          type="button"
                          onClick={() => guard(() => setNameForm({ name: `${draft.name} (bản sao)`, base: draft, error: "" }))}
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
                        {dirty ? (
                          <button
                            type="button"
                            onClick={discard}
                            disabled={saving}
                            className="h-10 rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-ink-2 hover:bg-canvas disabled:opacity-50"
                          >
                            Huỷ thay đổi
                          </button>
                        ) : null}
                        <button
                          type="button"
                          onClick={() => void saveDraft()}
                          disabled={saving || !dirty}
                          className="h-10 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-hover disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {saving ? "Đang lưu..." : "Lưu thay đổi"}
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
                          <span className="font-semibold text-amber-700">● Có thay đổi chưa lưu, bấm Lưu thay đổi. </span>
                        ) : savedAt ? (
                          <span className="font-semibold text-brand">✓ Đã lưu lúc {savedAt}. </span>
                        ) : null}
                        Dự án đã chọn mẫu này cần chọn lại mẫu để nhận biểu giá mới.
                      </>
                    ) : (
                      "Đặt tên rồi bấm Tạo mẫu để lưu vào thư viện."
                    )}
                  </p>
                </section>

                <section className="rounded-card border border-line bg-surface p-4 sm:p-5">
                  <CostPanel
                    libraryMode
                    utility={draft.meterType}
                    utilities={[draft.meterType]}
                    onUtility={() => undefined}
                    applyDate=""
                    onApplyDate={() => undefined}
                    voltageLevel={(electricity?.voltageLevel ?? DEFAULT_VOLTAGE_LEVEL) as VoltageLevelId}
                    touPrices={prices}
                    slots={(electricity?.slots ?? []) as Slot[]}
                    onSlotsChange={(slots) => patchElectric({ slots })}
                    tariffHistory={[]}
                    onTariffHistoryChange={() => undefined}
                    onVoltageLevel={(levelId) =>
                      patchElectric({ voltageLevel: levelId, prices: { ...tariffInputs(levelId), none: prices.none } })
                    }
                    onTouPrice={(band, value) => patchElectric({ prices: { ...prices, [band]: value } })}
                    pricing={
                      electricity
                        ? {
                            mode: electricity.pricingMode ?? "tou",
                            tiers: electricity.tiers ?? [],
                            groups: electricity.groups?.length ? electricity.groups : DEFAULT_SLOT_GROUPS,
                          }
                        : { mode: draft.pricingMode ?? "tou", tiers: draft.tiers ?? [], groups: DEFAULT_SLOT_GROUPS }
                    }
                    onPricing={(next) =>
                      electricity
                        ? patchElectric({ pricingMode: next.mode, tiers: next.tiers, groups: next.groups })
                        : patch({ pricingMode: next.mode, tiers: next.tiers })
                    }
                    bands={draft.bands ?? defaultUtilityBands()}
                    onBands={(bands: UtilityBand[]) => patch({ bands })}
                    indexSources={[]}
                    onPickIndex={async () => undefined}
                    indexOptions={declaredParamsForType(devices, draft.meterType)}
                    indexKey={draft.indexKey ?? ""}
                    onIndexKey={(key) => patch({ indexKey: key || undefined })}
                  />
                </section>
              </div>
            ) : (
              <section className="flex items-center justify-center rounded-card border border-dashed border-line-strong bg-surface p-10 text-sm text-muted">
                Chọn một mẫu bên trái hoặc bấm “Thêm mẫu”.
              </section>
            )}
          </div>
        </>
      )}

      <FormModal
        open={nameForm !== null}
        title={nameForm?.base ? "Nhân bản mẫu chi phí" : "Thêm mẫu chi phí"}
        description={`Loại điểm đo: ${activeType}. Tạo xong mẫu được mở để cài biểu giá.`}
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
            <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted">TÊN MẪU CHI PHÍ</span>
            <input
              autoFocus
              className="input"
              value={nameForm?.name ?? ""}
              onChange={(e) => nameForm && setNameForm({ ...nameForm, name: e.target.value, error: "" })}
              placeholder={`VD: ${activeType} - giá điện sản xuất`}
            />
          </label>
          {nameForm?.error ? (
            <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">{nameForm.error}</p>
          ) : null}
        </form>
      </FormModal>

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

      <ConfirmDialog
        open={confirmDelete}
        title="Xoá mẫu chi phí"
        description={`Xoá mẫu "${draft?.name ?? ""}" khỏi thư viện? Biểu giá đã chép vào các dự án vẫn giữ nguyên.`}
        confirmText="Xoá mẫu"
        onConfirm={() => void remove()}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
