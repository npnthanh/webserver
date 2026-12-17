"use client";

import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { toast } from "@/lib/toast";
import { GHG_TEMPLATE_MAX_BYTES, type GhgTemplateInfo } from "@/lib/ghg-report";

const API = "/api/ghg-report/template";

function formatSize(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} MB`;
  return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString("vi-VN")} KB`;
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" });
}

/** Đọc tệp thành base64 (bỏ tiền tố data:...;base64,). */
function readBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "");
      resolve(text.slice(text.indexOf(",") + 1));
    };
    reader.onerror = () => reject(new Error("Không đọc được tệp."));
    reader.readAsDataURL(file);
  });
}

async function errorText(response: Response, fallback: string) {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error || fallback;
  } catch {
    return fallback;
  }
}

/** Thư viện báo cáo: mẫu Word dùng để xuất báo cáo kiểm kê khí nhà kính ở trang Khí nhà kính của dự án. */
export function GhgWordTemplateCard() {
  const [info, setInfo] = useState<GhgTemplateInfo>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    fetch(API, { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(await errorText(response, "Không tải được mẫu Word."));
        return (await response.json()) as { template: GhgTemplateInfo };
      })
      .then((body) => active && setInfo(body.template))
      .catch((error) => active && toast.error(error instanceof Error ? error.message : "Không tải được mẫu Word."))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, []);

  async function upload(file: File) {
    if (!/\.docx$/i.test(file.name)) return toast.error("Chỉ nhận tệp Word .docx");
    if (file.size > GHG_TEMPLATE_MAX_BYTES) return toast.error("Tệp mẫu tối đa 10 MB");
    setBusy(true);
    try {
      const data = await readBase64(file);
      const response = await fetch(API, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fileName: file.name, data }),
      });
      if (!response.ok) throw new Error(await errorText(response, "Không lưu được mẫu Word."));
      const body = (await response.json()) as { template: GhgTemplateInfo };
      setInfo(body.template);
      toast.success("Đã tải mẫu Word lên");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Không lưu được mẫu Word.");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  async function remove() {
    setConfirmDelete(false);
    setBusy(true);
    try {
      const response = await fetch(API, { method: "DELETE" });
      if (!response.ok) throw new Error(await errorText(response, "Không xoá được mẫu Word."));
      setInfo(null);
      toast.success("Đã xoá mẫu Word");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Không xoá được mẫu Word.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-card border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-ink">Mẫu Word báo cáo kiểm kê khí nhà kính</h2>
          <p className="mt-0.5 text-xs leading-relaxed text-muted">
            {loading
              ? "Đang tải…"
              : info
                ? `${info.fileName} · ${formatSize(info.size)} · tải lên ${formatDate(info.uploadedAt)}${info.uploadedBy ? ` bởi ${info.uploadedBy}` : ""}`
                : "Chưa có mẫu. Ô chữ đỏ nền vàng trong mẫu được điền số liệu khi xuất báo cáo ở trang Khí nhà kính."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            ref={inputRef}
            type="file"
            accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void upload(file);
            }}
          />
          {info ? (
            <>
              <a
                href={`${API}?download=1`}
                className="inline-flex h-9 items-center rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-ink-2 hover:bg-canvas"
              >
                Tải mẫu về
              </a>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                disabled={busy}
                className="h-9 rounded-lg border border-rose-200 bg-surface px-3 text-sm font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-60 dark:border-rose-500/40 dark:hover:bg-rose-500/10"
              >
                Xoá mẫu
              </button>
            </>
          ) : null}
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy || loading}
            className="h-9 rounded-lg bg-brand px-3.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
          >
            {busy ? "Đang xử lý..." : info ? "Thay mẫu" : "Tải mẫu lên"}
          </button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title="Xoá mẫu Word"
        description="Xoá mẫu Word báo cáo kiểm kê khí nhà kính? Các dự án sẽ không xuất được báo cáo Word cho đến khi tải mẫu mới."
        confirmText="Xoá mẫu"
        onConfirm={() => void remove()}
        onCancel={() => setConfirmDelete(false)}
      />
    </section>
  );
}
