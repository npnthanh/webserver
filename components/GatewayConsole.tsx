"use client";

import { useEffect, useMemo, useState } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import {
  DISPOSITION_LABEL,
  INTERNET_LABEL,
  METER_TYPE_BY_CODE,
  METER_TYPE_LABEL,
  gatewayErrorText,
} from "@/lib/gateway-protocol";
import { formatStoredVietnam } from "@/lib/vietnam-time";
import { toast } from "@/lib/toast";

type GatewayDeviceView = {
  gatewayId: string;
  protocolVersion: string | null;
  internet: string | null;
  temperature: string | null;
  humidity: string | null;
  packetNumber: string | null;
  meterType: string | null;
  meterModel: string | null;
  meterTypeName?: string | null;
  meterModelName?: string | null;
  meterId: string | null;
  /** Các đồng hồ gateway đang đọc (VD điện + nước xen kẽ). */
  meters?: Array<{
    meterType: string;
    meterModel: string;
    meterId: string;
    meterTypeName: string | null;
    meterModelName: string | null;
    lastAt: string;
  }>;
  lastReadingTime: string | null;
  lastIsReplay: boolean | null;
  lastError: number | null;
  lastValues: Record<string, unknown> | null;
  lastDisposition: string | null;
  lastSeenAt: string | null;
  wifi: string | null;
  passWifi: string | null;
  timeUpdate: number;
  hmacEnabled: boolean;
  hmacSecret: string | null;
};

type MacMode = "off" | "verify" | "required";
type MacInfo = { mode: MacMode; keySet: boolean; key: string | null };

type RejectView = {
  id: number;
  receivedAt: string;
  disposition: string;
  reason: string;
  gatewayId: string | null;
  meterId: string | null;
  sourceIp: string | null;
  rawLength: number;
  rawText: string;
};
type RejectSummary = {
  usedBytes: number;
  capBytes: number;
  count: number;
  oldestAt: string | null;
  byDisposition: Record<string, number>;
  latest: RejectView[];
};

type GatewayConsoleData = {
  serverTime: string;
  gateways: GatewayDeviceView[];
  mac?: MacInfo;
  rejects?: RejectSummary;
};

type LoadState = {
  data: GatewayConsoleData | null;
  error: string;
  loading: boolean;
};

function isGatewayOnline(device: GatewayDeviceView) {
  if (!device.lastSeenAt) return false;
  const seen = Date.parse(device.lastSeenAt);
  if (!Number.isFinite(seen)) return false;
  const windowMs = Math.max(device.timeUpdate * 4, 180) * 1000;
  return Date.now() - seen <= windowMs;
}

