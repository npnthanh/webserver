"use client";

import { BTN_ADD_SM } from "@/components/ui/buttons";
import { PAGE_CONTAINER, PageHeader } from "@/components/ui/PageHeader";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { modalButton, modalStickyFooter } from "@/components/ui/FormModal";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { METER_PARAMETERS } from "@/lib/meter-parameters";
import { hydrateMeterModels, type MeterModelDef } from "@/lib/meter-catalog";
import { hydrateMeterTypeDefs, type MeterTypeDef } from "@/lib/meter-types";
import {
  hydrateDevices,
  kindFromDeviceType,
  todaySyncLabel,
  updateDeviceRegisters,
  upsertDevice,
  type DeviceExtraField,
  type DeviceProjectLink,
  type DeviceRegister,
} from "@/lib/devices";

type ExtraField = DeviceExtraField;
type RegisterRow = DeviceRegister;

const dataTypes = ["UINT16", "UINT32", "INT32", "FLOAT32", "FLOAT64"];

function defaultPm2230Registers(): RegisterRow[] {
  const coreKeys = ["EPaed", "Papt", "Qrpt", "Sapt", "VLNavg", "VLLavg", "Iavg", "PFt", "F", "THDVln", "THDCa"];
  return METER_PARAMETERS.filter((param) => coreKeys.includes(param.key)).map((param, idx) => ({
    id: `r-${idx + 1}`,
    address: param.key,
    name: param.name,
    dataType: "FLOAT32",
    multiplier: "1.0",
    unit: param.unit || "",
  }));
}

function nextId(prefix: string) {
  return `${prefix}-${Math.random().toString(36).slice(2, 8)}`;
}

function emptyRegisterRows(): RegisterRow[] {
  return [
    { id: "r1", address: "", name: "", dataType: "FLOAT32", multiplier: "1.0", unit: "" },
  ];
}

/** Trang /thiet-bi/them-moi (đường dẫn cũ): đọc ?id= để sửa. */
export function AddCustomDeviceForm() {
  const searchParams = useSearchParams();
  return <DeviceForm editId={searchParams.get("id")} />;
}

/**
 * Form thêm / sửa đồng hồ. Có `onClose` thì chạy trong hộp thoại (FormModal): không có tiêu đề trang,
 * lưu xong / Hủy gọi onClose thay vì chuyển trang.
 */
