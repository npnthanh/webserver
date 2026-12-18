"use client";

import { BTN_PRIMARY } from "@/components/ui/buttons";
import { PAGE_CONTAINER, PageHeader } from "@/components/ui/PageHeader";
import { Pagination, usePagination } from "@/components/ui/Pagination";
import { CustomSelect } from "@/components/ui/CustomSelect";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { FormModal } from "@/components/ui/FormModal";
import { DeviceForm } from "@/components/AddCustomDeviceForm";
import { useAuth } from "@/components/auth/useAuth";
import { hasPermission } from "@/lib/permissions";
import {
  hydrateDevices,
  loadDevices,
  removeDevice as removeStoredDevice,
  type CatalogDevice,
} from "@/lib/devices";
import { SelectChevron } from "@/components/ui/SelectChevron";
import { MeterTypeIcon } from "@/components/ui/MeterTypeIcon";
import { hydrateMeterTypeDefs, loadMeterTypeDefs, type MeterTypeDef } from "@/lib/meter-types";
import { inferMeterTypeIcon, meterTypeTintStyle } from "@/lib/meter-type-style";


export function DeviceList() {
  // Nút Thêm / Sửa / Xoá theo Cấu hình phân quyền (server cũng chặn).
  const { session } = useAuth();
  const canCreate = hasPermission(session, "devices.create");
  const canEdit = hasPermission(session, "devices.update");
  const canDelete = hasPermission(session, "devices.delete");
  const [brand, setBrand] = useState("all");
  const [type, setType] = useState("all");
  /** "all" | "none" (chưa gắn dự án nào) | mã dự án */
  const [project, setProject] = useState("all");
  const [view, setView] = useState<"list" | "grid">("list");
  const [devices, setDevices] = useState<CatalogDevice[]>([]);
  const [deviceToDelete, setDeviceToDelete] = useState<CatalogDevice | null>(null);
  const [deleteError, setDeleteError] = useState("");
  /** Hộp thoại Thêm (id = null) / Sửa đồng hồ. */
  const [formTarget, setFormTarget] = useState<{ id: string | null } | null>(null);

  useEffect(() => {
    setDevices(loadDevices());
    let active = true;
    void hydrateDevices().then((items) => {
      if (active) setDevices(items);
    });
    return () => {
      active = false;
    };
  }, []);

  // Icon + màu theo cấu hình loại điểm đo (trang Cấu hình loại đồng hồ).
  const [meterTypes, setMeterTypes] = useState<MeterTypeDef[]>([]);
  useEffect(() => {
    const sync = () => setMeterTypes(loadMeterTypeDefs());
    void hydrateMeterTypeDefs().then(setMeterTypes);
    window.addEventListener("ems-meter-types-changed", sync);
    return () => window.removeEventListener("ems-meter-types-changed", sync);
  }, []);
  const typeLook = useMemo(() => {
    const byName = new Map(meterTypes.map((item) => [item.name, item]));
    return (typeName: string) => {
      const def = byName.get(typeName);
      return {
        icon: def?.icon ?? inferMeterTypeIcon(typeName),
        tint: meterTypeTintStyle(def?.color, typeName),
      };
    };
  }, [meterTypes]);

  const brands = useMemo(
    () => Array.from(new Set(devices.map((d) => d.brand))).sort(),
    [devices],
  );

  const types = useMemo(
    () => Array.from(new Set(devices.map((d) => d.type).filter(Boolean))).sort(),
    [devices],
  );

  /** Dự án có đồng hồ gắn vào (theo điểm đo). */
  const projects = useMemo(() => {
    const map = new Map<string, string>();
    for (const device of devices) {
      for (const link of device.projects ?? []) map.set(link.projectId, link.projectName || link.projectId);
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], "vi"));
  }, [devices]);

  const filtered = useMemo(() => {
    return devices.filter((d) => {
      const matchBrand = brand === "all" || d.brand === brand;
      const matchType = type === "all" || d.type === type;
      const links = d.projects ?? [];
      const matchProject =
        project === "all" ||
        (project === "none" ? links.length === 0 : links.some((link) => link.projectId === project));
      return matchBrand && matchType && matchProject;
    });
  }, [brand, devices, type, project]);
  const isFiltering = brand !== "all" || type !== "all" || project !== "all";

  const paging = usePagination(filtered, "devices", 20);
  const { rows, setPage } = paging;

  async function removeDevice(id: string) {
    setDeleteError("");
    try {
      setDevices(await removeStoredDevice(id));
      setDeviceToDelete(null);
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "Không xóa được đồng hồ.");
    }
  }

  return (
    <div className={PAGE_CONTAINER}>
      <PageHeader
        title={
          <span className="inline-flex items-center gap-3">
            Danh sách đồng hồ
            <span
              className="inline-flex h-7 items-center rounded-full border border-line bg-surface px-2.5 text-sm font-semibold tabular-nums text-ink-2"
              title={isFiltering ? `Theo bộ lọc: ${filtered.length} trên tổng ${devices.length} đồng hồ` : "Tổng đồng hồ"}
            >
              {isFiltering ? `${filtered.length}/${devices.length}` : devices.length}
            </span>
          </span>
        }
        actions={
          canCreate ? (
            <button
              type="button"
              onClick={() => setFormTarget({ id: null })}
              className={BTN_PRIMARY}
            >
              <span className="text-base leading-none font-bold">+</span>
              Thêm đồng hồ
            </button>
          ) : null
        }
      />

      {/* Main Table / Grid Section */}
      <section className="rounded-card border border-line bg-surface shadow-sm overflow-hidden">
        {/* Điện thoại: 2 hàng (thương hiệu + kiểu xem / loại + dự án). Từ sm: một hàng như cũ. */}
        <div className="grid grid-cols-2 gap-2 border-b border-line p-3 bg-canvas/40 sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:gap-3 sm:p-4">
          <div className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
            <span className="hidden items-center gap-1 text-xs font-semibold text-muted sm:inline-flex">
              <FilterIcon className="h-3.5 w-3.5" />
              Lọc theo:
            </span>
            <FilterSelect
              className="order-1 sm:order-none"
              value={brand}
              onChange={(v) => {
                setBrand(v);
                setPage(1);
              }}
              options={[
                { value: "all", label: "Tất cả thương hiệu" },
                ...brands.map((b) => ({ value: b, label: b })),
              ]}
            />
            <FilterSelect
              className="order-3 sm:order-none"
              value={type}
              onChange={(v) => {
                setType(v);
                setPage(1);
              }}
              options={[
                { value: "all", label: "Tất cả loại" },
                ...types.map((item) => ({ value: item, label: item })),
              ]}
            />
            <FilterSelect
              className="order-4 sm:order-none"
              value={project}
              onChange={(v) => {
                setProject(v);
                setPage(1);
              }}
              options={[
                { value: "all", label: "Tất cả dự án" },
                ...projects.map(([id, name]) => ({ value: id, label: name })),
                { value: "none", label: "Chưa gắn dự án" },
              ]}
            />
          </div>

          {/* View Toggle */}
          <div className="order-2 flex items-center gap-1 justify-self-end rounded-lg border border-line bg-surface p-0.5 sm:order-none">
            <ToolbarButton
              label="Dạng danh sách"
              active={view === "list"}
              onClick={() => setView("list")}
            >
              <ListIcon className="h-4 w-4" />
            </ToolbarButton>
            <ToolbarButton
              label="Dạng lưới"
              active={view === "grid"}
              onClick={() => setView("grid")}
            >
              <GridIcon className="h-4 w-4" />
            </ToolbarButton>
          </div>
        </div>

        {view === "list" ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="border-b border-line bg-canvas/60 text-xs font-semibold tracking-wider text-muted uppercase">
                  <th className="px-5 py-3">Tên Model & Chủng loại</th>
                  <th className="px-5 py-3">Serial</th>
                  <th className="px-5 py-3">Thương hiệu</th>
                  <th className="px-5 py-3">Phân loại</th>
                  <th className="px-5 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-12 text-center text-muted">
                      Không tìm thấy đồng hồ nào phù hợp.
                    </td>
                  </tr>
                ) : (
                  rows.map((device) => {
                    const look = typeLook(device.type || "");
                    const linked = device.projects ?? [];
                    return (
                      <tr
                        key={device.id}
                        className="hover:bg-canvas/80 transition-colors"
                      >
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-3">
                            <span
                              className="mt-tint flex h-9 w-9 shrink-0 overflow-hidden items-center justify-center rounded-xl border"
                              style={look.tint}
                            >
                              {device.image ? (
                                <img src={device.image} alt="" className="h-9 w-9 object-cover" />
                              ) : (
                                <MeterTypeIcon type={look.icon} className="h-4 w-4" />
                              )}
                            </span>
                            <span className="block font-semibold text-ink">
                              {device.name}
                            </span>
                          </div>
                        </td>
                        <td className="px-5 py-3.5">
                          <span className="font-mono font-semibold text-ink">{device.sn || "—"}</span>
                          {linked.length ? (
                            <span
                              className="mt-0.5 block max-w-[220px] truncate text-xs text-muted"
                              title={linked.map((link) => `${link.projectName} (${link.meterName})`).join(", ")}
                            >
                              {linked.map((link) => link.projectName).join(", ")}
                            </span>
                          ) : (
                            <span className="mt-0.5 block text-xs text-muted">Chưa gắn dự án</span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 font-medium text-ink-2">
                          {device.brand}
                        </td>
                        <td className="px-5 py-3.5">
                          <span
                            className="mt-tint inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold"
                            style={look.tint}
                          >
                            {device.type}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="flex justify-end gap-1">
                            {canEdit ? (
                            <button
                              type="button"
                              onClick={() => setFormTarget({ id: device.id })}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-canvas hover:text-ink transition-colors"
                              title="Sửa đồng hồ"
                            >
                              <EditIcon className="h-3.5 w-3.5" />
                            </button>
                            ) : null}
                            {canDelete ? (
                            <button
                              type="button"
                              onClick={() => setDeviceToDelete(device)}
                              disabled={linked.length > 0}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-muted hover:bg-rose-50 hover:text-rose-600 hover:border-rose-200 transition-colors disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-surface disabled:hover:text-muted disabled:hover:border-line"
                              title={
                                linked.length > 0
                                  ? "Đồng hồ đang gắn trong dự án. Gỡ khỏi điểm đo của dự án trước khi xóa."
                                  : "Xóa đồng hồ"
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
        ) : (
          <div className="grid gap-4 p-5 sm:grid-cols-2 xl:grid-cols-3">
            {rows.map((device) => {
              const look = typeLook(device.type || "");
              return (
                <article
                  key={device.id}
                  className="rounded-xl border border-line bg-surface p-4 shadow-xs hover:border-brand/40 transition-colors"
                >
                  <div className="flex items-start gap-3">
                    <span
                      className="mt-tint flex h-11 w-11 shrink-0 overflow-hidden items-center justify-center rounded-xl border"
                      style={look.tint}
                    >
                      {device.image ? (
                        <img src={device.image} alt="" className="h-11 w-11 object-cover" />
                      ) : (
                        <MeterTypeIcon type={look.icon} className="h-5 w-5" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-ink text-xs">
                        {device.name}
                      </p>
                      <p className="text-xs text-muted">{device.brand}</p>
                      <p className="font-mono text-xs font-semibold text-ink-2">SN: {device.sn || "—"}</p>
                      <div className="mt-2.5 border-t border-line pt-2 text-xs">
                        <span className="mt-tint rounded-full border px-2 py-0.5 font-medium" style={look.tint}>
                          {device.type}
                        </span>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        <Pagination
            page={paging.page}
            total={paging.total}
            size={paging.size}
            onPage={paging.setPage}
            onSize={paging.setSize}
            unit="đồng hồ"
            className="border-t border-line bg-surface px-5 py-3.5"
          />
      </section>

      <FormModal
        open={formTarget !== null}
        title={formTarget?.id ? "Sửa đồng hồ" : "Thêm đồng hồ"}
        size="full"
        onClose={() => setFormTarget(null)}
      >
        {formTarget ? (
          <DeviceForm
            key={formTarget.id ?? "new"}
            editId={formTarget.id}
            onClose={(saved) => {
              setFormTarget(null);
              if (saved) void hydrateDevices().then(setDevices);
            }}
          />
        ) : null}
      </FormModal>

      <ConfirmDialog
        open={Boolean(deviceToDelete)}
        title="Xác nhận xóa đồng hồ"
        description={
          deleteError ||
          `Bạn có chắc chắn muốn xóa thiết bị "${deviceToDelete?.name}" (${deviceToDelete?.brandModel}) không? Hành động này không thể hoàn tác.`
        }
        confirmText="Xác nhận xóa"
        onConfirm={() => {
          if (deviceToDelete) void removeDevice(deviceToDelete.id);
        }}
        onCancel={() => {
          setDeviceToDelete(null);
          setDeleteError("");
        }}
      />
    </div>
  );
}

// ---------------- Helpers & Icons ----------------


function FilterSelect({
  value,
  onChange,
  options,
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  className?: string;
}) {
  return (
    <div className={`relative min-w-0 ${className}`}>
      <CustomSelect
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-full appearance-none sm:w-auto rounded-lg border border-line bg-surface py-0 pr-8 pl-3 text-xs font-medium text-ink-2 outline-none hover:border-line-strong focus:border-brand focus:ring-1 focus:ring-brand transition-colors"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </CustomSelect>
      <SelectChevron className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-muted" />
    </div>
  );
}

function ToolbarButton({
  children,
  label,
  active = false,
  onClick,
}: {
  children: ReactNode;
  label: string;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      title={label}
      onClick={onClick}
      className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors ${
        active ? "bg-brand text-white shadow-xs" : "text-muted hover:bg-subtle hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}



function FilterIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </svg>
  );
}

function ListIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
    </svg>
  );
}

function GridIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
      <rect width="7" height="7" x="3" y="3" rx="1" />
      <rect width="7" height="7" x="14" y="3" rx="1" />
      <rect width="7" height="7" x="14" y="14" rx="1" />
      <rect width="7" height="7" x="3" y="14" rx="1" />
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

function TrashIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" />
    </svg>
  );
}




function SunIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );
}

