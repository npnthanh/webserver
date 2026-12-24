import { NextRequest } from "next/server";
import {
  clearMeterThreshold,
  clearProjectThreshold,
  deleteGatewayThreshold,
  getGatewayConsole,
  getProjectGatewayAlertView,
  saveProjectThreshold,
  saveGatewayConfig,
  saveGatewayThreshold,
} from "@/lib/gateway-store";
import { getMacSettings, saveMacSettings, type MacMode } from "@/lib/gateway-mac";
import { clearRejects, getRejectSummary, saveRejectCapMb } from "@/lib/gateway-rejects";

import { authorizeGatewayConsole, authorizeGatewayWrite, authorizeProjectGatewayRead } from "@/lib/server-access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function badRequest(message: string) {
  return Response.json({ error: message }, { status: 400 });
}

function isoParam(value: string | null) {
  if (!value) return undefined;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}

export async function GET(request: NextRequest) {
  try {
    // Trang Cảnh báo của một dự án: chỉ đồng hồ thuộc dự án đó (không lộ gateway / ngưỡng của dự án khác).
    const projectId = request.nextUrl.searchParams.get("projectId")?.trim();
    if (projectId) {
      const blocked = await authorizeProjectGatewayRead(projectId);
      if (blocked) return blocked;
      return Response.json(await getProjectGatewayAlertView(projectId));
    }
    const access = await authorizeGatewayConsole(request.headers);
    if ("response" in access) return access.response;
    // Trang Gateway (view=devices) không hiện gói tin / nhật ký: khỏi đếm và gửi kèm, trang mở nhanh hơn nhiều.
    const dataPromise = getGatewayConsole({
      devicesOnly: request.nextUrl.searchParams.get("view") === "devices",
      from: isoParam(request.nextUrl.searchParams.get("from")),
      to: isoParam(request.nextUrl.searchParams.get("to")),
      gatewayId: request.nextUrl.searchParams.get("gatewayId")?.trim() || undefined,
    });
    // Vùng bản tin lỗi: chỉ trang Gateway xin (rejects=1), người có quyền xem nhật ký gateway.
    const rejectsPromise =
      access.packets && request.nextUrl.searchParams.get("rejects") === "1"
        ? getRejectSummary({
            page: Number(request.nextUrl.searchParams.get("rejectsPage")) || 1,
            size: Number(request.nextUrl.searchParams.get("rejectsSize")) || 20,
          })
        : undefined;
    const [data, mac, rejects] = await Promise.all([dataPromise, getMacSettings(), rejectsPromise]);
    return Response.json({
      rejects,
      ...data,
      // Khoá MAC chỉ trả cho người được sửa gateway (không trả qua sync token).
      mac: { mode: mac.mode, keySet: Boolean(mac.key), key: access.secrets ? mac.key : null },
      // Mật khẩu WiFi và khoá HMAC chỉ trả cho người được sửa gateway.
      gateways: access.secrets ? data.gateways : data.gateways.map((item) => ({ ...item, passWifi: null, hmacSecret: null })),
      ...(access.packets ? {} : { packets: [], logs: [] }),
    });
  } catch (error) {
    console.error("Gateway console error", error);
    return Response.json({ error: "Không thể tải dữ liệu gateway." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const blocked = await authorizeGatewayWrite(body);
    if (blocked) return blocked;
    const action = typeof body.action === "string" ? body.action : "";

    if (action === "config") {
      const gatewayId = text(body.gatewayId);
      const timeUpdate = Number(body.timeUpdate);
      if (!gatewayId) return badRequest("Cần gatewayId.");
      if (!Number.isInteger(timeUpdate) || timeUpdate < 1 || timeUpdate > 86400) {
        return badRequest("TimeUpdate phải là số giây từ 1 đến 86400.");
      }
      const hmacSecret =
        body.hmacSecret === undefined
          ? undefined
          : body.hmacSecret === null || body.hmacSecret === ""
            ? null
            : text(body.hmacSecret);
      await saveGatewayConfig({
        gatewayId,
        wifi: optionalText(body.wifi),
        passWifi: optionalText(body.passWifi),
        timeUpdate,
        hmacSecret,
      });
      return Response.json({ ok: true });
    }

    if (action === "mac") {
      const mode = body.mode;
      if (mode !== "off" && mode !== "verify" && mode !== "required") return badRequest("Chế độ kiểm MAC không hợp lệ.");
      const key =
        body.key === undefined ? undefined : body.key === null || body.key === "" ? null : text(body.key);
      if (key && key.length > 256) return badRequest("Khoá MAC quá dài (tối đa 256 ký tự).");
      const current = await getMacSettings();
      const nextKey = key === undefined ? current.key : key;
      if (mode !== "off" && !nextKey) return badRequest("Cần nhập khoá MAC trước khi bật kiểm tra.");
      const saved = await saveMacSettings({ key, mode: mode as MacMode });
      return Response.json({ ok: true, mac: { mode: saved.mode, keySet: Boolean(saved.key) } });
    }

    if (action === "reject-cap") {
      const mb = await saveRejectCapMb(body.mb);
      return Response.json({ ok: true, mb });
    }

    if (action === "reject-clear") {
      await clearRejects();
      return Response.json({ ok: true });
    }

    if (action === "threshold") {
      const parameterName = text(body.parameterName);
      const minValue = optionalNumber(body.minValue);
      const maxValue = optionalNumber(body.maxValue);
      if (!parameterName) return badRequest("Cần tên tham số trong values.");
      if (minValue == null && maxValue == null) return badRequest("Cần nhập Min hoặc Max.");
      if (minValue != null && maxValue != null && minValue > maxValue) {
        return badRequest("Min không được lớn hơn Max.");
      }
      await saveGatewayThreshold({
        gatewayId: text(body.gatewayId),
        meterModel: text(body.meterModel),
        meterId: text(body.meterId),
        parameterName,
        minValue,
        maxValue,
      });
      return Response.json({ ok: true });
    }

    if (action === "project-threshold") {
      const projectId = text(body.projectId);
      const parameterName = text(body.parameterName);
      const minValue = optionalNumber(body.minValue);
      const maxValue = optionalNumber(body.maxValue);
      if (!projectId || !parameterName) return badRequest("Thiếu dự án hoặc tham số.");
      if (minValue == null && maxValue == null) return badRequest("Cần nhập Min hoặc Max.");
      if (minValue != null && maxValue != null && minValue > maxValue) return badRequest("Min không được lớn hơn Max.");
      const meters = await saveProjectThreshold({ projectId, parameterName, minValue, maxValue });
      return Response.json({ ok: true, meters });
    }

    if (action === "project-clear-threshold") {
      const projectId = text(body.projectId);
      const parameterName = text(body.parameterName);
      if (!projectId || !parameterName) return badRequest("Thiếu dự án hoặc tham số.");
      await clearProjectThreshold(projectId, parameterName);
      return Response.json({ ok: true });
    }

    if (action === "clear-threshold") {
      const meterId = text(body.meterId);
      const parameterName = text(body.parameterName);
      if (!meterId || !parameterName) return badRequest("Thiếu đồng hồ hoặc tham số.");
      await clearMeterThreshold(meterId, parameterName);
      return Response.json({ ok: true });
    }

    if (action === "delete-threshold") {
      const id = Number(body.id);
      if (!Number.isInteger(id) || id < 1) return badRequest("Thiếu id ngưỡng.");
      await deleteGatewayThreshold(id);
      return Response.json({ ok: true });
    }

    return badRequest("Thao tác không hợp lệ.");
  } catch (error) {
    console.error("Gateway console save error", error);
    return Response.json({ error: "Không thể lưu cấu hình gateway." }, { status: 500 });
  }
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function optionalText(value: unknown) {
  const result = text(value);
  return result || null;
}

function optionalNumber(value: unknown) {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}
