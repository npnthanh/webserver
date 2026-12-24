"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { LoginForm } from "@/components/auth/LoginForm";
import { useAuth } from "@/components/auth/useAuth";
import {
  canViewClientProject,
  clientProjectId,
  getAuthRedirect,
  isAuthPath,
  isClientPath,
} from "@/lib/auth";
import { canAccessPath } from "@/lib/permissions";

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { session, ready } = useAuth();
  const publicAuth = isAuthPath(pathname);
  const redirectTo = ready ? getAuthRedirect(session, pathname) : null;
  const projectId = clientProjectId(pathname);

  useEffect(() => {
    if (redirectTo) router.replace(redirectTo);
  }, [redirectTo, router]);

  if (!ready) {
    return <AuthSplash message="Đang kiểm tra phiên đăng nhập..." />;
  }

  if (redirectTo) {
    return <AuthSplash message="Đang chuyển hướng..." />;
  }

  if (isClientPath(pathname)) {
    if (canViewClientProject(session, projectId)) return children;
    return <LoginForm portal="customer" projectId={projectId} />;
  }

  if (publicAuth) return children;

  if (session?.portal === "admin") {
    if (!canAccessPath(session, pathname)) {
      return <Forbidden role={session.roleName || session.role} />;
    }
    return children;
  }

  return <LoginForm portal="admin" />;
}

function Forbidden({ role }: { role: string }) {
  return (
    <div className="flex h-dvh w-full items-center justify-center bg-canvas px-6">
      <div className="max-w-md rounded-card border border-line/70 bg-surface p-8 text-center shadow-card">
        <p className="text-sm font-medium text-caution">Phân quyền</p>
        <h1 className="mt-2 text-xl font-semibold text-ink">Không có quyền truy cập</h1>
        <p className="mt-2 text-sm text-muted">
          Vai trò <span className="font-semibold text-ink-2">{role}</span> không được phép mở trang này.
          Liên hệ Quản trị viên nếu cần cấp quyền.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex h-10 items-center justify-center rounded-control bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-hover"
        >
          Về danh sách dự án
        </Link>
      </div>
    </div>
  );
}

function AuthSplash({ message }: { message: string }) {
  return (
    <div className="flex h-dvh w-full items-center justify-center bg-canvas">
      <div className="text-center">
        <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-line-strong border-t-brand" />
        <p className="mt-4 text-xs font-medium text-muted">{message}</p>
      </div>
    </div>
  );
}
