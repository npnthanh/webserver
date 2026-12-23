import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { emsDb, jsonField, queryRows } from "@/lib/server-db";
import { ensureProjectEventsSchema } from "@/lib/server-project-events";

/**
 * Giới hạn số lần đăng nhập sai. Ba lớp:
 * 1. Tài khoản + nơi đăng nhập: sai 5 lần / 15 phút → chờ 1 phút; sai tiếp → 5 rồi 15 phút.
 * 2. Địa chỉ IP: sai 30 lần / 15 phút → chờ 15 phút (tắt cho tới khi Admin xác nhận server nhận đúng IP).
 * 3. Tài khoản, mọi nơi: sai 50 lần / 1 giờ → báo chuông Admin, mỗi lượt thử phải cách nhau 3 giây.
 * Không khoá cứng tài khoản (ai cũng gõ bừa để khoá được người khác). Máy đã từng đăng nhập đúng ("thiết bị quen",
 * cookie) có bộ đếm riêng và không chịu lớp 2, 3 nên kẻ phá không chặn được chủ tài khoản ở máy quen.
 *
 * Mỗi lượt thử được GHI TRƯỚC khi kiểm tra mật khẩu, nên gửi dồn nhiều lượt cùng lúc cũng không vượt được ngưỡng.
 */

const MINUTE = 60_000;
export const PAIR_LIMIT = 5;
const PAIR_WINDOW = 15 * MINUTE;
const PAIR_BLOCKS = [1 * MINUTE, 5 * MINUTE, 15 * MINUTE];
const PAIR_FORGET = 60 * MINUTE;
const IP_LIMIT = 30;
const IP_WINDOW = 15 * MINUTE;
const IP_BLOCK = 15 * MINUTE;
const ACCOUNT_LIMIT = 50;
const ACCOUNT_WINDOW = 60 * MINUTE;
const ACCOUNT_GAP = 3_000;
const NOTIFY_GAP = 6 * 60 * MINUTE;
const DEVICE_DAYS = 180;
export const DEVICE_COOKIE = "ems-device";
export const DEVICE_MAX_AGE = DEVICE_DAYS * 24 * 3600;

type Row = Record<string, unknown>;
type Kind = "pair" | "ip" | "account";
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

let schemaReady: Promise<void> | null = null;

