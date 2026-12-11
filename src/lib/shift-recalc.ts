// Хаагдсан ээлжийн бичилт (залин, гэрээт, дотоод, шилжүүлэг, акт, үнэ өөрчлөлт) засагдсан / устсаны дараа
// тэр ээлжийн дүнг дахин бодно: заалтын литр/дүн, төлбөрийн задаргаа (бүртгэлээс бөглөгддөг сувгууд),
// ээлжийн нийт дүн, бэлэн мөнгөний зөрүү, савны хэмжилтийн дансны үлдэгдэл. Тушаасан бэлэн ба гараар
// бичсэн сувгууд (Qpay, терминал, талон …) хэвээр үлдэнэ.

import { createAdminClient } from "@/lib/supabase/admin";
import { loadPayTypes, loadShiftMoves, loadShiftPriceChanges } from "@/lib/station-data";
import { readingSales, round2, round3, shiftTotals, type ReadingInput } from "@/lib/station-calc";
import { autoPayInput, sumMoves, testsBefore } from "@/lib/fuel-moves";
import { dailyTotals, payKey, type DailyProduct } from "@/lib/daily-calc";

type Reading = { id: string; nozzle_id: string; start_reading: number; end_reading: number | null; price: number; liters: number | null };

/**
 * @param tankOut савнаас шууд гарсан литрийн өөрчлөлт (шилжүүлэг / акт: шинэ − хуучин), хэмжилтийн дансны үлдэгдэлд тусгана
 * @returns алдааны мессеж эсвэл null
 */
