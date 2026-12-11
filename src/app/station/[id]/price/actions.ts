"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { formNum, requireStation } from "@/lib/station-guard";
import { loadStationSetup } from "@/lib/station";
import { loadShiftPriceChanges } from "@/lib/station-data";
import { round3 } from "@/lib/station-calc";

export type PriceState = { ok: boolean; message: string; n?: number } | null;

const MIGRATION = "Админ: Supabase дээр 0026_price_change_act.sql migration-ийг ажиллуулна уу.";

/** Үнэ өөрчлөгдсөн хошууны шинэ үнэ эхэлсэн милл заалтыг нээлттэй ээлжинд бичнэ */
export async function addPriceChange(prev: PriceState, f: FormData): Promise<PriceState> {
  const ctx = await requireStation(f);
  if ("error" in ctx) return { ok: false, message: ctx.error };
  const { emp, branchId } = ctx;
  const db = createAdminClient();

  const { data: shift } = await db.from("station_shifts").select("id, opened_at").eq("branch_id", branchId).eq("status", "open").maybeSingle();
  if (!shift) return { ok: false, message: "Ээлж нээгээгүй байна." };

  const { nozzles } = await loadStationSetup(emp.organization_id, branchId);
  const n = nozzles.find((x) => x.id === String(f.get("nozzle_id") ?? ""));
  if (!n) return { ok: false, message: "Хошуугаа сонгоно уу." };
  const { data: rd } = await db.from("shift_readings").select("start_reading").eq("shift_id", shift.id).eq("nozzle_id", n.id).maybeSingle();
  if (!rd) return { ok: false, message: `${n.name}: энэ ээлжийг нээхэд бүртгэгдээгүй хошуу байна.` };

  const pc = await loadShiftPriceChanges(emp.organization_id, branchId, shift);
  if (pc.missing) return { ok: false, message: MIGRATION };
  const changed = pc.fuels.get(n.fuel.id);
  if (!changed) return { ok: false, message: `${n.fuel.name}-ийн үнэ энэ ээлжид өөрчлөгдөөгүй байна.` };
  if (pc.changes.has(n.id)) return { ok: false, message: `${n.name}: заалт аль хэдийн бичсэн байна. Засах бол устгаад дахин бичнэ үү.` };

  const reading = formNum(f, "reading");
  if (reading == null || reading < 0) return { ok: false, message: "Милл заалтаа оруулна уу." };
  const start = Number(rd.start_reading);
  if (reading < start) return { ok: false, message: `Заалт (${reading}) ээлжийн эхлэх заалтаас (${start}) бага байна.` };

  const { error } = await db.from("station_price_changes").insert({
    organization_id: emp.organization_id,
    branch_id: branchId,
    shift_id: shift.id,
    nozzle_id: n.id,
    fuel_type_id: n.fuel.id,
    history_id: changed.history_id,
    nozzle_name: n.name,
    product: n.fuel.name,
    reading: round3(reading),
    old_price: changed.old_price ?? n.fuel.price,
    new_price: n.fuel.price,
    note: String(f.get("note") ?? "").trim().slice(0, 300) || null,
    created_by: emp.id,
  });
  if (error) {
    if (/duplicate|unique/i.test(error.message)) return { ok: false, message: `${n.name}: заалт аль хэдийн бичсэн байна.` };
    return { ok: false, message: /relation|schema cache|does not exist/i.test(error.message) ? MIGRATION : "Хадгалж чадсангүй. Дахин оролдоно уу." };
  }
  revalidatePath(`/station/${branchId}/price`);
  revalidatePath(`/station/${branchId}`);
  return { ok: true, message: `${n.name}: ${round3(reading)}-аас ${n.fuel.price}₮ (өмнө ${changed.old_price ?? "?"}₮).`, n: (prev?.n ?? 0) + 1 };
}

/** Нээлттэй ээлжийн заалтыг устгана */
export async function deletePriceChange(f: FormData): Promise<void> {
  const ctx = await requireStation(f);
  if ("error" in ctx) return;
  const db = createAdminClient();
  const { data } = await db
    .from("station_price_changes")
    .select("id, shift:station_shifts!inner(status)")
    .eq("id", String(f.get("id") ?? ""))
    .eq("branch_id", ctx.branchId)
    .maybeSingle();
  const row = data as unknown as { id: string; shift: { status: string } } | null;
  if (!row || row.shift.status !== "open") return;
  await db.from("station_price_changes").delete().eq("id", row.id);
  revalidatePath(`/station/${ctx.branchId}/price`);
  revalidatePath(`/station/${ctx.branchId}`);
}
