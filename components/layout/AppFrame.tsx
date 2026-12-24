"use client";

import { usePathname } from "next/navigation";
import { AuthGuard } from "@/components/auth/AuthGuard";
import { Footer } from "@/components/layout/Footer";
import { Header } from "@/components/layout/Header";
import { Sidebar } from "@/components/layout/Sidebar";
import { SidebarProvider } from "@/components/layout/SidebarContext";
import { isAuthPath } from "@/lib/auth";

export function AppFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isClientView = pathname.startsWith("/du-an/");
  const isAuthView = isAuthPath(pathname);

  if (isAuthView) {
    return (
      <AuthGuard>
        <div className="flex h-dvh w-full flex-col overflow-hidden bg-canvas">{children}</div>
      </AuthGuard>
    );
  }

  if (isClientView) {
    return (
      <AuthGuard>
        <div className="flex h-full min-h-0 flex-1 flex-col bg-canvas">{children}</div>
      </AuthGuard>
    );
  }

  // Khung chữ L: đầu trang chạy hết chiều ngang, thanh bên nằm ngay dưới, cả hai chung một dải màu (.app-shell).
  // Vùng nội dung là tấm nền riêng, bo góc trên bên trái.
  return (
    <AuthGuard>
      <SidebarProvider>
        <div className="app-shell relative flex h-full w-full flex-col overflow-hidden">
          <Header />
          <div className="flex min-h-0 flex-1">
            <Sidebar />
            <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-canvas lg:rounded-tl-[28px]">
              <main className="flex-1 overflow-y-auto overflow-x-hidden [scrollbar-gutter:stable]">{children}</main>
              <Footer />
            </div>
          </div>
        </div>
      </SidebarProvider>
    </AuthGuard>
  );
}