export function ensureLoginGuardSchema() {
  schemaReady ??= (async () => {
    await emsDb.query(
      `CREATE TABLE IF NOT EXISTS login_attempts (
         key_hash CHAR(64) NOT NULL,
         kind VARCHAR(10) NOT NULL,
         account_key VARCHAR(80) NULL,
         label VARCHAR(160) NULL,
         ip VARCHAR(64) NULL,
         fails INT NOT NULL DEFAULT 0,
         level INT NOT NULL DEFAULT 0,
         window_at BIGINT NOT NULL DEFAULT 0,
         blocked_until BIGINT NOT NULL DEFAULT 0,
         last_at BIGINT NOT NULL DEFAULT 0,
         notified_at BIGINT NOT NULL DEFAULT 0,
         PRIMARY KEY (key_hash),
         KEY idx_login_attempts_last (last_at),
         KEY idx_login_attempts_account (account_key)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );
    await emsDb.query(
      `CREATE TABLE IF NOT EXISTS login_devices (
         token_hash CHAR(64) NOT NULL,
         account_key VARCHAR(80) NOT NULL,
         last_at BIGINT NOT NULL,
         PRIMARY KEY (token_hash, account_key),
         KEY idx_login_devices_last (last_at)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );
    await emsDb.query(
      `CREATE TABLE IF NOT EXISTS login_guard_settings (
         id INT NOT NULL,
         payload LONGTEXT NOT NULL,
         PRIMARY KEY (id)
       ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
    );
    await ensureProjectEventsSchema();
  })().catch((error) => {
    schemaReady = null;
    throw error;
  });
  return schemaReady;
}

/* ---------------- Địa chỉ IP ---------------- */

export const IP_SOURCES = ["xff-1", "xff-2", "xff-3", "x-real-ip", "peer"] as const;
export type IpSource = (typeof IP_SOURCES)[number];
export type LoginGuardSettings = { ipLimit: boolean; source: IpSource };
const DEFAULT_SETTINGS: LoginGuardSettings = { ipLimit: false, source: "xff-1" };

function cleanIp(value: string | null | undefined) {
  const text = (value ?? "").trim().replace(/^::ffff:(?=\d+\.)/i, "");
  return isIP(text) ? text : "";
}

/**
 * IP theo từng nguồn. xff-N = phần tử thứ N tính từ PHẢI của X-Forwarded-For (máy trung gian gần server nhất ghi vào
 * cuối, phần bên trái do trình duyệt tự khai nên giả được). "peer" do server.js ghi từ kết nối thật.
 */
export function readIpSources(headers: Headers): Record<IpSource, string> {
  const chain = (headers.get("x-forwarded-for") ?? "").split(",").map((item) => item.trim()).filter(Boolean).reverse();
  return {
    "xff-1": cleanIp(chain[0]),
    "xff-2": cleanIp(chain[1]),
    "xff-3": cleanIp(chain[2]),
    "x-real-ip": cleanIp(headers.get("x-real-ip")),
    peer: cleanIp(headers.get("x-ems-peer")),
  };
}

export function isPublicIp(ip: string) {
  if (isIP(ip) === 4) {
    return !/^(0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip);
  }
  return isIP(ip) === 6 && !/^(::1?$|f[cd]|fe[89ab])/i.test(ip);
}

function resolveIp(headers: Headers, source: IpSource) {
  const sources = readIpSources(headers);
  return sources[source] || sources["xff-1"] || sources.peer || "unknown";
}

/** IPv6: cả dải /64 thường thuộc một người dùng, đếm chung để không đổi địa chỉ lách được. */
function ipBucket(ip: string) {
  if (isIP(ip) !== 6) return ip;
  const [head, tail = ""] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return `${full.slice(0, 4).map((part) => part.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

let settingsCache: { at: number; value: LoginGuardSettings } | null = null;

export async function readLoginGuardSettings(): Promise<LoginGuardSettings> {
  if (settingsCache && Date.now() - settingsCache.at < 10_000) return settingsCache.value;
  await ensureLoginGuardSchema();
  const [row] = await queryRows<Row>("SELECT payload FROM login_guard_settings WHERE id = 1");
  const raw = jsonField<Row>(row?.payload, {});
  const value: LoginGuardSettings = {
    ipLimit: raw.ipLimit === true,
    source: IP_SOURCES.includes(raw.source as IpSource) ? (raw.source as IpSource) : DEFAULT_SETTINGS.source,
  };
  settingsCache = { at: Date.now(), value };
  return value;
}

export class LoginGuardError extends Error {}

/**
 * Bật / tắt lớp IP. Khi bật, trình duyệt của Admin gửi kèm IP giả (probe) trong X-Forwarded-For / X-Real-IP: nguồn nào
 * trả lại đúng IP giả là nguồn giả mạo được nên bị từ chối; IP nội bộ cũng bị từ chối (mọi người chung một IP).
 */
export async function saveLoginGuardSettings(input: Row, headers: Headers) {
  const source = IP_SOURCES.includes(input.source as IpSource) ? (input.source as IpSource) : DEFAULT_SETTINGS.source;
  const ipLimit = input.ipLimit === true;
  if (ipLimit) {
    const probe = cleanIp(headers.get("x-ems-ip-probe"));
    if (!probe) throw new LoginGuardError("Thiếu bước kiểm tra giả mạo IP.");
    const ip = readIpSources(headers)[source];
    if (!ip) throw new LoginGuardError("Nguồn này không cung cấp địa chỉ IP.");
    if (ip === probe) throw new LoginGuardError("Nguồn IP này giả mạo được, không dùng để chặn.");
    if (!isPublicIp(ip)) throw new LoginGuardError(`IP ${ip} là địa chỉ nội bộ: mọi người sẽ bị tính chung một IP.`);
  }
  await ensureLoginGuardSchema();
  const value: LoginGuardSettings = { ipLimit, source };
  await emsDb.execute(
    "INSERT INTO login_guard_settings (id, payload) VALUES (1, ?) ON DUPLICATE KEY UPDATE payload = VALUES(payload)",
    [JSON.stringify(value)],
  );
  settingsCache = { at: Date.now(), value };
  return value;
}

/* ---------------- Đếm lượt thử ---------------- */

/** Một tài khoản có thể khớp tên đăng nhập; `key` = a:<id> (quản trị), c:<id> (khách), x:<băm> (không tồn tại). */
export type GuardAccount = { key: string; label: string };
export type GuardContext = {
  accounts: GuardAccount[];
  /** Nơi đăng nhập: thiết bị quen hoặc IP. */
  identity: string;
  ip: string;
  known: boolean;
  ipLimit: boolean;
};
type Reserved = {
  hash: string;
  kind: Kind;
  accountKey: string | null;
  blockedByThis: boolean;
  before: { fails: number; level: number };
};
export type GuardResult =
  | { blocked: true; retryAfter: number }
  | {
      blocked: false;
      /** Số lần thử còn lại nếu lượt này sai. */
      remaining: number;
      /** Phải chờ bao nhiêu giây nếu lượt này sai (0 = thử tiếp được ngay). */
      retryAfter: number;
      reserved: Reserved[];
    };

export function unknownAccount(identifier: string): GuardAccount {
  const text = identifier.trim().toLowerCase();
  return { key: `x:${sha(text).slice(0, 40)}`, label: text.slice(0, 100) };
}

export async function guardContext(headers: Headers, accounts: GuardAccount[], deviceToken?: string): Promise<GuardContext> {
  const settings = await readLoginGuardSettings();
  const ip = resolveIp(headers, settings.source);
  let known = false;
  const hash = deviceToken ? sha(deviceToken) : "";
  if (hash && accounts.length) {
    const rows = await queryRows<Row>(
      `SELECT account_key FROM login_devices
        WHERE token_hash = ? AND last_at > ? AND account_key IN (${accounts.map(() => "?").join(",")})`,
      [hash, Date.now() - DEVICE_DAYS * 24 * 3600_000, ...accounts.map((item) => item.key)],
    );
    // Tên đăng nhập khớp nhiều tài khoản thì phải quen với tất cả.
    known = new Set(rows.map((row) => String(row.account_key))).size === new Set(accounts.map((item) => item.key)).size;
  }
  return { accounts, identity: known ? `d:${hash}` : `ip:${ipBucket(ip)}`, ip, known, ipLimit: settings.ipLimit };
}

// Chặn nhanh trong bộ nhớ: kẻ dò gửi dồn không chạm tới database. Giữ ngắn để lệnh gỡ chặn của Admin có hiệu lực ngay.
const memoryBlocks = new Map<string, { until: number; checkedAt: number }>();
const MEMORY_MS = 2_000;

// Chỉ dùng MỘT kết nối database mỗi tiến trình cho bộ đếm (pool chỉ có 4): xếp hàng, quá dài thì từ chối.
let queue: Promise<unknown> = Promise.resolve();
let queued = 0;
const MAX_QUEUE = 100;

async function serialized<T>(work: (connection: PoolConnection) => Promise<T>): Promise<T | null> {
  if (queued >= MAX_QUEUE) return null;
  queued += 1;
  const runOnce = async () => {
    const connection = await emsDb.getConnection();
    try {
      await connection.beginTransaction();
      const result = await work(connection);
      await connection.commit();
      return result;
    } catch (error) {
      await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  };
  const run = queue.then(async () => {
    for (let tries = 1; ; tries += 1) {
      try {
        return await runOnce();
      } catch (error) {
        // Hai tiến trình cùng ghi có thể deadlock: database đã huỷ giao dịch, làm lại từ đầu.
        if (tries >= 4 || (error as { code?: string }).code !== "ER_LOCK_DEADLOCK") throw error;
      }
    }
  });
  queue = run.catch(() => undefined);
  try {
    return await run;
  } finally {
    queued -= 1;
  }
}

function guardKeys(context: GuardContext) {
  const keys: { hash: string; kind: Kind; account: GuardAccount | null }[] = [];
  for (const account of context.accounts) {
    keys.push({ hash: sha(`pair|${account.key}|${context.identity}`), kind: "pair", account });
    if (!context.known) keys.push({ hash: sha(`account|${account.key}`), kind: "account", account });
  }
  if (context.ipLimit && !context.known && context.ip !== "unknown") {
    keys.push({ hash: sha(`ip|${ipBucket(context.ip)}`), kind: "ip", account: null });
  }
  // Khoá theo một thứ tự cố định để hai tiến trình không chờ vòng nhau.
  return keys.sort((a, b) => (a.hash < b.hash ? -1 : 1));
}

let lastPurge = 0;

/** Dọn dòng cũ (chạy nền, ngoài giao dịch). Bộ đếm hết hạn sau 1 giờ; dòng đã báo chuông giữ 6 giờ để không báo lặp. */
function purgeOld() {
  const now = Date.now();
  if (now - lastPurge < 10 * MINUTE) return;
  lastPurge = now;
  memoryBlocks.clear();
  void (async () => {
    await emsDb.execute("DELETE FROM login_attempts WHERE last_at < ? AND notified_at < ? LIMIT 50000", [
      now - 2 * 60 * MINUTE,
      now - NOTIFY_GAP,
    ]);
    await emsDb.execute("DELETE FROM login_devices WHERE last_at < ? LIMIT 1000", [now - DEVICE_DAYS * 24 * 3600_000]);
  })().catch((error) => console.error("Login guard purge error", error));
}

export async function reserveAttempt(context: GuardContext): Promise<GuardResult> {
  await ensureLoginGuardSchema();
  const keys = guardKeys(context);
  const started = Date.now();
  const quick = keys
    .map((key) => memoryBlocks.get(key.hash))
    .filter((item): item is NonNullable<typeof item> => Boolean(item) && item!.until > started && started - item!.checkedAt < MEMORY_MS);
  if (quick.length) {
    return { blocked: true, retryAfter: Math.ceil((Math.max(...quick.map((item) => item.until)) - started) / 1000) };
  }

  const result = await serialized(async (connection): Promise<GuardResult> => {
    const now = Date.now();
    for (const key of keys) {
      await connection.execute(
        "INSERT IGNORE INTO login_attempts (key_hash, kind, account_key, label, ip) VALUES (?, ?, ?, ?, ?)",
        [key.hash, key.kind, key.account?.key ?? null, key.account?.label ?? null, context.ip],
      );
    }
    const [rows] = await connection.execute<RowDataPacket[]>(
      `SELECT key_hash, fails, level, window_at, blocked_until, last_at, notified_at FROM login_attempts
        WHERE key_hash IN (${keys.map(() => "?").join(",")}) ORDER BY key_hash FOR UPDATE`,
      keys.map((key) => key.hash),
    );
    const byHash = new Map(rows.map((row) => [String(row.key_hash), row]));
    const num = (hash: string, field: string) => Number(byHash.get(hash)?.[field] ?? 0);

    let until = 0;
    for (const key of keys) {
      const blockedUntil = num(key.hash, "blocked_until");
      if (blockedUntil > now) {
        until = Math.max(until, blockedUntil);
        memoryBlocks.set(key.hash, { until: blockedUntil, checkedAt: now });
      }
      if (
        key.kind === "account" &&
        num(key.hash, "fails") >= ACCOUNT_LIMIT &&
        now - num(key.hash, "window_at") <= ACCOUNT_WINDOW &&
        now - num(key.hash, "last_at") < ACCOUNT_GAP
      ) {
        until = Math.max(until, num(key.hash, "last_at") + ACCOUNT_GAP);
      }
    }
    if (until > now) return { blocked: true, retryAfter: Math.max(1, Math.ceil((until - now) / 1000)) };

    const reserved: Reserved[] = [];
    let remaining = Number.POSITIVE_INFINITY;
    let wait = 0;
    for (const key of keys) {
      const window = key.kind === "pair" ? PAIR_WINDOW : key.kind === "ip" ? IP_WINDOW : ACCOUNT_WINDOW;
      const lastAt = num(key.hash, "last_at");
      let level = num(key.hash, "level");
      let windowAt = num(key.hash, "window_at");
      let fails = num(key.hash, "fails");
      const before = { fails: now - windowAt > window ? 0 : fails, level };
      if (key.kind === "pair" && now - lastAt > PAIR_FORGET) level = 0;
      if (now - windowAt > window) {
        windowAt = now;
        fails = 0;
      }
      fails += 1;
      let block = 0;
      if (key.kind === "pair") {
        // Đã từng bị chặn: sai thêm một lần là chặn tiếp, lâu hơn.
        if (level > 0 || fails >= PAIR_LIMIT) {
          block = PAIR_BLOCKS[Math.min(level, PAIR_BLOCKS.length - 1)];
          level += 1;
          fails = 0;
          windowAt = now;
        }
        remaining = Math.min(remaining, block ? 0 : PAIR_LIMIT - fails);
      } else if (key.kind === "ip" && fails >= IP_LIMIT) {
        block = IP_BLOCK;
      }
      wait = Math.max(wait, block);
      await connection.execute(
        `UPDATE login_attempts SET fails = ?, level = ?, window_at = ?, blocked_until = ?, last_at = ?, ip = ?
          WHERE key_hash = ?`,
        [fails, level, windowAt, block ? now + block : 0, now, context.ip, key.hash],
      );
      reserved.push({ hash: key.hash, kind: key.kind, accountKey: key.account?.key ?? null, blockedByThis: block > 0, before });

      const attackedAccount = key.kind === "account" && fails >= ACCOUNT_LIMIT && !key.account?.key.startsWith("x:");
      if ((attackedAccount || (key.kind === "ip" && block)) && now - num(key.hash, "notified_at") > NOTIFY_GAP) {
        const detail =
          key.kind === "ip"
            ? `IP ${context.ip} nhập sai ${IP_LIMIT} lần trong 15 phút, đã tạm chặn`
            : `Tài khoản ${key.account?.label ?? ""} bị nhập sai ${ACCOUNT_LIMIT} lần trong 1 giờ (IP gần nhất ${context.ip})`;
        await connection.execute(
          `INSERT INTO admin_notifications (type, project_id, project_name, detail, created_at)
           VALUES (?, ?, ?, ?, UTC_TIMESTAMP(3))`,
          ["login_attack", "", "", detail.slice(0, 250)],
        );
        await connection.execute("UPDATE login_attempts SET notified_at = ? WHERE key_hash = ?", [now, key.hash]);
      }
    }
    return { blocked: false, remaining: Math.max(0, remaining), retryAfter: Math.ceil(wait / 1000), reserved };
  });
  purgeOld();
  return result ?? { blocked: true, retryAfter: 5 };
}

/**
 * Chạy một lệnh ghi lẻ; đụng khoá với lượt đăng nhập khác (deadlock) thì database đã huỷ đúng lệnh này nên chạy lại an toàn.
 */
async function executeRetrying(sql: string, params: (string | number)[]) {
  for (let tries = 1; ; tries += 1) {
    try {
      await emsDb.execute(sql, params);
      return;
    } catch (error) {
      if (tries >= 6 || (error as { code?: string }).code !== "ER_LOCK_DEADLOCK") throw error;
      await new Promise((resolve) => setTimeout(resolve, tries * 10 + Math.random() * 20));
    }
  }
}

/**
 * Đăng nhập đúng: xoá bộ đếm của tài khoản + nơi đăng nhập, hoàn lại lượt đã ghi ở các lớp khác.
 * Tên đăng nhập khớp nhiều tài khoản: chỉ xoá bộ đếm của tài khoản vừa vào được (`accountKey`), các tài khoản kia
 * chỉ được hoàn lượt này, để người có tài khoản trùng tên không xoá được bộ đếm của tài khoản khác.
 * `accountKey` = null: lượt này không phải là đoán mật khẩu, chỉ hoàn lại.
 */
export async function releaseAttempt(result: GuardResult, accountKey: string | null) {
  if (result.blocked) return;
  for (const item of result.reserved) {
    memoryBlocks.delete(item.hash);
    if (item.kind === "pair" && item.accountKey === accountKey) {
      await executeRetrying("DELETE FROM login_attempts WHERE key_hash = ?", [item.hash]);
    } else if (item.blockedByThis) {
      await executeRetrying("UPDATE login_attempts SET fails = ?, level = ?, blocked_until = 0 WHERE key_hash = ?", [
        item.before.fails,
        item.before.level,
        item.hash,
      ]);
    } else {
      // Chỉ trừ lượt này, không về 0: có một tài khoản đúng không xoá được dấu vết dò các tài khoản khác.
      await executeRetrying("UPDATE login_attempts SET fails = GREATEST(fails - 1, 0) WHERE key_hash = ?", [item.hash]);
    }
  }
}

/** Ghi nhớ máy vừa đăng nhập đúng; trả về mã để đặt cookie. */
export async function rememberDevice(accountKey: string, current?: string) {
  const token = current && /^[0-9a-f]{64}$/.test(current) ? current : randomBytes(32).toString("hex");
  await emsDb.execute(
    "INSERT INTO login_devices (token_hash, account_key, last_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE last_at = VALUES(last_at)",
    [sha(token), accountKey, Date.now()],
  );
  return token;
}

export function waitText(seconds: number) {
  return seconds >= 60 ? `${Math.ceil(seconds / 60)} phút` : `${seconds} giây`;
}

/* ---------------- Trang quản trị ---------------- */

export type LoginGuardState = {
  settings: LoginGuardSettings;
  sources: Record<IpSource, string>;
  blocked: { kind: Kind; accountKey: string | null; label: string | null; ip: string | null; fails: number; retryAfter: number; lastAt: number }[];
};

export async function loginGuardState(headers: Headers): Promise<LoginGuardState> {
  await ensureLoginGuardSchema();
  const now = Date.now();
  const rows = await queryRows<Row>(
    `SELECT kind, account_key, label, ip, fails, blocked_until, last_at FROM login_attempts
      WHERE blocked_until > ? OR (kind = ? AND fails >= ? AND window_at > ?)
      ORDER BY last_at DESC LIMIT 100`,
    [now, "account", ACCOUNT_LIMIT, now - ACCOUNT_WINDOW],
  );
  return {
    settings: await readLoginGuardSettings(),
    sources: readIpSources(headers),
    blocked: rows.map((row) => ({
      kind: String(row.kind) as Kind,
      accountKey: row.account_key == null ? null : String(row.account_key),
      label: row.label == null ? null : String(row.label),
      ip: row.ip == null ? null : String(row.ip),
      fails: Number(row.fails),
      retryAfter: Math.max(0, Math.ceil((Number(row.blocked_until) - now) / 1000)),
      lastAt: Number(row.last_at),
    })),
  };
}

/** Admin gỡ chặn: theo tài khoản (mọi nơi) hoặc theo IP. */
export async function unblockLogin(input: Row) {
  await ensureLoginGuardSchema();
  const accountKey = typeof input.accountKey === "string" ? input.accountKey : "";
  const ip = typeof input.ip === "string" ? cleanIp(input.ip) : "";
  if (accountKey) await emsDb.execute("DELETE FROM login_attempts WHERE account_key = ?", [accountKey]);
  else if (ip) await emsDb.execute("DELETE FROM login_attempts WHERE key_hash = ?", [sha(`ip|${ipBucket(ip)}`)]);
  else throw new LoginGuardError("Thiếu tài khoản hoặc địa chỉ IP cần gỡ chặn.");
  memoryBlocks.clear();
}
