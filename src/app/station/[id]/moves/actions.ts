"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { formNum, requireStation } from "@/lib/station-guard";
import { loadStationSetup } from "@/lib/station";
import { round2, round3 } from "@/lib/station-calc";
import { isMoveKind, MOVE_META } from "@/lib/fuel-moves";

export type MoveState = { ok: boolean; message: string; n?: number } | null;

const MIGRATION = "Админ: Supabase дээр 0024_fuel_moves.sql migration-ийг ажиллуулна уу.";
const text = (f: FormData, k: string, max = 200) => String(f.get(k) ?? "").trim().slice(0, max) || null;

/** Залин / дотоод хэрэгцээ / гэрээт борлуулалтыг нээлттэй ээлжинд бүртгэнэ */
export async function addMove(prev: MoveState, f: FormData): Promise<MoveState> {
  const ctx = await requireStation(f);
  if ("error" in ctx) return { ok: false, message: ctx.error };
  const { emp, branchId } = ctx;
  const kind = String(f.get("kind") ?? "");
  if (!isMoveKind(kind)) return { ok: false, message: "Бүртгэлийн төрөл буруу." };
  const db = createAdminClient();

  const { data: shift } = await db.from("station_shifts").select("id").eq("branch_id", branchId).eq("status", "open").maybeSingle();
  if (!shift) return { ok: false, message: "Ээлж нээгээгүй байна. Эхлээд «Ээлж» цэснээс ээлжээ нээнэ үү." };

  const { nozzles } = await loadStationSetup(emp.organization_id, branchId);
  const n = nozzles.find((x) => x.id === String(f.get("nozzle_id") ?? ""));
  if (!n) return { ok: false, message: "Хошуугаа сонгоно уу." };
  const { data: reading } = await db.from("shift_readings").select("id").eq("shift_id", shift.id).eq("nozzle_id", n.id).maybeSingle();
  if (!reading) return { ok: false, message: `${n.name}: энэ ээлжийг нээхэд бүртгэгдээгүй хошуу байна.` };

  const liters = formNum(f, "liters");
  if (liters == null || liters <= 0) return { ok: false, message: "Литрээ оруулна уу." };
  if (liters > 100000) return { ok: false, message: "Литр хэт их байна." };

  const row: Record<string, unknown> = {
    organization_id: emp.organization_id,
    branch_id: branchId,
    shift_id: shift.id,
    kind,
    nozzle_id: n.id,
    tank_id: n.tank_id,
    fuel_type_id: n.fuel.id,
    nozzle_name: n.name,
    product: n.fuel.name,
    liters: round3(liters),
    price: n.fuel.price,
    amount: round2(liters * n.fuel.price),
    driver: text(f, "driver"),
    plate: text(f, "plate", 30)?.toUpperCase() ?? null,
    doc_no: text(f, "doc_no", 60),
    note: text(f, "note", 500),
    created_by: emp.id,
  };

  if (kind === "test") {
    const meter = formNum(f, "meter_liters");
    if (meter == null || meter <= 0) return { ok: false, message: "Тоолуураар гарсан литрээ оруулна уу." };
    if (meter > 100000) return { ok: false, message: "Тоолуурын литр хэт их байна." };
    row.meter_liters = round3(meter);
    row.measure_no = text(f, "measure_no", 60);
  } else if (kind === "internal") {
    row.purpose = text(f, "purpose");
    if (!row.purpose) return { ok: false, message: "Зориулалтаа бичнэ үү (ж: албаны машин, генератор)." };
    row.approver = text(f, "approver");
  } else {
    const customerId = String(f.get("customer_id") ?? "");
    if (customerId) {
      const { data: c } = await db.from("customers").select("id, name").eq("id", customerId).eq("organization_id", emp.organization_id).maybeSingle();
      if (!c) return { ok: false, message: "Харилцагч олдсонгүй." };
      row.customer_id = c.id;
      row.company = c.name;
    } else row.company = text(f, "company");
    if (!row.company) return { ok: false, message: "Харилцагчаа сонгох эсвэл нэрийг бичнэ үү." };
  }

  const { error } = await db.from("station_fuel_moves").insert(row);
  if (error) return { ok: false, message: /relation|schema cache|does not exist/i.test(error.message) ? MIGRATION : "Хадгалж чадсангүй. Дахин оролдоно уу." };

  revalidatePath(`/station/${branchId}/${MOVE_META[kind].path}`);
  revalidatePath(`/station/${branchId}`);
  const shown = kind === "test" ? `тоолуур ${row.meter_liters} л, мерник ${round3(liters)} л` : `${round3(liters)} л`;
  return { ok: true, message: `${MOVE_META[kind].title}: ${n.name} · ${shown} бүртгэлээ.`, n: (prev?.n ?? 0) + 1 };
}

/** Нээлттэй ээлжийн бүртгэлийг устгана (хаагдсан ээлжийнх засагдахгүй) */
export async function deleteMove(f: FormData): Promise<void> {
  const ctx = await requireStation(f);
  if ("error" in ctx) return;
  const db = createAdminClient();
  const id = String(f.get("id") ?? "");
  const { data } = await db
    .from("station_fuel_moves")
    .select("id, kind, shift:station_shifts!inner(status)")
    .eq("id", id)
    .eq("branch_id", ctx.branchId)
    .eq("organization_id", ctx.emp.organization_id)
    .maybeSingle();
  const row = data as unknown as { id: string; kind: string; shift: { status: string } } | null;
  if (!row || row.shift.status !== "open") return;
  await db.from("station_fuel_moves").delete().eq("id", row.id);
  if (isMoveKind(row.kind)) revalidatePath(`/station/${ctx.branchId}/${MOVE_META[row.kind].path}`);
  revalidatePath(`/station/${ctx.branchId}`);
}
