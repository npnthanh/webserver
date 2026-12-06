#!/usr/bin/env node
/**
 * Giả lập tải: nhiều gateway bắn dữ liệu đồng hồ cùng lúc + người xem trang chủ dự án, đo độ trễ / lỗi.
 * Không cần cài thêm gì (Node 18+). Hướng dẫn đầy đủ: scripts/LOAD-TEST.md
 *
 *   node scripts/load-sim.mjs seed --base http://127.0.0.1:3005 --user admin --pass ***
 *   node scripts/load-sim.mjs run  --base http://127.0.0.1:3005 --duration 600
 *   node scripts/load-sim.mjs run  --tcp 127.0.0.1:3010 ...        (đi qua cầu nối TCP thô như firmware SIM)
 *   node scripts/load-sim.mjs run  --mac-key <khoá> ...             (thêm trường MAC như firmware mới)
 *   node scripts/load-sim.mjs size --base ... --user ... --pass ...  (dung lượng các bảng dữ liệu)
 *   node scripts/load-sim.mjs cleanup-sql                             (in lệnh SQL xoá dữ liệu giả lập)
 *
 * AN TOÀN: máy chủ không phải localhost thì phải thêm --i-own-this-server (tránh lỡ tay bắn vào máy chủ thật).
 * Mọi dữ liệu giả lập có mã bắt đầu bằng SIM (dự án SIM-01…, đồng hồ serial 9xxxxxxxx, gateway 900001…).
 */
import { createHmac } from "node:crypto";
import http from "node:http";
import https from "node:https";
import net from "node:net";

/* ---------------- tham số ---------------- */

const [command = "help", ...rest] = process.argv.slice(2);
const opt = {};
for (let i = 0; i < rest.length; i += 1) {
  const key = rest[i];
  if (!key.startsWith("--")) continue;
  const next = rest[i + 1];
  if (next === undefined || next.startsWith("--")) opt[key.slice(2)] = true;
  else {
    opt[key.slice(2)] = next;
    i += 1;
  }
}
const num = (name, fallback) => (opt[name] === undefined ? fallback : Number(opt[name]));
const BASE = String(opt.base ?? "http://127.0.0.1:3005").replace(/\/+$/, "");
const PROJECTS = num("projects", 50);
const GATEWAYS_PER_PROJECT = num("gateways", 20);
const METERS = num("meters", 2);
const GATEWAYS = PROJECTS * GATEWAYS_PER_PROJECT;
const INTERVAL = num("interval", 15); // giây, như TimeUpdate của gateway
const DURATION = num("duration", 300); // giây
const RAMP = num("ramp", 60); // giây khởi động dần
const DROP = num("drop", 0.03); // tỉ lệ ngắt kết nối giữa chừng (không chờ ACK)
const OFFLINE = num("offline", 0.002); // xác suất mỗi chu kỳ một gateway mất mạng
const OFFLINE_CYCLES = num("offline-cycles", 8); // mất mạng bao nhiêu chu kỳ rồi gửi bù (RE=1)
const VIEWERS = num("viewers", 20); // số người đang mở trang chủ dự án
const TIMEOUT = num("timeout", 15_000);
const PREFIX = String(opt.prefix ?? "SIM");
// Khoá MAC (giống khoá ở Gateway → Xác thực bản tin). Bỏ trống: không gửi MAC.
const MAC_KEY = typeof opt["mac-key"] === "string" ? opt["mac-key"] : "";
const GID_BASE = 900_000;
const MID_BASE = 900_000_000;

function guard(target) {
  const host = (() => {
    try {
      return new URL(target.includes("://") ? target : `tcp://${target}`).hostname;
    } catch {
      return target;
    }
  })();
  if (["127.0.0.1", "localhost", "::1"].includes(host) || opt["i-own-this-server"]) return;
  console.error(
    `Dừng: ${host} không phải máy này. Giả lập tải có thể làm chậm / sập máy chủ và làm đầy database.\n` +
      "Chỉ chạy vào máy chủ thử nghiệm của chính bạn, rồi thêm --i-own-this-server.",
  );
  process.exit(2);
}

