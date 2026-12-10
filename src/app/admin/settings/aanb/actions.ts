"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchToken, loadAanbSettings, sendPending } from "@/lib/aanb";
import { isHHMM } from "@/lib/aanb-schedule";

/** ААНБ илгээлтийн тохиргоо — зөвхөн админ (Удирдлага → Тохиргоо → ААНБ илгээлт) */

const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();

/** Станц (ШТС салбар) нь энэ байгууллагынх эсэх */
async function ownStation(orgId: string, id: string) {
  const { data } = await createAdminClient().from("units").select("id").eq("id", id).eq("organization_id", orgId).eq("is_station", true).maybeSingle();
  return !!data;
}

const PAGE = "/admin/settings/aanb";

// ---------------- ААНБ: станцын код, агуулах эсэх, савны дугаар ----------------
export async function saveStationAanb(f: FormData) {
  const me = await requireAdmin();
  const db = createAdminClient();
  const stationId = s(f, "station_id");
  if (!(await ownStation(me.organization_id, stationId))) return;
  await db
    .from("units")
    .update({ aanb_code: s(f, "aanb_code").slice(0, 30) || null, is_depot: f.get("is_depot") === "on" })
    .eq("id", stationId)
    .eq("organization_id", me.organization_id);
  const { data: tanks } = await db.from("station_tanks").select("id").eq("branch_id", stationId);
  for (const t of tanks ?? []) {
    const key = `tank_no_${t.id}`;
    if (!f.has(key)) continue;
    const no = s(f, key);
    if (no && !/^\d{1,10}$/.test(no)) continue; // ААНБ: зөвхөн цифр
    await db.from("station_tanks").update({ tank_no: no || null }).eq("id", t.id).eq("branch_id", stationId);
  }
  revalidatePath(PAGE);
  revalidatePath("/station", "layout");
}

// ---------------- ААНБ: автомат илгээлт ----------------
export async function saveAanbAuto(_p: AanbActionState, f: FormData): Promise<AanbActionState> {
  const me = await requireAdmin();
  const on = f.get("auto_send") === "on";
  const time = s(f, "auto_time");
  if (!isHHMM(time)) return { ok: false, message: "Цагийг ЦЦ:ММ хэлбэрээр бичнэ үү (жнь 09:00)." };
  const db = createAdminClient();
  const { data: cur } = await db.from("aanb_settings").select("organization_id").eq("organization_id", me.organization_id).maybeSingle();
  const row = { auto_send: on, auto_time: time, updated_at: new Date().toISOString() };
  const { error } = cur
    ? await db.from("aanb_settings").update(row).eq("organization_id", me.organization_id)
    : await db.from("aanb_settings").insert({ organization_id: me.organization_id, ...row });
  if (error)
    return {
      ok: false,
      message: error.message.includes("auto_")
        ? "Баазад автомат илгээлтийн багана алга. supabase/migrations/0021_aanb_auto_send.sql-ийг Supabase SQL Editor дээр ажиллуулна уу."
        : error.message,
    };
  revalidatePath(PAGE);
  return { ok: true, message: on ? `Өдөр бүр ${time}-д (УБ цаг) автоматаар илгээнэ.` : "Автомат илгээлт унтарлаа." };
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
      client_id: s(f, "client_id").slice(0, 200),
      teams_webhook_url: url("teams_webhook_url"),
      show_level: f.get("show_level") === "on",
      show_sg: f.get("show_sg") === "on",
      show_temp: f.get("show_temp") === "on",
      updated_at: new Date().toISOString(),
    });
  revalidatePath(PAGE);
  revalidatePath("/station", "layout");
}

export type AanbActionState = { ok: boolean; message: string } | null;

/** Илгээгээгүй хэмжилтийг одоо ААНБ руу илгээх */
export async function sendAanbNow(): Promise<AanbActionState> {
  const me = await requireAdmin();
  try {
    const r = await sendPending(me.organization_id);
    revalidatePath(PAGE);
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
