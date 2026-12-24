"use client";

import { BTN_PRIMARY } from "@/components/ui/buttons";
import { PAGE_CONTAINER, PageHeader } from "@/components/ui/PageHeader";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { FormModal, modalButton } from "@/components/ui/FormModal";
import { Pagination, usePagination } from "@/components/ui/Pagination";
import {
  hydrateMeterModels,
  loadGatewayProtocolVersions,
  loadMeterModels,
  parseIdentCode,
  removeMeterModel,
  upsertMeterModel,
  type MeterModelDef,
} from "@/lib/meter-catalog";
import {
  deleteMeterTypeConfig,
  hydrateMeterTypeDefs,
  loadMeterTypeDefs,
  saveMeterTypeConfig,
  type MeterTypeDef,
} from "@/lib/meter-types";
import {
  METER_TYPE_COLORS,
  METER_TYPE_ICON_IDS,
  METER_TYPE_ICON_LABELS,
  inferMeterTypeColor,
  inferMeterTypeIcon,
  meterTypeTintStyle,
  type MeterTypeIconId,
} from "@/lib/meter-type-style";
import { MeterTypeIcon } from "@/components/ui/MeterTypeIcon";
import { CARD, FIELD_LABEL, TABLE_HEAD } from "@/components/ui/surfaces";

/** icon / color rỗng = tự chọn theo tên loại (cho đến khi quản trị viên tự chọn). */
type TypeDraft = { name: string; code: string; description: string; icon: MeterTypeIconId | ""; color: string };
type ModelDraft = { meterType: string; brand: string; modelName: string; code: string; protocol: string };

const EMPTY_TYPE: TypeDraft = { name: "", code: "", description: "", icon: "", color: "" };
const EMPTY_MODEL: ModelDraft = { meterType: "", brand: "", modelName: "", code: "", protocol: "" };

type PendingDelete = { kind: "type"; name: string } | { kind: "model"; model: MeterModelDef };

