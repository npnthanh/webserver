"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { BoltIcon, SidebarBrand } from "@/components/site/SiteProvider";
import { useUnsaved } from "@/components/site/WebsiteTabs";
import { dbFetch } from "@/lib/db-client";
import {
  ASSET_LIMIT,
  DEFAULT_FAVICON,
  DEFAULT_SITE_SETTINGS,
  SITE_LIMITS,
  URL_KEYS,
  assetUrl,
  copyrightText,
  isSafeUrl,
  type SiteAssetId,
  type SiteInfo,
  type SiteSettings,
} from "@/lib/site-settings";
import { vietnamNow } from "@/lib/vietnam-time";

/** Ảnh vừa chọn (data URL), null = xoá về mặc định, không có = giữ nguyên. */
type Changes = Partial<Record<SiteAssetId, string | null>>;

const ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/svg+xml,image/x-icon,image/vnd.microsoft.icon,.ico,.svg";
/** Cạnh dài tối đa (px): ảnh lớn hơn tự thu nhỏ trước khi gửi. */
const MAX_SIDE: Record<SiteAssetId, number> = { logo: 800, favicon: 256, loginImage: 1920 };

function settingsOf(site: SiteInfo): SiteSettings {
  const { assets, ...settings } = site;
  void assets;
  return settings;
}

const readFile = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Không đọc được tệp."));
    reader.readAsDataURL(file);
  });

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Tệp không phải ảnh hợp lệ."));
    image.src = src;
  });

/** Đọc tệp ảnh, thu nhỏ nếu quá lớn (giữ nguyên SVG, ICO, GIF). */
async function prepareImage(id: SiteAssetId, file: File): Promise<string> {
  if (file.size > 20 * 1024 * 1024) throw new Error("Tệp quá lớn (tối đa 20 MB).");
  const source = await readFile(file);
  const image = await loadImage(source);
  const keep = /svg|icon|gif/.test(file.type) || /\.(svg|ico)$/i.test(file.name);
  const side = Math.max(image.naturalWidth, image.naturalHeight);
  if (!keep && (side > MAX_SIDE[id] || file.size > ASSET_LIMIT[id])) {
    const scale = Math.min(1, MAX_SIDE[id] / side);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) =>
      id === "loginImage" ? canvas.toBlob(resolve, "image/jpeg", 0.85) : canvas.toBlob(resolve, "image/png"),
    );
    if (!blob) throw new Error("Không xử lý được ảnh.");
    if (blob.size > ASSET_LIMIT[id]) throw new Error(`Ảnh vượt quá ${Math.round(ASSET_LIMIT[id] / 1024)} KB.`);
    return readFile(blob);
  }
  if (file.size > ASSET_LIMIT[id]) throw new Error(`Ảnh vượt quá ${Math.round(ASSET_LIMIT[id] / 1024)} KB.`);
  return source;
}

