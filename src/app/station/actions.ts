"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchToken, loadAanbSettings, sendPending } from "@/lib/aanb";

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const num = (f: FormData, k: string) => {
  const v = s(f, k).replace(/[\s,]/g, "");
  if (v === "") return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

/** Станц (ШТС салбар) нь энэ байгууллагынх эсэх */
async function ownStation(orgId: string, id: string) {
  const { data } = await createAdminClient().from("units").select("id").eq("id", id).eq("organization_id", orgId).eq("is_station", true).maybeSingle();
  return !!data;
}

// ---------------- Шатахууны төрөл, үнэ (бүх станцад нийтлэг) ----------------
export async function saveFuelType(f: FormData) {
  const me = await requireAdmin();
  const name = s(f, "name");
  const price = num(f, "price");
  if (!name || price == null || price < 0) return;
  const db = createAdminClient();
  const id = s(f, "id");
  const row = { name, price, is_active: id ? f.get("is_active") === "on" : true };
  if (id) await db.from("fuel_types").update(row).eq("id", id).eq("organization_id", me.organization_id);
  else await db.from("fuel_types").insert({ ...row, organization_id: me.organization_id });
  revalidatePath("/station", "layout");
}

// ---------------- Сав, хошуу (ээлжийн түүхэнд холбогдсон тул устгахгүй, идэвхгүй болгоно) ----------------
export async function saveTank(f: FormData) {
  const me = await requireAdmin();
  const db = createAdminClient();
  const stationId = s(f, "station_id");
  if (!(await ownStation(me.organization_id, stationId))) return;
  const id = s(f, "id");
  const name = s(f, "name");
  const fuelId = s(f, "fuel_type_id");
  if (!name || !fuelId) return;
  const { data: fuel } = await db.from("fuel_types").select("id").eq("id", fuelId).eq("organization_id", me.organization_id).maybeSingle();
  if (!fuel) return;
  const row = { name, fuel_type_id: fuelId, capacity_liters: num(f, "capacity_liters"), is_active: id ? f.get("is_active") === "on" : true };
  if (id) await db.from("station_tanks").update(row).eq("id", id).eq("branch_id", stationId);
  else await db.from("station_tanks").insert({ ...row, organization_id: me.organization_id, branch_id: stationId });
  revalidatePath(`/station/${stationId}`, "layout");
}

export async function saveNozzle(f: FormData) {
  const me = await requireAdmin();
  const db = createAdminClient();
  const stationId = s(f, "station_id");
  if (!(await ownStation(me.organization_id, stationId))) return;
  const id = s(f, "id");
  const name = s(f, "name");
  const tankId = s(f, "tank_id");
  if (!name || !tankId) return;
  const { data: tank } = await db.from("station_tanks").select("id").eq("id", tankId).eq("branch_id", stationId).maybeSingle();
  if (!tank) return;
  const row = { name, tank_id: tankId, is_active: id ? f.get("is_active") === "on" : true };
  if (id) await db.from("station_nozzles").update(row).eq("id", id).eq("branch_id", stationId);
  else await db.from("station_nozzles").insert({ ...row, organization_id: me.organization_id, branch_id: stationId });
  revalidatePath(`/station/${stationId}`, "layout");
}

// ---------------- ААНБ: станцын код, агуулах эсэх, савны дугаар ----------------
export async function saveStationAanb(f: FormData) {
  const me = await requireAdmin();
  const db = createAdminClient();
  const stationId = s(f, "station_id");
  if (!(await ownStation(me.organization_id, stationId))) return;
  await db
    .from("units")
    .update({ aanb_code: s(f, "aanb_code").slice(0, 50) || null, is_depot: f.get("is_depot") === "on" })
    .eq("id", stationId)
    .eq("organization_id", me.organization_id);
  const { data: tanks } = await db.from("station_tanks").select("id").eq("branch_id", stationId);
  for (const t of tanks ?? []) {
    const key = `tank_no_${t.id}`;
    if (!f.has(key)) continue;
    await db.from("station_tanks").update({ tank_no: s(f, key).slice(0, 20) || null }).eq("id", t.id).eq("branch_id", stationId);
  }
  revalidatePath("/station", "layout");
}

// ---------------- ААНБ: төлбөрийн төрөл (терминал, Qpay, талон…) ----------------
export async function savePayType(f: FormData) {
  const me = await requireAdmin();
  const db = createAdminClient();
  const name = s(f, "name").slice(0, 100);
  if (!name) return;
  const branchId = s(f, "branch_id") || null;
  if (branchId && !(await ownStation(me.organization_id, branchId))) return;
  const kind = s(f, "kind") === "count" ? "count" : "amount";
  const calc = ["minus", "plus", "none"].includes(s(f, "calc")) ? s(f, "calc") : "minus";
  const id = s(f, "id");
  const row = {
    name,
    branch_id: branchId,
    kind,
    face_value: kind === "count" ? Math.max(0, num(f, "face_value") ?? 0) : 0,
    calc,
    sort: Math.trunc(num(f, "sort") ?? 0),
    is_active: id ? f.get("is_active") === "on" : true,
  };
  if (id) await db.from("station_pay_types").update(row).eq("id", id).eq("organization_id", me.organization_id);
  else await db.from("station_pay_types").insert({ ...row, organization_id: me.organization_id });
  revalidatePath("/station", "layout");
}

// ---------------- ААНБ: байгууллагын тохиргоо ----------------
export async function saveAanbSettings(f: FormData) {
  const me = await requireAdmin();
  const url = (k: string) => {
    const v = s(f, k);
    return /^https:\/\/\S+$/.test(v) ? v : "";
  };
  await createAdminClient()
    .from("aanb_settings")
    .upsert({
      organization_id: me.organization_id,
      auth_url: url("auth_url"),
      api_host: url("api_host").replace(/\/+$/, "") || "https://api.petroleum.mrpam.gov.mn",
      client_id: s(f, "client_id").slice(0, 200),
      company_code: s(f, "company_code").slice(0, 50),
      teams_webhook_url: url("teams_webhook_url"),
      show_level: f.get("show_level") === "on",
      show_sg: f.get("show_sg") === "on",
      show_temp: f.get("show_temp") === "on",
      updated_at: new Date().toISOString(),
    });
  revalidatePath("/station", "layout");
}

export type AanbActionState = { ok: boolean; message: string } | null;

/** Илгээгээгүй хэмжилтийг одоо ААНБ руу илгээх */
export async function sendAanbNow(): Promise<AanbActionState> {
  const me = await requireAdmin();
  try {
    const r = await sendPending(me.organization_id);
    revalidatePath("/station", "layout");
    return {
      ok: !r.note && r.rejected === 0,
      message: `Илгээх: ${r.total}, хүлээн авсан: ${r.accepted}, татгалзсан: ${r.rejected}${r.note ? `. Алдаа: ${r.note}` : ""}`,
    };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}

/** Холболт шалгах (token авах) */
export async function testAanbToken(): Promise<AanbActionState> {
  const me = await requireAdmin();
  try {
    const st = await loadAanbSettings(me.organization_id);
    if (!st) return { ok: false, message: "Эхлээд тохиргоогоо хадгална уу." };
    await fetchToken(st);
    return { ok: true, message: "✅ Token амжилттай авлаа. Холболт зөв байна." };
  } catch (e) {
    return { ok: false, message: (e as Error).message };
  }
}
