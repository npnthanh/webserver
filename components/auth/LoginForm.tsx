"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import {
  homePathFor,
  isAuthPath,
  isClientPath,
  login,
  type AuthPortal,
} from "@/lib/auth";
import { LoginArt } from "@/components/site/LoginArt";
import { BoltIcon, useSite } from "@/components/site/SiteProvider";
import { loadPublicProject } from "@/lib/projects";
import { assetUrl, copyrightText } from "@/lib/site-settings";
import { vietnamNow } from "@/lib/vietnam-time";

export function LoginForm({
  projectId,
}: {
  portal?: AuthPortal;
  projectId?: string;
}) {
  const pathname = usePathname();
  const site = useSite();
  const background = assetUrl(site, "loginImage");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  /** Sai quá nhiều lần: số giây còn phải chờ của đúng tài khoản vừa nhập (đổi tài khoản khác thì không chặn nút). */
  const [wait, setWait] = useState<{ identifier: string; seconds: number } | null>(null);
  const waiting = wait && wait.seconds > 0 && wait.identifier === identifier.trim().toLowerCase() ? wait.seconds : 0;
  const counting = Boolean(wait && wait.seconds > 0);

  useEffect(() => {
    if (!counting) return;
    const timer = window.setInterval(
      () => setWait((current) => (current && current.seconds > 1 ? { ...current, seconds: current.seconds - 1 } : null)),
      1000,
    );
    return () => window.clearInterval(timer);
  }, [counting]);
  const [project, setProject] = useState<{ id: string; name: string } | null>(null);

  useEffect(() => {
    let active = true;
    if (projectId) {
      void loadPublicProject(projectId).then((item) => {
        if (active) setProject(item);
      });
    }
    return () => {
      active = false;
    };
  }, [projectId]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError("");

    await new Promise((resolve) => window.setTimeout(resolve, 250));
    const result = await login(identifier, password, projectId, rememberMe);

    if (!result.ok) {
      if (result.retryAfter) setWait({ identifier: identifier.trim().toLowerCase(), seconds: result.retryAfter });
      setError(result.retryAfter ? "" : result.message);
      setSubmitting(false);
      return;
    }

    // Tải lại cả trang: dữ liệu trang đã dựng khi chưa đăng nhập chỉ là phần vỏ, dùng tiếp sẽ hiện thiếu (và form sửa
    // có thể lưu đè dữ liệu trống).
    if (isAuthPath(pathname) || isClientPath(pathname)) window.location.assign(homePathFor(result.session));
    else window.location.reload();
  }

  const logo = assetUrl(site, "logo");
  const wideLogo = Boolean(logo) && !site.showName;
  const slogan = [site.loginTitle, site.loginHighlight].filter(Boolean).join(" ");
  const fieldWrap =
    "mt-1.5 flex h-12 items-center gap-2.5 rounded-xl border border-line-strong bg-surface px-3.5 transition-shadow focus-within:border-brand focus-within:ring-3 focus-within:ring-brand/15";
  const fieldInput = "h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none";

  return (
    // h-dvh: đúng chiều cao vùng nhìn thấy trên điện thoại (100vh tính cả thanh địa chỉ nên sinh cuộn thừa).
    // Khung ngoài chỉ cuộn khi nội dung thật sự cao hơn màn hình (VD điện thoại xoay ngang).
    <div className="app-shell h-dvh w-full overflow-x-hidden overflow-y-auto font-sans text-ink selection:bg-brand selection:text-white">
      <div className="flex min-h-full flex-col items-center justify-center gap-4 p-3 sm:gap-6 sm:p-8">
        <div className="flex w-full max-w-[480px] flex-col overflow-hidden rounded-[24px] bg-surface p-2.5 shadow-[0_24px_60px_-20px_rgb(14_59_45/0.28)] sm:rounded-[28px] sm:p-3 lg:min-h-[min(640px,calc(100dvh-140px))] lg:max-w-[1120px] lg:flex-row">
          {/* Hình + khẩu hiệu: máy tính nằm bên phải, điện thoại là dải ngang phía trên. */}
          <div className="relative isolate flex min-h-[clamp(148px,25dvh,210px)] items-end overflow-hidden rounded-2xl bg-brand-deep sm:min-h-[clamp(200px,32dvh,380px)] sm:rounded-[20px] lg:min-h-0 lg:order-2 lg:w-[54%]">
            {background ? (
              <div className="absolute inset-0 -z-10" aria-hidden>
                <img src={background} alt="" className="absolute inset-0 h-full w-full object-cover object-center" />
                {/* Phủ xanh thương hiệu ở nửa dưới để chữ trắng đọc rõ trên mọi ảnh. */}
                <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(9,84,60,0)_35%,rgba(6,56,40,0.88)_100%)]" />
              </div>
            ) : (
              <LoginArt className="absolute inset-0 -z-10" />
            )}
            {slogan || site.loginText ? (
              <div className="p-5 text-white [text-shadow:0_1px_14px_rgb(5_63_47/0.6)] sm:p-7 lg:p-9">
                {slogan ? (
                  <p className="text-xl leading-7 font-semibold tracking-[-0.015em] text-balance sm:text-[26px] sm:leading-9 lg:text-[32px] lg:leading-[1.25]">
                    {slogan}
                  </p>
                ) : null}
                {site.loginText ? (
                  <p className="mt-3 hidden max-w-[440px] text-[15px] leading-relaxed text-white/90 lg:block">{site.loginText}</p>
                ) : null}
              </div>
            ) : null}
          </div>

          <main className="flex flex-1 flex-col justify-center px-3.5 pt-6 pb-5 sm:px-8 sm:py-8 lg:px-12">
            {/* Logo + tên */}
            <div className="flex items-center gap-3">
              {logo ? (
                <img
                  src={logo}
                  alt={site.name}
                  className={wideLogo ? "h-12 max-w-[240px] object-contain" : "h-12 w-12 rounded-xl object-contain"}
                />
              ) : (
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-brand text-white">
                  <BoltIcon className="h-6 w-6" />
                </div>
              )}
              {wideLogo ? null : <p className="min-w-0 text-2xl font-semibold tracking-[-0.015em] text-ink">{site.name}</p>}
            </div>

            <div className="mt-6 lg:mt-9">
              {/* Đăng nhập vào trang của một dự án */}
              {project && (
                <div className="mb-5 flex items-center justify-between gap-2 rounded-xl bg-brand-soft px-3.5 py-2.5 text-[13px] text-brand">
                  <div className="flex min-w-0 items-center gap-2">
                    <BuildingIcon className="h-4 w-4 shrink-0" />
                    <span className="truncate font-medium">{project.name}</span>
                  </div>
                  <span className="shrink-0 font-mono text-xs">{project.id}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-5" aria-label="Đăng nhập hệ thống">
                <label className="block text-sm font-medium text-ink">
                  Tài khoản hoặc email
                  <span className={fieldWrap}>
                    <UserIcon className="h-5 w-5 shrink-0 text-muted" />
                    <input
                      type="text"
                      value={identifier}
                      onChange={(e) => {
                        setIdentifier(e.target.value);
                        setError("");
                      }}
                      className={fieldInput}
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      required
                    />
                  </span>
                </label>

                <div>
                  <label htmlFor="login-password" className="block text-sm font-medium text-ink">
                    Mật khẩu
                  </label>
                  <span className={fieldWrap}>
                    <LockIcon className="h-5 w-5 shrink-0 text-muted" />
                    <input
                      id="login-password"
                      type={showPassword ? "text" : "password"}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        setError("");
                      }}
                      className={fieldInput}
                      autoComplete="current-password"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                      className="-mr-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-subtle hover:text-ink"
                    >
                      {showPassword ? <EyeOffIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />}
                    </button>
                  </span>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="flex cursor-pointer items-center gap-2 select-none">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="check-box"
                    />
                    <span className="text-sm text-ink-2">Ghi nhớ đăng nhập</span>
                  </label>
                  <a
                    href="#support"
                    onClick={(e) => {
                      e.preventDefault();
                      alert(
                        `Vui lòng liên hệ quản trị viên IT${site.hotline ? ` hoặc Hotline hỗ trợ ${site.hotline}` : ""} để đặt lại mật khẩu.`,
                      );
                    }}
                    className="text-sm font-medium text-brand transition-colors hover:text-brand-hover"
                  >
                    Quên mật khẩu?
                  </a>
                </div>

                {waiting > 0 ? (
                  <div role="alert" className="flex items-center gap-2.5 rounded-xl bg-warning-soft p-3 text-[13px] text-warning">
                    <AlertCircleIcon className="h-4 w-4 shrink-0" />
                    <span>
                      Đăng nhập sai quá nhiều lần. Thử lại sau{" "}
                      <b className="tabular-nums">
                        {Math.floor(waiting / 60)}:{String(waiting % 60).padStart(2, "0")}
                      </b>
                    </span>
                  </div>
                ) : null}

                {error && (
                  <div role="alert" className="flex items-center gap-2.5 rounded-xl bg-danger-soft p-3 text-[13px] text-danger">
                    <AlertCircleIcon className="h-4 w-4 shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || waiting > 0}
                  className="flex h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-brand px-6 text-base font-semibold text-white shadow-[0_6px_16px_rgba(11,122,85,.25)] transition-colors hover:bg-brand-hover focus-visible:ring-3 focus-visible:ring-brand/40 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting ? (
                    <>
                      <SpinnerIcon className="h-5 w-5 animate-spin text-white" />
                      Đang xác thực bảo mật...
                    </>
                  ) : (
                    "Đăng nhập hệ thống"
                  )}
                </button>
              </form>
            </div>
          </main>
        </div>

        {/* Hỗ trợ + bản quyền */}
        <footer className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-center text-[13px] text-shell-muted">
          {site.hotline ? (
            <a href={`tel:${site.hotline.replace(/[^\d+]/g, "")}`} className="flex items-center gap-1.5 font-medium text-shell-ink hover:underline">
              <PhoneIcon className="h-4 w-4" />
              Hỗ trợ {site.hotline}
            </a>
          ) : null}
          {site.email ? (
            <a href={`mailto:${site.email}`} className="font-medium text-shell-ink hover:underline">
              {site.email}
            </a>
          ) : null}
          <span>{copyrightText(site, vietnamNow().year)}</span>
        </footer>
      </div>
    </div>
  );
}

function PhoneIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden>
      <path d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.25 11.4 11.4 0 0 0 3.6.57 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.25.2 2.45.57 3.57a1 1 0 0 1-.25 1Z" />
    </svg>
  );
}

// ---------------- SVG Icons ----------------

function UserIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" />
      <circle cx="12" cy="7" r="4" />
    </svg>
  );
}

function LockIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

function EyeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

function EyeOffIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" y1="2" x2="22" y2="22" />
    </svg>
  );
}

function AlertCircleIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

function SpinnerIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none">
      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
    </svg>
  );
}

function BuildingIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <rect width="16" height="20" x="4" y="2" rx="2" />
      <path d="M9 22v-4h6v4" />
      <path d="M8 6h.01M16 6h.01M8 10h.01M16 10h.01M8 14h.01M16 14h.01" strokeWidth="2.5" />
    </svg>
  );
}
