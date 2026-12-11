"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { formNum, requireStation } from "@/lib/station-guard";
import { loadStationSetup } from "@/lib/station";
import { round2, round3 } from "@/lib/station-calc";
import { isMoveKind, isTankMove, MOVE_META, type MoveKind } from "@/lib/fuel-moves";
import { can, type Perm } from "@/lib/permissions";
import { recalcClosedShift } from "@/lib/shift-recalc";

export type MoveState = { ok: boolean; message: string; n?: number } | null;

const MIGRATION = "Админ: Supabase дээр 0024_fuel_moves.sql migration-ийг ажиллуулна уу.";
const MIGRATION_25 = "Админ: Supabase дээр 0025_station_contract_customers.sql migration-ийг ажиллуулна уу.";
const MIGRATION_28 = "Админ: Supabase дээр 0028_transfer_act_import.sql migration-ийг ажиллуулна уу.";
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

  if (isTankMove(kind)) return addTankMove(prev, f, { emp, branchId, shiftId: shift.id, kind });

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
    const approverId = String(f.get("approver_id") ?? "");
    if (approverId) {
      const { data: a } = await db.from("employees").select("id, full_name").eq("id", approverId).eq("organization_id", emp.organization_id).maybeSingle();
      if (!a) return { ok: false, message: "Зөвшөөрсөн ажилтан олдсонгүй." };
      row.approver_id = a.id;
      row.approver = a.full_name;
    }
  } else {
    const ccId = String(f.get("contract_customer_id") ?? "");
    if (!ccId) return { ok: false, message: "Гэрээт харилцагчаа сонгоно уу." };
    const { data: c } = await db
      .from("station_contract_customers")
      .select("id, name, branch_id, is_active")
      .eq("id", ccId)
      .eq("organization_id", emp.organization_id)
      .maybeSingle();
    if (!c || !c.is_active || (c.branch_id && c.branch_id !== branchId)) return { ok: false, message: "Гэрээт харилцагч олдсонгүй." };
    row.contract_customer_id = c.id;
    row.company = c.name;
  }

  const { error } = await db.from("station_fuel_moves").insert(row);
  if (error) {
    const m = error.message;
    const msg = /contract_customer_id|approver_id/i.test(m) ? MIGRATION_25 : /relation|schema cache|does not exist/i.test(m) ? MIGRATION : "Хадгалж чадсангүй. Дахин оролдоно уу.";
    return { ok: false, message: msg };
  }

  revalidatePath(`/station/${branchId}/${MOVE_META[kind].path}`);
  revalidatePath(`/station/${branchId}`);
  const shown = kind === "test" ? `тоолуур ${row.meter_liters} л, мерник ${round3(liters)} л` : `${round3(liters)} л`;
  return { ok: true, message: `${MOVE_META[kind].title}: ${n.name} · ${shown} бүртгэлээ.`, n: (prev?.n ?? 0) + 1 };
}

type Ctx = { emp: { id: string; organization_id: string }; branchId: string; shiftId: string; kind: "transfer" | "act" };

