import { NextRequest } from "next/server";
import { packSeries } from "@/lib/chart-series";
import {
  getProjectChartIndex,
  getProjectGatewayDailyEnergy,
  getProjectGatewayDailyRange,
  getProjectGatewayEnergySlots,
  getProjectGatewayLatest,
  getProjectGatewaySeries,
} from "@/lib/gateway-store";

import { normalizeDashQuery } from "@/lib/dashboard-data";
import { authorizeGatewaySeries } from "@/lib/server-access";
import { getProjectDashboard } from "@/lib/server-dashboard";
import { compressedJson } from "@/lib/server-json";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Danh sách cách nhau bằng dấu phẩy; không gửi tham số = không lọc. */
function listParam(request: NextRequest, name: string) {
  const raw = request.nextUrl.searchParams.get(name);
  if (raw === null) return undefined;
  return [...new Set(raw.split(",").map((item) => item.trim()).filter(Boolean))].slice(0, 500).sort();
}

export async function GET(request: NextRequest) {
  const projectId = request.nextUrl.searchParams.get("projectId")?.trim() ?? "";
  if (!projectId) {
    return Response.json({ error: "Thiếu mã dự án." }, { status: 400 });
  }
  try {
    const blocked = await authorizeGatewaySeries(request.headers, projectId);
    if (blocked) return blocked;
  } catch (error) {
    console.error("Gateway series auth error", error);
    return Response.json({ error: "Không thể kiểm tra phiên đăng nhập." }, { status: 500 });
  }
  const year = Number(request.nextUrl.searchParams.get("year"));
  const month = Number(request.nextUrl.searchParams.get("month"));
  const from = request.nextUrl.searchParams.get("from") ?? "";
  const to = request.nextUrl.searchParams.get("to") ?? "";
  const summary = request.nextUrl.searchParams.get("summary");
  const limitParam = request.nextUrl.searchParams.get("limit");
  const limit = limitParam == null ? Number.NaN : Number(limitParam);
  const civilDate = /^\d{4}-\d{2}-\d{2}$/;
  try {
    if (summary === "latest") {
      const latest = await getProjectGatewayLatest(projectId);
      return compressedJson(request, latest);
    }
    if (Number.isInteger(year) && Number.isInteger(month) && month >= 1 && month <= 12) {
      const summary = await getProjectGatewayDailyEnergy(projectId, year, month);
      return compressedJson(request, summary);
    }
    if (civilDate.test(from) && civilDate.test(to) && summary === "day") {
      const days = await getProjectGatewayDailyRange(projectId, from, to);
      return compressedJson(request, days);
    }
    if (civilDate.test(from) && civilDate.test(to) && summary === "slot") {
      const slotMinutes = request.nextUrl.searchParams.get("slotMinutes") === "15" ? 15 : 30;
      const slots = await getProjectGatewayEnergySlots(projectId, from, to, slotMinutes);
      return compressedJson(request, slots);
    }
    if (civilDate.test(from) && civilDate.test(to) && summary === "index") {
      return compressedJson(request, await getProjectChartIndex(projectId, from, to));
    }
    const points = listParam(request, "points");
    const keys = listParam(request, "keys");
    const samples = await getProjectGatewaySeries(projectId, {
      points,
      keys,
      from: civilDate.test(from) ? from : undefined,
      to: civilDate.test(to) ? to : undefined,
      limit: Number.isFinite(limit) && limit > 0 ? limit : undefined,
      after: request.nextUrl.searchParams.get("after") || undefined,
    });
    if (request.nextUrl.searchParams.get("format") === "columns" && keys) {
      const byPoint = new Map<string, typeof samples>();
      for (const sample of samples) {
        const list = byPoint.get(sample.meterPointId);
        if (list) list.push(sample);
        else byPoint.set(sample.meterPointId, [sample]);
      }
      return compressedJson(request, [...byPoint].map(([id, rows]) => packSeries(id, rows, keys)));
    }
    return compressedJson(request, samples);
  } catch (error) {
    console.error("Project gateway series error", error);
    return Response.json({ error: "Không thể tải dữ liệu gateway của dự án." }, { status: 500 });
  }
}

/**
 * Số liệu trang chủ dự án (chỉ đọc). Dùng POST vì danh sách thông số / điểm đo cần tính có thể dài hơn giới hạn của URL.
 * Body: { projectId, year, month, query }.
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const projectId = typeof body?.projectId === "string" ? body.projectId.trim() : "";
  const year = Number(body?.year);
  const month = Number(body?.month);
  if (!projectId) return Response.json({ error: "Thiếu mã dự án." }, { status: 400 });
  try {
    const blocked = await authorizeGatewaySeries(request.headers, projectId);
    if (blocked) return blocked;
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      return Response.json({ error: "Tháng không hợp lệ." }, { status: 400 });
    }
    return compressedJson(request, await getProjectDashboard(projectId, year, month, normalizeDashQuery(body?.query)));
  } catch (error) {
    console.error("Project dashboard error", error);
    return Response.json({ error: "Không thể tải số liệu trang chủ." }, { status: 500 });
  }
}