/* ---------------- bản tin gateway (giống firmware PM2230) ---------------- */

const CRC_TABLE = (() => {
  const table = new Uint16Array(256);
  for (let i = 0; i < 256; i += 1) {
    let crc = i;
    for (let bit = 0; bit < 8; bit += 1) crc = crc & 1 ? (crc >>> 1) ^ 0xa001 : crc >>> 1;
    table[i] = crc;
  }
  return table;
})();
function crc16(text) {
  let crc = 0xffff;
  for (const byte of Buffer.from(text, "utf8")) crc = (crc >>> 8) ^ CRC_TABLE[(byte ^ crc) & 0xff];
  return (crc & 0xffff).toString(16).toUpperCase().padStart(4, "0");
}

const r2 = (value) => Math.round(value * 100) / 100;
const jitter = (value, pct) => value * (1 + (Math.random() * 2 - 1) * pct);

/** Một đồng hồ: chỉ số điện năng tăng dần theo tải. */
function makeMeter(index) {
  return { mid: MID_BASE + index, kw: 5 + Math.random() * 120, ep: 1000 + Math.random() * 50_000, eq: 300 + Math.random() * 9000 };
}

function readingValues(meter, seconds) {
  const kw = Math.max(0.1, jitter(meter.kw, 0.15));
  meter.ep += (kw * seconds) / 3600;
  meter.eq += (kw * 0.4 * seconds) / 3600;
  const v = jitter(230, 0.02);
  const i = (kw * 1000) / (3 * v * 0.92);
  const val = { MID: meter.mid };
  for (const [p, f] of [["a", 1], ["b", 0.98], ["c", 1.02]]) {
    val[`I${p}`] = r2(jitter(i * f, 0.03));
    val[`V${p}n`] = r2(jitter(v, 0.01));
    val[`Pap${p}`] = r2((kw / 3) * f);
    val[`Qrp${p}`] = r2((kw / 3) * 0.4 * f);
    val[`Sap${p}`] = r2((kw / 3) * 1.08 * f);
    val[`PF${p}`] = r2(jitter(0.92, 0.02));
    val[`DPF${p}`] = r2(jitter(0.95, 0.02));
    val[`THDV${p}n`] = r2(jitter(2.5, 0.3));
    val[`THDC${p}`] = r2(jitter(8, 0.3));
  }
  Object.assign(val, {
    In: r2(jitter(i * 0.1, 0.3)), Iavg: r2(i), Vab: r2(v * 1.732), Vbc: r2(v * 1.732), Vca: r2(v * 1.732),
    VLLavg: r2(v * 1.732), VLNavg: r2(v), Papt: r2(kw), Qrpt: r2(kw * 0.4), Sapt: r2(kw * 1.08), PFt: 0.92, DPFt: 0.95,
    F: r2(jitter(50, 0.002)), EPaed: Math.round(meter.ep * 1000) / 1000, EPaer: 0, EQred: Math.round(meter.eq * 1000) / 1000,
    EQrer: 0, ESaed: Math.round(meter.ep * 1.08 * 1000) / 1000, ESaer: 0, THDCn: 0, THDVll: 2.4, THDVln: 2.5,
    IuA: 1.2, IuB: 0.8, IuC: 1.1, Vuan: 0.4, Vubn: 0.3, Vucn: 0.5, Vuab: 0.3, Vubc: 0.4, Vuca: 0.3,
  });
  for (const ch of ["Vab", "Vbc", "Vca", "Van", "Vbn", "Vcn", "Ca", "Cb", "Cc"]) {
    for (const order of [3, 5, 7, 9]) val[`H${order}${ch}`] = r2(Math.random() * (ch.startsWith("C") ? 20 : 3));
  }
  return val;
}

