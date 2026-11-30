"use client";

import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth/useAuth";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { canAccessPath } from "@/lib/permissions";

const TABS = [
  { href: "/cau-hinh/website", label: "Cấu hình chung" },
  { href: "/cau-hinh/website/thong-bao", label: "Cấu hình thông báo" },
  { href: "/cau-hinh/website/phan-quyen", label: "Cấu hình phân quyền" },
];

const UnsavedContext = createContext<(dirty: boolean) => void>(() => undefined);

/** Báo cho khung tab biết tab đang mở còn thay đổi chưa lưu (chuyển tab / đóng trang sẽ hỏi lại). */
export function useUnsaved(dirty: boolean) {
  const report = useContext(UnsavedContext);
  useEffect(() => {
    report(dirty);
    return () => report(false);
  }, [dirty, report]);
}

/** Khung trang Cấu hình website: mỗi tab một đường dẫn, chỉ hiện tab mà vai trò được vào. */
export function WebsiteTabs({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { session } = useAuth();
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const tabs = TABS.filter((tab) => canAccessPath(session, tab.href));

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  return (
    <div className="mx-auto max-w-[1200px] p-4 font-sans sm:p-6 lg:p-8">
      <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">Cấu hình website</h1>
      <nav
        aria-label="Cấu hình website"
        className="mt-4 mb-6 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-slate-200 [scrollbar-width:none]"
      >
        {tabs.map((tab) => {
          const active = pathname === tab.href;
          return (
            <a
              key={tab.href}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              onClick={(event) => {
                if (event.ctrlKey || event.metaKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                if (active) return;
                if (dirty) setPending(tab.href);
                else router.push(tab.href);
              }}
              className={`-mb-px shrink-0 border-b-2 px-2 py-2.5 text-[13px] font-semibold whitespace-nowrap transition-colors sm:px-4 sm:text-sm ${
                active ? "border-emerald-600 text-emerald-700" : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              {tab.label}
            </a>
          );
        })}
      </nav>
      <UnsavedContext.Provider value={setDirty}>{children}</UnsavedContext.Provider>
      <ConfirmDialog
        open={pending !== null}
        title="Bỏ thay đổi chưa lưu?"
        description="Tab đang mở còn thay đổi chưa lưu. Chuyển tab sẽ mất các thay đổi này."
        confirmText="Bỏ thay đổi"
        onConfirm={() => {
          const href = pending;
          setPending(null);
          if (href) router.push(href);
        }}
        onCancel={() => setPending(null)}
      />
    </div>
  );
}
