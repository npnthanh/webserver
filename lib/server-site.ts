import "server-only";
import { createHash } from "node:crypto";
import type { RowDataPacket } from "mysql2";
import { emsDb, jsonField, queryRows } from "@/lib/server-db";
import {
  ASSET_LIMIT,
  DEFAULT_SITE,
  SITE_ASSETS,
  SITE_LIMITS,
  URL_KEYS,
  isSafeUrl,
  normalizeSiteSettings,
  type SiteAssetId,
  type SiteInfo,
} from "@/lib/site-settings";

/** Cấu hình chung + ảnh thương hiệu lưu trong database: deploy bản mới không mất. */

type Row = Record<string, unknown>;
export class SiteError extends Error {}

const CACHE_MS = 10_000;
/** Database chậm / lỗi không được làm mọi trang phải chờ: quá hạn thì dùng bản gần nhất. */
const WAIT_MS = 1_500;

let schemaReady: Promise<void> | null = null;
function ensureSchema() {
  schemaReady ??= (async () => {
    await emsDb.query(
      `CREATE TABLE IF NOT EXISTS site_settings (
         id INT NOT NULL,
         payload LONGTEXT NOT NULL,
         PRIMARY KEY (id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );
    await emsDb.query(
      `CREATE TABLE IF NOT EXISTS site_assets (
         name VARCHAR(30) NOT NULL,
         mime VARCHAR(60) NOT NULL,
         version CHAR(16) NOT NULL,
         data MEDIUMBLOB NOT NULL,
         PRIMARY KEY (name)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );
    // Bỏ "Logo nền tối" (trang đăng nhập nay là thẻ nền trắng, dùng Logo thường): xoá ảnh cũ nếu còn.
    await emsDb.query("DELETE FROM site_assets WHERE name = 'logoDark'");
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

async function loadSite(): Promise<SiteInfo> {
  await ensureSchema();
  const [settings, assets] = await Promise.all([
    queryRows<Row>("SELECT payload FROM site_settings WHERE id = 1"),
    queryRows<Row>("SELECT name, version FROM site_assets"),
  ]);
  const info: SiteInfo = { ...normalizeSiteSettings(jsonField<Row>(settings[0]?.payload, {})), assets: { ...DEFAULT_SITE.assets } };
  for (const row of assets) {
    const id = String(row.name) as SiteAssetId;
    if (SITE_ASSETS.includes(id)) info.assets[id] = String(row.version);
  }
  return info;
}

let cached: { value: SiteInfo; at: number } | null = null;
let loading: Promise<SiteInfo> | null = null;

function refresh() {
  loading ??= loadSite()
    .then((value) => {
      cached = { value, at: Date.now() };
      return value;
    })
    .finally(() => {
      loading = null;
    });
  return loading;
}

/** Cấu hình chung cho mọi trang. Không bao giờ ném lỗi và không chờ database quá lâu. */
export async function getSiteInfo(): Promise<SiteInfo> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  const fallback = cached?.value ?? DEFAULT_SITE;
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<SiteInfo>((resolve) => {
    timer = setTimeout(() => {
      // Database treo: các lượt tải trang sau dùng luôn bản này, không chờ lại từ đầu (truy vấn xong thì tự thay).
      cached = { value: fallback, at: Date.now() };
      resolve(fallback);
    }, WAIT_MS);
  });
  try {
    return await Promise.race([refresh(), timeout]);
  } catch (error) {
    // Lỗi: giữ bản gần nhất thêm một lúc, không thử lại ở từng lượt tải trang.
    cached = { value: fallback, at: Date.now() };
    console.error("Site settings error", error);
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

/** Đọc thẳng database (trang cấu hình): lỗi thì báo, không trả mặc định kẻo người dùng lưu đè. */
export async function readSiteInfo() {
  const value = await loadSite();
  cached = { value, at: Date.now() };
  return value;
}

/* ---------------- Ảnh ---------------- */

/** Nhận dạng theo nội dung tệp, không tin phần mở rộng / loại do trình duyệt khai. */
function sniffImage(data: Buffer): string | null {
  const hex = data.subarray(0, 12).toString("hex");
  if (hex.startsWith("89504e470d0a1a0a")) return "image/png";
  if (hex.startsWith("ffd8ff")) return "image/jpeg";
  if (hex.startsWith("474946383761") || hex.startsWith("474946383961")) return "image/gif";
  if (hex.startsWith("52494646") && hex.slice(16, 24) === "57454250") return "image/webp";
  if (hex.startsWith("00000100")) return "image/x-icon";
  const head = data.subarray(0, 2000).toString("utf8").replace(/^﻿/, "").trimStart();
  if (/^(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(head)) return "image/svg+xml";
  return null;
}

const LABEL: Record<SiteAssetId, string> = {
  logo: "Logo",
  favicon: "Favicon",
  loginImage: "Ảnh nền đăng nhập",
};

function decodeAsset(id: SiteAssetId, value: unknown) {
  if (typeof value !== "string") throw new SiteError(`${LABEL[id]}: dữ liệu ảnh không hợp lệ.`);
  const limit = ASSET_LIMIT[id];
  const base64 = value.replace(/^data:[^,]{0,100},/, "");
  if (base64.length > Math.ceil(limit / 3) * 4 + 8) {
    throw new SiteError(`${LABEL[id]}: ảnh vượt quá ${Math.round(limit / 1024)} KB.`);
  }
  const data = Buffer.from(base64, "base64");
  const mime = data.length ? sniffImage(data) : null;
  if (!mime) throw new SiteError(`${LABEL[id]}: chỉ nhận ảnh PNG, JPG, WebP, GIF, SVG hoặc ICO.`);
  return { data, mime, version: createHash("sha256").update(data).digest("hex").slice(0, 16) };
}

/** body.settings: các ô nhập; body.assets: { logo: "data:...", favicon: null (về mặc định) } — không gửi thì giữ nguyên. */
export async function saveSite(body: Row): Promise<SiteInfo> {
  const raw = body.settings && typeof body.settings === "object" ? (body.settings as Row) : null;
  if (!raw) throw new SiteError("Thiếu nội dung cấu hình.");
  if (typeof raw.name !== "string" || !raw.name.trim()) throw new SiteError("Vui lòng nhập tên website.");
  for (const key of URL_KEYS) {
    const url = typeof raw[key] === "string" ? (raw[key] as string).trim() : "";
    if (url.length > SITE_LIMITS[key] || (url && !isSafeUrl(url))) {
      throw new SiteError("Liên kết chân trang phải bắt đầu bằng https://, http://, mailto:, tel: hoặc /.");
    }
  }
  const settings = normalizeSiteSettings(raw);
  const changes = body.assets && typeof body.assets === "object" ? (body.assets as Row) : {};
  const assets = SITE_ASSETS.filter((id) => changes[id] !== undefined).map((id) => ({
    id,
    file: changes[id] === null ? null : decodeAsset(id, changes[id]),
  }));

  await ensureSchema();
  const connection = await emsDb.getConnection();
  try {
    await connection.beginTransaction();
    await connection.execute(
      "INSERT INTO site_settings (id, payload) VALUES (1, ?) ON DUPLICATE KEY UPDATE payload = VALUES(payload)",
      [JSON.stringify(settings)],
    );
    for (const { id, file } of assets) {
      if (!file) await connection.execute("DELETE FROM site_assets WHERE name = ?", [id]);
      else {
        await connection.execute(
          `INSERT INTO site_assets (name, mime, version, data) VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE mime = VALUES(mime), version = VALUES(version), data = VALUES(data)`,
          [id, file.mime, file.version, file.data],
        );
      }
    }
    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
  return readSiteInfo();
}

export type SiteAsset = { mime: string; version: string; data: Buffer };
const assetCache = new Map<SiteAssetId, SiteAsset>();

/** Ảnh đã tải lên; `version` trùng bản đang giữ thì không đọc lại database. */
export async function readSiteAsset(id: SiteAssetId, version: string | null): Promise<SiteAsset | null> {
  const hit = assetCache.get(id);
  if (hit && version && hit.version === version) return hit;
  await ensureSchema();
  const [row] = await queryRows<RowDataPacket>("SELECT mime, version, data FROM site_assets WHERE name = ?", [id]);
  if (!row) {
    assetCache.delete(id);
    return null;
  }
  const asset: SiteAsset = { mime: String(row.mime), version: String(row.version), data: row.data as Buffer };
  assetCache.set(id, asset);
  return asset;
}