/** Cấu hình website → Cấu hình chung (chỉ Admin). */
export function GeneralConfig() {
  const router = useRouter();
  const [saved, setSaved] = useState<SiteInfo | null>(null);
  const [draft, setDraft] = useState<SiteSettings | null>(null);
  const [changes, setChanges] = useState<Changes>({});
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");

  useEffect(() => {
    let active = true;
    dbFetch<SiteInfo>("site-settings")
      .then((site) => {
        if (!active) return;
        setSaved(site);
        setDraft(settingsOf(site));
      })
      .catch((error) => {
        if (active) setLoadError(error instanceof Error ? error.message : "Không tải được cấu hình.");
      });
    return () => {
      active = false;
    };
  }, []);

  const dirty =
    Boolean(saved && draft) &&
    (JSON.stringify(draft) !== JSON.stringify(saved && settingsOf(saved)) || Object.keys(changes).length > 0);
  useUnsaved(dirty);

  if (!saved || !draft) {
    return loadError ? (
      <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{loadError}</p>
    ) : (
      <p className="py-10 text-sm text-muted">Đang tải cấu hình chung...</p>
    );
  }

  const set = (patch: Partial<SiteSettings>) => setDraft({ ...draft, ...patch });
  /** Ảnh đang hiện: ảnh vừa chọn, hoặc ảnh đã lưu. */
  const src = (id: SiteAssetId) => (changes[id] === undefined ? assetUrl(saved, id) : (changes[id] ?? ""));
  const change = (id: SiteAssetId, value: string | null) =>
    setChanges((current) => {
      const next = { ...current, [id]: value };
      // Xoá ảnh vừa chọn khi chưa từng có ảnh đã lưu = không đổi gì.
      if (value === null && !saved.assets[id]) delete next[id];
      return next;
    });
  const problems = [
    ...(draft.name.trim() ? [] : ["Chưa nhập tên website."]),
    ...(URL_KEYS.some((key) => draft[key].trim() && !isSafeUrl(draft[key].trim()))
      ? ["Liên kết chân trang phải bắt đầu bằng https://, http://, mailto:, tel: hoặc /."]
      : []),
  ];

  async function save() {
    if (!draft || problems.length) return;
    setSaving(true);
    try {
      const next = await dbFetch<SiteInfo>("site-settings", {
        method: "POST",
        body: JSON.stringify({ settings: draft, assets: changes }),
      });
      setSaved(next);
      setDraft(settingsOf(next));
      setChanges({});
      // Lấy lại tên, logo, tiêu đề, favicon từ server cho cả khung trang.
      router.refresh();
    } catch {
      // Lỗi đã hiện ở góc phải.
    } finally {
      setSaving(false);
    }
  }

  const text = (key: Exclude<keyof SiteSettings, "showName">, label: string, placeholder = "", hint = "") => (
    <TextField
      label={label}
      hint={hint}
      value={draft[key]}
      placeholder={placeholder}
      maxLength={SITE_LIMITS[key]}
      onChange={(value) => set({ [key]: value })}
    />
  );
  const preview: SiteInfo = { ...saved, ...draft, name: draft.name || DEFAULT_SITE_SETTINGS.name };
  const favicon = src("favicon") || DEFAULT_FAVICON;
  const year = vietnamNow().year;

  return (
    <div className="space-y-5">
      <div className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3 shadow-xs">
        <p className="text-sm text-ink-2">
          {problems.length ? (
            <span className="font-medium text-rose-600">{problems[0]}</span>
          ) : dirty ? (
            <span className="font-medium text-amber-700">Có thay đổi chưa lưu.</span>
          ) : (
            "Đã lưu."
          )}
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={!dirty || saving}
            onClick={() => {
              setDraft(settingsOf(saved));
              setChanges({});
            }}
            className="h-9 rounded-lg border border-line px-3 text-sm font-medium text-ink-2 hover:bg-canvas disabled:opacity-40"
          >
            Hoàn tác
          </button>
          <button
            type="button"
            disabled={!dirty || saving || problems.length > 0}
            onClick={() => void save()}
            className="h-9 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-50"
          >
            {saving ? "Đang lưu..." : "Lưu cấu hình"}
          </button>
        </div>
      </div>

      <Section title="Thông tin website">
        <div className="grid gap-4 sm:grid-cols-2">
          {text("name", "Tên website *", "VD: DTS", "Hiện ở menu, trang đăng nhập và chân trang.")}
          {text("tagline", "Khẩu hiệu", "VD: Nền tảng năng lượng & carbon", "Dòng chữ nhỏ dưới tên website.")}
          {text("title", "Tiêu đề trên tab trình duyệt", "Trống = lấy tên website")}
          {text("description", "Mô tả website", "", "Hiện khi chia sẻ liên kết hoặc tìm trên Google.")}
        </div>
      </Section>

      <Section title="Logo và favicon">
        <div className="grid gap-4 sm:grid-cols-2">
          <ImageField id="logo" label="Logo" hint="PNG / SVG nền trong suốt. Tối đa 1 MB." src={src("logo")} onChange={change}>
            <BoltIcon className="h-8 w-8 text-brand" />
          </ImageField>
          <ImageField id="favicon" label="Favicon" hint="Ảnh vuông PNG / ICO / SVG. Tối đa 512 KB." src={src("favicon")} onChange={change}>
            <img src={DEFAULT_FAVICON} alt="" className="h-8 w-8" />
          </ImageField>
        </div>
        <label className="mt-4 flex cursor-pointer items-start gap-2.5">
          <input
            type="checkbox"
            checked={draft.showName}
            onChange={(event) => set({ showName: event.target.checked })}
            className="mt-0.5 h-4 w-4 accent-emerald-600"
          />
          <span>
            <span className="block text-sm font-medium text-ink">Hiện tên website cạnh logo</span>
            <span className="block text-xs text-muted">Bỏ tích nếu logo đã có sẵn chữ: logo hiện to, không kèm tên.</span>
          </span>
        </label>

        <p className="mt-5 mb-2 text-xs font-semibold text-muted">Xem trước</p>
        <div className="grid gap-3 sm:grid-cols-3" data-preview>
          <PreviewBox label="Menu quản trị">
            <SidebarBrand site={preview} logoSrc={src("logo")} subtitle={preview.tagline} />
          </PreviewBox>
          <PreviewBox label="Trang đăng nhập">
            <LoginPreview site={preview} logoSrc={src("logo")} />
          </PreviewBox>
          <PreviewBox label="Tab trình duyệt">
            <div className="flex min-w-0 items-center gap-2 rounded-t-lg bg-subtle px-3 py-2">
              <img src={favicon} alt="" className="h-4 w-4 shrink-0 object-contain" />
              <span className="truncate text-xs text-ink-2">{preview.title || preview.name}</span>
            </div>
          </PreviewBox>
        </div>
      </Section>

      <Section title="Trang đăng nhập">
        <div className="grid gap-4 sm:grid-cols-2">
          {text("loginTitle", "Nhãn khẩu hiệu – phần 1")}
          {text("loginHighlight", "Nhãn khẩu hiệu – phần 2", "", "Hai phần ghép thành nhãn xanh dưới logo.")}
          <div className="sm:col-span-2">{text("loginText", "Mô tả (dòng nhỏ dưới nhãn)")}</div>
          <div className="sm:col-span-2">
            <ImageField
              id="loginImage"
              label="Ảnh nền"
              hint="Ảnh ngang, tự thu nhỏ về 1920 px. Trống = ảnh mặc định."
              src={src("loginImage")}
              tall
              onChange={change}
            >
              <img src="/images/login-hero.jpg" alt="" className="h-full w-full rounded-lg object-cover" />
            </ImageField>
          </div>
        </div>
      </Section>

      <Section title="Chân trang và liên hệ">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            {text("copyright", "Dòng bản quyền", "", `{nam} = năm hiện tại, {ten} = tên website. Hiện: ${copyrightText(preview, year)}`)}
          </div>
          {text("hotline", "Hotline hỗ trợ", "VD: 1900 1234", "Hiện ở trang đăng nhập và chân trang. Trống = ẩn.")}
          {text("email", "Email hỗ trợ", "VD: hotro@congty.vn", "Trống = ẩn.")}
          {text("privacyUrl", "Liên kết Chính sách bảo mật", "https://...", "Trống = ẩn khỏi chân trang.")}
          {text("termsUrl", "Liên kết Điều khoản sử dụng", "https://...", "Trống = ẩn khỏi chân trang.")}
          {text("supportUrl", "Liên kết Hỗ trợ kỹ thuật", "https://... hoặc mailto:...", "Trống = ẩn khỏi chân trang.")}
        </div>
      </Section>

      <Section title="Tin cảnh báo gửi đi">
        <div className="grid gap-4 sm:grid-cols-2">
          {text(
            "notifyPrefix",
            "Chữ đầu tin nhắn",
            "VD: EMS",
            `Email / Telegram / Zalo / SMS bắt đầu bằng: ${draft.notifyPrefix ? `[${draft.notifyPrefix.replace(/[[\]]/g, "")}] ` : ""}CẢNH BÁO: … Nếu SMS đã đăng ký mẫu với nhà mạng thì giữ nguyên chữ đã đăng ký.`,
          )}
        </div>
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-surface p-4 shadow-sm sm:p-5">
      <h2 className="mb-4 text-[15px] font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function TextField({
  label,
  hint,
  value,
  placeholder,
  maxLength,
  onChange,
}: {
  label: string;
  hint: string;
  value: string;
  placeholder: string;
  maxLength: number;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-1.5 block text-xs font-semibold text-ink-2">{label}</span>
      <input
        className="input"
        value={value}
        placeholder={placeholder}
        maxLength={maxLength}
        aria-label={label}
        onChange={(event) => onChange(event.target.value)}
      />
      {hint ? <span className="mt-1 block text-xs leading-relaxed text-muted">{hint}</span> : null}
    </label>
  );
}

