"use client";

import { BTN_PRIMARY } from "@/components/ui/buttons";
import { BTN_DANGER, BTN_WHITE, CARD, CardTitle, FIELD_LABEL, ICON, KpiTile, LineIcon, StatusPill, TABLE_HEAD, type PillTone } from "@/components/ui/surfaces";
import { PAGE_CONTAINER, PageHeader } from "@/components/ui/PageHeader";
import { useEffect, useMemo, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Pagination, usePageSize } from "@/components/ui/Pagination";
import {
  DISPOSITION_LABEL,
  INTERNET_LABEL,
  METER_TYPE_BY_CODE,
  METER_TYPE_LABEL,
  gatewayErrorText,
} from "@/lib/gateway-protocol";
import { formatStoredVietnam } from "@/lib/vietnam-time";
import { toast } from "@/lib/toast";

/** Khớp REJECT_MIN_MB / REJECT_MAX_MB trong lib/gateway-rejects.ts (file đó chỉ chạy phía server). */
const CAP_MIN_MB = 100;
const CAP_MAX_MB = 5120;

type GatewayDeviceView = {
  gatewayId: string;
  protocolVersion: string | null;
  internet: string | null;
  temperature: string | null;
  humidity: string | null;
  rssi: string | null;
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
  viewable: number;
  page: number;
  size: number;
};