/** Thêm CRC (tính trên JSON chưa có CRC) rồi MAC (tính trên JSON đã có CRC), như firmware. */
function seal(body) {
  const withCrc = `${body.slice(0, -1)},"CRC":"${crc16(body)}"}`;
  if (!MAC_KEY) return withCrc;
  const mac = createHmac("sha256", MAC_KEY).update(withCrc, "utf8").digest("hex").slice(0, 32);
  return `${withCrc.slice(0, -1)},"MAC":"${mac}"}`;
}

function buildPacket({ gid, pn, unix, replay, val }) {
  const body = JSON.stringify({ PV: 1, IT: 1, PN: pn, GID: gid, GT: r2(jitter(31, 0.05)), GH: r2(jitter(75, 0.1)), MT: 1, MM: 0, TIM: unix, RE: replay ? 1 : 0, ER: 0, VAL: val });
  return seal(body);
}

/* ---------------- gửi ---------------- */

const TCP = opt.tcp ? String(opt.tcp) : "";

/** Gửi một bản tin; trả về { ms, server } hoặc ném lỗi. drop = ngắt kết nối ngay sau khi gửi (không chờ ACK). */
function send(text, drop) {
  const started = performance.now();
  if (TCP) {
    const [host, port] = TCP.split(":");
    return new Promise((resolve, reject) => {
      const chunks = [];
      let done = false;
      const finish = (error, value) => {
        if (done) return;
        done = true;
        socket.destroy();
        if (error) reject(error);
        else resolve(value);
      };
      const socket = net.connect({ host, port: Number(port) }, () => {
        socket.write(text);
        if (drop) setTimeout(() => finish(null, { ms: performance.now() - started, server: "drop" }), Math.random() * 300);
      });
      socket.setTimeout(TIMEOUT, () => finish(new Error("timeout")));
      socket.on("data", (chunk) => {
        chunks.push(chunk);
        const ack = Buffer.concat(chunks).toString("utf8");
        const match = /"Server"\s*:\s*(\d)/.exec(ack);
        if (match && ack.trim().endsWith("}")) finish(null, { ms: performance.now() - started, server: match[1] });
      });
      socket.on("error", (error) => finish(error));
      socket.on("close", () => finish(new Error("closed-without-ack")));
    });
  }
  // HTTP: mỗi bản tin một kết nối mới (như firmware), không dùng lại kết nối.
  const url = new URL(`${BASE}/api/gateway`);
  const client = url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (error, value) => {
      if (done) return;
      done = true;
      if (error) reject(error);
      else resolve(value);
    };
    const request = client.request(
      url,
      { method: "POST", agent: false, headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) }, timeout: TIMEOUT },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () => {
          const ack = Buffer.concat(chunks).toString("utf8");
          if (response.statusCode >= 500) finish(new Error(`http-${response.statusCode}`));
          else finish(null, { ms: performance.now() - started, server: /"Server"\s*:\s*(\d)/.exec(ack)?.[1] ?? `http-${response.statusCode}` });
        });
        response.on("error", (error) => finish(error));
      },
    );
    request.on("timeout", () => {
      request.destroy();
      finish(new Error("timeout"));
    });
    request.on("error", (error) => finish(error));
    request.end(text, () => {
      // Ngắt ngang: gửi xong là cắt kết nối, không chờ ACK (gateway mất sóng giữa chừng).
      if (drop) {
        request.destroy();
        finish(null, { ms: performance.now() - started, server: "drop" });
      }
    });
  });
}

/* ---------------- thống kê ---------------- */

