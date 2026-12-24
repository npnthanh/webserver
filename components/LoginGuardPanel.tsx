"use client";

import { useCallback, useEffect, useState } from "react";
import { dbFetch } from "@/lib/db-client";
import { Pagination, usePagination } from "@/components/ui/Pagination";

type Source = "xff-1" | "xff-2" | "xff-3" | "x-real-ip" | "peer";
type State = {
  settings: { ipLimit: boolean; source: Source };
  sources: Record<Source, string>;
  blocked: {
    kind: "pair" | "ip" | "account";
    accountKey: string | null;
    label: string | null;
    ip: string | null;
    fails: number;
    retryAfter: number;
    lastAt: number;
  }[];
};

/** IP dành riêng cho tài liệu (RFC 5737), không thuộc ai: dùng để thử giả mạo. */
const PROBE = "203.0.113.77";
const PROBE_HEADERS = { "X-Forwarded-For": PROBE, "X-Real-IP": PROBE, "X-Ems-Peer": PROBE, "X-Ems-Ip-Probe": PROBE };
const SOURCE_LABELS: Record<Source, string> = {
  "xff-1": "X-Forwarded-For, vị trí 1 từ phải",
  "xff-2": "X-Forwarded-For, vị trí 2 từ phải",
  "xff-3": "X-Forwarded-For, vị trí 3 từ phải",
  "x-real-ip": "X-Real-IP",
  peer: "Kết nối trực tiếp",
};

function waitLabel(seconds: number) {
  return seconds >= 60 ? `${Math.ceil(seconds / 60)} phút` : `${seconds} giây`;
}

/** Quản trị người dùng → Bảo vệ đăng nhập (chỉ Admin): ai đang bị chặn, gỡ chặn, bật giới hạn theo IP. */
const EMPTY_BLOCKED: State["blocked"] = [];

