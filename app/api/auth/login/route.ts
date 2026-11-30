import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { normalizeAccountRole } from "@/lib/accounts";
import { ensureAccountProjectsSchema, ensureCustomerAccountsSchema } from "@/lib/server-auth";
import { emsDb, queryRows } from "@/lib/server-db";
import {
  DEVICE_COOKIE,
  DEVICE_MAX_AGE,
  guardContext,
  releaseAttempt,
  rememberDevice,
  reserveAttempt,
  unknownAccount,
  waitText,
} from "@/lib/server-login-guard";
import { resolveRole } from "@/lib/server-roles";

const SESSION_COOKIE = "ems-session";
const SESSION_DAYS = 30;
const WRONG = "Tài khoản hoặc mật khẩu không đúng.";

type Body = {
  portal?: "admin" | "customer";
  identifier?: string;
  password?: string;
  projectId?: string;
  rememberMe?: boolean;
};

type Candidate = {
  portal: "admin" | "customer";
  id: string;
  username: string;
  email: string;
  role: string;
  displayName: string;
  projectId: string | null;
  passwordHash: string;
};

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function passwordMatches(password: string, storedHash: string) {
  const provided = Buffer.from(createHash("sha256").update(password, "utf8").digest("hex"));
  const stored = Buffer.from(storedHash.toLowerCase());
  return provided.length === stored.length && timingSafeEqual(provided, stored);
}

/** Tài khoản khớp tên đăng nhập / email (quản trị trước, khách hàng sau), chưa xét mật khẩu. */
async function findCandidates(identifier: string, portal: Body["portal"]): Promise<Candidate[]> {
  const list: Candidate[] = [];
  const read = (row: Record<string, unknown>, rowPortal: "admin" | "customer") =>
    list.push({
      portal: rowPortal,
      id: String(row.id),
      username: String(row.username ?? ""),
      email: String(row.email ?? ""),
      role: String(row.role ?? ""),
      displayName: String(row.displayName ?? row.username ?? ""),
      projectId: row.projectId == null ? null : String(row.projectId),
      passwordHash: String(row.passwordHash ?? ""),
    });
  if (portal !== "customer") {
    const rows = await queryRows<Record<string, unknown>>(
      `SELECT id, username, email, role, username AS displayName, NULL AS projectId, password_hash AS passwordHash
         FROM accounts WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?) LIMIT 5`,
      [identifier, identifier],
    );
    for (const row of rows) read(row, "admin");
  }
  if (portal !== "admin") {
    await ensureCustomerAccountsSchema();
    const rows = await queryRows<Record<string, unknown>>(
      `SELECT id, username, email, COALESCE(role, 'Admin') AS role, display_name AS displayName,
              project_id AS projectId, password_hash AS passwordHash
         FROM customer_accounts WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?) LIMIT 5`,
      [identifier, identifier],
    );
    for (const row of rows) read(row, "customer");
  }
  return list;
}

function tooMany(retryAfter: number) {
  return Response.json(
    { error: `Đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ${waitText(retryAfter)}.`, retryAfter },
    { status: 429, headers: { "Retry-After": String(retryAfter) } },
  );
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => null)) as Body | null;
    const identifier = typeof body?.identifier === "string" ? body.identifier.trim() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    if (!body || !identifier || !password || identifier.length > 255 || password.length > 1000) {
      return Response.json({ error: "Vui lòng nhập tài khoản và mật khẩu." }, { status: 400 });
    }
    const portal = body.portal === "admin" || body.portal === "customer" ? body.portal : undefined;

    const cookieStore = await cookies();
    const deviceToken = cookieStore.get(DEVICE_COOKIE)?.value;
    // Đếm trên mọi tài khoản khớp tên (không phân biệt cổng đăng nhập) để đổi cổng không lách được giới hạn.
    const matches = await findCandidates(identifier, undefined);
    const accounts = matches.length
      ? matches.map((item) => ({ key: `${item.portal === "admin" ? "a" : "c"}:${item.id}`, label: item.username }))
      : [unknownAccount(identifier)];
    const attempt = await reserveAttempt(await guardContext(request.headers, accounts, deviceToken));
    if (attempt.blocked) return tooMany(attempt.retryAfter);

    const account = matches.find(
      (item) =>
        (!portal || item.portal === portal) &&
        (item.portal === "admin" || !body.projectId || item.projectId === body.projectId) &&
        passwordMatches(password, item.passwordHash),
    );
    if (!account) {
      if (attempt.retryAfter > 0) return tooMany(attempt.retryAfter);
      return Response.json(
        {
          error: attempt.remaining <= 2 ? `${WRONG} Còn ${attempt.remaining} lần thử.` : WRONG,
          remaining: attempt.remaining,
        },
        { status: 401 },
      );
    }
    const accountKey = `${account.portal === "admin" ? "a" : "c"}:${account.id}`;
    await releaseAttempt(attempt, accountKey);

    const token = randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + (body.rememberMe === false ? 24 : SESSION_DAYS * 24) * 60 * 60 * 1000);
    await emsDb.execute(
      `INSERT INTO auth_sessions (token_hash, portal, user_id, project_id, expires_at)
       VALUES (?, ?, ?, ?, ?)`,
      [hashToken(token), account.portal, account.id, account.projectId ?? null, expiresAt],
    );

    const cookieOptions = {
      httpOnly: true,
      sameSite: "lax" as const,
      secure: process.env.NODE_ENV === "production",
      path: "/",
    };
    cookieStore.set(SESSION_COOKIE, token, { ...cookieOptions, expires: expiresAt });
    // Nhớ máy này cho tài khoản này: có bộ đếm riêng, không bị kẻ khác dò mật khẩu làm chặn lây.
    const device = await rememberDevice(accountKey, deviceToken).catch(() => null);
    if (device) cookieStore.set(DEVICE_COOKIE, device, { ...cookieOptions, maxAge: DEVICE_MAX_AGE });

    const role = account.portal === "admin" ? normalizeAccountRole(account.role) : account.role;
    let managedProjectIds: string[] | undefined;
    let roleInfo: { name: string; permissions: string[] } | undefined;
    if (account.portal === "admin") {
      roleInfo = await resolveRole(role);
      await ensureAccountProjectsSchema();
      const projectRows = await queryRows<{ projectId: string }>(
        "SELECT project_id AS projectId FROM account_projects WHERE account_id = ? ORDER BY project_id",
        [account.id],
      );
      managedProjectIds = projectRows.map((item) => String(item.projectId));
    }

    return Response.json({
      session: {
        portal: account.portal,
        userId: account.id,
        username: account.username,
        displayName: account.displayName,
        email: account.email,
        role,
        ...(roleInfo ? { roleName: roleInfo.name, permissions: roleInfo.permissions } : {}),
        ...(account.projectId ? { projectId: account.projectId } : {}),
        ...(managedProjectIds !== undefined ? { managedProjectIds } : {}),
      },
    });
  } catch (error) {
    console.error("Auth login error", error);
    return Response.json({ error: "Không thể đăng nhập lúc này." }, { status: 500 });
  }
}
