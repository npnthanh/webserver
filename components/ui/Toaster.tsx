"use client";

import { useEffect, useRef, useState } from "react";
import { TOAST_EVENT, type ToastItem } from "@/lib/toast";

const DURATION_MS: Record<ToastItem["kind"], number> = { success: 3500, info: 4000, error: 7000 };
const MAX_VISIBLE = 4;

type Shown = ToastItem & { count: number };

/** Ngăn xếp thông báo góc trên bên phải; thông báo giống nhau liên tiếp gộp thành một (×2, ×3…). */
export function Toaster() {
  const [items, setItems] = useState<Shown[]>([]);
  const timers = useRef(new Map<number, number>());

  useEffect(() => {
    const timerMap = timers.current;
    const dismiss = (id: number) => {
      window.clearTimeout(timerMap.get(id));
      timerMap.delete(id);
      setItems((current) => current.filter((item) => item.id !== id));
    };
    const schedule = (id: number, kind: ToastItem["kind"]) => {
      window.clearTimeout(timerMap.get(id));
      timerMap.set(id, window.setTimeout(() => dismiss(id), DURATION_MS[kind]));
    };
    const onToast = (event: Event) => {
      const detail = (event as CustomEvent<ToastItem>).detail;
      if (!detail) return;
      setItems((current) => {
        const same = current.find(
          (item) => item.kind === detail.kind && item.title === detail.title && item.message === detail.message,
        );
        if (same) {
          schedule(same.id, same.kind);
          return current.map((item) => (item.id === same.id ? { ...item, count: item.count + 1 } : item));
        }
        schedule(detail.id, detail.kind);
        const next = [...current, { ...detail, count: 1 }];
        for (const dropped of next.slice(0, Math.max(0, next.length - MAX_VISIBLE))) {
          window.clearTimeout(timerMap.get(dropped.id));
          timerMap.delete(dropped.id);
        }
        return next.slice(-MAX_VISIBLE);
      });
    };
    window.addEventListener(TOAST_EVENT, onToast);
    return () => {
      window.removeEventListener(TOAST_EVENT, onToast);
      for (const timer of timerMap.values()) window.clearTimeout(timer);
      timerMap.clear();
    };
  }, []);

  function close(id: number) {
    window.clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setItems((current) => current.filter((item) => item.id !== id));
  }

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed top-[72px] right-4 z-[10000] flex w-[min(360px,calc(100vw-32px))] flex-col gap-2"
    >
      {items.map((item) => (
        <div
          key={item.id}
          role={item.kind === "error" ? "alert" : "status"}
          className={`toast-in pointer-events-auto flex items-start gap-3 rounded-xl border bg-white px-4 py-3 shadow-lg ${
            item.kind === "success"
              ? "border-emerald-200"
              : item.kind === "error"
                ? "border-rose-200"
                : "border-slate-200"
          }`}
        >
          <span
            className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white ${
              item.kind === "success" ? "bg-emerald-500" : item.kind === "error" ? "bg-rose-500" : "bg-slate-500"
            }`}
            aria-hidden
          >
            {item.kind === "success" ? "✓" : item.kind === "error" ? "!" : "i"}
          </span>
          <div className="min-w-0 flex-1">
            <p
              className={`text-sm font-semibold ${
                item.kind === "success" ? "text-emerald-800" : item.kind === "error" ? "text-rose-700" : "text-slate-800"
              }`}
            >
              {item.title}
              {item.count > 1 ? <span className="ml-1 text-xs font-medium text-slate-400">×{item.count}</span> : null}
            </p>
            {item.message ? <p className="mt-0.5 text-xs leading-relaxed break-words text-slate-600">{item.message}</p> : null}
          </div>
          <button
            type="button"
            onClick={() => close(item.id)}
            aria-label="Đóng thông báo"
            className="-mt-0.5 -mr-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