export function GatewayConsole() {
  const [state, setState] = useState<LoadState>({ data: null, error: "", loading: true });
  const [selectedId, setSelectedId] = useState("");
  const [picked, setPicked] = useState(false);
  const [draftId, setDraftId] = useState("");
  const [wifi, setWifi] = useState("");
  const [passWifi, setPassWifi] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [timeUpdate, setTimeUpdate] = useState("30");
  const [hmacSecret, setHmacSecret] = useState("");
  const [showHmac, setShowHmac] = useState(false);
  const [configMessage, setConfigMessage] = useState("");
  const [configError, setConfigError] = useState("");
  const [savingConfig, setSavingConfig] = useState(false);

  async function load(options?: { silent?: boolean }) {
    if (!options?.silent) setState((current) => ({ ...current, loading: true, error: "" }));
    try {
      const response = await fetch(`/api/gateway/console?rejects=1`, { cache: "no-store" });
      const payload = (await response.json()) as GatewayConsoleData & { error?: string };
      if (!response.ok) throw new Error(payload.error || "Không thể tải dữ liệu gateway.");
      setState({ data: payload, error: "", loading: false });
    } catch (error) {
      // Lần tự làm mới nền bị lỗi mạng tạm thời: giữ nguyên dữ liệu đang hiển thị.
      if (options?.silent) return;
      setState({
        data: null,
        loading: false,
        error: error instanceof Error ? error.message : "Không thể tải dữ liệu gateway.",
      });
    }
  }

  useEffect(() => {
    void load();
    // Tự làm mới trạng thái trực tuyến/ngoại tuyến (gateway gửi mặc định 30 giây/lần).
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load({ silent: true });
    }, 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const device = state.data?.gateways[0];
    if (picked || !device) return;
    setSelectedId(device.gatewayId);
    setDraftId(device.gatewayId);
    setWifi(device.wifi ?? "");
    setPassWifi(device.passWifi ?? "");
    setTimeUpdate(String(device.timeUpdate));
    setHmacSecret(device.hmacSecret ?? "");
    setPicked(true);
  }, [picked, state.data]);

  const selected = useMemo(
    () => state.data?.gateways.find((item) => item.gatewayId === selectedId) ?? null,
    [selectedId, state.data],
  );

  const summary = useMemo(() => {
    const list = state.data?.gateways ?? [];
    const online = list.filter(isGatewayOnline).length;
    return {
      total: list.length,
      online,
      offline: Math.max(0, list.length - online),
    };
  }, [state.data]);

  function chooseGateway(device: GatewayDeviceView) {
    setSelectedId(device.gatewayId);
    setDraftId(device.gatewayId);
    setWifi(device.wifi ?? "");
    setPassWifi(device.passWifi ?? "");
    setTimeUpdate(String(device.timeUpdate));
    setHmacSecret(device.hmacSecret ?? "");
    setPicked(true);
    setConfigMessage("");
    setConfigError("");
  }

  async function saveConfig() {
    setSavingConfig(true);
    setConfigMessage("");
    setConfigError("");
    try {
      await postConsole({
        action: "config",
        gatewayId: draftId.trim(),
        wifi,
        passWifi,
        timeUpdate: Number(timeUpdate),
        hmacSecret: hmacSecret.trim() || null,
      });
      setSelectedId(draftId.trim());
      setPicked(true);
      setConfigMessage("Đã lưu cấu hình cho Gateway.");
      toast.success("Đã lưu cấu hình Gateway");
      await load();
    } catch (error) {
      setConfigError(error instanceof Error ? error.message : "Không lưu được cấu hình.");
      toast.error("Lưu cấu hình Gateway thất bại", error instanceof Error ? error.message : undefined);
    } finally {
      setSavingConfig(false);
    }
  }

  const data = state.data;

  return (
    <div className="mx-auto max-w-[1400px] p-4 sm:p-6 lg:p-8 font-sans">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
          Quản lý Gateway
        </h1>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50 transition-colors"
        >
          Làm mới trạng thái
        </button>
      </div>

      {state.loading && <p className="mb-4 text-xs text-slate-500">Đang tải trạng thái Gateway...</p>}
      {state.error && <p className="mb-4 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-700">{state.error}</p>}

      {data && (
        <>
          <section className="mb-6 grid gap-3 sm:grid-cols-3">
            <StatCard label="TỔNG GATEWAY" value={summary.total} />
            <StatCard label="ĐANG TRỰC TUYẾN" value={summary.online} valueClass="text-emerald-700" />
            <StatCard
              label="MẤT KẾT NỐI"
              value={summary.offline}
              valueClass={summary.offline > 0 ? "text-amber-600" : "text-slate-700"}
            />
          </section>

          <section className="grid gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <h2 className="mb-4 text-sm font-bold text-slate-900">Danh sách thiết bị Gateway</h2>

              {data.gateways.length === 0 ? (
                <Empty text="Chưa có thiết bị Gateway nào kết nối lên hệ thống." />
              ) : (
                <div className="space-y-3">
                  {data.gateways.map((device) => {
                    const online = isGatewayOnline(device);
                    const active = selectedId === device.gatewayId;
                    return (
                      <button
                        key={device.gatewayId}
                        type="button"
                        onClick={() => chooseGateway(device)}
                        className={`w-full rounded-2xl border p-4 text-left transition-colors ${
                          active
                            ? "border-emerald-500 bg-emerald-50/40 shadow-xs"
                            : "border-slate-200/80 bg-white hover:border-slate-300"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 text-xs font-bold text-white">
                              GW
                            </span>
                            <div>
                              <p className="text-sm font-bold text-slate-900">
                                Gateway #{device.gatewayId}
                              </p>
                              <p className="text-[11px] text-slate-500">
                                Cập nhật gần nhất: {formatStamp(device.lastSeenAt) ?? "Chưa xác định"}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <InternetBadge internet={device.internet} />
                            <span
                              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                                online
                                  ? "bg-emerald-50 text-emerald-700"
                                  : "bg-slate-100 text-slate-600"
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  online ? "bg-emerald-500" : "bg-slate-400"
                                }`}
                              />
                              {online ? "Trực tuyến" : "Ngoại tuyến"}
                            </span>
                          </div>
                        </div>

                        {device.meters && device.meters.length > 0 ? (
                          <div className="mt-4 border-t border-slate-100 pt-3 text-xs">
                            <p className="mb-1.5 text-[10px] font-semibold tracking-wide text-slate-400 uppercase">
                              Đồng hồ đang đọc ({device.meters.length})
                            </p>
                            <ul className="space-y-1.5">
                              {device.meters.map((meter) => (
                                <li
                                  key={`${meter.meterModel}-${meter.meterId}`}
                                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-lg bg-slate-50 px-2.5 py-1.5"
                                >
                                  <span className="min-w-0 font-medium text-slate-800">
                                    {meter.meterModelName || meter.meterModel} (SN: {meter.meterId})
                                  </span>
                                  <span className="flex items-center gap-2 text-[11px] text-slate-500">
                                    <span className="rounded bg-white px-1.5 py-0.5 font-semibold text-slate-600 ring-1 ring-slate-200">
                                      {meter.meterTypeName || meterTypeText(meter.meterType)}
                                    </span>
                                    {formatStamp(meter.lastAt) ?? ""}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}

                        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2.5 border-t border-slate-100 pt-3 text-xs sm:grid-cols-3">
                          {device.meters && device.meters.length > 0 ? null : (
                            <>
                              <Field
                                label="Đồng hồ đang đọc"
                                value={
                                  device.meterModelName || device.meterModel
                                    ? `${device.meterModelName || device.meterModel}${device.meterId ? ` (SN: ${device.meterId})` : ""}`
                                    : null
                                }
                              />
                              <Field label="Loại năng lượng" value={device.meterTypeName || meterTypeText(device.meterType)} />
                            </>
                          )}
                          <Field label="Chu kỳ gửi dữ liệu" value={`${device.timeUpdate} giây`} />
                          <Field
                            label="Nhiệt độ / Độ ẩm tủ"
                            value={
                              device.temperature || device.humidity
                                ? `${device.temperature ?? "--"} °C · ${device.humidity ?? "--"} %`
                                : null
                            }
                          />
                          <Field label="Wifi đã cài" value={device.wifi || "Mặc định thiết bị"} />
                          <Field
                            label="Tình trạng phần cứng"
                            value={
                              device.lastError == null
                                ? "Bình thường"
                                : gatewayErrorText(device.lastError)
                            }
                          />
                        </dl>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm">
              <h2 className="text-sm font-bold text-slate-900">Cấu hình từ xa cho Gateway</h2>

              <div className="mt-4 grid gap-3.5">
                <TextField label="Mã Gateway (GID)" value={draftId} onChange={setDraftId} placeholder="VD: 1" />
                <TextField
                  label="Tên mạng Wifi (SSID)"
                  value={wifi}
                  onChange={setWifi}
                  placeholder="Để trống nếu giữ nguyên Wifi hiện tại trên mạch"
                />
                <label className="text-xs font-medium text-slate-600">
                  Mật khẩu Wifi
                  <input
                    type={showPass ? "text" : "password"}
                    value={passWifi}
                    onChange={(event) => setPassWifi(event.target.value)}
                    placeholder="Nhập mật khẩu Wifi mới (nếu đổi)"
                    className="mt-1 block h-10 w-full rounded-xl border border-slate-200 px-3 text-xs outline-none focus:border-emerald-500"
                  />
                </label>
                <label className="flex items-center gap-2 text-xs text-slate-500">
                  <input
                    type="checkbox"
                    checked={showPass}
                    onChange={(event) => setShowPass(event.target.checked)}
                  />
                  Hiện mật khẩu Wifi
                </label>
                <TextField
                  label="Chu kỳ gửi dữ liệu (giây)"
                  value={timeUpdate}
                  onChange={setTimeUpdate}
                  placeholder="Mặc định 30 giây"
                />

                <details className="rounded-xl border border-slate-100 bg-slate-50/80 p-3">
                  <summary className="cursor-pointer text-xs font-semibold text-slate-700">
                    Cấu hình bảo mật nâng cao (Chữ ký HMAC)
                  </summary>
                  <div className="mt-3">
                    <label className="block text-xs font-medium text-slate-600">
                      Khóa bí mật (secretKey)
                      <input
                        type={showHmac ? "text" : "password"}
                        value={hmacSecret}
                        onChange={(event) => setHmacSecret(event.target.value)}
                        placeholder="Để trống = tắt kiểm tra HMAC"
                        className="mt-1 block h-10 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-[11px] outline-none focus:border-emerald-500"
                      />
                    </label>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <label className="flex items-center gap-2 text-xs text-slate-500">
                        <input
                          type="checkbox"
                          checked={showHmac}
                          onChange={(event) => setShowHmac(event.target.checked)}
                        />
                        Hiện khóa
                      </label>
                      <button
                        type="button"
                        onClick={() => setHmacSecret(generateClientSecret())}
                        className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Tạo khóa mới
                      </button>
                      <button
                        type="button"
                        onClick={() => setHmacSecret("")}
                        className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-semibold text-slate-500 hover:bg-slate-50"
                      >
                        Xóa khóa
                      </button>
                      {selected?.hmacEnabled ? (
                        <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">
                          Đang bật HMAC
                        </span>
                      ) : (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">
                          Đang tắt HMAC
                        </span>
                      )}
                    </div>
                  </div>
                </details>

                <button
                  type="button"
                  onClick={() => void saveConfig()}
                  disabled={savingConfig}
                  className="mt-1 h-10 rounded-xl bg-emerald-600 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60 transition-colors"
                >
                  {savingConfig ? "Đang lưu..." : "Lưu cấu hình Gateway"}
                </button>
                {configMessage && <p className="text-xs font-medium text-emerald-700">{configMessage}</p>}
                {configError && <p className="text-xs font-medium text-rose-700">{configError}</p>}
              </div>
            </div>
          </section>

          {data.mac ? <MacPanel info={data.mac} onSaved={() => void load({ silent: true })} /> : null}
          {data.rejects ? <RejectPanel info={data.rejects} onChanged={() => void load({ silent: true })} /> : null}
        </>
      )}
    </div>
  );
}

function formatMb(bytes: number) {
  const mb = bytes / 1024 / 1024;
  return `${mb >= 100 ? Math.round(mb) : mb.toFixed(mb >= 10 ? 1 : 2).replace(".", ",")} MB`;
}

/**
 * Vùng bản tin lỗi: bản tin bị bỏ qua (sai CRC / MAC, sai định dạng, trùng, đồng hồ chưa khai báo…) lưu riêng,
 * giới hạn dung lượng, đầy thì xoá dần bản cũ nhất.
 */
function RejectPanel({ info, onChanged }: { info: RejectSummary; onChanged: () => void }) {
  const capMb = Math.round(info.capBytes / 1024 / 1024);
  const [cap, setCap] = useState(String(capMb));
  const [saving, setSaving] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [openId, setOpenId] = useState<number | null>(null);
  const pct = info.capBytes > 0 ? Math.min(100, (info.usedBytes / info.capBytes) * 100) : 0;
  const groups = Object.entries(info.byDisposition).sort((a, b) => b[1] - a[1]);

  async function run(body: Record<string, unknown>, done: string) {
    setSaving(true);
    try {
      await postConsole(body);
      toast.success(done);
      onChanged();
    } catch (err) {
      toast.error("Thao tác thất bại", err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mt-6 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm" data-reject-panel>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-900">Vùng bản tin lỗi</h2>
        <span className="text-xs font-semibold text-slate-600" data-reject-usage>
          {formatMb(info.usedBytes)} / {capMb} MB · {info.count.toLocaleString("vi-VN")} bản tin
        </span>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Bản tin không được lưu số liệu (sai CRC, sai hoặc thiếu MAC, sai định dạng, trùng, đồng hồ chưa khai báo…) nằm
        riêng ở đây, không chung với bản tin hợp lệ. Đầy giới hạn thì tự xoá dần bản cũ nhất.
        {info.oldestAt ? ` Bản cũ nhất: ${formatStamp(info.oldestAt)}.` : ""}
      </p>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
        <div
          className={`h-full rounded-full ${pct > 90 ? "bg-amber-500" : "bg-emerald-500"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      {groups.length ? (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {groups.map(([key, n]) => (
            <span key={key} className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] text-slate-600">
              {DISPOSITION_LABEL[key]?.replace(/^Bỏ qua: /, "") ?? key}: <b>{n.toLocaleString("vi-VN")}</b>
            </span>
          ))}
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-end gap-2">
        <label className="text-xs font-medium text-slate-600">
          Giới hạn dung lượng (MB)
          <input
            type="number"
            min={100}
            max={2048}
            step={50}
            value={cap}
            onChange={(event) => setCap(event.target.value)}
            className="mt-1 block h-10 w-32 rounded-xl border border-slate-200 px-3 text-xs outline-none focus:border-emerald-500"
          />
        </label>
        <button
          type="button"
          disabled={saving || Number(cap) === capMb}
          onClick={() => void run({ action: "reject-cap", mb: Number(cap) }, "Đã lưu giới hạn vùng bản tin lỗi")}
          className="h-10 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          Lưu giới hạn
        </button>
        <button
          type="button"
          disabled={saving || info.count === 0}
          onClick={() => setConfirmClear(true)}
          className="h-10 rounded-xl border border-rose-200 bg-white px-4 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
        >
          Xoá toàn bộ
        </button>
        <span className="text-[11px] text-slate-400">Từ 100 đến 2048 MB.</span>
      </div>

      {info.latest.length ? (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="text-[10px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="py-2 pr-3">Thời gian</th>
                <th className="py-2 pr-3">Gateway</th>
                <th className="py-2 pr-3">Serial</th>
                <th className="py-2 pr-3">Lý do</th>
                <th className="py-2 pr-3">IP gửi</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {info.latest.map((row) => (
                <RejectRow key={row.id} row={row} open={openId === row.id} onToggle={() => setOpenId(openId === row.id ? null : row.id)} />
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-[11px] text-slate-400">Hiện {info.latest.length} bản tin lỗi mới nhất.</p>
        </div>
      ) : (
        <Empty text="Chưa có bản tin lỗi nào." />
      )}

      <ConfirmDialog
        open={confirmClear}
        title="Xoá vùng bản tin lỗi"
        description="Xoá toàn bộ bản tin lỗi đã lưu? Không ảnh hưởng số liệu hợp lệ."
        confirmText="Xoá toàn bộ"
        onConfirm={() => {
          setConfirmClear(false);
          void run({ action: "reject-clear" }, "Đã xoá vùng bản tin lỗi");
        }}
        onCancel={() => setConfirmClear(false)}
      />
    </section>
  );
}

function RejectRow({ row, open, onToggle }: { row: RejectView; open: boolean; onToggle: () => void }) {
  return (
    <>
      <tr className="align-top">
        <td className="whitespace-nowrap py-2 pr-3 text-slate-600">{formatStamp(row.receivedAt) ?? row.receivedAt}</td>
        <td className="py-2 pr-3 font-medium text-slate-800">{row.gatewayId ?? "—"}</td>
        <td className="py-2 pr-3 text-slate-600">{row.meterId ?? "—"}</td>
        <td className="py-2 pr-3 text-slate-700">
          <span className="mr-1 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">{row.disposition}</span>
          {row.reason}
        </td>
        <td className="py-2 pr-3 text-slate-500">{row.sourceIp ?? "—"}</td>
        <td className="py-2 text-right">
          <button type="button" onClick={onToggle} className="text-[11px] font-semibold text-emerald-700 hover:underline">
            {open ? "Ẩn" : "Bản tin"}
          </button>
        </td>
      </tr>
      {open ? (
        <tr>
          <td colSpan={6} className="pb-3">
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-slate-50 p-2 font-mono text-[10.5px] text-slate-700">
              {row.rawText || "(trống)"}
              {row.rawLength > row.rawText.length ? `\n… (đã cắt, bản gốc ${row.rawLength} ký tự)` : ""}
            </pre>
          </td>
        </tr>
      ) : null}
    </>
  );
}

const MAC_MODES: { id: MacMode; label: string; hint: string }[] = [
  { id: "required", label: "Bắt buộc MAC", hint: "Chỉ lưu bản tin có MAC đúng. Bản tin thiếu MAC hoặc sai MAC bị bỏ qua." },
  { id: "verify", label: "Kiểm khi có MAC", hint: "Bản tin có MAC phải đúng; gateway firmware cũ (chưa có MAC) vẫn được nhận." },
  { id: "off", label: "Tắt", hint: "Không kiểm MAC." },
];

/** Khoá mạng chung để kiểm trường MAC (HMAC-SHA256, 32 ký tự hex) của mọi gateway. */
function MacPanel({ info, onSaved }: { info: MacInfo; onSaved: () => void }) {
  const canEdit = !(info.keySet && info.key == null);
  const [mode, setMode] = useState<MacMode>(info.keySet ? info.mode : "required");
  const [key, setKey] = useState(info.key ?? "");
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dirty = mode !== info.mode || (canEdit && key.trim() !== (info.key ?? ""));

  async function save() {
    setSaving(true);
    setError("");
    try {
      await postConsole({ action: "mac", mode, key: key.trim() || null });
      toast.success("Đã lưu cấu hình xác thực MAC");
      onSaved();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Không lưu được cấu hình MAC.";
      setError(message);
      toast.error("Lưu cấu hình MAC thất bại", message);
    } finally {
      setSaving(false);
    }
  }

  const status =
    info.mode === "required"
      ? { text: "Đang bắt buộc MAC", cls: "bg-emerald-50 text-emerald-700" }
      : info.mode === "verify"
        ? { text: "Đang kiểm khi có MAC", cls: "bg-sky-50 text-sky-700" }
        : { text: "Đang tắt", cls: "bg-slate-100 text-slate-500" };

  return (
    <section className="mt-6 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm" data-mac-panel>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-slate-900">Xác thực bản tin (MAC)</h2>
        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${status.cls}`} data-mac-status={info.mode}>
          {status.text}
        </span>
      </div>
      <p className="mt-1 text-xs text-slate-500">
        Firmware mới gửi thêm trường MAC = HMAC-SHA256(khoá, toàn bộ JSON đã có CRC), lấy 32 ký tự hex đầu. Khoá dùng
        chung cho mọi gateway, phải giống khoá trong firmware. Bản tin không hợp lệ vẫn ghi vào nhật ký để tra lỗi nhưng
        không lưu số liệu.
      </p>
      {!canEdit ? (
        <p className="mt-3 text-xs text-slate-500">Bạn không có quyền xem hoặc đổi khoá MAC.</p>
      ) : (
        <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div>
            <label className="block text-xs font-medium text-slate-600">
              Khoá mạng (NETWORK_SECRET_KEY)
              <input
                type={showKey ? "text" : "password"}
                value={key}
                onChange={(event) => setKey(event.target.value)}
                placeholder="Nhập đúng khoá đã nạp trong firmware"
                autoComplete="off"
                className="mt-1 block h-10 w-full rounded-xl border border-slate-200 bg-white px-3 font-mono text-[11px] outline-none focus:border-emerald-500"
              />
            </label>
            <label className="mt-2 flex items-center gap-2 text-xs text-slate-500">
              <input type="checkbox" checked={showKey} onChange={(event) => setShowKey(event.target.checked)} />
              Hiện khoá
            </label>
          </div>
          <div className="grid gap-2" role="radiogroup" aria-label="Chế độ kiểm MAC">
            {MAC_MODES.map((item) => (
              <label
                key={item.id}
                className={`flex cursor-pointer items-start gap-2 rounded-xl border px-3 py-2 text-xs ${
                  mode === item.id ? "border-emerald-500 bg-emerald-50/50" : "border-slate-200 hover:bg-slate-50"
                }`}
              >
                <input
                  type="radio"
                  name="mac-mode"
                  value={item.id}
                  checked={mode === item.id}
                  onChange={() => setMode(item.id)}
                  className="mt-0.5"
                />
                <span>
                  <span className="block font-semibold text-slate-800">{item.label}</span>
                  <span className="text-slate-500">{item.hint}</span>
                </span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-3 lg:col-span-2">
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving || !dirty}
              className="h-10 rounded-xl bg-emerald-600 px-4 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? "Đang lưu..." : "Lưu cấu hình MAC"}
            </button>
            {error ? <p className="text-xs font-medium text-rose-700">{error}</p> : null}
          </div>
        </div>
      )}
    </section>
  );
}

function Field({ label, value }: { label: string; value: string | null | undefined }) {
  return (
    <div className="min-w-0">
      <dt className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">{label}</dt>
      <dd className="mt-0.5 break-all text-xs font-medium text-slate-800">
        {value == null || value === "" ? "—" : value}
      </dd>
    </div>
  );
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="text-xs font-medium text-slate-600">
      {label}
      <input
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="mt-1 block h-10 w-full rounded-xl border border-slate-200 px-3 text-xs text-slate-800 outline-none focus:border-emerald-500"
      />
    </label>
  );
}

function StatCard({
  label,
  value,
  hint,
  valueClass = "text-slate-900",
}: {
  label: string;
  value: number;
  hint?: string;
  valueClass?: string;
}) {
  return (
    <div className="rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-sm">
      <p className="text-[10px] font-bold tracking-wider uppercase text-slate-400">{label}</p>
      <p className={`mt-1.5 text-2xl font-bold tracking-tight ${valueClass}`}>{value}</p>
      {hint ? <p className="mt-1 text-xs text-slate-500">{hint}</p> : null}
    </div>
  );
}

function InternetBadge({ internet }: { internet: string | null }) {
  const label = internet ? INTERNET_LABEL[internet] ?? internet : "Chưa rõ";
  const wifi = internet === "W";
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
        wifi ? "bg-sky-100 text-sky-800" : internet === "S" ? "bg-violet-100 text-violet-800" : "bg-slate-100 text-slate-500"
      }`}
    >
      {label}
    </span>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="rounded-xl border border-dashed border-slate-200 px-3 py-6 text-center text-xs text-slate-400">{text}</p>;
}

function meterTypeText(value: string | null) {
  if (!value) return null;
  // Mã số MT (1 điện, 2 nước, …) hoặc chữ cái cũ (E/W/P/F).
  const letter = /^\d+$/.test(value) ? METER_TYPE_BY_CODE[Number(value)] : value;
  return (letter && METER_TYPE_LABEL[letter]) ?? value;
}

function formatStamp(value: string | null) {
  if (!value) return null;
  return formatStoredVietnam(value) ?? value;
}

function generateClientSecret() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function postConsole(body: Record<string, unknown>) {
  const response = await fetch("/api/gateway/console", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json()) as { error?: string };
  if (!response.ok) throw new Error(payload.error || "Không lưu được.");
}
