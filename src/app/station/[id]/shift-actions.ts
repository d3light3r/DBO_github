"use server";

import { revalidatePath } from "next/cache";
import { can } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { formNum, requireStation } from "@/lib/station-guard";
import { loadStationSetup, tankStatuses } from "@/lib/station";
import { readingSales, round2, round3, shiftTotals, validateReading, validateSplit, type PriceSplit } from "@/lib/station-calc";
import type { ShiftReading, StationShift } from "@/lib/types";
import { litersAtHeight } from "@/lib/measure-calc";
import { dailyTotals, payKey, type DailyProduct } from "@/lib/daily-calc";
import { loadCalibration, loadPayTypes, loadShiftMoves, loadShiftPriceChanges, shiftChain } from "@/lib/station-data";
import { autoPayInput, sumMoves, testsBefore } from "@/lib/fuel-moves";

export type StationState = { ok: boolean; message: string } | null;

const num = formNum;

const stationPath = (id: string) => `/station/${id}`;
const missingColumn = (e: { message: string } | null) => !!e && /column|schema cache/i.test(e.message);

/** Ээлжинд гарсан түгээгчид: формын «attendants» → байгууллагын идэвхтэй ажилтнууд */
async function pickAttendants(f: FormData, orgId: string): Promise<{ ids: string[]; names: string[] }> {
  const ids = [...new Set(f.getAll("attendants").map(String).filter(Boolean))].slice(0, 10);
  if (!ids.length) return { ids: [], names: [] };
  const { data } = await createAdminClient().from("employees").select("id, full_name").eq("organization_id", orgId).eq("is_active", true).in("id", ids);
  const byId = new Map((data ?? []).map((e) => [e.id as string, e.full_name as string]));
  const ok = ids.filter((i) => byId.has(i));
  return { ids: ok, names: ok.map((i) => byId.get(i)!) };
}

