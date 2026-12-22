import "server-only";

/**
 * Bộ nhớ đệm kết quả truy vấn, dùng chung cho lib/gateway-store.ts và lib/server-dashboard.ts.
 * - Mục hết hạn được dọn theo chu kỳ (không chờ tới khi đầy).
 * - Tổng dung lượng ước tính không vượt GATEWAY_CACHE_MB (mặc định 100 MB): quá thì bỏ mục lâu không dùng nhất.
 * - Kết quả quá lớn (hơn 1/4 giới hạn) không đệm.
 */
const MAX_BYTES = Math.max(10, Number(process.env.GATEWAY_CACHE_MB) || 100) * 1024 * 1024;
const MAX_ENTRY_BYTES = MAX_BYTES / 4;
const SWEEP_MS = 30_000;

type Entry = { expiresAt: number; bytes: number; data: unknown };

/** Ước tính dung lượng trong bộ nhớ; mảng dài chỉ đo vài phần tử rồi nhân lên để không tốn CPU. */
export function estimateBytes(value: unknown, depth = 0): number {
  if (value == null) return 8;
  if (typeof value === "string") return 24 + value.length * 2;
  if (typeof value !== "object") return 8;
  if (depth > 6) return 64;
  if (ArrayBuffer.isView(value)) return 64 + value.byteLength;
  if (Array.isArray(value)) {
    if (!value.length) return 32;
    const picks = value.length <= 8 ? value : Array.from({ length: 8 }, (_, i) => value[Math.floor((i * (value.length - 1)) / 7)]);
    const sum = picks.reduce<number>((total, item) => total + estimateBytes(item, depth + 1), 0);
    return 32 + (sum / picks.length + 8) * value.length;
  }
  if (value instanceof Map) return 64 + estimateBytes([...value.entries()], depth + 1);
  let total = 56;
  for (const item of Object.values(value)) total += 16 + estimateBytes(item, depth + 1);
  return total;
}

export class ByteLimitedCache {
  private entries = new Map<string, Entry>();
  private total = 0;
  private sweeper: ReturnType<typeof setInterval> | null = null;

  constructor(
    private maxBytes = MAX_BYTES,
    private maxEntryBytes = MAX_ENTRY_BYTES,
  ) {}

  get<T>(key: string): T | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.delete(key);
      return null;
    }
    // Đưa về cuối danh sách: mục vừa dùng bị bỏ sau cùng.
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.data as T;
  }

  set<T>(key: string, data: T, ttlMs: number): T {
    this.delete(key);
    const bytes = estimateBytes(data) + key.length * 2;
    if (bytes > this.maxEntryBytes) return data;
    this.entries.set(key, { expiresAt: Date.now() + ttlMs, bytes, data });
    this.total += bytes;
    for (const oldest of this.entries.keys()) {
      if (this.total <= this.maxBytes) break;
      this.delete(oldest);
    }
    this.startSweeper();
    return data;
  }

  delete(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.total -= entry.bytes;
    this.entries.delete(key);
  }

  clear() {
    this.entries.clear();
    this.total = 0;
  }

  get size() {
    return this.entries.size;
  }

  get bytes() {
    return this.total;
  }

  private startSweeper() {
    if (this.sweeper) return;
    this.sweeper = setInterval(() => {
      const now = Date.now();
      for (const [key, entry] of this.entries) if (now > entry.expiresAt) this.delete(key);
      if (!this.entries.size && this.sweeper) {
        clearInterval(this.sweeper);
        this.sweeper = null;
      }
    }, SWEEP_MS);
    this.sweeper.unref?.();
  }
}

/** Bộ đệm chung của tiến trình: giới hạn dung lượng tính trên tổng mọi loại kết quả. */
export const serverCache = new ByteLimitedCache();