/** "types": trang Cấu hình → Cấu hình loại đồng hồ (MT); "models": trang Cấu hình → Loại đồng hồ (model). */
export function MeterCatalogConfig({ section }: { section: "types" | "models" }) {
  const [types, setTypes] = useState<MeterTypeDef[]>([]);
  const [models, setModels] = useState<MeterModelDef[]>([]);
  const [protocolVersions, setProtocolVersions] = useState<string[]>([]);

  const [typeDraft, setTypeDraft] = useState<TypeDraft>(EMPTY_TYPE);
  const [editingType, setEditingType] = useState<string | null>(null);
  const [typeError, setTypeError] = useState("");
  const [savingType, setSavingType] = useState(false);

  const [modelDraft, setModelDraft] = useState<ModelDraft>(EMPTY_MODEL);
  const [editingModel, setEditingModel] = useState<string | null>(null);
  const [modelError, setModelError] = useState("");
  const [savingModel, setSavingModel] = useState(false);

  // Thêm / sửa mở trong hộp thoại.
  const [typeFormOpen, setTypeFormOpen] = useState(false);
  const [modelFormOpen, setModelFormOpen] = useState(false);

  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleteError, setDeleteError] = useState("");
  /** Sắp xếp theo mã nhận dạng: none = thứ tự gốc, asc = tăng dần, desc = giảm dần. */
  const [typeSort, setTypeSort] = useState<SortDir>("none");
  const [modelSort, setModelSort] = useState<SortDir>("none");

  useEffect(() => {
    let active = true;
    void Promise.all([hydrateMeterTypeDefs(), hydrateMeterModels({ force: true }), loadGatewayProtocolVersions()]).then(
      ([typeRows, modelRows, versions]) => {
        if (!active) return;
        setTypes(typeRows);
        setModels(modelRows);
        setProtocolVersions(versions);
        setModelDraft((current) => (current.protocol ? current : { ...current, protocol: versions[0] ?? "" }));
      },
    );
    const syncTypes = () => setTypes(loadMeterTypeDefs());
    const syncModels = () => setModels(loadMeterModels());
    window.addEventListener("ems-meter-types-changed", syncTypes);
    window.addEventListener("ems-meter-models-changed", syncModels);
    return () => {
      active = false;
      window.removeEventListener("ems-meter-types-changed", syncTypes);
      window.removeEventListener("ems-meter-models-changed", syncModels);
    };
  }, []);

  const typeCodeByName = useMemo(
    () => new Map(types.map((item) => [item.name, item.gatewayCode ?? null])),
    [types],
  );
  const sortedTypes = useMemo(
    () => sortByCodes(types, typeSort, (item) => [item.gatewayCode]),
    [types, typeSort],
  );
  const sortedModels = useMemo(
    () => sortByCodes(models, modelSort, (item) => [typeCodeByName.get(item.meterType) ?? null, item.modelCode]),
    [models, modelSort, typeCodeByName],
  );
  const typePaging = usePagination(sortedTypes, "meter-types", 20);
  const modelPaging = usePagination(sortedModels, "meter-models", 20);

  const brandOptions = useMemo(
    () => Array.from(new Set(models.map((item) => item.brand))).sort((a, b) => a.localeCompare(b, "vi")),
    [models],
  );
  const editingTypeDef = types.find((item) => item.name === editingType);
  /** Loại đang sửa đã được dự án dùng: khóa tên và mã MT (chỉ sửa mô tả). */
  const editingTypeProjects = editingTypeDef?.projects ?? [];
  const typeLocked = editingTypeProjects.length > 0;
  const draftIcon: MeterTypeIconId = typeDraft.icon || inferMeterTypeIcon(typeDraft.name);
  const draftColor = typeDraft.color || inferMeterTypeColor(typeDraft.name);

  function resetType() {
    setTypeDraft(EMPTY_TYPE);
    setEditingType(null);
    setTypeError("");
    setTypeFormOpen(false);
  }

  function resetModel() {
    setModelDraft({ ...EMPTY_MODEL, meterType: modelDraft.meterType, protocol: protocolVersions[0] ?? "" });
    setEditingModel(null);
    setModelError("");
    setModelFormOpen(false);
  }

  function openNewType() {
    setTypeDraft(EMPTY_TYPE);
    setEditingType(null);
    setTypeError("");
    setTypeFormOpen(true);
  }

  function openNewModel() {
    setModelDraft({ ...EMPTY_MODEL, meterType: modelDraft.meterType, protocol: protocolVersions[0] ?? "" });
    setEditingModel(null);
    setModelError("");
    setModelFormOpen(true);
  }

  async function submitType() {
    const code = parseIdentCode(typeDraft.code);
    if (!typeDraft.name.trim()) return setTypeError("Vui lòng nhập tên loại điểm đo.");
    if (code === "invalid" || (code != null && (code < 1 || code > 9))) {
      return setTypeError("Mã nhận dạng loại phải là số nguyên từ 1 đến 9.");
    }
    setSavingType(true);
    setTypeError("");
    try {
      setTypes(
        await saveMeterTypeConfig({
          name: typeDraft.name,
          description: typeDraft.description,
          gatewayCode: code,
          icon: draftIcon,
          color: draftColor,
          previousName: editingType ?? undefined,
        }),
      );
      resetType();
    } catch (error) {
      setTypeError(error instanceof Error ? error.message : "Không lưu được loại điểm đo.");
    } finally {
      setSavingType(false);
    }
  }

  async function submitModel() {
    const code = parseIdentCode(modelDraft.code);
    if (!modelDraft.meterType) return setModelError("Vui lòng chọn loại điểm đo.");
    if (!modelDraft.brand.trim() || !modelDraft.modelName.trim()) {
      return setModelError("Vui lòng nhập thương hiệu / nhà sản xuất và tên model.");
    }
    if (code === "invalid") return setModelError("Mã nhận dạng model phải là số nguyên từ 0 đến 255.");
    setSavingModel(true);
    setModelError("");
    try {
      setModels(
        await upsertMeterModel({
          id: editingModel ?? "",
          meterType: modelDraft.meterType,
          brand: modelDraft.brand.trim(),
          modelName: modelDraft.modelName.trim(),
          modelCode: code,
          protocol: modelDraft.protocol || null,
        }),
      );
      resetModel();
    } catch (error) {
      setModelError(error instanceof Error ? error.message : "Không lưu được model đồng hồ.");
    } finally {
      setSavingModel(false);
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    setDeleteError("");
    try {
      if (pendingDelete.kind === "type") {
        setTypes(await deleteMeterTypeConfig(pendingDelete.name));
        if (editingType === pendingDelete.name) resetType();
      } else {
        setModels(await removeMeterModel(pendingDelete.model.id));
        if (editingModel === pendingDelete.model.id) resetModel();
      }
      setPendingDelete(null);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "Không xóa được.");
    }
  }

  return (
    <div className={`${PAGE_CONTAINER} space-y-6`}>
      <PageHeader title={section === "types" ? "Cấu hình loại đồng hồ (MT)" : "Thư viện đồng hồ (MM)"} />

      {/* ---------------- Loại điểm đo (dùng chung cho dự án và đồng hồ) ---------------- */}
      {section === "types" ? (
      <Section title="Danh sách loại điểm đo" action={<AddButton label="Thêm loại điểm đo" onClick={openNewType} />}>
        <Table
          headers={[
            "Loại điểm đo",
            <SortHeader key="mt" label="Mã nhận dạng (MT)" dir={typeSort} onChange={setTypeSort} />,
            "Mô tả",
            "Thao tác",
          ]}
        >
          {typePaging.rows.map((item) => (
            <tr key={item.name} className={editingType === item.name ? "bg-brand-soft/50" : "hover:bg-subtle/60"}>
              <td className="px-4 py-3 sm:first:pl-5 sm:last:pr-5">
                <div className="flex items-center gap-3">
                  <span
                    className="mt-tint flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
                    style={meterTypeTintStyle(item.color, item.name)}
                  >
                    <MeterTypeIcon type={item.icon} className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <span className="font-semibold text-ink">{item.name}</span>
                    {item.projects?.length ? (
                      <span
                        className="mt-0.5 block max-w-[240px] truncate text-xs text-muted"
                        title={item.projects.join(", ")}
                      >
                        Đang dùng: {item.projects.length} dự án
                      </span>
                    ) : null}
                  </div>
                </div>
              </td>
              <td className="px-4 py-3 sm:first:pl-5 sm:last:pr-5">
                <CodeBadge code={item.gatewayCode} prefix="MT" emptyText="Chưa đặt" />
              </td>
              <td className="px-4 py-3 text-ink-2">{item.description}</td>
              <td className="px-4 py-3 sm:first:pl-5 sm:last:pr-5">
                <RowActions
                  onEdit={() => {
                    setEditingType(item.name);
                    setTypeError("");
                    setTypeDraft({
                      name: item.name,
                      code: item.gatewayCode == null ? "" : String(item.gatewayCode),
                      description: item.description,
                      icon: item.icon,
                      color: item.color ?? "",
                    });
                    setTypeFormOpen(true);
                  }}
                  onDelete={() => {
                    setDeleteError("");
                    setPendingDelete({ kind: "type", name: item.name });
                  }}
                  deleteDisabled={item.builtin || Boolean(item.projects?.length)}
                  deleteTitle={
                    item.builtin
                      ? "Loại mặc định không xóa được"
                      : item.projects?.length
                        ? `Đang dùng trong dự án: ${item.projects.join(", ")}. Gỡ khỏi dự án trước khi xóa.`
                        : "Xóa loại điểm đo"
                  }
                />
              </td>
            </tr>
          ))}
        </Table>
        <Pagination
          page={typePaging.page}
          total={typePaging.total}
          size={typePaging.size}
          onPage={typePaging.setPage}
          onSize={typePaging.setSize}
          unit="loại điểm đo"
          className="border-t border-line px-4 py-3.5 sm:px-5"
        />
      </Section>
      ) : null}

      {/* ---------------- Model đồng hồ ---------------- */}
      {section === "models" ? (
      <Section title="Model đồng hồ" action={<AddButton label="Thêm model" onClick={openNewModel} />}>
        <Table
          headers={[
            "Loại điểm đo",
            "Thương hiệu",
            "Tên model",
            <SortHeader key="mtmm" label="Mã nhận dạng" dir={modelSort} onChange={setModelSort} />,
            "Protocol Version",
            "Thao tác",
          ]}
          cols={["w-[14%]", "w-[17%]", "", "w-[19%]", "w-[19%]", "w-[124px]"]}
        >
          {models.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-4 py-10 text-center text-muted">
                Chưa có model nào.
              </td>
            </tr>
          ) : (
            modelPaging.rows.map((item) => (
              <tr key={item.id} className={editingModel === item.id ? "bg-brand-soft/50" : "hover:bg-subtle/60"}>
                <td className="px-4 py-3 font-semibold text-ink sm:pl-5">{item.meterType}</td>
                <td className="px-4 py-3 text-ink-2">{item.brand}</td>
                <td className="px-4 py-3 sm:first:pl-5 sm:last:pr-5">
                  <span className="font-medium text-ink">{item.modelName}</span>
                  {item.projects?.length ? (
                    <span
                      className="mt-0.5 block max-w-[240px] truncate text-xs text-muted"
                      title={item.projects.join(", ")}
                    >
                      Đang dùng: {item.projects.length} dự án
                    </span>
                  ) : null}
                </td>
                <td className="px-4 py-3 sm:first:pl-5 sm:last:pr-5">
                  <span className="inline-flex items-center gap-1.5">
                    <CodeBadge code={typeCodeByName.get(item.meterType) ?? null} prefix="MT" />
                    <CodeBadge code={item.modelCode} prefix="MM" />
                  </span>
                </td>
                <td className="px-4 py-3 text-ink-2 tabular-nums">{item.protocol || "—"}</td>
                <td className="px-4 py-3 sm:first:pl-5 sm:last:pr-5">
                  <RowActions
                    onEdit={() => {
                      setEditingModel(item.id);
                      setModelError("");
                      setModelDraft({
                        meterType: item.meterType,
                        brand: item.brand,
                        modelName: item.modelName,
                        code: item.modelCode == null ? "" : String(item.modelCode),
                        protocol: item.protocol || protocolVersions[0] || "",
                      });
                      setModelFormOpen(true);
                    }}
                    onDelete={() => {
                      setDeleteError("");
                      setPendingDelete({ kind: "model", model: item });
                    }}
                    // Model đã gán vào dự án (có đồng hồ thuộc model gắn vào điểm đo): không sửa / xóa.
                    editDisabled={Boolean(item.projects?.length)}
                    editTitle={
                      item.projects?.length
                        ? `Đang gán vào dự án: ${item.projects.join(", ")}. Gỡ đồng hồ khỏi điểm đo trước khi sửa.`
                        : "Sửa"
                    }
                    deleteDisabled={Boolean(item.projects?.length)}
                    deleteTitle={
                      item.projects?.length
                        ? `Đang gán vào dự án: ${item.projects.join(", ")}. Gỡ đồng hồ khỏi điểm đo trước khi xóa.`
                        : "Xóa model"
                    }
                  />
                </td>
              </tr>
            ))
          )}
        </Table>
        <Pagination
          page={modelPaging.page}
          total={modelPaging.total}
          size={modelPaging.size}
          onPage={modelPaging.setPage}
          onSize={modelPaging.setSize}
          unit="model"
          className="border-t border-line px-4 py-3.5 sm:px-5"
        />
      </Section>
      ) : null}

      <FormModal
        open={typeFormOpen}
        title={editingType ? "Sửa loại điểm đo" : "Thêm loại điểm đo"}
        size="md"
        onClose={resetType}
        footer={<FormButtons editing={Boolean(editingType)} saving={savingType} onSubmit={submitType} onCancel={resetType} />}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submitType();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-[1fr_9rem]">
            <Field label="Tên loại điểm đo">
              <input
                className="input"
                value={typeDraft.name}
                disabled={Boolean(editingTypeDef?.builtin) || typeLocked}
                onChange={(e) => setTypeDraft({ ...typeDraft, name: e.target.value })}
                placeholder="VD: Khí nén"
              />
            </Field>
            <Field label="Mã nhận dạng (MT)">
              <input
                className="input"
                inputMode="numeric"
                value={typeDraft.code}
                disabled={typeLocked}
                onChange={(e) => setTypeDraft({ ...typeDraft, code: e.target.value })}
                placeholder="1–9"
              />
            </Field>
            <Field label="Mô tả" wide>
              <input
                className="input"
                value={typeDraft.description}
                onChange={(e) => setTypeDraft({ ...typeDraft, description: e.target.value })}
                placeholder="VD: Lưu lượng và áp suất khí nén"
              />
            </Field>
          </div>
          <TypeAppearancePicker
            name={typeDraft.name}
            icon={draftIcon}
            color={draftColor}
            onIcon={(icon) => setTypeDraft({ ...typeDraft, icon })}
            onColor={(color) => setTypeDraft({ ...typeDraft, color })}
          />
          {typeLocked ? (
            <p className="rounded-xl border border-caution/30 bg-caution-soft px-3 py-2 text-[13px] text-caution">
              Loại <strong>{editingType}</strong> đang được dùng trong {editingTypeProjects.length} dự án (
              {editingTypeProjects.join(", ")}) nên không đổi được tên và mã nhận dạng (MT), chỉ sửa được mô tả, biểu tượng và màu.
            </p>
          ) : null}
          {typeError ? <ErrorText text={typeError} /> : null}
          <button type="submit" hidden aria-hidden />
        </form>
      </FormModal>

      <FormModal
        open={modelFormOpen}
        title={editingModel ? "Sửa model đồng hồ" : "Thêm model đồng hồ"}
        size="lg"
        onClose={resetModel}
        footer={<FormButtons editing={Boolean(editingModel)} saving={savingModel} onSubmit={submitModel} onCancel={resetModel} />}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submitModel();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Loại điểm đo">
              <CustomSelect
                className="input"
                value={modelDraft.meterType}
                onChange={(e) => setModelDraft({ ...modelDraft, meterType: e.target.value })}
              >
                <option value="">Chọn loại điểm đo</option>
                {types.map((item) => (
                  <option key={item.name} value={item.name}>
                    {item.gatewayCode != null ? `${item.name} (MT ${item.gatewayCode})` : item.name}
                  </option>
                ))}
              </CustomSelect>
            </Field>
            <Field label="Thương hiệu / Nhà sản xuất">
              <input
                className="input"
                list="meter-brand-options"
                value={modelDraft.brand}
                onChange={(e) => setModelDraft({ ...modelDraft, brand: e.target.value })}
                placeholder="VD: Schneider Electric"
              />
              <datalist id="meter-brand-options">
                {brandOptions.map((brand) => (
                  <option key={brand} value={brand} />
                ))}
              </datalist>
            </Field>
            <Field label="Tên model">
              <input
                className="input"
                value={modelDraft.modelName}
                onChange={(e) => setModelDraft({ ...modelDraft, modelName: e.target.value })}
                placeholder="VD: PM2230"
              />
            </Field>
            <Field label="Mã nhận dạng model (MM)">
              <input
                className="input"
                inputMode="numeric"
                value={modelDraft.code}
                onChange={(e) => setModelDraft({ ...modelDraft, code: e.target.value })}
                placeholder="0–255"
              />
            </Field>
            <Field label="Giao thức (Protocol Version)">
              <CustomSelect
                className="input"
                value={modelDraft.protocol}
                onChange={(e) => setModelDraft({ ...modelDraft, protocol: e.target.value })}
              >
                {protocolVersions.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
                {/* Model cũ lưu tên giao thức (VD "Modbus TCP"): vẫn hiện để không mất khi sửa. */}
                {modelDraft.protocol && !protocolVersions.includes(modelDraft.protocol) ? (
                  <option value={modelDraft.protocol}>{modelDraft.protocol}</option>
                ) : null}
              </CustomSelect>
            </Field>
          </div>
          {modelError ? <ErrorText text={modelError} /> : null}
          <button type="submit" hidden aria-hidden />
        </form>
      </FormModal>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete?.kind === "type" ? "Xóa loại điểm đo" : "Xóa model đồng hồ"}
        description={
          deleteError ||
          (pendingDelete?.kind === "type"
            ? `Xóa loại "${pendingDelete.name}"? Hành động này không thể hoàn tác.`
            : pendingDelete
              ? `Xóa model "${pendingDelete.model.brand} ${pendingDelete.model.modelName}"? Hành động này không thể hoàn tác.`
              : "")
        }
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          setPendingDelete(null);
          setDeleteError("");
        }}
      />
    </div>
  );
}