function ImageField({
  id,
  label,
  hint,
  src,
  tall = false,
  onChange,
  children,
}: {
  id: SiteAssetId;
  label: string;
  hint: string;
  src: string;
  tall?: boolean;
  onChange: (id: SiteAssetId, value: string | null) => void;
  /** Hình hiện khi chưa tải ảnh (mặc định của hệ thống). */
  children: ReactNode;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function pick(file: File | undefined) {
    if (!file) return;
    setError("");
    setBusy(true);
    try {
      onChange(id, await prepareImage(id, file));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Không đọc được ảnh.");
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  return (
    <div
      className="min-w-0"
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        void pick(event.dataTransfer.files[0]);
      }}
    >
      <span className="mb-1.5 block text-xs font-semibold text-ink-2">{label}</span>
      <div
        data-asset={id}
        className={`flex items-center justify-center overflow-hidden rounded-xl border border-dashed border-line-strong p-2 ${
          tall ? "h-44" : "h-24"
        } bg-canvas`}
      >
        {src ? <img src={src} alt={label} className={`max-h-full max-w-full object-contain ${tall ? "rounded-lg" : ""}`} /> : children}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={ACCEPT}
          className="sr-only"
          onChange={(event) => void pick(event.target.files?.[0])}
        />
        <label
          htmlFor={inputId}
          className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-line bg-surface px-3 text-xs font-semibold text-ink-2 hover:bg-canvas"
        >
          {busy ? "Đang đọc..." : src ? "Đổi ảnh" : "Tải ảnh lên"}
        </label>
        {src ? (
          <button type="button" onClick={() => onChange(id, null)} className="h-8 px-1 text-xs font-semibold text-rose-600 hover:underline">
            Về mặc định
          </button>
        ) : null}
      </div>
      {error ? <p className="mt-1 text-xs font-medium text-rose-600">{error}</p> : <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}

/** Đầu thẻ đăng nhập (components/auth/LoginForm.tsx) thu nhỏ: logo, tên, khẩu hiệu. */
function LoginPreview({ site, logoSrc }: { site: SiteInfo; logoSrc: string }) {
  const wide = Boolean(logoSrc) && !site.showName;
  const slogan = [site.loginTitle, site.loginHighlight].filter(Boolean).join(" ");
  return (
    <div className="flex min-w-0 flex-col items-center gap-1 text-center">
      <div className="flex min-w-0 items-center gap-2">
        {logoSrc ? (
          <img src={logoSrc} alt={site.name} className={wide ? "h-8 max-w-[160px] object-contain" : "h-7 w-7 rounded-md object-contain"} />
        ) : (
          <span className="flex h-7 w-7 items-center justify-center rounded-md bg-brand text-white">
            <BoltIcon className="h-4 w-4" />
          </span>
        )}
        {wide ? null : <span className="truncate text-sm font-bold text-ink">{site.name}</span>}
      </div>
      {slogan ? <span className="max-w-full truncate rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-medium text-brand">{slogan}</span> : null}
    </div>
  );
}

function PreviewBox({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="flex h-20 items-center overflow-hidden rounded-xl border border-line bg-surface px-4">
        <div className="w-full min-w-0">{children}</div>
      </div>
      <p className="mt-1 text-xs text-muted">{label}</p>
    </div>
  );
}