/** Шилжүүлэг / акт: савнаас шууд (тоолуураар биш). Шилжүүлэг ШТС руу бол тэр станцын саванд орлого болно */
async function addTankMove(prev: MoveState, f: FormData, { emp, branchId, shiftId, kind }: Ctx): Promise<MoveState> {
  const db = createAdminClient();
  const { tanks } = await loadStationSetup(emp.organization_id, branchId);
  const t = tanks.find((x) => x.id === String(f.get("tank_id") ?? ""));
  if (!t) return { ok: false, message: "Саваа сонгоно уу." };
  const liters = formNum(f, "liters");
  if (liters == null || liters <= 0) return { ok: false, message: "Литрээ оруулна уу." };
  if (liters > 100000) return { ok: false, message: "Литр хэт их байна." };

  const row: Record<string, unknown> = {
    organization_id: emp.organization_id,
    branch_id: branchId,
    shift_id: shiftId,
    kind,
    tank_id: t.id,
    fuel_type_id: t.fuel.id,
    product: t.fuel.name,
    liters: round3(liters),
    price: t.fuel.price,
    amount: round2(liters * t.fuel.price),
    driver: text(f, "driver"),
    plate: text(f, "plate", 30)?.toUpperCase() ?? null,
    doc_no: text(f, "doc_no", 60),
    note: text(f, "note", 500),
    created_by: emp.id,
  };

  let target: { id: string; name: string; is_station: boolean } | null = null;
  let targetTank: { id: string; name: string } | null = null;
  if (kind === "act") {
    row.purpose = text(f, "purpose");
    if (!row.purpose) return { ok: false, message: "Актын шалтгаанаа бичнэ үү (ж: асгарсан, чанаргүй)." };
  } else {
    const { data: u } = await db
      .from("units")
      .select("id, name, is_station")
      .eq("id", String(f.get("target_branch_id") ?? ""))
      .eq("organization_id", emp.organization_id)
      .eq("is_active", true)
      .maybeSingle();
    if (!u || u.id === branchId) return { ok: false, message: "Хаашаа шилжүүлэхээ сонгоно уу." };
    target = { id: u.id as string, name: u.name as string, is_station: !!u.is_station };
    row.target_branch_id = u.id;
    row.target_name = u.name;
    if (u.is_station) {
      const { data: tt } = await db
        .from("station_tanks")
        .select("id, name")
        .eq("id", String(f.get("target_tank_id") ?? ""))
        .eq("branch_id", u.id)
        .eq("is_active", true)
        .maybeSingle();
      if (!tt) return { ok: false, message: `${u.name}: хүлээн авах савыг сонгоно уу.` };
      targetTank = tt;
      row.target_tank_id = tt.id;
    }
  }

  const { data: ins, error } = await db.from("station_fuel_moves").insert(row).select("id").single();
  if (error) return { ok: false, message: /relation|schema cache|does not exist|column|check constraint/i.test(error.message) ? MIGRATION_28 : "Хадгалж чадсангүй. Дахин оролдоно уу." };

  // ШТС руу: хүлээн авагч станцын саванд орлого (тэр станц нээлттэй ээлжтэй бол түүнд холбоно)
  if (target?.is_station && targetTank) {
    const { data: st } = await db.from("units").select("name").eq("id", branchId).maybeSingle();
    const { data: tOpen } = await db.from("station_shifts").select("id").eq("branch_id", target.id).eq("status", "open").maybeSingle();
    const { data: rec, error: rErr } = await db
      .from("fuel_receipts")
      .insert({
        organization_id: emp.organization_id,
        branch_id: target.id,
        tank_id: targetTank.id,
        shift_id: tOpen?.id ?? null,
        liters: round3(liters),
        doc_no: row.doc_no,
        supplier: `${st?.name ?? "ШТС"} — шилжүүлэг`,
        received_by: emp.id,
        source_move_id: ins.id,
      })
      .select("id")
      .single();
    if (rErr) {
      await db.from("station_fuel_moves").delete().eq("id", ins.id);
      return { ok: false, message: `${target.name}-д орлого бичиж чадсангүй. Дахин оролдоно уу.` };
    }
    await db.from("station_fuel_moves").update({ receipt_id: rec.id }).eq("id", ins.id);
    revalidatePath(`/station/${target.id}`);
  }

  revalidatePath(`/station/${branchId}/${MOVE_META[kind].path}`);
  revalidatePath(`/station/${branchId}`);
  const to = target ? ` → ${target.name}${targetTank ? ` (${targetTank.name})` : ""}` : "";
  return { ok: true, message: `${MOVE_META[kind].title}: ${t.name} · ${round3(liters)} л${to} бүртгэлээ.`, n: (prev?.n ?? 0) + 1 };
}

type MoveRec = {
  id: string;
  kind: string;
  shift_id: string;
  tank_id: string | null;
  liters: number;
  price: number | null;
  receipt_id?: string | null;
  target_branch_id?: string | null;
  shift: { status: string };
};

/** Бичилтийг ачаална. Нээлттэй ээлжийнхийг хэн ч, хаагдсан ээлжийнхийг зөвхөн эрхтэй хүн өөрчилнө */
async function loadMove(ctx: { emp: Parameters<typeof can>[0] & { organization_id: string }; branchId: string }, id: string, perm: Perm) {
  const { data } = await createAdminClient()
    .from("station_fuel_moves")
    .select("*, shift:station_shifts!inner(status)")
    .eq("id", id)
    .eq("branch_id", ctx.branchId)
    .eq("organization_id", ctx.emp.organization_id)
    .maybeSingle();
  const row = data as unknown as MoveRec | null;
  if (!row) return { error: "Бичилт олдсонгүй." } as const;
  const closed = row.shift.status !== "open";
  if (closed && !can(ctx.emp, perm)) return { error: "Хаагдсан ээлжийн бичилтийг өөрчлөх эрхгүй байна." } as const;
  return { row, closed } as const;
}

const revalidateMove = (branchId: string, kind: string, target?: string | null) => {
  if (target) revalidatePath(`/station/${target}`);
  if (isMoveKind(kind)) revalidatePath(`/station/${branchId}/${MOVE_META[kind].path}`);
  revalidatePath(`/station/${branchId}`);
  revalidatePath(`/station/${branchId}/report`);
};