/** Khớp REJECT_VIEW_LIMIT ở lib/gateway-rejects.ts. */
const REJECT_VIEW_LIMIT = 10_000;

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
  // Trang / số dòng của vùng bản tin lỗi (lật trang phía server).
  const [rejectPage, setRejectPage] = useState(1);
  const [rejectSize, setRejectSize] = usePageSize("gateway-rejects", 20);
  const rejectPaging = useRef({ page: 1, size: rejectSize });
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

  async function load(options?: { silent?: boolean }): Promise<boolean> {
    if (!options?.silent) setState((current) => ({ ...current, loading: true, error: "" }));
    try {
      const { page, size } = rejectPaging.current;
      const response = await fetch(`/api/gateway/console?view=devices&rejects=1&rejectsPage=${page}&rejectsSize=${size}`, {
        cache: "no-store",
      });
      const payload = (await response.json()) as GatewayConsoleData & { error?: string };
      if (!response.ok) throw new Error(payload.error || "Không thể tải dữ liệu gateway.");
      setState({ data: payload, error: "", loading: false });
      return true;
    } catch (error) {
      // Lần tự làm mới nền bị lỗi mạng tạm thời: giữ nguyên dữ liệu đang hiển thị.
      if (options?.silent) return false;
      setState({
        data: null,
        loading: false,
        error: error instanceof Error ? error.message : "Không thể tải dữ liệu gateway.",
      });
      return false;
    }
  }

  const [refreshing, setRefreshing] = useState(false);

  /** Nút "Làm mới trạng thái": giữ dữ liệu đang xem, quay biểu tượng khi đang tải, xong thì báo kết quả. */
  async function refresh() {
    if (refreshing) return;
    setRefreshing(true);
    const started = Date.now();
    let ok = false;
    let message = "";
    try {
      const { page, size } = rejectPaging.current;
      const response = await fetch(`/api/gateway/console?view=devices&rejects=1&rejectsPage=${page}&rejectsSize=${size}`, {
        cache: "no-store",
      });
      const payload = (await response.json()) as GatewayConsoleData & { error?: string };
      if (!response.ok) throw new Error(payload.error || "Không thể tải dữ liệu gateway.");
      setState({ data: payload, error: "", loading: false });
      ok = true;
    } catch (error) {
      message = error instanceof Error ? error.message : "Không thể tải dữ liệu gateway.";
    }
    // Giữ hiệu ứng tối thiểu 0,6 giây để người dùng kịp thấy đang làm mới.
    const wait = 600 - (Date.now() - started);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    setRefreshing(false);
    if (ok) {
      const at = new Date().toLocaleTimeString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", hour12: false });
      toast.success("Làm mới trạng thái thành công", `Cập nhật lúc ${at}`);
    } else {
      toast.error("Làm mới trạng thái thất bại", message);
    }
  }

  // Lần tải đầu và mỗi khi đổi trang / số dòng của vùng bản tin lỗi.
  useEffect(() => {
    const first = rejectPaging.current.page === rejectPage && rejectPaging.current.size === rejectSize && !state.data;
    rejectPaging.current = { page: rejectPage, size: rejectSize };
    void load({ silent: !first });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rejectPage, rejectSize]);

  useEffect(() => {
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
    <div className={PAGE_CONTAINER}>
      <PageHeader
        title="Danh sách Gateway"
        actions={
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={refreshing}
              aria-busy={refreshing}
              className={`${BTN_WHITE} disabled:cursor-wait disabled:opacity-80`}
            >
              <svg
                className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`}
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 12a9 9 0 1 1-2.64-6.36" />
                <path d="M21 3v6h-6" />
              </svg>
              {refreshing ? "Đang làm mới trạng thái…" : "Làm mới trạng thái"}
            </button>
        }
      />

      {state.loading && <p className="mb-4 text-sm text-ink-2">Đang tải trạng thái Gateway...</p>}
      {state.error && <p className="mb-4 rounded-xl bg-bad-soft px-4 py-3 text-sm text-bad">{state.error}</p>}

      {data && (
        <>
          <section className="mb-6 grid gap-4 sm:grid-cols-3">
            <KpiTile tone="info" label="Tổng Gateway" value={summary.total} icon={<LineIcon d={ICON.router} />} />
            <KpiTile tone="brand" label="Đang trực tuyến" value={summary.online} icon={<LineIcon d={ICON.signal} />} />
            <KpiTile tone="caution" label="Mất kết nối" value={summary.offline} icon={<LineIcon d={ICON.signalOff} />} />
          </section>

          <section className="grid gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            <div className={`h-fit p-4 sm:p-5 ${CARD}`}>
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
                        className={`w-full rounded-xl border p-4 text-left transition-colors ${
                          active ? "border-brand bg-ok-soft/60" : "border-line bg-surface hover:border-brand/40"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-3">
                            <span
                              aria-hidden
                              className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                                online ? "bg-ok-soft text-ok" : "bg-caution-soft text-caution"
                              }`}
                            >
                              <LineIcon d={ICON.router} />
                            </span>
                            <div>
                              <p className="text-[15px] font-semibold text-ink">
                                Gateway #{device.gatewayId}
                              </p>
                              <p className="text-[13px] text-ink-2">
                                Cập nhật gần nhất: {formatStamp(device.lastSeenAt) ?? "Chưa xác định"}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <InternetBadge internet={device.internet} />
                            <StatusPill tone={online ? "ok" : "bad"}>{online ? "Trực tuyến" : "Ngoại tuyến"}</StatusPill>
                          </div>
                        </div>

                        {device.meters && device.meters.length > 0 ? (
                          <div className="mt-4 border-t border-line pt-3">
                            <p className="mb-2 text-[13px] font-medium text-ink-2">
                              Đồng hồ đang đọc ({device.meters.length})
                            </p>
                            <ul className="space-y-1.5">
                              {device.meters.map((meter) => (
                                <li
                                  key={`${meter.meterModel}-${meter.meterId}`}
                                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-control border border-line/70 bg-canvas px-3 py-2"
                                >
                                  <span className="min-w-0 text-[13px] font-medium text-ink">
                                    {meter.meterModelName || meter.meterModel} (SN: {meter.meterId})
                                  </span>
                                  <span className="flex items-center gap-2 text-[13px] text-ink-2 tabular-nums">
                                    <span className="rounded-full bg-info-soft px-2 py-0.5 text-xs font-medium text-info">
                                      {meter.meterTypeName || meterTypeText(meter.meterType)}
                                    </span>
                                    {formatStamp(meter.lastAt) ?? ""}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null}

                        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line pt-3 sm:grid-cols-3">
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
                          {/* Nằm ngay dưới ô nhiệt độ / độ ẩm ở cả lưới 2 cột (điện thoại) lẫn 3 cột (đặt cuối). */}
                          <Field
                            className="sm:order-last"
                            label="Cường độ tín hiệu"
                            value={device.rssi ? `${device.rssi} dBm` : null}
                          />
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

            <div className={`h-fit p-4 sm:p-6 ${CARD}`}>
              <CardTitle tone="info">Cấu hình từ xa cho Gateway</CardTitle>

              <div className="mt-5 grid gap-4 sm:grid-cols-2">
                <TextField label="Mã Gateway (GID)" value={draftId} onChange={setDraftId} placeholder="VD: 1" />
                <TextField
                  label="Chu kỳ gửi dữ liệu (giây)"
                  value={timeUpdate}
                  onChange={setTimeUpdate}
                  placeholder="Mặc định 30 giây"
                />
                <TextField
                  className="sm:col-span-2"
                  label="Tên mạng Wifi (SSID)"
                  value={wifi}
                  onChange={setWifi}
                  placeholder="Để trống nếu giữ nguyên Wifi hiện tại trên mạch"
                />
                <div className="sm:col-span-2">
                  <label className="block">
                    <span className={FIELD_LABEL}>Mật khẩu Wifi</span>
                    <input
                      type={showPass ? "text" : "password"}
                      value={passWifi}
                      onChange={(event) => setPassWifi(event.target.value)}
                      placeholder="Nhập mật khẩu Wifi mới (nếu đổi)"
                      className="input"
                    />
                  </label>
                  <label className="mt-2.5 flex w-fit cursor-pointer items-center gap-2 text-[13px] text-ink-2">
                    <input
                      type="checkbox"
                      checked={showPass}
                      onChange={(event) => setShowPass(event.target.checked)}
                      className="check-box"
                    />
                    Hiện mật khẩu Wifi
                  </label>
                </div>

                <details className="rounded-xl border border-line bg-subtle px-4 py-3 sm:col-span-2">
                  <summary className="cursor-pointer text-sm font-medium text-ink">
                    Cấu hình bảo mật nâng cao (Chữ ký HMAC)
                  </summary>
                  <div className="mt-3">
                    <label className="block">
                      <span className={FIELD_LABEL}>Khóa bí mật (secretKey)</span>
                      <input
                        type={showHmac ? "text" : "password"}
                        value={hmacSecret}
                        onChange={(event) => setHmacSecret(event.target.value)}
                        placeholder="Để trống = tắt kiểm tra HMAC"
                        className="input"
                      />
                    </label>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <label className="flex cursor-pointer items-center gap-2 text-[13px] text-ink-2">
                        <input
                          className="check-box"
                          type="checkbox"
                          checked={showHmac}
                          onChange={(event) => setShowHmac(event.target.checked)}
                        />
                        Hiện khóa
                      </label>
                      <button
                        type="button"
                        onClick={() => setHmacSecret(generateClientSecret())}
                        className={`${BTN_WHITE} h-9! px-3! text-[13px]!`}
                      >
                        Tạo khóa mới
                      </button>
                      <button
                        type="button"
                        onClick={() => setHmacSecret("")}
                        className={`${BTN_WHITE} h-9! px-3! text-[13px]!`}
                      >
                        Xóa khóa
                      </button>
                      {selected?.hmacEnabled ? (
                        <StatusPill tone="ok">Đang bật HMAC</StatusPill>
                      ) : (
                        <StatusPill tone="muted">Đang tắt HMAC</StatusPill>
                      )}
                    </div>
                  </div>
                </details>

                <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4 sm:col-span-2">
                  {configMessage && <p className="min-w-0 flex-1 text-[13px] font-medium text-brand">{configMessage}</p>}
                  {configError && <p className="min-w-0 flex-1 text-[13px] font-medium text-bad">{configError}</p>}
                  <button type="button" onClick={() => void saveConfig()} disabled={savingConfig} className={`${BTN_PRIMARY} max-sm:w-full`}>
                    {savingConfig ? "Đang lưu..." : "Lưu cấu hình Gateway"}
                  </button>
                </div>
              </div>
            </div>
          </section>

          {data.mac ? <MacPanel info={data.mac} onSaved={() => void load({ silent: true })} /> : null}
          {data.rejects ? (
            <RejectPanel
              info={data.rejects}
              onChanged={() => void load({ silent: true })}
              onPage={setRejectPage}
              onSize={(size) => {
                setRejectSize(size);
                setRejectPage(1);
              }}
            />
          ) : null}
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
function RejectPanel({
  info,
  onChanged,
  onPage,
  onSize,
}: {
  info: RejectSummary;
  onChanged: () => void;
  onPage: (page: number) => void;
  onSize: (size: number) => void;
}) {
  const capMb = Math.round(info.capBytes / 1024 / 1024);
  const [cap, setCap] = useState(String(capMb));
  /** Vừa gõ vượt mức tối đa: báo đỏ (số đã bị chặn về mức tối đa). */
  const [capOver, setCapOver] = useState(false);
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
    <section className={`mt-6 p-4 sm:p-6 ${CARD}`} data-reject-panel>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle tone="caution">Vùng bản tin lỗi</CardTitle>
        <span className="text-sm font-semibold text-ink tabular-nums" data-reject-usage>
          {formatMb(info.usedBytes)} / {capMb} MB · {info.count.toLocaleString("vi-VN")} bản tin
        </span>
      </div>
      <p className="mt-2 max-w-[95ch] text-[13px] leading-5 text-ink-2">
        Bản tin không được lưu số liệu (sai CRC, sai hoặc thiếu MAC, sai định dạng, trùng, đồng hồ chưa khai báo…) nằm
        riêng ở đây, không chung với bản tin hợp lệ. Đầy giới hạn thì tự xoá dần bản cũ nhất.
        {info.oldestAt ? ` Bản cũ nhất: ${formatStamp(info.oldestAt)}.` : ""}
      </p>
      <div className="mt-4 h-3 overflow-hidden rounded-full bg-meter-track">
        <div
          className={`h-full rounded-full ${pct > 90 ? "bg-caution-bar" : "bg-brand"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      {groups.length ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {groups.map(([key, n]) => (
            <span key={key} className="rounded-full bg-subtle px-3 py-1 text-[13px] text-ink-2">
              {DISPOSITION_LABEL[key]?.replace(/^Bỏ qua: /, "") ?? key}: <b>{n.toLocaleString("vi-VN")}</b>
            </span>
          ))}
        </div>
      ) : null}

      <div className="mt-5 flex flex-wrap items-end gap-3">
        <label className="block">
          <span className={FIELD_LABEL}>Giới hạn dung lượng (MB)</span>
          <input
            type="number"
            min={100}
            max={CAP_MAX_MB}
            step={50}
            value={cap}
            onChange={(event) => {
              // Chỉ nhận số; vượt 5 GB thì chặn về mức tối đa và báo đỏ.
              const digits = event.target.value.replace(/\D/g, "").replace(/^0+(?=\d)/, "");
              const over = digits !== "" && Number(digits) > CAP_MAX_MB;
              setCapOver(over);
              setCap(over ? String(CAP_MAX_MB) : digits);
            }}
            onBlur={() => setCapOver(false)}
            aria-invalid={capOver || (cap !== "" && Number(cap) < CAP_MIN_MB)}
            className={`input max-w-40 ${capOver || (cap !== "" && Number(cap) < CAP_MIN_MB) ? "border-bad!" : ""}`}
          />
        </label>
        <button
          type="button"
          disabled={saving || cap === "" || Number(cap) === capMb || Number(cap) < CAP_MIN_MB}
          onClick={() => void run({ action: "reject-cap", mb: Number(cap) }, "Đã lưu giới hạn vùng bản tin lỗi")}
          className={BTN_PRIMARY}
        >
          Lưu giới hạn
        </button>
        <button
          type="button"
          disabled={saving || info.count === 0}
          onClick={() => setConfirmClear(true)}
          className={BTN_DANGER}
        >
          Xoá toàn bộ
        </button>
        {capOver ? (
          <span role="alert" className="pb-2.5 text-[13px] font-medium text-bad">
            Vượt mức tối đa: chỉ được nhập tối đa {CAP_MAX_MB} MB (5 GB), đã đưa về {CAP_MAX_MB}.
          </span>
        ) : cap !== "" && Number(cap) < CAP_MIN_MB ? (
          <span role="alert" className="pb-2.5 text-[13px] font-medium text-bad">
            Tối thiểu {CAP_MIN_MB} MB, chưa lưu được.
          </span>
        ) : (
          <span className="pb-2.5 text-[13px] text-ink-2">Từ {CAP_MIN_MB} đến {CAP_MAX_MB} MB (tối đa 5 GB).</span>
        )}
      </div>

      {info.latest.length ? (
        <>
        <div className="mt-5 overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className={TABLE_HEAD}>
              <tr>
                <th className="px-4 py-3">Thời gian</th>
                <th className="px-4 py-3">Gateway</th>
                <th className="px-4 py-3">Serial</th>
                <th className="px-4 py-3">Lý do</th>
                <th className="px-4 py-3">IP gửi</th>
                <th className="px-4 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {info.latest.map((row) => (
                <RejectRow key={row.id} row={row} open={openId === row.id} onToggle={() => setOpenId(openId === row.id ? null : row.id)} />
              ))}
            </tbody>
          </table>
        </div>
          <Pagination
            page={info.page}
            total={info.viewable}
            size={info.size}
            onPage={onPage}
            onSize={onSize}
            unit="bản tin lỗi"
            note={info.count > REJECT_VIEW_LIMIT ? `chỉ xem được ${REJECT_VIEW_LIMIT.toLocaleString("vi-VN")} bản mới nhất` : undefined}
            className="mt-4"
          />
        </>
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
      <tr className="transition-colors hover:bg-subtle/60">
        <td className="px-4 py-3 whitespace-nowrap text-ink-2 tabular-nums">{formatStamp(row.receivedAt) ?? row.receivedAt}</td>
        <td className="px-4 py-3 font-medium text-ink">{row.gatewayId ?? "—"}</td>
        <td className="px-4 py-3 text-ink-2">{row.meterId ?? "—"}</td>
        <td className="px-4 py-3 text-ink-2">
          <span className="mr-2 rounded-full bg-bad-soft px-2.5 py-1 text-xs font-medium text-bad">{row.disposition}</span>
          {row.reason}
        </td>
        <td className="px-4 py-3 text-muted">{row.sourceIp ?? "—"}</td>
        <td className="px-4 py-3 text-right whitespace-nowrap">
          <button type="button" onClick={onToggle} className="text-[13px] font-medium text-brand hover:underline">
            {open ? "Ẩn" : "Bản tin"}
          </button>
        </td>
      </tr>
      {open ? (
        <tr>
          <td colSpan={6} className="px-4 pb-3">
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg bg-subtle p-3 font-mono text-xs text-ink-2">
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

  const status: { text: string; tone: PillTone } =
    info.mode === "required"
      ? { text: "Đang bắt buộc MAC", tone: "ok" }
      : info.mode === "verify"
        ? { text: "Đang kiểm khi có MAC", tone: "info" }
        : { text: "Đang tắt", tone: "muted" };

  return (
    <section className={`mt-6 p-4 sm:p-6 ${CARD}`} data-mac-panel>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CardTitle>Xác thực bản tin (MAC)</CardTitle>
        <span data-mac-status={info.mode}>
          <StatusPill tone={status.tone}>{status.text}</StatusPill>
        </span>
      </div>
      <p className="mt-2 max-w-[95ch] text-[13px] leading-5 text-ink-2">
        Firmware mới gửi thêm trường MAC = HMAC-SHA256(khoá, toàn bộ JSON đã có CRC), lấy 32 ký tự hex đầu. Khoá dùng
        chung cho mọi gateway, phải giống khoá trong firmware. Bản tin không hợp lệ vẫn ghi vào nhật ký để tra lỗi nhưng
        không lưu số liệu.
      </p>
      {!canEdit ? (
        <p className="mt-3 text-sm text-ink-2">Bạn không có quyền xem hoặc đổi khoá MAC.</p>
      ) : (
        <div className="mt-5 grid gap-5 lg:grid-cols-2">
          <div>
            <label className="block">
              <span className={FIELD_LABEL}>Khoá mạng (NETWORK_SECRET_KEY)</span>
              <input
                type={showKey ? "text" : "password"}
                value={key}
                onChange={(event) => setKey(event.target.value)}
                placeholder="Nhập đúng khoá đã nạp trong firmware"
                autoComplete="off"
                className="input"
              />
            </label>
            <label className="mt-2.5 flex w-fit cursor-pointer items-center gap-2 text-[13px] text-ink-2">
              <input className="check-box" type="checkbox" checked={showKey} onChange={(event) => setShowKey(event.target.checked)} />
              Hiện khoá
            </label>
          </div>
          <div className="grid gap-2" role="radiogroup" aria-label="Chế độ kiểm MAC">
            {MAC_MODES.map((item) => (
              <label
                key={item.id}
                className={`flex cursor-pointer items-start gap-3 rounded-xl border px-4 py-3 text-[13px] leading-5 transition-colors ${
                  mode === item.id ? "border-brand bg-ok-soft/60" : "border-line hover:border-brand/40"
                }`}
              >
                <input
                  type="radio"
                  name="mac-mode"
                  value={item.id}
                  checked={mode === item.id}
                  onChange={() => setMode(item.id)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-brand"
                />
                <span>
                  <span className="block text-sm font-semibold text-ink">{item.label}</span>
                  <span className="text-ink-2">{item.hint}</span>
                </span>
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-4 lg:col-span-2">
            <button
              type="button"
              onClick={() => void save()}
              disabled={saving || !dirty}
              className={BTN_PRIMARY}
            >
              {saving ? "Đang lưu..." : "Lưu cấu hình MAC"}
            </button>
            {error ? <p className="text-[13px] font-medium text-bad">{error}</p> : null}
          </div>
        </div>
      )}
    </section>
  );
}

function Field({ label, value, className = "" }: { label: string; value: string | null | undefined; className?: string }) {
  return (
    <div className={`min-w-0 ${className}`}>
      <dt className="text-xs text-ink-2">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium break-words text-ink">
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
  className = "",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  return (
    <label className={`block min-w-0 ${className}`}>
      <span className={FIELD_LABEL}>{label}</span>
      <input
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        className="input"
      />
    </label>
  );
}

function InternetBadge({ internet }: { internet: string | null }) {
  const label = internet ? INTERNET_LABEL[internet] ?? internet : "Chưa rõ";
  return (
    <StatusPill dot={false} tone={internet === "W" ? "info" : internet === "S" ? "violet" : "muted"}>
      {label}
    </StatusPill>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="rounded-xl border border-dashed border-line px-3 py-8 text-center text-sm text-ink-2">{text}</p>;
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
