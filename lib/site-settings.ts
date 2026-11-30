/** Cấu hình chung của website (Cấu hình website → Cấu hình chung). Dùng chung hai phía. */

export type SiteSettings = {
  /** Tên website: menu, chân trang, trang đăng nhập. */
  name: string;
  tagline: string;
  /** Tiêu đề trên tab trình duyệt; trống = tên website. */
  title: string;
  description: string;
  /** Hiện tên website cạnh logo (tắt khi logo đã có sẵn chữ). */
  showName: boolean;
  loginTitle: string;
  loginHighlight: string;
  loginText: string;
  /** Dòng bản quyền; {nam} = năm hiện tại, {ten} = tên website. */
  copyright: string;
  privacyUrl: string;
  termsUrl: string;
  supportUrl: string;
  hotline: string;
  email: string;
  /** Chữ trong ngoặc vuông ở đầu tin cảnh báo: [EMS] CẢNH BÁO… */
  notifyPrefix: string;
};

export const SITE_ASSETS = ["logo", "logoDark", "favicon", "loginImage"] as const;
export type SiteAssetId = (typeof SITE_ASSETS)[number];
/** Dung lượng tối đa (byte) của từng ảnh. */
export const ASSET_LIMIT: Record<SiteAssetId, number> = {
  logo: 1024 * 1024,
  logoDark: 1024 * 1024,
  favicon: 512 * 1024,
  loginImage: 3 * 1024 * 1024,
};

/** assets: phiên bản ảnh đã tải lên, rỗng = dùng mặc định. */
export type SiteInfo = SiteSettings & { assets: Record<SiteAssetId, string> };

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  name: "DTS",
  tagline: "Nền tảng năng lượng & carbon",
  title: "",
  description: "Hệ thống giám sát và quản lý năng lượng công nghiệp",
  showName: true,
  loginTitle: "Quản lý năng lượng",
  loginHighlight: "và phát thải carbon",
  loginText: "Giám sát điện năng thời gian thực, chi phí và kiểm kê khí nhà kính cho doanh nghiệp.",
  copyright: "© {nam} {ten}. Bảo lưu mọi quyền.",
  privacyUrl: "",
  termsUrl: "",
  supportUrl: "",
  hotline: "",
  email: "",
  notifyPrefix: "EMS",
};
export const DEFAULT_SITE: SiteInfo = {
  ...DEFAULT_SITE_SETTINGS,
  assets: { logo: "", logoDark: "", favicon: "", loginImage: "" },
};

export const SITE_LIMITS: Record<Exclude<keyof SiteSettings, "showName">, number> = {
  name: 60,
  tagline: 100,
  title: 120,
  description: 300,
  loginTitle: 80,
  loginHighlight: 80,
  loginText: 300,
  copyright: 200,
  privacyUrl: 500,
  termsUrl: 500,
  supportUrl: 500,
  hotline: 40,
  email: 200,
  notifyPrefix: 30,
};
export const SITE_TEXT_KEYS = Object.keys(SITE_LIMITS) as (keyof typeof SITE_LIMITS)[];
/** Bỏ trống được; các ô còn lại bỏ trống thì lấy mặc định. */
const OPTIONAL = new Set<string>([
  "tagline", "title", "description", "loginTitle", "loginHighlight", "loginText", "privacyUrl", "termsUrl", "supportUrl", "hotline", "email", "notifyPrefix",
]);
export const URL_KEYS = ["privacyUrl", "termsUrl", "supportUrl"] as const;

/** Liên kết an toàn: http(s), mailto, tel, hoặc đường dẫn trong web. Không nhận javascript:, data:, //... */
export function isSafeUrl(url: string) {
  if (/^(mailto:|tel:)[^\s<>"]+$/i.test(url)) return true;
  if (/^\/(?![/\\])[^\s<>"\\]*$/.test(url)) return true;
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    return Boolean(new URL(url).hostname);
  } catch {
    return false;
  }
}

export function normalizeSiteSettings(raw: unknown): SiteSettings {
  const source = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const result = { ...DEFAULT_SITE_SETTINGS };
  for (const key of SITE_TEXT_KEYS) {
    const value = source[key];
    if (typeof value !== "string") continue;
    const text = value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, SITE_LIMITS[key]);
    if (text || OPTIONAL.has(key)) result[key] = text;
  }
  for (const key of URL_KEYS) if (result[key] && !isSafeUrl(result[key])) result[key] = "";
  // Dấu ngoặc vuông do hệ thống thêm.
  result.notifyPrefix = result.notifyPrefix.replace(/[[\]]/g, "").trim();
  if (typeof source.showName === "boolean") result.showName = source.showName;
  return result;
}

export function assetUrl(site: SiteInfo, id: SiteAssetId) {
  return site.assets[id] ? `/api/site/${id}?v=${site.assets[id]}` : "";
}

export function copyrightText(site: Pick<SiteSettings, "copyright" | "name">, year: number) {
  return site.copyright.replaceAll("{nam}", String(year)).replaceAll("{ten}", site.name);
}

export const DEFAULT_FAVICON = "/images/favicon-default.ico";