/** Бичилтийг устгана. Хаагдсан ээлжийнх бол «Ээлжийн бичилт устгах» эрх шаардана, ээлжийн дүн дахин бодогдоно */
export async function deleteMove(f: FormData): Promise<void> {
  const ctx = await requireStation(f);
  if ("error" in ctx) return;
  const db = createAdminClient();
  const got = await loadMove(ctx, String(f.get("id") ?? ""), "station.record.delete");
  if (!got.row) return;
  const { row, closed } = got;
  // Шилжүүлгээр хүлээн авагч станцад үүссэн орлогыг хамт устгана
  if (row.receipt_id) await db.from("fuel_receipts").delete().eq("id", row.receipt_id);
  await db.from("station_fuel_moves").delete().eq("id", row.id);
  if (closed) await recalcClosedShift(ctx.emp.organization_id, row.shift_id, isTankMove(row.kind as MoveKind) && row.tank_id ? { [row.tank_id]: -Number(row.liters) } : {});
  revalidateMove(ctx.branchId, row.kind, row.target_branch_id);
}

/** Бичилтийг засна (литр, харилцагч, зориулалт, машин, жолооч, баримт …). Хошуу / сав / хүлээн авагч өөрчлөгдөхгүй */
export async function updateMove(_prev: MoveState, f: FormData): Promise<MoveState> {
  const ctx = await requireStation(f);
  if ("error" in ctx) return { ok: false, message: ctx.error };
  const db = createAdminClient();
  const got = await loadMove(ctx, String(f.get("id") ?? ""), "station.record.edit");
  if (!got.row) return { ok: false, message: got.error ?? "" };
  const { row, closed } = got;
  const kind = row.kind as MoveKind;

  const liters = formNum(f, "liters");
  if (liters == null || liters <= 0) return { ok: false, message: "Литрээ оруулна уу." };
  if (liters > 100000) return { ok: false, message: "Литр хэт их байна." };
  const upd: Record<string, unknown> = {
    liters: round3(liters),
    amount: row.price != null ? round2(liters * Number(row.price)) : null,
    driver: text(f, "driver"),
    plate: text(f, "plate", 30)?.toUpperCase() ?? null,
    note: text(f, "note", 500),
  };
  if (kind === "test") {
    const meter = formNum(f, "meter_liters");
    if (meter == null || meter <= 0) return { ok: false, message: "Тоолуураар гарсан литрээ оруулна уу." };
    upd.meter_liters = round3(meter);
    upd.measure_no = text(f, "measure_no", 60);
  } else if (kind === "internal" || kind === "act") {
    upd.purpose = text(f, "purpose");
    if (!upd.purpose) return { ok: false, message: kind === "act" ? "Актын шалтгаанаа бичнэ үү." : "Зориулалтаа бичнэ үү." };
  } else if (kind === "contract") {
    const { data: c } = await db
      .from("station_contract_customers")
      .select("id, name, branch_id")
      .eq("id", String(f.get("contract_customer_id") ?? ""))
      .eq("organization_id", ctx.emp.organization_id)
      .maybeSingle();
    if (!c || (c.branch_id && c.branch_id !== ctx.branchId)) return { ok: false, message: "Гэрээт харилцагчаа сонгоно уу." };
    upd.contract_customer_id = c.id;
    upd.company = c.name;
  }
  if (isTankMove(kind)) upd.doc_no = text(f, "doc_no", 60);

  const { error } = await db.from("station_fuel_moves").update(upd).eq("id", row.id);
  if (error) return { ok: false, message: "Хадгалж чадсангүй. Дахин оролдоно уу." };
  // Шилжүүлгээр хүлээн авагч станцад үүссэн орлого ижил литртэй байна
  if (row.receipt_id) await db.from("fuel_receipts").update({ liters: round3(liters), doc_no: upd.doc_no ?? null }).eq("id", row.receipt_id);

  let warn = "";
  if (closed) {
    const delta = round3(liters - Number(row.liters));
    const err = await recalcClosedShift(ctx.emp.organization_id, row.shift_id, isTankMove(kind) && row.tank_id && delta ? { [row.tank_id]: delta } : {});
    warn = err ? ` Анхаар: ${err}` : " Ээлжийн дүн дахин бодогдлоо.";
  }
  revalidateMove(ctx.branchId, row.kind, row.target_branch_id);
  return { ok: true, message: `Засварыг хадгаллаа.${warn}` };
}