export async function recalcClosedShift(orgId: string, shiftId: string, tankOut: Record<string, number> = {}): Promise<string | null> {
  const db = createAdminClient();
  const { data: shift } = await db.from("station_shifts").select("*").eq("id", shiftId).eq("organization_id", orgId).maybeSingle();
  if (!shift || shift.status !== "closed") return null; // нээлттэй ээлж хаахад бодогдоно
  const branchId = shift.branch_id as string;

  const [{ data: rd }, { data: noz }, { data: tks }, { data: fts }, moves, pc, channels, { data: oldPays }] = await Promise.all([
    db.from("shift_readings").select("*").eq("shift_id", shiftId),
    db.from("station_nozzles").select("id, tank_id").eq("branch_id", branchId),
    db.from("station_tanks").select("id, fuel_type_id").eq("branch_id", branchId),
    db.from("fuel_types").select("id, name").eq("organization_id", orgId),
    loadShiftMoves(shiftId),
    loadShiftPriceChanges(orgId, branchId, { id: shiftId, opened_at: shift.opened_at as string }),
    loadPayTypes(orgId, branchId),
    db.from("shift_pays").select("*").eq("shift_id", shiftId),
  ]);
  const readings = (rd ?? []) as Reading[];
  if (!readings.length) return null;
  const tankOf = new Map((noz ?? []).map((n) => [n.id as string, n.tank_id as string]));
  const fuelOfTank = new Map((tks ?? []).map((t) => [t.id as string, t.fuel_type_id as string]));
  const fuelName = new Map((fts ?? []).map((x) => [x.id as string, x.name as string]));

  // Гараар бичсэн суваг идэвхгүй болсон бол задаргааг дахин бодвол алдагдана — зогсооно
  const chById = new Map(channels.map((c) => [c.id, c]));
  const lost = (oldPays ?? []).find((p) => !chById.has(p.pay_type_id as string));
  if (lost) return `«${lost.pay_name}» төлбөрийн суваг идэвхгүй болсон тул ээлжийн дүнг дахин бодож чадсангүй.`;

  const sums = sumMoves(moves.rows);
  const before = testsBefore(moves.rows, [...pc.changes.values()]);
  type Upd = ReadingInput & { id: string; nozzle_id: string; oldLiters: number };
  const updates: Upd[] = [];
  for (const r of readings) {
    if (r.end_reading == null) continue;
    const c = pc.changes.get(r.nozzle_id);
    updates.push({
      id: r.id,
      nozzle_id: r.nozzle_id,
      start: Number(r.start_reading),
      end: Number(r.end_reading),
      price: Number(r.price),
      test: sums.test[r.nozzle_id] ?? 0,
      change: c ? { reading: c.reading, oldPrice: c.old_price, testBefore: before[r.nozzle_id] ?? 0 } : null,
      oldLiters: Number(r.liters ?? 0),
    });
  }

  // 1) Заалт: залин, үнэ өөрчлөлтөөр литр / дүн
  const prod = new Map<string, DailyProduct>();
  const soldDelta = new Map<string, number>();
  for (const u of updates) {
    const s = readingSales(u);
    const row = { test_liters: u.test || null, liters: s.liters, amount: s.amount, old_price: u.change ? u.change.oldPrice : null, old_liters: u.change ? (s.oldLiters ?? null) : null };
    const { error } = await db.from("shift_readings").update(row).eq("id", u.id);
    if (error) return "Заалтыг шинэчилж чадсангүй.";
    const tank = tankOf.get(u.nozzle_id);
    if (tank) soldDelta.set(tank, round3((soldDelta.get(tank) ?? 0) + s.liters - u.oldLiters));
    const fuel = tank ? fuelOfTank.get(tank) : undefined;
    if (!fuel) continue;
    const cur = prod.get(fuel);
    prod.set(fuel, { id: fuel, name: fuelName.get(fuel) ?? "", price: u.price, soldL: round3((cur?.soldL ?? 0) + s.liters), sales: round2((cur?.sales ?? 0) + s.amount) });
  }
  const products = [...prod.values()];

  // 2) Төлбөрийн задаргаа: бүртгэлээс бөглөгддөг сувгийг шинээр, бусдыг хадгалсан утгаар
  const payIn: Record<string, number> = autoPayInput(channels, products, sums);
  for (const p of oldPays ?? []) {
    const ch = chById.get(p.pay_type_id as string);
    if (!ch || ch.source) continue;
    const key = payKey(ch.id, ch.per_product ? ((p.fuel_type_id as string | null) ?? null) : null);
    payIn[key] = round2((payIn[key] ?? 0) + Number(p.qty));
  }
  const counted = Number(shift.pay_cash ?? 0);
  const payTotals = dailyTotals(channels, products, payIn, counted);
  const sumKind = (kind: string) =>
    round2(payTotals.rows.filter((r) => chById.get(r.payId)?.calc === "minus" && chById.get(r.payId)?.kind === kind).reduce((a, r) => a + r.amount, 0));

  const newRows = payTotals.rows.map((r) => {
    const ch = chById.get(r.payId)!;
    return {
      shift_id: shiftId,
      organization_id: orgId,
      branch_id: branchId,
      pay_type_id: r.payId,
      pay_name: ch.name,
      kind: ch.kind,
      calc: ch.calc,
      fuel_type_id: r.fuelId,
      product: r.fuelId ? (fuelName.get(r.fuelId) ?? null) : null,
      qty: r.qty,
      amount: r.amount,
      liters: r.liters,
    };
  });
  if (newRows.length) {
    const { error } = await db.from("shift_pays").insert(newRows);
    if (error) return "Төлбөрийн задаргааг шинэчилж чадсангүй.";
  }
  if (oldPays?.length) await db.from("shift_pays").delete().in("id", oldPays.map((p) => p.id as string));

  // 3) Ээлжийн нийт дүн
  const totals = shiftTotals(updates, { cash: 0, card: 0, coupon: 0, credit: 0 });
  await db
    .from("station_shifts")
    .update({
      sales_liters: totals.liters,
      sales_amount: totals.amount,
      pay_card: sumKind("amount"),
      pay_coupon: sumKind("count"),
      pay_credit: sumKind("liters"),
      cash_due: payTotals.cash,
      difference: round2(counted - payTotals.cash),
    })
    .eq("id", shiftId);

  // 4) Энэ ээлжийн хэмжилтийн дансны үлдэгдэл: зарсан / савнаас гарсан литр өөрчлөгдсөн хэмжээгээр
  const delta = new Map(soldDelta);
  for (const [t, l] of Object.entries(tankOut)) delta.set(t, round3((delta.get(t) ?? 0) + l));
  for (const [tank, d] of delta) {
    if (!d) continue;
    const { data: ms } = await db.from("tank_measurements").select("id, book_liters").eq("shift_id", shiftId).eq("tank_id", tank);
    for (const m of ms ?? []) if (m.book_liters != null) await db.from("tank_measurements").update({ book_liters: round3(Number(m.book_liters) - d) }).eq("id", m.id);
  }
  return null;
}