function newWindow() {
  return { lat: [], codes: {}, errors: {}, sent: 0 };
}
let win = newWindow();
const total = newWindow();
function record(kind, ms, key) {
  for (const target of [win, total]) {
    target.sent += 1;
    if (kind === "ok") {
      target.lat.push(ms);
      target.codes[key] = (target.codes[key] ?? 0) + 1;
    } else target.errors[key] = (target.errors[key] ?? 0) + 1;
  }
}
const pct = (list, p) => {
  if (!list.length) return 0;
  const sorted = [...list].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
};
const fmt = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`);
const viewerWin = { lat: [], errors: 0 };
const viewerTotal = { lat: [], errors: 0 };

function report(label, data, seconds, viewers) {
  const codes = Object.entries(data.codes).map(([k, v]) => `${k === "1" ? "ok" : k === "drop" ? "ngắt" : `S${k}`}=${v}`).join(" ");
  const errors = Object.entries(data.errors).map(([k, v]) => `${k}=${v}`).join(" ");
  const line =
    `${label} gửi ${data.sent} (${(data.sent / seconds).toFixed(1)}/s) | ${codes || "-"}${errors ? ` | LỖI ${errors}` : ""}` +
    ` | trễ p50 ${fmt(pct(data.lat, 50))} p95 ${fmt(pct(data.lat, 95))} p99 ${fmt(pct(data.lat, 99))} max ${fmt(Math.max(0, ...data.lat))}`;
  const view = viewers.lat.length || viewers.errors
    ? ` || người xem: p50 ${fmt(pct(viewers.lat, 50))} p95 ${fmt(pct(viewers.lat, 95))}${viewers.errors ? ` lỗi ${viewers.errors}` : ""}`
    : "";
  console.log(line + view);
}

/* ---------------- đăng nhập + người xem ---------------- */

async function login() {
  if (!opt.user || !opt.pass) return null;
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: opt.user, password: opt.pass }),
  });
  if (!response.ok) throw new Error(`Đăng nhập thất bại (${response.status}): ${await response.text()}`);
  return (response.headers.get("set-cookie") ?? "").split(";")[0];
}

async function api(cookie, method, resource, body) {
  const response = await fetch(`${BASE}/api/ems/${resource}`, {
    method,
    headers: { "Content-Type": "application/json", cookie },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error(`${method} ${resource}: ${response.status} ${(await response.text()).slice(0, 200)}`);
  return response.json();
}

/** Một người xem: mở trang chủ một dự án ngẫu nhiên, tự làm mới mỗi 15 giây như trình duyệt thật. */
async function viewer(cookie, stopAt) {
  const pad = (value) => String(value).padStart(2, "0");
  while (Date.now() < stopAt) {
    const project = `${PREFIX}-${pad(1 + Math.floor(Math.random() * PROJECTS))}`;
    const now = new Date(Date.now() + 7 * 3600_000);
    const started = performance.now();
    try {
      const responses = await Promise.all([
        fetch(`${BASE}/api/gateway/series`, {
          method: "POST",
          headers: { "Content-Type": "application/json", cookie },
          body: JSON.stringify({ projectId: project, year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, query: { stats: ["Papt"], deltas: [], peaks: [], compare: "same", year: false } }),
        }),
        fetch(`${BASE}/api/gateway/series?projectId=${project}&summary=latest`, { headers: { cookie } }),
        fetch(`${BASE}/api/ems/alert-events?projectId=${project}`, { headers: { cookie } }),
      ]);
      await Promise.all(responses.map((response) => response.arrayBuffer()));
      const ms = performance.now() - started;
      if (responses.some((response) => !response.ok)) throw new Error("http");
      viewerWin.lat.push(ms);
      viewerTotal.lat.push(ms);
    } catch {
      viewerWin.errors += 1;
      viewerTotal.errors += 1;
    }
    await sleep(15_000 * (0.8 + Math.random() * 0.4));
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ---------------- lệnh ---------------- */

async function seed() {
  guard(BASE);
  const cookie = await login();
  if (!cookie) throw new Error("Cần --user và --pass của tài khoản Admin.");
  const pad = (value) => String(value).padStart(2, "0");
  console.log(`Tạo ${PROJECTS} dự án × ${GATEWAYS_PER_PROJECT} gateway × ${METERS} đồng hồ = ${GATEWAYS * METERS} đồng hồ ...`);
  let made = 0;
  const started = Date.now();
  for (let p = 0; p < PROJECTS; p += 1) {
    const id = `${PREFIX}-${pad(p + 1)}`;
    await api(cookie, "POST", "projects", {
      id, initials: "SM", accent: "#64748b", name: `Giả lập ${pad(p + 1)}`, customer: `Khách giả lập ${pad(p + 1)}`,
      status: "active", startDate: new Date().toISOString().slice(0, 10), meterTypes: ["Điện"],
    });
    const meters = [];
    const jobs = [];
    for (let g = 0; g < GATEWAYS_PER_PROJECT; g += 1) {
      for (let m = 0; m < METERS; m += 1) {
        const index = (p * GATEWAYS_PER_PROJECT + g) * METERS + m;
        const sn = String(MID_BASE + index);
        jobs.push(() =>
          api(cookie, "POST", "devices", {
            id: `${PREFIX.toLowerCase()}-dev-${index}`, name: `PM2230 ${sn}`, sn, brandModel: "PM2230", brand: "Schneider",
            type: "Điện", category: "PM2230", kind: "power", status: "active", lastSync: "", registers: [],
          }),
        );
        meters.push({
          id: `${PREFIX.toLowerCase()}-mp-${index}`, name: `GW${g + 1} · ĐH ${m + 1}`, code: `G${pad(g + 1)}M${m + 1}`, type: "PM2230",
          parentId: null, utility: "Điện", deviceId: `${PREFIX.toLowerCase()}-dev-${index}`, serialNumber: sn,
        });
      }
    }
    for (let i = 0; i < jobs.length; i += 6) await Promise.all(jobs.slice(i, i + 6).map((job) => job()));
    await api(cookie, "POST", "client-meters", { projectId: id, meters });
    made += meters.length;
    process.stdout.write(`\r  ${id}: tổng ${made} đồng hồ (${Math.round((Date.now() - started) / 1000)}s)   `);
  }
  console.log("\nXong.");
}

async function run() {
  guard(TCP || BASE);
  const cookie = VIEWERS > 0 ? await login().catch((error) => (console.error(String(error)), null)) : null;
  const stopAt = Date.now() + (RAMP + DURATION) * 1000;
  console.log(
    `${GATEWAYS} gateway × ${METERS} đồng hồ, ${INTERVAL}s/lần → ~${((GATEWAYS * METERS) / INTERVAL).toFixed(0)} bản tin/s ` +
      `qua ${TCP ? `TCP ${TCP}` : `HTTP ${BASE}/api/gateway`}; khởi động dần ${RAMP}s, chạy ${DURATION}s; ` +
      `ngắt ngang ${DROP * 100}%, mất mạng ${OFFLINE * 100}%/chu kỳ; ${cookie ? VIEWERS : 0} người xem`,
  );
  const gateways = Array.from({ length: GATEWAYS }, (_, g) => ({
    gid: GID_BASE + g + 1,
    pn: Math.floor(Math.random() * 50_000),
    meters: Array.from({ length: METERS }, (_, m) => makeMeter(g * METERS + m)),
    offlineLeft: 0,
    buffer: [],
  }));
  let inflight = 0;
  let maxInflight = 0;

  async function cycle(gw) {
    const unix = Math.floor(Date.now() / 1000);
    const packets = gw.meters.map((meter) => buildPacket({ gid: gw.gid, pn: ++gw.pn, unix, replay: false, val: readingValues(meter, INTERVAL) }));
    if (gw.offlineLeft > 0) {
      gw.offlineLeft -= 1;
      gw.buffer.push(...packets.map((text) => text.replace('"RE":0', '"RE":1')));
      // RE=1 giữ nguyên CRC/MAC sai nếu chỉ thay chữ: tính lại.
      gw.buffer = gw.buffer.map((text) => seal(text.replace(/,"CRC":"[0-9A-F]+"(,"MAC":"[0-9a-f]+")?}$/, "}")));
      return;
    }
    if (Math.random() < OFFLINE) gw.offlineLeft = OFFLINE_CYCLES;
    const queue = [...gw.buffer.splice(0, 20), ...packets];
    for (const text of queue) {
      inflight += 1;
      maxInflight = Math.max(maxInflight, inflight);
      try {
        const result = await send(text, Math.random() < DROP);
        record("ok", result.ms, result.server);
      } catch (error) {
        record("error", 0, error.cause?.code ?? error.code ?? error.message);
      } finally {
        inflight -= 1;
      }
    }
  }

  const tasks = gateways.map(async (gw) => {
    await sleep(Math.random() * RAMP * 1000);
    while (Date.now() < stopAt) {
      const started = Date.now();
      await cycle(gw);
      await sleep(Math.max(0, INTERVAL * 1000 * (0.9 + Math.random() * 0.2) - (Date.now() - started)));
    }
  });
  if (cookie) for (let v = 0; v < VIEWERS; v += 1) tasks.push(sleep(Math.random() * 5000).then(() => viewer(cookie, stopAt)));

  const begin = Date.now();
  let last = Date.now();
  const timer = setInterval(() => {
    const seconds = (Date.now() - last) / 1000;
    last = Date.now();
    report(`[${String(Math.round((Date.now() - begin) / 1000)).padStart(4)}s] đang gửi ${inflight} (đỉnh ${maxInflight})`, win, seconds, viewerWin);
    win = newWindow();
    viewerWin.lat = [];
    viewerWin.errors = 0;
  }, 10_000);
  await Promise.all(tasks);
  clearInterval(timer);
  console.log("──────── TỔNG KẾT ────────");
  report("Toàn bộ:", total, (Date.now() - begin) / 1000, viewerTotal);
}

async function size() {
  const cookie = await login();
  if (!cookie) throw new Error("Cần --user và --pass của tài khoản Admin.");
  const consoleData = await fetch(`${BASE}/api/gateway/console`, { headers: { cookie } }).then((r) => r.json());
  console.log("Thống kê gateway:", JSON.stringify(consoleData.stats ?? {}));
}

const CLEANUP_SQL = `-- Xoá dữ liệu giả lập (chạy trên đúng database đã giả lập). Mã dự án / thiết bị bắt đầu bằng SIM, gateway 900001+.
DELETE FROM gateway_samples WHERE gateway_id > ${GID_BASE};
DELETE FROM gateway_packets WHERE CAST(gateway_id AS UNSIGNED) > ${GID_BASE};
DELETE FROM gateway_logs WHERE CAST(gateway_id AS UNSIGNED) > ${GID_BASE};
DELETE FROM gateway_meter_latest WHERE gateway_id > ${GID_BASE};
DELETE FROM gateway_devices WHERE CAST(gateway_id AS UNSIGNED) > ${GID_BASE};
DELETE FROM gateway_rollup_15m WHERE meter_id >= ${MID_BASE} AND meter_id < ${MID_BASE + 100_000_000};
DELETE FROM gateway_stats_day WHERE meter_id >= ${MID_BASE} AND meter_id < ${MID_BASE + 100_000_000};
DELETE FROM alert_events WHERE project_id LIKE '${PREFIX}-%';
DELETE FROM meter_points WHERE project_id LIKE '${PREFIX}-%';
DELETE FROM devices WHERE id LIKE '${PREFIX.toLowerCase()}-dev-%';
DELETE FROM projects WHERE id LIKE '${PREFIX}-%';`;

const commands = { seed, run, size, "cleanup-sql": async () => console.log(CLEANUP_SQL) };
if (!commands[command]) {
  console.log(`Lệnh: ${Object.keys(commands).join(" | ")}. Xem scripts/LOAD-TEST.md`);
  process.exit(command === "help" ? 0 : 2);
}
commands[command]().catch((error) => {
  console.error(error);
  process.exit(1);
});
