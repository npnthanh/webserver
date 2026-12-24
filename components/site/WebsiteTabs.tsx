"use client";

import { PAGE_CONTAINER, PageHeader } from "@/components/ui/PageHeader";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth/useAuth";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { canAccessPath } from "@/lib/permissions";

const TABS = [
  { href: "/cau-hinh/website", label: "Cấu hình chung" },
  { href: "/cau-hinh/website/thong-bao", label: "Cấu hình thông báo" },
  // Chỉ Admin (isAdminOnlyPath): xoá dữ liệu dự án theo khoảng ngày, cần Admin khác xác nhận.
  { href: "/cau-hinh/website/xoa-du-lieu", label: "Xoá dữ liệu" },
  // Chỉ Admin: dung lượng ổ đĩa, database, RAM, CPU và dự báo khi nào cần nâng cấp.
  { href: "/cau-hinh/website/tai-nguyen", label: "Tài nguyên máy chủ" },
];

/** Trang Quản trị người dùng: danh sách tài khoản + phân quyền vai trò (chỉ Admin). */
const USER_ADMIN_TABS = [
  { href: "/tai-khoan", label: "Tài khoản" },
  { href: "/tai-khoan/phan-quyen", label: "Phân quyền" },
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
  return (
    <PageTabs title="Cấu hình website" tabs={TABS} maxWidth="">
      {children}
    </PageTabs>
  );
}

/** Khung trang Quản trị người dùng (tab Tài khoản / Phân quyền). */
export function UserAdminTabs({ children }: { children: ReactNode }) {
  return (
    <PageTabs title="Quản trị người dùng" tabs={USER_ADMIN_TABS} maxWidth="">
      {children}
    </PageTabs>
  );
}

/** Khung trang có tiêu đề + các tab theo đường dẫn; hỏi lại khi rời tab còn thay đổi chưa lưu. */
function PageTabs({
  title,
  tabs: allTabs,
  maxWidth,
  children,
}: {
  title: string;
  tabs: { href: string; label: string }[];
  maxWidth: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { session } = useAuth();
  const [dirty, setDirty] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  const tabs = allTabs.filter((tab) => canAccessPath(session, tab.href));

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  return (
    <div className={PAGE_CONTAINER}>
      <PageHeader title={title} />
      <div className={maxWidth}>
      <nav
        aria-label={title}
        className="mb-6 flex gap-5 overflow-x-auto sm:gap-7 overflow-y-hidden border-b border-line [scrollbar-width:none]"
      >
        {tabs.length > 1 ? tabs.map((tab) => {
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
              className={`-mb-px shrink-0 border-b-[3px] py-2.5 text-sm whitespace-nowrap transition-colors sm:text-[15px] ${
                active ? "border-brand font-semibold text-brand" : "border-transparent font-medium text-ink-2 hover:text-ink"
              }`}
            >
              {tab.label}
            </a>
          );
        }) : null}
      </nav>
      <UnsavedContext.Provider value={setDirty}>{children}</UnsavedContext.Provider>
      </div>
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