/** Chọn biểu tượng + màu cho loại điểm đo, kèm xem trước như ở Danh sách đồng hồ. */
function TypeAppearancePicker({
  name,
  icon,
  color,
  onIcon,
  onColor,
}: {
  name: string;
  icon: MeterTypeIconId;
  color: string;
  onIcon: (icon: MeterTypeIconId) => void;
  onColor: (color: string) => void;
}) {
  const tint = meterTypeTintStyle(color, name);
  return (
    <div className="space-y-4 rounded-xl border border-line bg-subtle p-4">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium text-ink">Biểu tượng & màu</span>
        <span className="flex items-center gap-2" aria-label="Xem trước">
          <span className="mt-tint flex h-9 w-9 items-center justify-center rounded-lg" style={tint}>
            <MeterTypeIcon type={icon} className="h-4 w-4" />
          </span>
          <span className="mt-tint rounded-full px-2.5 py-1 text-xs font-medium" style={tint}>
            {name.trim() || "Tên loại"}
          </span>
        </span>
      </div>

      <div role="radiogroup" aria-label="Biểu tượng" className="flex flex-wrap gap-2">
        {METER_TYPE_ICON_IDS.map((id) => {
          const active = id === icon;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              title={METER_TYPE_ICON_LABELS[id]}
              aria-label={METER_TYPE_ICON_LABELS[id]}
              onClick={() => onIcon(id)}
              style={active ? tint : undefined}
              className={`flex h-10 w-10 items-center justify-center rounded-control border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
                active ? "mt-tint" : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink"
              }`}
            >
              <MeterTypeIcon type={id} className="h-[18px] w-[18px]" />
            </button>
          );
        })}
      </div>

      <div role="radiogroup" aria-label="Màu" className="flex flex-wrap gap-2.5">
        {METER_TYPE_COLORS.map((item) => {
          const active = item.id === color;
          return (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={active}
              title={item.label}
              aria-label={item.label}
              onClick={() => onColor(item.id)}
              className={`relative h-7 w-7 rounded-full transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand ${
                active ? "ring-2 ring-ink/70 ring-offset-2 ring-offset-surface" : ""
              }`}
              style={{ backgroundColor: item.light }}
            >
              {active ? (
                <svg className="absolute inset-0 m-auto h-3.5 w-3.5 text-white" viewBox="0 0 24 24" fill="none" aria-hidden>
                  <path d="M5 12.5 10 17.5 19 7.5" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className={`overflow-hidden ${CARD}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3.5 sm:px-5">
        <h2 className="text-[17px] leading-6 font-semibold text-ink">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function AddButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={BTN_PRIMARY}
    >
      <span className="text-base leading-none font-bold">+</span>
      {label}
    </button>
  );
}

function Field({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`block min-w-0 ${wide ? "sm:col-span-2" : ""}`}>
      <span className={FIELD_LABEL}>{label}</span>
      {children}
    </div>
  );
}

function FormButtons({
  editing,
  saving,
  onSubmit,
  onCancel,
}: {
  editing: boolean;
  saving: boolean;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  return (
    <>
      <button type="button" onClick={onCancel} className={modalButton.secondary}>
        Hủy bỏ
      </button>
      <button type="button" onClick={onSubmit} disabled={saving} className={modalButton.primary}>
        {saving ? "Đang lưu..." : editing ? "Lưu thay đổi" : "Thêm"}
      </button>
    </>
  );
}

/** cols: độ rộng từng cột (class Tailwind, "" = tự co giãn) để cột không bị lệch khi màn hình hẹp. */
function Table({
  headers,
  cols,
  minWidth = "min-w-[720px]",
  children,
}: {
  headers: ReactNode[];
  cols?: string[];
  /** Bề rộng tối thiểu: hẹp hơn thì bảng cuộn ngang thay vì tiêu đề cột xuống dòng. */
  minWidth?: string;
  children: ReactNode;
}) {
  return (
    <div className="overflow-x-auto">
      <table className={`w-full ${minWidth} text-left text-sm ${cols ? "table-fixed" : ""}`}>
        {cols ? (
          <colgroup>
            {cols.map((width, index) => (
              <col key={index} className={width} />
            ))}
          </colgroup>
        ) : null}
        <thead>
          <tr className={TABLE_HEAD}>
            {headers.map((header, index) => (
              <th key={index} className={`px-4 py-3 first:pl-4 sm:first:pl-5 sm:last:pr-5 ${index === headers.length - 1 ? "text-right" : ""}`}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">{children}</tbody>
      </table>
    </div>
  );
}

type SortDir = "none" | "asc" | "desc";

/**
 * Sắp xếp theo một hoặc nhiều mã (so lần lượt từng mã). Dòng chưa đặt mã luôn nằm cuối
 * dù tăng hay giảm; "none" giữ nguyên thứ tự gốc.
 */
function sortByCodes<T>(items: T[], dir: SortDir, codesOf: (item: T) => (number | null | undefined)[]) {
  if (dir === "none") return items;
  const sign = dir === "asc" ? 1 : -1;
  return items
    .map((item, index) => ({ item, index, codes: codesOf(item) }))
    .sort((a, b) => {
      for (let i = 0; i < Math.max(a.codes.length, b.codes.length); i += 1) {
        const x = a.codes[i];
        const y = b.codes[i];
        const xMissing = x == null;
        const yMissing = y == null;
        if (xMissing !== yMissing) return xMissing ? 1 : -1;
        if (!xMissing && !yMissing && x !== y) return (x - y) * sign;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.item);
}

/** Tiêu đề cột bấm được: lần lượt tăng dần → giảm dần → thứ tự gốc. */
function SortHeader({ label, dir, onChange }: { label: string; dir: SortDir; onChange: (dir: SortDir) => void }) {
  const next: SortDir = dir === "none" ? "asc" : dir === "asc" ? "desc" : "none";
  const title =
    dir === "asc" ? "Đang tăng dần · bấm để giảm dần" : dir === "desc" ? "Đang giảm dần · bấm để bỏ sắp xếp" : "Bấm để sắp xếp tăng dần";
  return (
    <button
      type="button"
      onClick={() => onChange(next)}
      title={title}
      aria-label={`${label}: ${title}`}
      className={`inline-flex items-center gap-1 text-left uppercase tracking-wider transition-colors ${
        dir === "none" ? "hover:text-ink-2" : "text-brand"
      }`}
    >
      {label}
      <SortIcon dir={dir} />
    </button>
  );
}

function SortIcon({ dir }: { dir: SortDir }) {
  return (
    <svg viewBox="0 0 12 16" className="h-3.5 w-2.5" aria-hidden>
      <path d="M6 1.5 10 6H2z" fill="currentColor" opacity={dir === "asc" ? 1 : 0.3} />
      <path d="M6 14.5 2 10h8z" fill="currentColor" opacity={dir === "desc" ? 1 : 0.3} />
    </svg>
  );
}

function CodeBadge({ code, prefix, emptyText }: { code: number | null | undefined; prefix: "MT" | "MM"; emptyText?: string }) {
  if (code == null) return <span className="text-[13px] text-muted">{emptyText ?? `${prefix} —`}</span>;
  return (
    <span
      className={`inline-flex rounded-lg px-2.5 py-1 text-xs font-semibold tabular-nums ${
        prefix === "MT" ? "bg-ok-soft text-ok" : "bg-info-soft text-info"
      }`}
    >
      {`${prefix} ${code}`}
    </span>
  );
}

function RowActions({
  onEdit,
  onDelete,
  editDisabled,
  editTitle,
  deleteDisabled,
  deleteTitle,
}: {
  onEdit: () => void;
  onDelete: () => void;
  editDisabled?: boolean;
  editTitle?: string;
  deleteDisabled?: boolean;
  deleteTitle: string;
}) {
  return (
    <div className="flex justify-end gap-2">
      <button
        type="button"
        onClick={onEdit}
        disabled={editDisabled}
        title={editTitle ?? "Sửa"}
        className="flex items-center justify-center transition-colors disabled:cursor-not-allowed disabled:opacity-40 h-9 w-9 rounded-control bg-info-soft text-info hover:bg-info/20"
      >
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />
          <path d="m15 5 4 4" />
        </svg>
      </button>
      <button
        type="button"
        onClick={onDelete}
        disabled={deleteDisabled}
        title={deleteTitle}
        className="flex items-center justify-center transition-colors disabled:cursor-not-allowed disabled:opacity-40 h-9 w-9 rounded-control bg-bad-soft text-bad hover:bg-bad/20"
      >
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
        </svg>
      </button>
    </div>
  );
}

function ErrorText({ text }: { text: string }) {
  return <p className="rounded-xl bg-bad-soft px-3 py-2 text-[13px] font-medium text-bad">{text}</p>;
}
