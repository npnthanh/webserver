"use client";

import { useSyncExternalStore } from "react";
import { THEME_KEY } from "@/lib/theme";

const EVENT = "ems-theme-changed";

const SYSTEM_DARK = "(prefers-color-scheme: dark)";

/** Lựa chọn giao diện của trình duyệt này; "system" = theo cài đặt sáng/tối của máy. */
export type ThemePreference = "light" | "dark" | "system";

function readPreference(): ThemePreference {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light" || saved === "system") return saved;
  } catch {}
  return isDark() ? "dark" : "light";
}

function applyTheme(preference: ThemePreference) {
  const dark = preference === "dark" || (preference === "system" && window.matchMedia(SYSTEM_DARK).matches);
  document.documentElement.classList.toggle("dark", dark);
}

function subscribe(onChange: () => void) {
  // Đổi ở tab khác: áp theo lựa chọn mới rồi báo cập nhật.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== THEME_KEY) return;
    applyTheme(event.newValue === "dark" || event.newValue === "system" ? event.newValue : "light");
    onChange();
  };
  // Máy đổi sáng/tối: chỉ đổi theo khi đang chọn "Hệ thống".
  const media = window.matchMedia(SYSTEM_DARK);
  const onSystem = () => {
    if (readPreference() !== "system") return;
    applyTheme("system");
    onChange();
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onStorage);
  media.addEventListener("change", onSystem);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onStorage);
    media.removeEventListener("change", onSystem);
  };
}

function isDark() {
  return document.documentElement.classList.contains("dark");
}

export function setThemePreference(preference: ThemePreference) {
  try {
    localStorage.setItem(THEME_KEY, preference);
  } catch {}
  applyTheme(preference);
  window.dispatchEvent(new Event(EVENT));
}

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribe, readPreference, () => "light");
}

/** variant "ghost": nút không viền đặt trên dải màu của khung chữ L (đầu trang quản trị). */
export function ThemeToggle({ className = "", variant = "default" }: { className?: string; variant?: "default" | "ghost" }) {
  const dark = useSyncExternalStore(subscribe, isDark, () => false);
  const label = dark ? "Chuyển sang giao diện sáng" : "Chuyển sang giao diện tối";
  return (
    <button
      type="button"
      onClick={() => setThemePreference(dark ? "light" : "dark")}
      aria-label={label}
      title={label}
      data-theme-toggle
      className={`flex shrink-0 items-center justify-center rounded-[10px] transition-colors ${
        variant === "ghost"
          ? "text-shell-ink hover:bg-shell-hover"
          : "border border-line bg-surface text-ink-2 hover:bg-subtle hover:text-ink"
      } ${className}`}
    >
      {dark ? (
        <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      ) : (
        <svg className="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11Z" />
        </svg>
      )}
    </button>
  );
}
