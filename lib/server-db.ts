import "server-only";
import mysql, { type Pool } from "mysql2/promise";
import type { ExecuteValues } from "mysql2";

type PoolCache = {
  pool?: Pool;
  key?: string;
};

const globalForEms = globalThis as typeof globalThis & {
  emsDb?: Pool;
  emsDbCache?: PoolCache;
};

function poolConfig() {
  return {
    host: process.env.DB_HOST || process.env.MYSQL_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT || process.env.MYSQL_PORT || 3306),
    user: process.env.DB_USER || process.env.MYSQL_USER || "root",
    password: process.env.DB_PASSWORD || process.env.MYSQL_PASSWORD || "",
    database: process.env.DB_NAME || process.env.MYSQL_DATABASE || "ems_local",
    charset: "utf8mb4",
    // Hosting dùng chung giới hạn số kết nối nên mặc định 4; máy chủ riêng đặt DB_POOL_SIZE (vd 10).
    connectionLimit: Math.min(50, Math.max(1, Math.floor(Number(process.env.DB_POOL_SIZE)) || 4)),
    waitForConnections: true,
    queueLimit: 0,
  };
}

function poolKey() {
  const config = poolConfig();
  return [config.host, config.port, config.user, config.password, config.database].join("|");
}

function getEmsDb(): Pool {
  globalForEms.emsDbCache ??= {};
  const cache = globalForEms.emsDbCache;
  const key = poolKey();
  if (cache.pool && cache.key === key) return cache.pool;

  const previous = cache.pool ?? globalForEms.emsDb;
  cache.pool = mysql.createPool(poolConfig());
  cache.key = key;
  delete globalForEms.emsDb;
  void previous?.end().catch(() => undefined);
  return cache.pool;
}

export const emsDb: Pool = new Proxy({} as Pool, {
  get(_target, prop) {
    const pool = getEmsDb();
    const value = Reflect.get(pool, prop, pool);
    return typeof value === "function" ? value.bind(pool) : value;
  },
});

export async function queryRows<T = Record<string, unknown>>(
  sql: string,
  params: unknown[] = [],
) {
  const [rows] = await getEmsDb().execute(sql, params as ExecuteValues[]);
  return rows as T[];
}

export function jsonField<T>(value: unknown, fallback: T): T {
  if (value == null) return fallback;
  let current: unknown = value;
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(current)) {
    current = current.toString("utf8");
  }
  for (let step = 0; step < 2 && typeof current === "string"; step += 1) {
    try {
      current = JSON.parse(current);
    } catch {
      return fallback;
    }
  }
  if (current == null || typeof current !== "object") return fallback;
  return current as T;
}

/** Việc nền gọi giữa các mẻ nhỏ: nhường máy cho bản tin gateway và người đang xem, tránh dồn tải mỗi phút một cơn. */
export function breathe(ms = 15) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}
