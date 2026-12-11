"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireStation } from "@/lib/station-guard";
import { can } from "@/lib/permissions";
import { loadStationSetup } from "@/lib/station";
import { loadPayTypes } from "@/lib/station-data";
import { readingSales, round2, round3 } from "@/lib/station-calc";
import { dailyTotals, payKey, type DailyProduct } from "@/lib/daily-calc";
import { autoPayInput, sumMoves } from "@/lib/fuel-moves";
import { addDays } from "@/lib/time";
import type { ImportDay, PlanMove } from "@/lib/station-import-plan";

export type ImportState = { ok: boolean; message: string; details?: string[] } | null;

const MIGRATION = "Админ: Supabase дээр 0028_transfer_act_import.sql migration-ийг ажиллуулна уу.";
const fin = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const DATE = /^\d{4}-\d{2}-\d{2}$/;

async function insertChunks(table: string, rows: Record<string, unknown>[]) {
  const db = createAdminClient();
  for (let i = 0; i < rows.length; i += 500) {
    const { error } = await db.from(table).insert(rows.slice(i, i + 500));
    if (error) return error.message;
  }
  return null;
}

/** Импортыг бүхэлд нь буцаана: ээлж (заалт, төлбөр, хөдөлгөөн, үнийн акт cascade), хэмжилт, орлого, шилжүүлгийн орлого */
async function rollback(batch: string) {
  const db = createAdminClient();
  const { data: shifts } = await db.from("station_shifts").select("id").eq("import_batch", batch);
  const ids = (shifts ?? []).map((s) => s.id as string);
  for (let i = 0; i < ids.length; i += 200) {
    const part = ids.slice(i, i + 200);
    const { data: tr } = await db.from("station_fuel_moves").select("receipt_id").in("shift_id", part).not("receipt_id", "is", null);
    const recIds = (tr ?? []).map((r) => r.receipt_id as string);
    // Шилжүүлгээр үүссэн орлого: импортын орлого бол (нөгөө станцын импорт) холбоосыг л салгана
    if (recIds.length) {
      await db.from("fuel_receipts").delete().in("id", recIds).is("import_batch", null);
      await db.from("fuel_receipts").update({ source_move_id: null }).in("id", recIds);
    }
    await db.from("tank_measurements").delete().in("shift_id", part);
  }
  await db.from("fuel_receipts").delete().eq("import_batch", batch);
  await db.from("station_shifts").delete().eq("import_batch", batch);
  await db.from("station_imports").delete().eq("id", batch);
}

/**
 * Excel тайлангаас бэлтгэсэн өдөр бүрийн ээлжийг хадгална.
 * Хөтөч дээр файлыг задлаад (station-import.ts → station-import-plan.ts) зөвхөн бэлэн өгөгдлийг илгээнэ;
 * энд бүх id-г станц / байгууллагад хамаарахыг шалгаж, борлуулалт ба төлбөрийн тооцоог дахин бодно.
 */