export function DeviceForm({ editId, onClose }: { editId?: string | null; onClose?: (saved: boolean) => void }) {
  const router = useRouter();
  const editingId = editId ?? null;
  const inModal = Boolean(onClose);
  const finish = (saved: boolean) => (onClose ? onClose(saved) : router.push("/thiet-bi"));

  // Loại đồng hồ → Thương hiệu → Tên model: lấy từ trang Thư viện đồng hồ.
  const [meterTypes, setMeterTypes] = useState<MeterTypeDef[]>([]);
  const [catalog, setCatalog] = useState<MeterModelDef[]>([]);
  const [meterType, setMeterType] = useState("");
  const [brand, setBrand] = useState("");
  const [modelId, setModelId] = useState("");
  const [legacyLabel, setLegacyLabel] = useState("");
  const [serial, setSerial] = useState("");
  const [error, setError] = useState("");
  // Không còn ô sửa ảnh / ghi chú: giữ nguyên giá trị đã lưu của đồng hồ cũ khi cập nhật.
  const [notes, setNotes] = useState("");
  const [preview, setPreview] = useState<string | null>(null);
  const [isEdit, setIsEdit] = useState(false);
  const [extraFields, setExtraFields] = useState<ExtraField[]>([]);
  const [fieldToDelete, setFieldToDelete] = useState<ExtraField | null>(null);
  const [rowToDelete, setRowToDelete] = useState<RegisterRow | null>(null);
  const [rows, setRows] = useState<RegisterRow[]>(emptyRegisterRows());
  /** Điểm đo đang gắn đồng hồ này: khác rỗng thì khoá chỉnh sửa (server cũng chặn). */
  const [linkedPoints, setLinkedPoints] = useState<DeviceProjectLink[]>([]);
  const locked = isEdit && linkedPoints.length > 0;

  const lastEdited = useMemo(() => "Vừa xong", []);

  useEffect(() => {
    let active = true;
    void Promise.all([hydrateDevices(), hydrateMeterModels({ force: true }), hydrateMeterTypeDefs()]).then(
      ([devices, models, types]) => {
      if (!active) return;
      setCatalog(models);
      setMeterTypes(types);
      if (!editingId) {
        setIsEdit(false);
        return;
      }
      const existing = devices.find((item) => item.id === editingId);
      if (!existing) {
        setIsEdit(false);
        return;
      }
      setIsEdit(true);
      setLinkedPoints(existing.projects ?? []);
      const linkedModel =
        models.find((item) => item.id === existing.modelId) ??
        models.find(
          (item) =>
            item.brand.toLowerCase() === existing.brand.toLowerCase() &&
            item.modelName.toLowerCase() === existing.name.toLowerCase(),
        );
      if (linkedModel) {
        setMeterType(linkedModel.meterType);
        setBrand(linkedModel.brand);
        setModelId(linkedModel.id);
      } else {
        setLegacyLabel(`${existing.brandModel || existing.name}${existing.category ? ` · ${existing.category}` : ""}`);
      }
      setSerial(existing.sn);
      setNotes(existing.notes ?? "");
      setPreview(existing.image ?? null);
      setExtraFields(existing.extraFields ?? []);
      setRows(existing.registers?.length ? existing.registers : emptyRegisterRows());
      },
    );
    return () => {
      active = false;
    };
  }, [editingId]);

  const typeOptions = useMemo(() => {
    const withModels = new Set(catalog.map((item) => item.meterType));
    return meterTypes.filter((item) => withModels.has(item.name));
  }, [catalog, meterTypes]);
  const brandOptions = useMemo(
    () =>
      Array.from(new Set(catalog.filter((item) => item.meterType === meterType).map((item) => item.brand))).sort(
        (a, b) => a.localeCompare(b, "vi"),
      ),
    [catalog, meterType],
  );
  const modelOptions = useMemo(
    () => catalog.filter((item) => item.meterType === meterType && item.brand === brand),
    [brand, catalog, meterType],
  );
  const selectedModel = catalog.find((item) => item.id === modelId) ?? null;

  function addExtraField() {
    setExtraFields((current) => [
      ...current,
      { id: nextId("f"), label: "Trường mới", value: "" },
    ]);
  }

  function addRow() {
    setRows((current) => [
      ...current,
      {
        id: nextId("r"),
        address: "",
        name: "",
        dataType: "FLOAT32",
        multiplier: "1.0",
        unit: "",
      },
    ]);
  }

  /** Chỉ một chỉ số cộng dồn cho mỗi đồng hồ (dùng tính sản lượng tiêu thụ trong báo cáo). */
  function setCumulative(id: string, checked: boolean) {
    setRows((current) => current.map((row) => ({ ...row, cumulative: row.id === id ? checked : checked ? false : row.cumulative })));
  }

  function updateRow(id: string, key: Exclude<keyof RegisterRow, "cumulative">, value: string) {
    setRows((current) =>
      current.map((row) => (row.id === id ? { ...row, [key]: value } : row)),
    );
  }

  const cleanRows = () =>
    rows
      .filter((row) => row.address.trim() || row.name.trim())
      .map((row) => ({ ...row, unit: row.unit?.trim() ?? "" }));

  async function handleSubmit() {
    if (locked) {
      if (!editingId) return;
      setError("");
      try {
        await updateDeviceRegisters(editingId, cleanRows());
      } catch {
        setError("Không lưu được hàm nhận dữ liệu. Hãy thử lại.");
        return;
      }
      finish(true);
      return;
    }
    const serialNumber = serial.trim();
    if (!selectedModel || !serialNumber) {
      setError("Vui lòng chọn loại đồng hồ, thương hiệu, tên model và nhập Serial.");
      return;
    }
    setError("");
    const id = editingId || `dev-${Date.now()}`;

    try {
      await upsertDevice({
        id,
        name: selectedModel.modelName,
        sn: serialNumber,
        category: selectedModel.modelName,
        brandModel: `${selectedModel.brand} ${selectedModel.modelName}`,
        brand: selectedModel.brand,
        type: selectedModel.meterType,
        kind: kindFromDeviceType(selectedModel.meterType),
        status: "active",
        lastSync: todaySyncLabel(),
        protocol: selectedModel.protocol ?? undefined,
        modelId: selectedModel.id,
        notes: notes.trim(),
        image: preview ?? undefined,
        extraFields,
        registers: cleanRows(),
      });
    } catch (submitError) {
      const message = submitError instanceof Error ? submitError.message : "";
      setError(
        message.toLowerCase().includes("duplicate") || message.toLowerCase().includes("uq_devices_serial")
          ? "Serial này đã được dùng cho loại thiết bị khác."
          : "Không lưu được loại thiết bị. Hãy thử lại.",
      );
      return;
    }

    finish(true);
  }

  // Trang riêng: khung trang chung bọc ngoài để tiêu đề thẳng hàng với các trang khác; form giới hạn 1100px.
  const formEl = (
    <form
      className={inModal ? "flex flex-col gap-5" : "flex max-w-[1100px] flex-col gap-5 pb-28"}
      onSubmit={(e) => {
        e.preventDefault();
        handleSubmit();
      }}
    >
      {inModal ? null : (
      <PageHeader
        spacing="mb-1"
        title={isEdit ? (locked ? "Thông tin đồng hồ" : "Cập nhật đồng hồ") : "Thêm đồng hồ"}
        actions={
          <Link
            href="/thiet-bi"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-line bg-surface px-3.5 text-sm font-semibold text-ink-2 shadow-xs transition-colors hover:bg-canvas hover:text-brand"
            aria-label="Quay lại danh sách thiết bị"
          >
            <BackIcon className="h-4 w-4" />
            Quay lại
          </Link>
        }
      />
      )}

      {locked ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">
            Đồng hồ đang được gắn vào dự án nên không thể sửa loại, model, serial. Vẫn sửa được phần Hàm nhận dữ
            liệu (mô tả, đơn vị…).
          </p>
          <ul className="mt-1.5 space-y-0.5 text-xs">
            {linkedPoints.map((item) => (
              <li key={`${item.projectId}-${item.meterId}`}>
                •{" "}
                <Link href={`/du-an/${encodeURIComponent(item.projectId)}`} className="font-semibold underline-offset-2 hover:underline">
                  {item.projectName}
                </Link>{" "}
                — điểm đo {item.meterName}
              </li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs text-amber-800">
            Muốn sửa thông tin, hãy gỡ đồng hồ khỏi điểm đo (Cấu hình dự án → Cụm điểm đo) trước. Thay đồng hồ khác
            cho điểm đo thì dùng chức năng thay đồng hồ của dự án.
          </p>
        </div>
      ) : null}

      {/* Khoá toàn bộ ô nhập / nút bên trong khi đồng hồ đang gắn vào dự án. */}
      <fieldset disabled={locked} className="m-0 flex min-w-0 flex-col gap-5 border-0 p-0 disabled:opacity-70">
      <section className="rounded-xl border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="mb-5 flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-bold tracking-wide text-ink-2 uppercase">
            <InfoIcon className="h-4 w-4 text-brand" />
            Thông số chung
          </h2>
          <button
            type="button"
            onClick={addExtraField}
            className={BTN_ADD_SM}
          >
            <span className="text-sm leading-none font-bold">+</span>
            Thêm trường thông tin
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          {catalog.length === 0 ? (
            <div className="sm:col-span-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              Chưa có model đồng hồ nào.{" "}
              <Link href="/cau-hinh/loai-dong-ho" className="font-semibold text-brand hover:underline">
                Mở Thư viện đồng hồ (MM)
              </Link>{" "}
              để thêm loại, thương hiệu và model trước.
            </div>
          ) : null}
          {legacyLabel && !selectedModel ? (
            <div className="sm:col-span-2 rounded-xl border border-line bg-canvas px-4 py-3 text-xs text-ink-2">
              Đồng hồ này đang lưu theo kiểu cũ: <span className="font-semibold">{legacyLabel}</span>. Hãy chọn lại
              loại, thương hiệu và model từ danh mục cấu hình.
            </div>
          ) : null}
          <Field label="1. Loại đồng hồ">
            <CustomSelect
              value={meterType}
              onChange={(e) => {
                setMeterType(e.target.value);
                setBrand("");
                setModelId("");
              }}
              className="input"
              required
            >
              <option value="">Chọn loại đồng hồ</option>
              {typeOptions.map((item) => (
                <option key={item.name} value={item.name}>
                  {item.name}
                </option>
              ))}
            </CustomSelect>
          </Field>
          <Field label="2. Thương hiệu / Nhà sản xuất">
            <CustomSelect
              value={brand}
              onChange={(e) => {
                setBrand(e.target.value);
                setModelId("");
              }}
              className="input"
              disabled={!meterType}
              required
            >
              <option value="">Chọn thương hiệu</option>
              {brandOptions.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </CustomSelect>
          </Field>
          <Field label="3. Tên model">
            <CustomSelect
              value={modelId}
              onChange={(e) => {
                const nextId = e.target.value;
                setModelId(nextId);
                const next = catalog.find((item) => item.id === nextId);
                if (
                  next &&
                  /pm2230/i.test(next.modelName) &&
                  rows.length === 1 &&
                  !rows[0].address.trim() &&
                  !rows[0].name.trim()
                ) {
                  setRows(defaultPm2230Registers());
                }
              }}
              className="input"
              disabled={!brand}
              required
            >
              <option value="">Chọn tên model</option>
              {modelOptions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.modelName}
                </option>
              ))}
            </CustomSelect>
            {selectedModel ? (
              <p className="mt-1.5 text-xs text-muted">
                Protocol Version: {selectedModel.protocol || "—"}
                {selectedModel.modelCode != null ? ` · Mã model (MM): ${selectedModel.modelCode}` : ""}
              </p>
            ) : null}
          </Field>
          <Field label="4. Serial">
            <input
              value={serial}
              onChange={(e) => setSerial(e.target.value)}
              placeholder="VD: 250384934"
              className="input"
              required
            />
          </Field>
          {extraFields.map((field) => (
            <div key={field.id} className="sm:col-span-2 grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] items-end gap-2">
              <Field label="TÊN TRƯỜNG">
                <input
                  value={field.label}
                  onChange={(e) =>
                    setExtraFields((current) =>
                      current.map((item) =>
                        item.id === field.id ? { ...item, label: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="VD: Điện áp định mức"
                  className="input"
                />
              </Field>
              <Field label="GIÁ TRỊ">
                <input
                  value={field.value}
                  onChange={(e) =>
                    setExtraFields((current) =>
                      current.map((item) =>
                        item.id === field.id ? { ...item, value: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="Nhập giá trị"
                  className="input"
                />
              </Field>
              <button
                type="button"
                className="mb-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 transition-colors"
                onClick={() =>
                  setExtraFields((current) => current.filter((item) => item.id !== field.id))
                }
                aria-label="Xóa trường"
              >
                <TrashIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      </section>

      </fieldset>

      {/* Không khoá khi đồng hồ đang gắn dự án: chỉ là mô tả / đơn vị hiển thị, không ảnh hưởng dữ liệu đã đo. */}
      <section className="rounded-xl border border-line bg-surface p-5 shadow-[0_1px_2px_rgba(16,24,40,0.04)]">
        <div className="mb-5 flex items-center justify-between gap-3">
          <h2 className="flex items-center gap-2 text-sm font-bold tracking-wide text-ink-2 uppercase">
            <DocIcon className="h-4 w-4 text-brand" />
            Hàm nhận dữ liệu từ gateway
          </h2>
          <button
            type="button"
            onClick={addRow}
            className={BTN_ADD_SM}
          >
            <span className="text-sm leading-none font-bold">+</span>
            Thêm dòng
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-xs font-semibold tracking-wide text-muted">
                {/* Dữ liệu lưu giữ nguyên: cột "Tên" ở trường address (VD: EPaed), "Mô tả" ở trường name. */}
                <th className="px-2 py-2">TÊN</th>
                <th className="px-2 py-2">MÔ TẢ</th>
                <th className="w-32 px-2 py-2">ĐƠN VỊ</th>
                <th className="w-24 px-2 py-2 text-center" title="Chỉ số tích lũy (VD tổng m³): báo cáo dùng để tính sản lượng tiêu thụ theo kỳ">
                  CỘNG DỒN
                </th>
                <th className="w-32 px-2 py-2 whitespace-nowrap">KIỂU DỮ LIỆU</th>
                <th className="w-28 px-2 py-2 whitespace-nowrap">HỆ SỐ NHÂN</th>
                <th className="w-20 px-2 py-2 text-right whitespace-nowrap">THAO TÁC</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-subtle last:border-0">
                  <td className="px-2 py-2">
                    <input
                      value={row.address}
                      onChange={(e) => updateRow(row.id, "address", e.target.value)}
                      placeholder="VD: EPaed"
                      aria-label="Tên"
                      className="input h-9"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <input
                      value={row.name}
                      onChange={(e) => updateRow(row.id, "name", e.target.value)}
                      placeholder="VD: Lưu lượng nước"
                      aria-label="Mô tả"
                      className="input h-9"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <input
                      value={row.unit ?? ""}
                      onChange={(e) => updateRow(row.id, "unit", e.target.value)}
                      placeholder="VD: m³/s"
                      aria-label="Đơn vị"
                      className="input h-9"
                    />
                  </td>
                  <td className="px-2 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={Boolean(row.cumulative)}
                      onChange={(e) => setCumulative(row.id, e.target.checked)}
                      aria-label="Chỉ số cộng dồn"
                      title="Chỉ số tích lũy (VD tổng m³): báo cáo dùng để tính sản lượng tiêu thụ theo kỳ"
                      className="h-4 w-4 accent-emerald-600"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <CustomSelect
                      value={row.dataType}
                      onChange={(e) => updateRow(row.id, "dataType", e.target.value)}
                      className="input h-9"
                    >
                      {dataTypes.map((type) => (
                        <option key={type}>{type}</option>
                      ))}
                    </CustomSelect>
                  </td>
                  <td className="px-2 py-2">
                    <input
                      value={row.multiplier}
                      onChange={(e) => updateRow(row.id, "multiplier", e.target.value)}
                      className="input h-9"
                    />
                  </td>
                  <td className="px-2 py-2 text-right">
                    <button
                      type="button"
                      className="ml-auto flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 transition-colors"
                      onClick={() =>
                        setRows((current) => current.filter((item) => item.id !== row.id))
                      }
                      aria-label="Xóa dòng"
                    >
                      <TrashIcon className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {inModal ? (
        <div className={modalStickyFooter}>
          {error ? <p className="mr-auto text-sm font-medium text-red-500">{error}</p> : null}
          <button type="button" onClick={() => finish(false)} className={modalButton.secondary}>
            Hủy bỏ
          </button>
          <button type="submit" className={modalButton.primary}>
            {locked ? "Lưu hàm nhận dữ liệu" : isEdit ? "Cập nhật đồng hồ" : "Lưu đồng hồ"}
          </button>
        </div>
      ) : (
      <div className="sticky bottom-0 -mx-4 mt-1 flex items-center justify-between gap-3 border-t border-line bg-canvas/95 px-4 py-4 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <p className="flex items-center gap-2 text-xs text-muted">
          <ClockIcon className="h-4 w-4" />
          Chỉnh sửa lần cuối: {lastEdited}
        </p>
        <div className="flex items-center gap-3">
          {error ? <p className="text-sm font-medium text-red-500">{error}</p> : null}
          <Link
            href="/thiet-bi"
            className="inline-flex h-10 items-center rounded-xl border border-line bg-surface px-4 text-sm font-semibold text-ink-2 hover:bg-canvas transition-colors shadow-xs"
          >
            Hủy bỏ
          </Link>
          <button
            type="submit"
            className="h-10 rounded-xl bg-brand px-5 text-sm font-semibold text-white shadow-xs hover:bg-brand-hover transition-colors"
          >
            {locked ? "Lưu hàm nhận dữ liệu" : isEdit ? "Cập nhật đồng hồ" : "Lưu đồng hồ"}
          </button>
        </div>
      </div>
      )}

      <ConfirmDialog
        open={Boolean(fieldToDelete)}
        title="Xác nhận xóa trường"
        description={`Bạn có chắc chắn muốn xóa trường "${fieldToDelete?.label || "này"}" không?`}
        confirmText="Xác nhận xóa"
        onConfirm={() => {
          if (fieldToDelete) {
            setExtraFields((current) => current.filter((item) => item.id !== fieldToDelete.id));
            setFieldToDelete(null);
          }
        }}
        onCancel={() => setFieldToDelete(null)}
      />

      <ConfirmDialog
        open={Boolean(rowToDelete)}
        title="Xác nhận xóa thanh ghi"
        description={`Bạn có chắc chắn muốn xóa thanh ghi "${rowToDelete?.name || "này"}" không?`}
        confirmText="Xác nhận xóa"
        onConfirm={() => {
          if (rowToDelete) {
            setRows((current) => current.filter((item) => item.id !== rowToDelete.id));
            setRowToDelete(null);
          }
        }}
        onCancel={() => setRowToDelete(null)}
      />
    </form>
  );
  return inModal ? formEl : <div className={PAGE_CONTAINER}>{formEl}</div>;
}

function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-semibold tracking-wide text-muted">
        {label}
      </span>
      {children}
    </label>
  );
}

function BackIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M15 5 8 12l7 7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function InfoIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 11v5M12 8v.01" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function DocIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <path d="M7 3.5h7l5 5V20a1.5 1.5 0 0 1-1.5 1.5H7A1.5 1.5 0 0 1 5.5 20V5A1.5 1.5 0 0 1 7 3.5Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
      <path d="M14 3.5V9h5.5M8.5 13h7M8.5 16.5h5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function TrashIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
    </svg>
  );
}

function ClockIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 8v4.5l3 2" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