export function LoginGuardPanel() {
  const [state, setState] = useState<State | null>(null);
  /** Kết quả thử giả mạo: nguồn trả lại đúng IP giả là không tin được. */
  const [forged, setForged] = useState<Record<Source, string> | null>(null);
  const [source, setSource] = useState<Source | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(
    () =>
      dbFetch<State>("login-guard")
        .then(setState)
        .catch(() => undefined),
    [],
  );

  useEffect(() => {
    const first = window.setTimeout(() => void refresh(), 0);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 15_000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [refresh]);

  const blocked = state?.blocked ?? EMPTY_BLOCKED;
  const paging = usePagination(blocked, "login-blocked", 10);

  async function send(body: Record<string, unknown>, headers?: Record<string, string>) {
    setBusy(true);
    try {
      setState(await dbFetch<State>("login-guard", { method: "POST", body: JSON.stringify(body), headers }));
    } catch {
      // dbFetch đã báo lỗi ở góc phải.
    } finally {
      setBusy(false);
    }
  }

  async function probe() {
    setBusy(true);
    try {
      setForged((await dbFetch<State>("login-guard", { headers: PROBE_HEADERS })).sources);
    } catch {
      setForged(null);
    } finally {
      setBusy(false);
    }
  }

  if (!state) return null;
  const { settings, sources } = state;
  const available = (Object.keys(SOURCE_LABELS) as Source[]).filter((key) => sources[key] || (forged && forged[key]));
  const unsafe = (key: Source) => forged !== null && forged[key] === PROBE;
  const chosen = source ?? settings.source;

  return (
    <section className="mt-6 rounded-card border border-line/70 bg-surface p-4 sm:p-5 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[17px] leading-6 font-semibold text-ink">Bảo vệ đăng nhập</h2>
          <p className="mt-0.5 text-xs text-muted">
            Sai 5 lần phải chờ 1 phút, sai tiếp chờ 5 rồi 15 phút. Giới hạn theo IP:{" "}
            <b className={settings.ipLimit ? "text-brand" : "text-caution"}>{settings.ipLimit ? "đang bật" : "đang tắt"}</b>.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="h-9 rounded-control border border-line px-3 text-[13px] font-medium text-ink hover:bg-subtle bg-surface shadow-xs"
        >
          {open ? "Đóng thiết lập IP" : "Thiết lập giới hạn theo IP"}
        </button>
      </div>

      {open ? (
        <div className="mt-3 rounded-xl border border-line bg-subtle p-3 text-xs text-ink-2">
          <ol className="list-decimal space-y-1 pl-4">
            <li>Tìm &quot;what is my ip&quot; trên Google để biết IP thật của bạn.</li>
            <li>
              Bấm <b>Kiểm tra giả mạo</b>: web gửi kèm một IP giả để xem nguồn nào tin được.
            </li>
            <li>
              Chọn nguồn có nhãn <b>Tin được</b> và hiện <b>đúng IP thật của bạn</b>, rồi bật.
            </li>
          </ol>
          <div className="mt-3 space-y-1.5">
            {available.length === 0 ? <p className="text-caution">Server chưa nhận được địa chỉ IP nào.</p> : null}
            {available.map((key) => (
              <label key={key} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2">
                <input
                  type="radio"
                  name="ip-source"
                  checked={chosen === key}
                  onChange={() => setSource(key)}
                  className="accent-brand"
                />
                <span className="font-medium text-ink-2">{SOURCE_LABELS[key]}</span>
                <code className="rounded bg-subtle px-1.5 py-0.5">{sources[key] || "không có"}</code>
                {forged ? (
                  <span className={unsafe(key) ? "font-semibold text-bad" : "font-semibold text-brand"}>
                    {unsafe(key) ? "Giả mạo được" : "Tin được"}
                  </span>
                ) : null}
              </label>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void probe()}
              className="h-9 rounded-control border border-line bg-surface px-3 font-medium text-ink hover:bg-subtle disabled:opacity-50 shadow-xs transition-colors"
            >
              Kiểm tra giả mạo
            </button>
            <button
              type="button"
              disabled={busy || !forged || unsafe(chosen) || !sources[chosen]}
              onClick={() => void send({ action: "settings", ipLimit: true, source: chosen }, PROBE_HEADERS)}
              className="h-9 rounded-control bg-brand px-3 font-semibold text-white hover:bg-brand-hover disabled:opacity-40 shadow-xs transition-colors"
            >
              {settings.ipLimit ? "Cập nhật nguồn IP" : "Bật giới hạn theo IP"}
            </button>
            {settings.ipLimit ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void send({ action: "settings", ipLimit: false, source: chosen })}
                className="h-9 rounded-control border border-bad/30 bg-surface px-3 font-semibold text-bad hover:bg-bad-soft disabled:opacity-50"
              >
                Tắt
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {blocked.length === 0 ? (
        <p className="mt-3 text-xs text-muted">Không có ai đang bị chặn.</p>
      ) : (
        <div className="mt-3 overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[560px] text-left text-[13px]">
            <thead className="text-xs bg-table-head font-semibold tracking-wide text-table-head-ink uppercase">
              <tr>
                <th className="px-3 py-2">Bị chặn</th>
                <th className="px-3 py-2">IP gần nhất</th>
                <th className="px-3 py-2">Còn chờ</th>
                <th className="px-3 py-2 text-right">Thao tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {paging.rows.map((item, index) => (
                <tr key={`${item.kind}-${item.accountKey ?? item.ip}-${index}`}>
                  <td className="px-3 py-2 text-ink-2">
                    {item.kind === "ip" ? (
                      "Địa chỉ IP"
                    ) : (
                      <>
                        <b>{item.label || "—"}</b>{" "}
                        <span className="text-muted">
                          {item.accountKey?.startsWith("x:")
                            ? "(tài khoản không tồn tại)"
                            : item.kind === "account"
                              ? `(đang bị dò, ${item.fails} lần sai / giờ)`
                              : item.accountKey?.startsWith("c:")
                                ? "(khách hàng)"
                                : "(quản trị)"}
                        </span>
                      </>
                    )}
                  </td>
                  <td className="px-3 py-2 tabular-nums text-muted">{item.ip ?? "—"}</td>
                  <td className="px-3 py-2 text-ink-2">{item.retryAfter > 0 ? waitLabel(item.retryAfter) : "—"}</td>
                  <td className="px-3 py-2 text-right">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        void send(
                          item.kind === "ip"
                            ? { action: "unblock", ip: item.ip }
                            : { action: "unblock", accountKey: item.accountKey },
                        )
                      }
                      className="font-semibold text-brand hover:underline disabled:opacity-50"
                    >
                      Gỡ chặn
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination
            page={paging.page}
            total={paging.total}
            size={paging.size}
            onPage={paging.setPage}
            onSize={paging.setSize}
            unit="mục bị chặn"
            className="border-t border-line px-3 py-2.5"
          />
        </div>
      )}
    </section>
  );
}