// ---------------- Ээлж нээх ----------------
export async function openShift(_prev: StationState, f: FormData): Promise<StationState> {
  const ctx = await requireStation(f);
  if ("error" in ctx) return { ok: false, message: ctx.error };
  const { emp, branchId } = ctx;
  const db = createAdminClient();
  const { nozzles } = await loadStationSetup(emp.organization_id, branchId);
  if (nozzles.length === 0) return { ok: false, message: "Энэ станцад хошуу тохируулаагүй байна. Админд хандана уу." };

  const starts: { nozzle_id: string; start_reading: number }[] = [];
  for (const n of nozzles) {
    const v = num(f, `start_${n.id}`);
    if (v == null || v < 0) return { ok: false, message: `${n.name}: эхлэх заалтаа зөв оруулна уу.` };
    starts.push({ nozzle_id: n.id, start_reading: round3(v) });
  }
  const received = num(f, "handover_received");
  if (received == null || received < 0) return { ok: false, message: "Хүлээн авсан бэлэн мөнгөө тоолж оруулна уу." };

  const { data: last } = await db
    .from("station_shifts")
    .select("handover_cash")
    .eq("branch_id", branchId)
    .eq("status", "closed")
    .order("closed_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const att = await pickAttendants(f, emp.organization_id);
  if (!att.ids.length) return { ok: false, message: "Ээлжинд гарч буй түгээгчдээ сонгоно уу." };
  const base = {
    organization_id: emp.organization_id,
    branch_id: branchId,
    opened_by: emp.id,
    handover_expected: Number(last?.handover_cash ?? 0),
    handover_received: round2(received),
  };
  let { data: shift, error } = await db
    .from("station_shifts")
    .insert({ ...base, attendant_ids: att.ids, attendant_names: att.names })
    .select("id")
    .single();
  // 0018 migration ажиллаагүй бол түгээгчгүйгээр нээнэ
  if (missingColumn(error)) ({ data: shift, error } = await db.from("station_shifts").insert(base).select("id").single());
  if (error || !shift) {
    return { ok: false, message: error?.code === "23505" ? "Энэ станцад нээлттэй ээлж аль хэдийн байна." : "Ээлж нээж чадсангүй." };
  }
  const { error: rErr } = await db.from("shift_readings").insert(starts.map((s) => ({ ...s, shift_id: shift.id })));
  if (rErr) {
    await db.from("station_shifts").delete().eq("id", shift.id);
    return { ok: false, message: "Тоолуурын заалт хадгалж чадсангүй. Дахин оролдоно уу." };
  }
  revalidatePath(stationPath(branchId));
  return { ok: true, message: "Ээлж нээгдлээ. Амжилт!" };
}

// ---------------- Түлш хүлээн авах ----------------
export async function addReceipt(_prev: StationState, f: FormData): Promise<StationState> {
  const ctx = await requireStation(f);
  if ("error" in ctx) return { ok: false, message: ctx.error };
  const { emp, branchId } = ctx;
  const db = createAdminClient();
  const tankId = String(f.get("tank_id") ?? "");
  const liters = num(f, "liters");
  if (liters == null || liters <= 0) return { ok: false, message: "Литрээ зөв оруулна уу." };
  const { data: tank } = await db.from("station_tanks").select("id").eq("id", tankId).eq("branch_id", branchId).maybeSingle();
  if (!tank) return { ok: false, message: "Саваа сонгоно уу." };
  const { data: open } = await db.from("station_shifts").select("id").eq("branch_id", branchId).eq("status", "open").maybeSingle();
  // Хувийн жин эсвэл кг-ын аль нэг (нөгөөг нь бодно)
  let sg: number | null;
  let kg: number | null;
  if (String(f.get("src")) === "kg") {
    kg = num(f, "mass_kg");
    sg = kg != null ? Math.round((kg / liters) * 10000) / 10000 : null;
  } else {
    sg = num(f, "sg");
    kg = sg != null ? Math.round(liters * sg) : null;
  }
  if (sg == null || sg < 0.6 || sg > 1.1) return { ok: false, message: "Хувийн жин (0.6–1.1) эсвэл кг-аа зөв оруулна уу." };
  const base = {
    organization_id: emp.organization_id,
    branch_id: branchId,
    tank_id: tankId,
    shift_id: open?.id ?? null,
    liters: round3(liters),
    doc_no: String(f.get("doc_no") ?? "").trim().slice(0, 100) || null,
    supplier: String(f.get("supplier") ?? "").trim().slice(0, 100) || null,
    received_by: emp.id,
  };
  let { error } = await db.from("fuel_receipts").insert({ ...base, sg, mass_kg: kg, temp_c: num(f, "temp_c") });
  if (missingColumn(error)) ({ error } = await db.from("fuel_receipts").insert(base));
  if (error) return { ok: false, message: "Хадгалж чадсангүй." };
  revalidatePath(stationPath(branchId));
  return { ok: true, message: `${round3(liters).toLocaleString("en-US")} л · ${(kg ?? 0).toLocaleString("en-US")} кг хүлээн авснаа бүртгэлээ.` };
}

// ---------------- Ээлж хаах ----------------
export async function closeShift(_prev: StationState, f: FormData): Promise<StationState> {
  const ctx = await requireStation(f);
  if ("error" in ctx) return { ok: false, message: ctx.error };
  const { emp, branchId } = ctx;
  const db = createAdminClient();

  const { data: shiftRow } = await db.from("station_shifts").select("*").eq("branch_id", branchId).eq("status", "open").maybeSingle();
  const shift = shiftRow as StationShift | null;
  if (!shift) return { ok: false, message: "Нээлттэй ээлж алга." };

  const [{ tanks, nozzles }, { data: readingRows }] = await Promise.all([
    loadStationSetup(emp.organization_id, branchId),
    db.from("shift_readings").select("*").eq("shift_id", shift.id),
  ]);
  const readings = (readingRows ?? []) as ShiftReading[];
  const nozzleMap = new Map(nozzles.map((n) => [n.id, n]));
  // Залин / дотоод хэрэгцээ / гэрээт бүртгэл (Залин, Дотоод хэрэгцээ, Гэрээт цэснээс)
  const moves = await loadShiftMoves(shift.id);
  const sums = sumMoves(moves.rows);
  // Ээлжийн дундуур үнэ өөрчлөгдсөн бол хошуу бүрийн «Үнэ өөрчлөлт»-д бичсэн заалтаар 2 хуваана
  const pc = await loadShiftPriceChanges(emp.organization_id, branchId, shift);
  const before = testsBefore(moves.rows, [...pc.changes.values()]);

  // Засварт дахин нээсэн ээлж (closed_at хадгалагдсан): админ эхлэх заалтыг засаж болно, хаасан цаг анхныхаараа үлдэнэ
  const reopened = shift.closed_at != null;
  const editStarts = reopened && can(emp, "station.shift.reopen");
  const startOf = (r: ShiftReading) => {
    const v = editStarts ? num(f, `start_${r.nozzle_id}`) : null;
    return v != null && v >= 0 ? round3(v) : Number(r.start_reading);
  };

  // Тоолуурын дуусах заалт (борлуулалт = дуусах − эхлэх − залин)
  const updates: { id: string; nozzle_id: string; start: number; end: number; price: number; test: number; change: PriceSplit | null }[] = [];
  for (const r of readings) {
    const n = nozzleMap.get(r.nozzle_id);
    const name = n?.name ?? "Хошуу";
    const end = num(f, `end_${r.nozzle_id}`);
    const start = startOf(r);
    const err = validateReading(start, end);
    if (err) return { ok: false, message: `${name}: ${err}.` };
    // Хошуу идэвхгүй болсон бол үнийг шатахууны төрлөөс нь авна, олдохгүй бол 0
    const price = n?.fuel.price ?? 0;
    const test = sums.test[r.nozzle_id] ?? 0;
    const run = round3(end! - start);
    if (test > run) return { ok: false, message: `${name}: залин (${test} л) тоолуурын гүйлтээс (${run} л) их байна. Залин цэснээс шалгана уу.` };
    const c = pc.changes.get(r.nozzle_id);
    const changed = n ? pc.fuels.get(n.fuel.id) : undefined;
    if (!pc.missing && !c && changed)
      return {
        ok: false,
        message: `${name}: ${n!.fuel.name}-ийн үнэ ээлжийн дундуур өөрчлөгдсөн (${changed.old_price ?? "?"} → ${changed.new_price}₮). «Үнэ өөрчлөлт» цэснээс шинэ үнэ эхэлсэн милл заалтыг бичнэ үү.`,
      };
    const change = c ? { reading: c.reading, oldPrice: c.old_price, testBefore: before[r.nozzle_id] ?? 0 } : null;
    if (change) {
      const sErr = validateSplit(start, end!, change.reading);
      if (sErr) return { ok: false, message: `${name}: ${sErr}. «Үнэ өөрчлөлт» цэснээс засна уу.` };
    }
    const u = { id: r.id, nozzle_id: r.nozzle_id, start, end: round3(end!), price, test, change };
    const seg = readingSales(u);
    if ((seg.oldLiters ?? 0) < 0 || seg.liters - (seg.oldLiters ?? 0) < 0)
      return { ok: false, message: `${name}: залин үнэ өөрчлөгдөхөөс өмнөх/хойших гүйлтээс их байна.` };
    updates.push(u);
  }

  // Төлбөрийн задаргаа: ШТС тохиргооны сувгууд, бүтээгдэхүүн тус бүрээр (өдрийн тайлантай адил тооцоо)
  const channels = await loadPayTypes(emp.organization_id, branchId);
  const prodMap = new Map<string, DailyProduct>();
  for (const u of updates) {
    const fuel = nozzleMap.get(u.nozzle_id)?.fuel;
    if (!fuel) continue;
    const cur = prodMap.get(fuel.id);
    const sale = readingSales(u);
    prodMap.set(fuel.id, {
      id: fuel.id,
      name: fuel.name,
      price: fuel.price,
      soldL: round3((cur?.soldL ?? 0) + sale.liters),
      sales: round2((cur?.sales ?? 0) + sale.amount),
    });
  }
  const products = [...prodMap.values()];
  const payIn: Record<string, number> = autoPayInput(channels, products, sums);
  for (const ch of channels) {
    if (ch.source) continue; // бүртгэлээс бөглөгдсөн — гараар өөрчлөхгүй
    for (const pr of ch.per_product ? products : [null]) {
      const key = payKey(ch.id, pr?.id ?? null);
      const v = num(f, `pay:${key}`);
      if (v == null || v === 0) continue;
      if (v < 0) return { ok: false, message: `${ch.name}: сөрөг тоо оруулж болохгүй.` };
      payIn[key] = v;
    }
  }
  const counted = num(f, "pay_cash");
  if (counted == null || counted < 0) return { ok: false, message: "Тушаасан бэлэн мөнгөө оруулна уу (байхгүй бол 0)." };
  const payTotals = dailyTotals(channels, products, payIn, round2(counted));
  const chById = new Map(channels.map((c) => [c.id, c]));
  const sumKind = (kind: string) =>
    round2(payTotals.rows.filter((r) => chById.get(r.payId)?.calc === "minus" && chById.get(r.payId)?.kind === kind).reduce((a, r) => a + r.amount, 0));
  const pay = { cash: round2(counted), card: sumKind("amount"), coupon: sumKind("count"), credit: sumKind("liters") };
  // + илүүдэл / − дутагдал = тоолсон бэлэн − тушаах ёстой бэлэн
  const cashDiff = round2(counted - payTotals.cash);
  // 0016 migration ажиллаагүй бол задаргааг хадгалах газаргүй — ээлжийг хаахаас өмнө анхааруулна
  const { error: spErr } = await db.from("shift_pays").select("id", { head: true }).limit(1);
  if (spErr) return { ok: false, message: "Админ: Supabase дээр 0016_shift_pays.sql migration-ийг ажиллуулна уу." };
  const handover = num(f, "handover_cash");
  if (handover == null || handover < 0) return { ok: false, message: "Дараагийн ээлжид шилжүүлэх бэлэн мөнгөө оруулна уу." };

  // Савны хэмжилт заавал (Excel-тэй адил): таблицтай саванд өндөр (см) → литр, хувийн жин → кг
  const cal = await loadCalibration(tanks.map((t) => t.id));
  type Measure = { tank_id: string; liters: number; height_cm: number | null; sg: number | null; temp_c: number | null; mass_kg: number };
  const measures: Measure[] = [];
  for (const t of tanks) {
    const label = `${t.name} (${t.fuel.name})`;
    const points = cal.get(t.id) ?? [];
    let liters: number | null;
    let height: number | null = null;
    if (points.length) {
      height = num(f, `tank_h_${t.id}`);
      if (height == null || height < 0) return { ok: false, message: `${label}: савны өндрийг (см) оруулна уу.` };
      liters = litersAtHeight(points, height);
      if (liters == null) return { ok: false, message: `${label}: ${height} см нь савны таблицаас хэтэрсэн байна.` };
    } else {
      liters = num(f, `tank_${t.id}`);
      if (liters == null || liters < 0) return { ok: false, message: `${label}: савны хэмжилтээ (литр) оруулна уу.` };
    }
    // Хувийн жин эсвэл кг-ын аль нэгийг бичнэ — нөгөөг нь бодно (кг = литр × хувийн жин)
    let sg: number | null;
    let kg: number | null;
    if (String(f.get(`tank_src_${t.id}`)) === "kg") {
      kg = num(f, `tank_kg_${t.id}`);
      if (kg == null || kg < 0) return { ok: false, message: `${label}: кг эсвэл хувийн жингээ оруулна уу.` };
      sg = liters > 0 ? Math.round((kg / liters) * 10000) / 10000 : null;
      if (sg == null && kg > 0) return { ok: false, message: `${label}: литр 0 үед кг бичих боломжгүй.` };
    } else {
      sg = num(f, `tank_sg_${t.id}`);
      kg = sg != null ? Math.round(liters * sg) : null;
    }
    if (liters > 0 && (sg == null || sg < 0.6 || sg > 1.1)) return { ok: false, message: `${label}: хувийн жин 0.6–1.1 хооронд байх ёстой (ж: 0.842). Кг-аа шалгана уу.` };
    const temp = num(f, `tank_t_${t.id}`);
    measures.push({ tank_id: t.id, liters: round3(liters), height_cm: height, sg, temp_c: temp, mass_kg: kg ?? 0 });
  }

  const totals = shiftTotals(updates, { cash: 0, card: 0, coupon: 0, credit: 0 });

  // Дансны үлдэгдэл = хаагдсан ээлжүүдээр тооцсон үлдэгдэл − энэ ээлжийн борлуулалт
  const statuses = await tankStatuses(branchId, tanks);
  const soldThisShift = new Map<string, number>();
  for (const u of updates) {
    const tankId = nozzleMap.get(u.nozzle_id)?.tank_id;
    if (tankId) soldThisShift.set(tankId, (soldThisShift.get(tankId) ?? 0) + (u.end - u.start - u.test));
  }
  // Өмнө нь хэмжээгүй, түлш ч хүлээн аваагүй сав: энэ хэмжилт нь эхний үлдэгдэл болно (харьцуулах данс байхгүй → null)
  // Дахин нээсэн (хуучин) ээлж: одоогийн үлдэгдэл биш, тэр ээлжийн өмнөх дансны үлдэгдлийг (дахин нээхэд хадгалсан) ашиглана
  const prevBook = (shift.close_draft as { book?: Record<string, string> } | null)?.book ?? {};
  const bookByTank = new Map(
    statuses.map((s) => {
      const before = reopened && prevBook[s.tank.id] != null ? Number(prevBook[s.tank.id]) : s.based ? s.book : null;
      return [s.tank.id, before != null && Number.isFinite(before) ? round3(before - (soldThisShift.get(s.tank.id) ?? 0)) : null];
    }),
  );

  // Хэмжилт ба хаалтын цаг ижил байх ёстой: дараагийн тооцоонд энэ ээлжийн борлуулалт
  // хэмжилтийн "дараа" гэж давхар хасагдахгүй (closed_at > measured_at нөхцөл)
  const closedAt = reopened ? shift.closed_at! : new Date().toISOString();

  // 1) Заалт
  for (const u of updates) {
    const sale = readingSales(u);
    const row = { ...(editStarts ? { start_reading: u.start } : {}), end_reading: u.end, price: u.price, liters: sale.liters, amount: sale.amount };
    const full = { ...row, ...(moves.missing ? {} : { test_liters: u.test || null }), ...(u.change ? { old_price: u.change.oldPrice, old_liters: sale.oldLiters } : {}) };
    let { error } = await db.from("shift_readings").update(full).eq("id", u.id);
    if (missingColumn(error)) ({ error } = await db.from("shift_readings").update(row).eq("id", u.id));
    if (error) return { ok: false, message: "Заалт хадгалж чадсангүй. Дахин оролдоно уу." };
  }
  // 2) Савны хэмжилт
  const baseRows = measures.map((m) => ({
    organization_id: emp.organization_id,
    branch_id: branchId,
    tank_id: m.tank_id,
    shift_id: shift.id,
    liters: m.liters,
    book_liters: bookByTank.get(m.tank_id) ?? null,
    measured_by: emp.id,
    measured_at: closedAt,
  }));
  const fullRows = baseRows.map((r, i) => ({
    ...r,
    height_cm: measures[i].height_cm,
    sg: measures[i].sg,
    temp_c: measures[i].temp_c,
    mass_kg: measures[i].mass_kg,
  }));
  let { data: inserted, error: mErr } = await db.from("tank_measurements").insert(fullRows).select("id");
  // 0015 migration ажиллаагүй (h, p, t, кг багана байхгүй) бол литрээр л хадгална — ээлж хаалт зогсохгүй
  if (mErr && /column|schema cache/i.test(mErr.message)) {
    ({ data: inserted, error: mErr } = await db.from("tank_measurements").insert(baseRows).select("id"));
  }
  if (mErr) return { ok: false, message: "Савны хэмжилт хадгалж чадсангүй." };
  const undoMeasures = async () => {
    if (inserted?.length) await db.from("tank_measurements").delete().in("id", inserted.map((x) => x.id));
  };

  // 2б) Төлбөрийн задаргаа
  const prodName = new Map(products.map((x) => [x.id, x.name]));
  const { data: payRows, error: pErr } = payTotals.rows.length
    ? await db
        .from("shift_pays")
        .insert(
          payTotals.rows.map((r) => {
            const ch = chById.get(r.payId)!;
            return {
              shift_id: shift.id,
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
            };
          }),
        )
        .select("id")
    : { data: [], error: null };
  if (pErr) {
    await undoMeasures();
    return { ok: false, message: "Төлбөрийн задаргааг хадгалж чадсангүй." };
  }

  // 3) Ээлж хаах (өөр хүн зэрэг хаасан бол цуцална)
  const closeAtt = await pickAttendants(f, emp.organization_id);
  const closeUpdate = {
    status: "closed",
    closed_by: emp.id,
    closed_at: closedAt,
    sales_liters: totals.liters,
    sales_amount: totals.amount,
    pay_cash: pay.cash,
    pay_card: pay.card,
    pay_coupon: pay.coupon,
    pay_credit: pay.credit,
    difference: cashDiff,
    cash_due: payTotals.cash,
    handover_cash: round2(handover),
    note: String(f.get("note") ?? "").trim().slice(0, 1000) || null,
  };
  const closeQ = (row: Record<string, unknown>) => db.from("station_shifts").update(row).eq("id", shift.id).eq("status", "open").select("id");
  let { data: closed, error: cErr } = await closeQ(
    closeAtt.ids.length ? { ...closeUpdate, attendant_ids: closeAtt.ids, attendant_names: closeAtt.names } : closeUpdate,
  );
  if (missingColumn(cErr)) ({ data: closed, error: cErr } = await closeQ(closeUpdate));
  if (!closed?.length) {
    await undoMeasures();
    if (payRows?.length) await db.from("shift_pays").delete().in("id", payRows.map((x) => x.id));
    return { ok: false, message: "Энэ ээлж аль хэдийн хаагдсан байна." };
  }

  revalidatePath(stationPath(branchId));
  const diff =
    cashDiff === 0
      ? "Зөрүүгүй."
      : cashDiff < 0
        ? `Бэлэн мөнгөний дутагдал: ${Math.abs(cashDiff).toLocaleString("en-US")}₮.`
        : `Бэлэн мөнгөний илүүдэл: ${cashDiff.toLocaleString("en-US")}₮.`;
  const chain = reopened ? await chainWarning(shift.id) : "";
  return { ok: true, message: `Ээлж хаагдлаа. Борлуулалт ${totals.amount.toLocaleString("en-US")}₮ (${totals.liters}л). ${diff}${chain}` };
}

// ---------------- Ээлж хаах: түр хадгалах (ноорог) ----------------
export type CloseDraft = Record<string, Record<string, string> | string>;

/** Нээлттэй ээлжийн хаалтын маягтыг түр хадгална (station_shifts.close_draft). */
export async function saveCloseDraft(f: FormData): Promise<StationState> {
  const ctx = await requireStation(f);
  if ("error" in ctx) return { ok: false, message: ctx.error };
  const raw = String(f.get("draft") ?? "");
  if (raw.length > 100_000) return { ok: false, message: "Хэт их өгөгдөл." };
  let draft: CloseDraft;
  try {
    draft = JSON.parse(raw) as CloseDraft;
  } catch {
    return { ok: false, message: "Буруу өгөгдөл." };
  }
  // Зөвхөн текст утгууд (эсвэл текстийн map) — бусдыг хаяна
  const clean: CloseDraft = {};
  for (const [k, v] of Object.entries(draft ?? {})) {
    if (typeof v === "string") clean[k] = v.slice(0, 2000);
    else if (v && typeof v === "object")
      clean[k] = Object.fromEntries(Object.entries(v).filter(([, x]) => typeof x === "string").map(([a, x]) => [a.slice(0, 200), String(x).slice(0, 50)]));
  }
  const db = createAdminClient();
  const at = new Date().toISOString();
  const { data, error } = await db
    .from("station_shifts")
    .update({ close_draft: clean, close_draft_at: at })
    .eq("branch_id", ctx.branchId)
    .eq("status", "open")
    .select("id");
  if (error) return { ok: false, message: /column|schema cache/i.test(error.message) ? "Админ: 0017_shift_close_draft.sql migration-ийг ажиллуулна уу." : "Хадгалж чадсангүй." };
  if (!data?.length) return { ok: false, message: "Нээлттэй ээлж алга." };
  return { ok: true, message: at };
}

// ---------------- Админ: ээлж засах (дахин нээх), устгах ----------------

/** Засварын дараа дараагийн ээлжийн эхлэх заалт энэ ээлжийн дуусахтай таарахгүй бол анхааруулга */
async function chainWarning(shiftId: string): Promise<string> {
  const { next, mismatches } = await shiftChain(shiftId);
  if (!next || !mismatches.next.length) return "";
  return ` ⚠️ Дараагийн ээлжийн эхлэх заалт таарахгүй байна (${mismatches.next.map((m) => `${m.nozzle}: ${m.expected} ≠ ${m.actual}`).join(", ")}) — дараагийн ээлжийг дахин нээж шинэчилнэ үү.`;
}

/** Ээлжийг засварт дахин нээнэ: хаалтын утгуудыг ноорогт буцааж, хэмжилт, төлбөрийн задаргааг устгана. Хаасан цаг хадгалагдана */
export async function reopenShift(f: FormData): Promise<StationState> {
  const ctx = await requireStation(f);
  if ("error" in ctx) return { ok: false, message: ctx.error };
  const { emp, branchId } = ctx;
  if (!can(emp, "station.shift.reopen")) return { ok: false, message: "Ээлж дахин нээх эрхгүй байна." };
  const db = createAdminClient();
  const id = String(f.get("shift_id") ?? "");
  const { data: row } = await db.from("station_shifts").select("*").eq("id", id).eq("branch_id", branchId).maybeSingle();
  const shift = row as StationShift | null;
  if (!shift || shift.status !== "closed") return { ok: false, message: "Хаагдсан ээлж олдсонгүй." };
  const { data: other } = await db.from("station_shifts").select("id").eq("branch_id", branchId).eq("status", "open").maybeSingle();
  if (other) return { ok: false, message: "Энэ станцад нээлттэй ээлж байна. Эхлээд түүнийг хааж байж хуучин ээлжийг засна." };

  const [{ data: rd }, { data: ms }, { data: pays }] = await Promise.all([
    db.from("shift_readings").select("*").eq("shift_id", id),
    db.from("tank_measurements").select("*").eq("shift_id", id),
    db.from("shift_pays").select("pay_type_id, fuel_type_id, qty").eq("shift_id", id),
  ]);
  const readings = (rd ?? []) as ShiftReading[];
  const { nozzles } = await loadStationSetup(emp.organization_id, branchId);
  const tankOf = new Map(nozzles.map((n) => [n.id, n.tank_id]));
  // Ноорог: ээлж хаах маягттай ижил түлхүүрүүд
  const ends: Record<string, string> = {};
  const starts: Record<string, string> = {};
  const soldByTank = new Map<string, number>();
  for (const r of readings) {
    if (r.end_reading != null) ends[r.nozzle_id] = String(Number(r.end_reading));
    starts[r.nozzle_id] = String(Number(r.start_reading));
    const t = tankOf.get(r.nozzle_id);
    if (t) soldByTank.set(t, (soldByTank.get(t) ?? 0) + Number(r.liters ?? 0));
  }
  const dip: Record<string, string> = {};
  const book: Record<string, string> = {};
  for (const m of (ms ?? []) as { tank_id: string; liters: number; height_cm: number | null; sg: number | null; temp_c: number | null; book_liters: number | null }[]) {
    if (m.height_cm != null) dip[`h:${m.tank_id}`] = String(Number(m.height_cm));
    dip[`l:${m.tank_id}`] = String(Number(m.liters));
    if (m.sg != null) dip[`sg:${m.tank_id}`] = String(Number(m.sg));
    dip[`src:${m.tank_id}`] = "sg";
    if (m.temp_c != null) dip[`t:${m.tank_id}`] = String(Number(m.temp_c));
    // Энэ ээлжийн өмнөх дансны үлдэгдэл = хаах үеийн данс + энэ ээлжийн борлуулалт
    if (m.book_liters != null) book[m.tank_id] = String(round3(Number(m.book_liters) + (soldByTank.get(m.tank_id) ?? 0)));
  }
  const pay: Record<string, string> = {};
  for (const p of (pays ?? []) as { pay_type_id: string | null; fuel_type_id: string | null; qty: number }[])
    if (p.pay_type_id) pay[payKey(p.pay_type_id, p.fuel_type_id)] = String(Number(p.qty));
  const draft: CloseDraft = {
    ends,
    starts,
    dip,
    pay,
    book,
    counted: shift.pay_cash != null ? String(Number(shift.pay_cash)) : "",
    handover: shift.handover_cash != null ? String(Number(shift.handover_cash)) : "",
    note: shift.note ?? "",
    att: (shift.attendant_ids ?? []).join(","),
  };

  // Нээх (өөр хүн зэрэг нээвэл цуцлагдана); closed_at, closed_by нь «дахин нээсэн» тэмдэг болж үлдэнэ
  const { data: opened } = await db
    .from("station_shifts")
    .update({ status: "open", close_draft: draft, close_draft_at: new Date().toISOString() })
    .eq("id", id)
    .eq("status", "closed")
    .select("id");
  if (!opened?.length) return { ok: false, message: "Ээлжийг нээж чадсангүй." };
  await Promise.all([
    db.from("tank_measurements").delete().eq("shift_id", id),
    db.from("shift_pays").delete().eq("shift_id", id),
    db.from("shift_readings").update({ end_reading: null, liters: null, amount: null }).eq("shift_id", id),
  ]);
  revalidatePath(stationPath(branchId), "layout");
  return { ok: true, message: "Ээлжийг дахин нээлээ. «Ээлж» цэснээс засаад дахин хаана уу." };
}

/** Ээлжийг бүхэлд нь устгана (админ). Орлого, талон устахгүй — ээлжээс салгагдана */
export async function deleteShift(f: FormData): Promise<StationState> {
  const ctx = await requireStation(f);
  if ("error" in ctx) return { ok: false, message: ctx.error };
  const { emp, branchId } = ctx;
  if (!can(emp, "station.shift.delete")) return { ok: false, message: "Ээлж устгах эрхгүй байна." };
  const db = createAdminClient();
  const id = String(f.get("shift_id") ?? "");
  const { data: shift } = await db.from("station_shifts").select("id").eq("id", id).eq("branch_id", branchId).maybeSingle();
  if (!shift) return { ok: false, message: "Ээлж олдсонгүй." };
  const { next } = await shiftChain(id);
  // Савны хэмжилт ээлжгүй үлдвэл савны үлдэгдлийн тооцоонд орсоор байх тул хамт устгана
  await db.from("tank_measurements").delete().eq("shift_id", id);
  // Шилжүүлгээр хүлээн авагч станцад үүссэн орлого (0028-аас өмнө receipt_id багана байхгүй бол алгасна)
  const { data: tr } = await db.from("station_fuel_moves").select("receipt_id").eq("shift_id", id).not("receipt_id", "is", null);
  const recIds = (tr ?? []).map((r) => r.receipt_id as string);
  if (recIds.length) await db.from("fuel_receipts").delete().in("id", recIds);
  const { error } = await db.from("station_shifts").delete().eq("id", id);
  if (error) return { ok: false, message: "Устгаж чадсангүй." };
  revalidatePath(stationPath(branchId), "layout");
  return { ok: true, message: next ? "Ээлжийг устгалаа. ⚠️ Дараагийн ээлжийн эхлэх заалт өмнөх ээлжийнхтэй таарахгүй болсон байж магадгүй — шалгаад шинэчилнэ үү." : "Ээлжийг устгалаа." };
}