export async function commitImport(_prev: ImportState, f: FormData): Promise<ImportState> {
  const ctx = await requireStation(f);
  if ("error" in ctx) return { ok: false, message: ctx.error };
  const { emp, branchId } = ctx;
  if (!can(emp, "station.import")) return { ok: false, message: "Тайлан импортлох эрхгүй байна." };
  const db = createAdminClient();

  let days: ImportDay[];
  let openTime: string;
  let newPays: Record<string, { name: string; kind: "amount" | "count"; face: number }>;
  try {
    const body = JSON.parse(String(f.get("plan") ?? "")) as { days: ImportDay[]; openTime: string; newPays: typeof newPays };
    days = body.days;
    openTime = body.openTime;
    newPays = body.newPays ?? {};
  } catch {
    return { ok: false, message: "Буруу өгөгдөл." };
  }
  const fileName = String(f.get("file_name") ?? "").slice(0, 200) || null;
  if (!Array.isArray(days) || !days.length) return { ok: false, message: "Импортлох өдөр алга." };
  if (days.length > 62) return { ok: false, message: "Нэг удаад 62 хоногоос ихгүй." };
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(openTime)) return { ok: false, message: "Ээлж хүлээлцэх цаг буруу." };
  days.sort((a, b) => a.date.localeCompare(b.date));
  for (let i = 0; i < days.length; i++) {
    if (!DATE.test(days[i].date)) return { ok: false, message: "Огноо буруу." };
    if (i && days[i].date === days[i - 1].date) return { ok: false, message: `${days[i].date}: давхардсан өдөр.` };
  }

  // Тохиргоо: станцын сав, хошуу, төлбөрийн суваг, харилцагч, салбар
  const { data: unit } = await db.from("units").select("id, name, department_id").eq("id", branchId).single();
  const { tanks, nozzles } = await loadStationSetup(emp.organization_id, branchId);
  const tankById = new Map(tanks.map((t) => [t.id, t]));
  const nozById = new Map(nozzles.map((n) => [n.id, n]));

  // Давхцал: импортын хугацаанд аль хэдийн ээлж байвал зогсооно
  const openAt = (d: string) => `${d}T${openTime}:00+08:00`;
  const first = new Date(openAt(days[0].date)).toISOString();
  const last = new Date(openAt(addDays(days[days.length - 1].date, 1))).toISOString();
  const { data: overlap } = await db
    .from("station_shifts")
    .select("id, opened_at")
    .eq("branch_id", branchId)
    .lt("opened_at", last)
    .or(`closed_at.is.null,closed_at.gt.${first}`)
    .limit(3);
  if (overlap?.length) return { ok: false, message: `Энэ хугацаанд (${days[0].date} – ${days[days.length - 1].date}) ээлж аль хэдийн бүртгэгдсэн байна. Давхардахгүйн тулд эхлээд тэдгээрийг устгана уу.` };

  // Шалгалт: id бүр энэ станц / байгууллагынх эсэх
  const custIds = new Set<string>();
  const unitIds = new Set<string>();
  const tTankIds = new Set<string>();
  for (const d of days) {
    for (const r of d.readings) {
      if (!nozById.has(r.nozzle_id)) return { ok: false, message: `${d.date}: хошуу олдсонгүй (идэвхгүй болсон байж магадгүй).` };
      if (![r.start, r.end, r.price, r.test].every(fin) || r.end < r.start || r.test < 0 || r.test > r.end - r.start + 0.001) return { ok: false, message: `${d.date}: ${nozById.get(r.nozzle_id)!.name} хошууны заалт буруу.` };
      if (r.change && (!fin(r.change.reading) || !fin(r.change.oldPrice) || r.change.reading < r.start - 0.001 || r.change.reading > r.end + 0.001)) return { ok: false, message: `${d.date}: үнэ өөрчилсөн заалт буруу.` };
    }
    for (const t of d.tanks) if (!tankById.has(t.tank_id) || !fin(t.liters) || t.liters < 0) return { ok: false, message: `${d.date}: савны хэмжилт буруу.` };
    for (const r of d.receipts) if (!tankById.has(r.tank_id) || !fin(r.liters) || r.liters <= 0) return { ok: false, message: `${d.date}: орлого буруу.` };
    for (const p of d.pays) if (!fin(p.qty) || p.qty < 0) return { ok: false, message: `${d.date}: төлбөрийн дүн буруу.` };
    for (const m of d.moves) {
      if (!tankById.has(m.tank_id) || !fin(m.liters) || m.liters <= 0 || !["test", "internal", "contract", "transfer", "act"].includes(m.kind)) return { ok: false, message: `${d.date}: бүртгэл буруу.` };
      if (m.nozzle_id && !nozById.has(m.nozzle_id)) return { ok: false, message: `${d.date}: бүртгэлийн хошуу олдсонгүй.` };
      if (m.contract_customer_id) custIds.add(m.contract_customer_id);
      if (m.kind === "contract" && !m.contract_customer_id) return { ok: false, message: `${d.date}: гэрээт харилцагч тодорхойгүй.` };
      if (m.target && !m.target.startsWith("new:")) unitIds.add(m.target);
      if (m.target_tank_id) tTankIds.add(m.target_tank_id);
    }
  }
  if (custIds.size) {
    const { data } = await db.from("station_contract_customers").select("id, branch_id").eq("organization_id", emp.organization_id).in("id", [...custIds]);
    if ((data ?? []).filter((c) => !c.branch_id || c.branch_id === branchId).length !== custIds.size) return { ok: false, message: "Гэрээт харилцагч олдсонгүй." };
  }
  const units = new Map<string, { id: string; name: string; is_station: boolean }>();
  if (unitIds.size) {
    const { data } = await db.from("units").select("id, name, is_station").eq("organization_id", emp.organization_id).in("id", [...unitIds]);
    for (const u of data ?? []) units.set(u.id, { id: u.id, name: u.name, is_station: !!u.is_station });
    if (units.size !== unitIds.size || units.has(branchId)) return { ok: false, message: "Шилжүүлгийн салбар олдсонгүй." };
  }
  const targetTanks = new Map<string, { id: string; branch_id: string; fuel_type_id: string }>();
  if (tTankIds.size) {
    const { data } = await db.from("station_tanks").select("id, branch_id, fuel_type_id").in("id", [...tTankIds]);
    for (const t of data ?? []) targetTanks.set(t.id, t);
  }

  // Шинэ төлбөрийн суваг ба салбар (агуулах г.м.)
  const newPayId = new Map<string, string>();
  for (const [src, p] of Object.entries(newPays)) {
    const name = String(p.name ?? "").trim().slice(0, 60);
    if (!name) return { ok: false, message: "Шинэ төлбөрийн сувгийн нэр хоосон байна." };
    const kind = p.kind === "count" ? "count" : "amount";
    const { data: exists } = await db.from("station_pay_types").select("id").eq("organization_id", emp.organization_id).eq("branch_id", branchId).eq("name", name).maybeSingle();
    if (exists) {
      newPayId.set(src, exists.id);
      continue;
    }
    const { data, error } = await db
      .from("station_pay_types")
      .insert({ organization_id: emp.organization_id, branch_id: branchId, name, kind, face_value: kind === "count" ? Math.max(0, Number(p.face) || 0) : 0, calc: "minus", sort: 50 })
      .select("id")
      .single();
    if (error) return { ok: false, message: `«${name}» төлбөрийн сувгийг үүсгэж чадсангүй.` };
    newPayId.set(src, data.id);
  }
  const newUnits = new Map<string, { id: string; name: string; is_station: boolean }>();
  for (const d of days)
    for (const m of d.moves) {
      if (!m.target?.startsWith("new:") || newUnits.has(m.target)) continue;
      const name = m.target.slice(4).trim().slice(0, 80) || "Агуулах";
      const { data: ex } = await db.from("units").select("id, name, is_station").eq("organization_id", emp.organization_id).eq("name", name).maybeSingle();
      if (ex) {
        newUnits.set(m.target, { id: ex.id, name: ex.name, is_station: !!ex.is_station });
        continue;
      }
      const { data, error } = await db.from("units").insert({ organization_id: emp.organization_id, department_id: unit!.department_id, name, is_station: false }).select("id, name").single();
      if (error) return { ok: false, message: `«${name}» салбарыг үүсгэж чадсангүй.` };
      newUnits.set(m.target, { id: data.id, name: data.name, is_station: false });
    }
  const unitOf = (m: PlanMove) => (m.target ? (m.target.startsWith("new:") ? newUnits.get(m.target) : units.get(m.target)) : undefined);

  const channels = await loadPayTypes(emp.organization_id, branchId);
  const chById = new Map(channels.map((c) => [c.id, c]));
  for (const d of days) for (const p of d.pays) if (!p.pay.startsWith("new:") && !chById.has(p.pay)) return { ok: false, message: `${d.date}: төлбөрийн суваг олдсонгүй (идэвхгүй болсон байж магадгүй).` };

  // ---------------- Бичлэгүүдийг бэлтгэх ----------------
  const batch = crypto.randomUUID();
  const shiftRows: Record<string, unknown>[] = [];
  const readingRows: Record<string, unknown>[] = [];
  const measureRows: Record<string, unknown>[] = [];
  const receiptRows: Record<string, unknown>[] = [];
  const moveRows: Record<string, unknown>[] = [];
  const priceRows: Record<string, unknown>[] = [];
  const payRows: Record<string, unknown>[] = [];
  const transfers: { moveId: string; branch: string; tank: string; liters: number; at: string; docDate: string }[] = [];
  const plus = (iso: string, min: number) => new Date(new Date(iso).getTime() + min * 60000).toISOString();
  let totalL = 0;
  let totalAmt = 0;

  for (const d of days) {
    const shiftId = crypto.randomUUID();
    const opened = new Date(openAt(d.date)).toISOString();
    const closed = new Date(openAt(addDays(d.date, 1))).toISOString();
    const prodMap = new Map<string, DailyProduct>();
    for (const r of d.readings) {
      const n = nozById.get(r.nozzle_id)!;
      const sale = readingSales({ start: r.start, end: r.end, price: r.price, test: r.test, change: r.change ? { reading: r.change.reading, oldPrice: r.change.oldPrice, testBefore: 0 } : null });
      readingRows.push({
        shift_id: shiftId,
        nozzle_id: r.nozzle_id,
        start_reading: r.start,
        end_reading: r.end,
        price: r.price,
        liters: sale.liters,
        amount: sale.amount,
        test_liters: r.test || null,
        ...(r.change ? { old_price: r.change.oldPrice, old_liters: sale.oldLiters } : {}),
      });
      const cur = prodMap.get(n.fuel.id);
      prodMap.set(n.fuel.id, { id: n.fuel.id, name: n.fuel.name, price: r.price, soldL: round3((cur?.soldL ?? 0) + sale.liters), sales: round2((cur?.sales ?? 0) + sale.amount) });
      if (r.change)
        priceRows.push({
          organization_id: emp.organization_id,
          branch_id: branchId,
          shift_id: shiftId,
          nozzle_id: r.nozzle_id,
          fuel_type_id: n.fuel.id,
          nozzle_name: n.name,
          product: n.fuel.name,
          reading: r.change.reading,
          old_price: r.change.oldPrice,
          new_price: r.price,
          note: "Excel импорт",
          created_by: emp.id,
          created_at: plus(opened, 3),
        });
    }
    const products = [...prodMap.values()];

    // Хөдөлгөөн (залин, гэрээт, дотоод, шилжүүлэг, акт)
    const sumRows: { kind: PlanMove["kind"]; nozzle_id: string | null; fuel_type_id: string; liters: number; meter_liters: number | null; amount: number }[] = [];
    for (const m of d.moves) {
      const t = tankById.get(m.tank_id)!;
      const n = m.nozzle_id ? nozById.get(m.nozzle_id) : undefined;
      const id = crypto.randomUUID();
      const u = unitOf(m);
      const price = fin(m.price) ? m.price : t.fuel.price;
      const amount = round2(fin(m.amount) ? m.amount : m.liters * price);
      moveRows.push({
        id,
        organization_id: emp.organization_id,
        branch_id: branchId,
        shift_id: shiftId,
        kind: m.kind,
        nozzle_id: n?.id ?? null,
        tank_id: t.id,
        fuel_type_id: t.fuel.id,
        nozzle_name: n?.name ?? null,
        product: t.fuel.name,
        liters: round3(m.liters),
        price,
        amount,
        meter_liters: m.kind === "test" ? round3(m.meter_liters ?? m.liters) : null,
        company: m.company?.slice(0, 200) ?? null,
        contract_customer_id: m.contract_customer_id ?? null,
        driver: m.driver?.slice(0, 200) ?? null,
        plate: m.plate?.slice(0, 30).toUpperCase() ?? null,
        purpose: m.purpose?.slice(0, 200) ?? null,
        target_branch_id: u?.id ?? null,
        target_tank_id: u?.is_station && m.target_tank_id && targetTanks.get(m.target_tank_id)?.branch_id === u.id ? m.target_tank_id : null,
        target_name: u?.name ?? null,
        note: m.note?.slice(0, 500) ?? null,
        created_by: emp.id,
        created_at: plus(opened, 2),
      });
      const tt = moveRows[moveRows.length - 1].target_tank_id as string | null;
      if (m.kind === "transfer" && u?.is_station && tt) transfers.push({ moveId: id, branch: u.id, tank: tt, liters: round3(m.liters), at: plus(opened, 2), docDate: d.date });
      sumRows.push({ kind: m.kind, nozzle_id: n?.id ?? null, fuel_type_id: t.fuel.id, liters: m.liters, meter_liters: m.kind === "test" ? (m.meter_liters ?? m.liters) : null, amount });
    }

    // Төлбөр: Excel-ийн дэд хуудсуудаас + гэрээт / дотоод бүртгэлээс; бэлэн = үлдэгдэл
    const payIn: Record<string, number> = autoPayInput(channels, products, sumMoves(sumRows));
    const newChannels = channels.slice();
    for (const p of d.pays) {
      const id = p.pay.startsWith("new:") ? newPayId.get(p.pay.slice(4)) : p.pay;
      if (!id) continue;
      if (!chById.has(id) && !newChannels.some((c) => c.id === id)) {
        const np = newPays[p.pay.slice(4)];
        newChannels.push({ id, name: np.name, kind: np.kind === "count" ? "count" : "amount", face_value: Number(np.face) || 0, calc: "minus", per_product: true, source: null });
      }
      const ch = chById.get(id) ?? newChannels.find((c) => c.id === id)!;
      if (ch.source) continue; // бүртгэлээс бөглөгдөнө
      const key = payKey(id, ch.per_product ? p.fuel_type_id : null);
      payIn[key] = round3((payIn[key] ?? 0) + p.qty);
    }
    const totals = dailyTotals(newChannels, products, payIn, null);
    const chOf = (id: string) => newChannels.find((c) => c.id === id)!;
    const sumKind = (kind: string) => round2(totals.rows.filter((r) => chOf(r.payId).calc === "minus" && chOf(r.payId).kind === kind).reduce((a, r) => a + r.amount, 0));
    const prodName = new Map(products.map((x) => [x.id, x.name]));
    for (const r of totals.rows) {
      const ch = chOf(r.payId);
      payRows.push({
        shift_id: shiftId,
        organization_id: emp.organization_id,
        branch_id: branchId,
        pay_type_id: r.payId,
        pay_name: ch.name,
        kind: ch.kind,
        calc: ch.calc,
        fuel_type_id: r.fuelId,
        product: r.fuelId ? (prodName.get(r.fuelId) ?? null) : null,
        qty: r.qty,
        amount: r.amount,
        liters: r.liters,
      });
    }
    const salesL = round3(products.reduce((a, p) => a + (p.soldL ?? 0), 0));
    totalL += salesL;
    totalAmt += totals.sales;
    shiftRows.push({
      id: shiftId,
      organization_id: emp.organization_id,
      branch_id: branchId,
      status: "closed",
      opened_by: emp.id,
      opened_at: opened,
      closed_by: emp.id,
      closed_at: closed,
      sales_liters: salesL,
      sales_amount: totals.sales,
      pay_cash: totals.cash,
      pay_card: sumKind("amount"),
      pay_coupon: sumKind("count"),
      pay_credit: sumKind("liters"),
      difference: 0,
      cash_due: totals.cash,
      handover_cash: 0,
      note: `Excel импорт${fileName ? `: ${fileName}` : ""}`,
      attendant_ids: (d.attendant_ids ?? []).slice(0, 10),
      attendant_names: (d.attendants ?? []).map((x) => String(x).slice(0, 80)).slice(0, 10),
      import_batch: batch,
    });
    for (const t of d.tanks)
      measureRows.push({
        organization_id: emp.organization_id,
        branch_id: branchId,
        tank_id: t.tank_id,
        shift_id: shiftId,
        liters: round3(t.liters),
        book_liters: fin(t.book) ? round3(t.book) : null,
        measured_by: emp.id,
        measured_at: closed,
        height_cm: fin(t.height) ? t.height : null,
        sg: fin(t.sg) && t.sg > 0.5 && t.sg < 1.2 ? t.sg : null,
        temp_c: fin(t.temp) ? t.temp : null,
        mass_kg: fin(t.sg) ? Math.round(t.liters * t.sg) : 0,
        // ААНБ-ын автомат илгээлт null-ийг л илгээдэг — импортын хэмжилт илгээгдэхгүй
        aanb_status: "ИМПОРТ",
      });
    for (const r of d.receipts) receiptRows.push({ organization_id: emp.organization_id, branch_id: branchId, tank_id: r.tank_id, shift_id: shiftId, liters: round3(r.liters), supplier: "Excel импорт", received_by: emp.id, received_at: plus(opened, 1), import_batch: batch });
  }

  // Давхар орлогоос сэргийлэх: өөр станцын шилжүүлгээр аль хэдийн бичигдсэн орлого (ижил сав, өдөр, литр)
  const details: string[] = [];
  if (receiptRows.length) {
    const { data: linked } = await db
      .from("fuel_receipts")
      .select("tank_id, liters, received_at")
      .eq("branch_id", branchId)
      .not("source_move_id", "is", null)
      .gte("received_at", first)
      .lt("received_at", last);
    for (const l of linked ?? []) {
      const i = receiptRows.findIndex((r) => r.tank_id === l.tank_id && Math.abs(Number(r.liters) - Number(l.liters)) < 0.01 && String(r.received_at).slice(0, 10) === new Date(l.received_at).toISOString().slice(0, 10));
      if (i >= 0) {
        details.push(`${String(receiptRows[i].received_at).slice(0, 10)}: ${receiptRows[i].liters} л орлого өөр станцын шилжүүлгээр аль хэдийн бүртгэгдсэн тул давхар оруулсангүй.`);
        receiptRows.splice(i, 1);
      }
    }
  }

  // ---------------- Хадгалах (алдаа гарвал бүгдийг буцаана) ----------------
  const { error: impErr } = await db.from("station_imports").insert({
    id: batch,
    organization_id: emp.organization_id,
    branch_id: branchId,
    file_name: fileName,
    date_from: days[0].date,
    date_to: days[days.length - 1].date,
    shifts: days.length,
    created_by: emp.id,
  });
  if (impErr) return { ok: false, message: /relation|schema cache|does not exist|column/i.test(impErr.message) ? MIGRATION : "Импорт эхлүүлж чадсангүй." };

  const steps: [string, Record<string, unknown>[]][] = [
    ["station_shifts", shiftRows],
    ["shift_readings", readingRows],
    ["tank_measurements", measureRows],
    ["fuel_receipts", receiptRows],
    ["station_fuel_moves", moveRows],
    ["station_price_changes", priceRows],
    ["shift_pays", payRows],
  ];
  for (const [table, rows] of steps) {
    if (!rows.length) continue;
    const err = await insertChunks(table, rows);
    if (err) {
      await rollback(batch);
      return { ok: false, message: /column|schema cache|relation|does not exist/i.test(err) ? MIGRATION : `Хадгалж чадсангүй (${table}). Юу ч өөрчлөгдсөнгүй.` };
    }
  }

  // Шилжүүлэг ШТС руу: хүлээн авагчид орлого (тэр станцын импортоор ижил орлого орсон бол холбоно)
  for (const t of transfers) {
    const dayFrom = new Date(`${t.docDate}T00:00:00+08:00`).toISOString();
    const dayTo = new Date(`${addDays(t.docDate, 1)}T00:00:00+08:00`).toISOString();
    const { data: same } = await db
      .from("fuel_receipts")
      .select("id")
      .eq("tank_id", t.tank)
      .is("source_move_id", null)
      .not("import_batch", "is", null)
      .gte("received_at", dayFrom)
      .lt("received_at", dayTo)
      .gte("liters", t.liters - 0.01)
      .lte("liters", t.liters + 0.01)
      .limit(1)
      .maybeSingle();
    let recId = same?.id as string | undefined;
    if (recId) await db.from("fuel_receipts").update({ source_move_id: t.moveId }).eq("id", recId);
    else {
      const { data: rec, error } = await db
        .from("fuel_receipts")
        .insert({ organization_id: emp.organization_id, branch_id: t.branch, tank_id: t.tank, liters: t.liters, supplier: `${unit?.name ?? "ШТС"} — шилжүүлэг`, received_by: emp.id, received_at: t.at, source_move_id: t.moveId })
        .select("id")
        .single();
      if (error) {
        await rollback(batch);
        return { ok: false, message: "Шилжүүлгийн орлогыг бичиж чадсангүй. Юу ч өөрчлөгдсөнгүй." };
      }
      recId = rec.id;
    }
    await db.from("station_fuel_moves").update({ receipt_id: recId }).eq("id", t.moveId);
    revalidatePath(`/station/${t.branch}`, "layout");
  }

  revalidatePath(`/station/${branchId}`, "layout");
  return {
    ok: true,
    message: `${days.length} ээлж импортлогдлоо (${days[0].date} – ${days[days.length - 1].date}). Борлуулалт ${round3(totalL).toLocaleString("en-US")} л · ${round2(totalAmt).toLocaleString("en-US")}₮.`,
    details,
  };
}

/** Импортын багцыг буцаана (устгана) */
export async function undoImport(f: FormData): Promise<ImportState> {
  const ctx = await requireStation(f);
  if ("error" in ctx) return { ok: false, message: ctx.error };
  if (!can(ctx.emp, "station.import")) return { ok: false, message: "Тайлан импортлох эрхгүй байна." };
  const db = createAdminClient();
  const id = String(f.get("batch") ?? "");
  const { data } = await db.from("station_imports").select("id").eq("id", id).eq("branch_id", ctx.branchId).maybeSingle();
  if (!data) return { ok: false, message: "Импорт олдсонгүй." };
  await rollback(id);
  revalidatePath(`/station/${ctx.branchId}`, "layout");
  return { ok: true, message: "Импортыг буцаалаа (устгалаа)." };
}
