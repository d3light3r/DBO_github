"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { DEVICE_MESSAGES, deviceState } from "@/lib/device";
import { can } from "@/lib/permissions";
import { stationContext } from "@/lib/station-access";
import { round3 } from "@/lib/station-calc";
import { addDays, todayUB } from "@/lib/time";
import { density, litersAtHeight, parseNum, tankNo } from "@/lib/measure-calc";
import { calcTank, dailyTotals, payKey, type DailyProduct } from "@/lib/daily-calc";
import { loadDailyContext, loadPayTypes } from "./data";

export type DailyResult =
  | { ok: true; message: string; sales: number; cash: number; diff: number | null; warning: string; depot: boolean }
  | { ok: false; message: string }
  | null;

type TankIn = { openL?: string; openKg?: string; rcptL?: string; rcptKg?: string; rcptDoc?: string; test?: string; h?: string; sg?: string; temp?: string; closeL?: string };
/** Клиентээс ирэх өгөгдөл (тоонууд нь бичсэн хэвээрээ текст). Бүх тооцоог сервер дахин бодно. */
type Payload = {
  tanks: Record<string, TankIn>;
  starts: Record<string, string>;
  ends: Record<string, string>;
  pays: Record<string, string>;
  attendants: string[];
  deposit: string;
};

const opt = (v: string | undefined) => (v == null || v.trim() === "" ? null : parseNum(v));
const bad = (n: number | null) => n != null && Number.isNaN(n);

export async function submitDaily(_prev: DailyResult, f: FormData): Promise<DailyResult> {
  const { emp, stations } = await stationContext();
  const stationId = String(f.get("station_id") ?? "");
  const station = stations.find((x) => x.id === stationId);
  if (!station || !can(emp, "station.measure")) return { ok: false, message: "Энэ ШТС-д тайлан оруулах эрхгүй байна." };
  const dev = await deviceState(emp);
  if (dev.kind !== "approved" && dev.kind !== "not_required") return { ok: false, message: DEVICE_MESSAGES[dev.kind] };

  let p: Payload;
  try {
    p = JSON.parse(String(f.get("payload") ?? "{}")) as Payload;
  } catch {
    return { ok: false, message: "Өгөгдөл уншиж чадсангүй. Хуудсаа дахин ачаална уу." };
  }

  // Тайлангийн огноо: өчигдрийн өглөөнөөс өнөөдрийн өглөө хүртэлх ээлж = өчигдөр (анхдагч)
  const reportDate = String(f.get("report_date") ?? "");
  const today = todayUB();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate) || reportDate > today || reportDate < addDays(today, -31)) {
    return { ok: false, message: "Тайлангийн огноо буруу байна (сүүлийн 31 хоногт, ирээдүй биш)." };
  }

  const db = createAdminClient();
  const org = emp.organization_id;
  const [ctx, { data: unit }, channelsAll, { data: staff }] = await Promise.all([
    loadDailyContext(org, stationId, reportDate),
    db.from("units").select("is_depot").eq("id", stationId).maybeSingle(),
    loadPayTypes(org, stationId),
    db.from("employees").select("id, full_name").eq("organization_id", org).eq("unit_id", stationId).eq("is_active", true),
  ]);
  const depot = !!unit?.is_depot;
  if (ctx.tanks.length === 0) return { ok: false, message: `${station.name}: сав тохируулаагүй байна.` };

  // ---- Сав бүр ----
  const lines = [];
  const readings = [];
  for (const t of ctx.tanks) {
    const x = p.tanks?.[t.id] ?? {};
    const name = `${t.label} (${t.product})`;
    const openL = t.prev ? t.prev.l : opt(x.openL);
    const openKg = t.prev ? t.prev.kg : opt(x.openKg);
    if (openL == null || openKg == null || bad(openL) || bad(openKg) || openL < 0 || openKg < 0) return { ok: false, message: `${name}: эхний үлдэгдэл (литр, кг) бичнэ үү.` };
    const rcptL = opt(x.rcptL) ?? 0;
    const rcptKg = opt(x.rcptKg) ?? 0;
    if (bad(rcptL) || bad(rcptKg) || rcptL < 0 || rcptKg < 0) return { ok: false, message: `${name}: орлого буруу.` };
    if ((rcptL > 0) !== (rcptKg > 0)) return { ok: false, message: `${name}: орлогын литр, кг хоёуланг бичнэ үү.` };
    const testL = opt(x.test) ?? 0;
    if (bad(testL) || testL < 0) return { ok: false, message: `${name}: залин буруу.` };

    const rs = [];
    for (const n of t.nozzles) {
      const start = n.start ?? opt(p.starts?.[n.id]);
      const end = opt(p.ends?.[n.id]);
      if (start == null || bad(start)) return { ok: false, message: `${name} · ${n.name}: эхний заалт бичнэ үү.` };
      if (end == null || bad(end)) return { ok: false, message: `${name} · ${n.name}: эцсийн заалт бичнэ үү.` };
      if (end < start) return { ok: false, message: `${name} · ${n.name}: эцсийн заалт (${end}) эхнийхээс (${start}) бага байна.` };
      rs.push({ n, start, end });
    }

    const h = opt(x.h);
    const sg = opt(x.sg);
    const temp = opt(x.temp);
    if (h == null || bad(h) || h < 0) return { ok: false, message: `${name}: эцсийн өндөр (см) бичнэ үү.` };
    if (sg == null || bad(sg) || sg < 0.6 || sg > 1.1) return { ok: false, message: `${name}: хувийн жин 0.6–1.1 хооронд (ж: 0.743).` };
    if (temp != null && (bad(temp) || temp < -50 || temp > 60)) return { ok: false, message: `${name}: температур −50…60 хооронд.` };
    const closeL = t.calibration.length ? litersAtHeight(t.calibration, h) : opt(x.closeL);
    if (closeL == null || bad(closeL)) {
      return { ok: false, message: t.calibration.length ? `${name}: ${h} см савны таблицаас гадуур байна.` : `${name}: савны таблиц алга — эцсийн литрийг бичнэ үү.` };
    }

    const c = calcTank({ openL, openKg, receiptL: rcptL, receiptKg: rcptKg, readings: rs, testL, closeL, closeSg: sg });
    if (c.errors.length || c.soldL == null || c.closeKg == null) return { ok: false, message: `${name}: ${c.errors.join(", ") || "тооцоо гүйцэхгүй байна"}.` };
    lines.push({ t, openL, openKg, rcptL, rcptKg, rcptDoc: (x.rcptDoc ?? "").trim().slice(0, 60) || null, testL, h, sg, temp, closeL, c });
    for (const r of rs) readings.push({ t, ...r, run: round3(r.end - r.start) });
  }

  // ---- Төлбөр (бүтээгдэхүүнээр), түгээгч ----
  const productMap = new Map<string, DailyProduct>();
  for (const l of lines) {
    const cur = productMap.get(l.t.fuelId);
    productMap.set(l.t.fuelId, { id: l.t.fuelId, name: l.t.product, price: l.t.price, soldL: round3((cur?.soldL ?? 0) + (l.c.soldL ?? 0)) });
  }
  const products = [...productMap.values()];
  const channels = depot ? [] : channelsAll;
  const payIn: Record<string, number> = {};
  for (const ch of channels) {
    for (const pr of ch.per_product ? products : [null]) {
      const key = payKey(ch.id, pr?.id ?? null);
      const raw = p.pays?.[key] ?? "";
      if (raw.trim() === "") continue;
      const n = parseNum(raw);
      const where = `${ch.name}${pr ? ` · ${pr.name}` : ""}`;
      if (!(n >= 0)) return { ok: false, message: `${where}: тоо буруу.` };
      if (ch.kind === "count" && n % 1 !== 0) return { ok: false, message: `${where}: ширхэг бүхэл тоо байна.` };
      payIn[key] = n;
    }
  }
  const deposit = depot || (p.deposit ?? "").trim() === "" ? null : parseNum(p.deposit);
  if (deposit != null && !(deposit >= 0)) return { ok: false, message: "Банканд тушаасан дүн буруу байна." };
  const totals = dailyTotals(channels, products, payIn, deposit);

  const staffList = (staff ?? []) as { id: string; full_name: string }[];
  const att = staffList.filter((e) => (p.attendants ?? []).includes(e.id));
  if (!depot && staffList.length && !att.length) return { ok: false, message: "Ээлжинд гарсан түгээгчийг сонгоно уу." };

  // ---- Анхааруулга ----
  const w: string[] = [];
  for (const pr of products) {
    const b = totals.byProduct[pr.id];
    if (!depot && b.cash < 0) w.push(`${pr.name}: бэлэн бус төлбөр борлуулалтаас ${(-b.cash).toLocaleString("en-US")}₮ их`);
  }
  if (att.length) {
    const { data: others } = await db
      .from("measure_reports")
      .select("branch_id, attendant_ids")
      .eq("organization_id", org)
      .neq("branch_id", stationId)
      .eq("report_date", reportDate)
      .overlaps("attendant_ids", att.map((a) => a.id));
    const stName = new Map(stations.map((s) => [s.id, s.name]));
    for (const o of others ?? []) {
      for (const a of att) if ((o.attendant_ids as string[]).includes(a.id)) w.push(`${a.full_name} ${reportDate}-нд ${stName.get(o.branch_id) ?? "өөр станц"}-д бүртгэгдсэн`);
    }
  }
  if (ctx.existing) w.push(`${reportDate}-ны өмнөх тайланг (${ctx.existing.by}) энэ тайлангаар солив`);
  const warning = [...new Set(w)].join("; ");

  // ---- Хадгалах ----
  const now = new Date().toISOString();
  const chName = new Map(channels.map((c) => [c.id, c]));
  const { data: rep, error } = await db
    .from("measure_reports")
    .insert({
      organization_id: org,
      branch_id: stationId,
      submitted_by: emp.id,
      submitted_at: now,
      report_date: reportDate,
      is_depot: depot,
      total_sales: depot ? null : totals.sales,
      cash_due: depot ? null : totals.cash,
      deposit,
      difference: totals.diff,
      pays: channels.map((ch) => {
        const rows = totals.rows.filter((r) => r.payId === ch.id);
        return { id: ch.id, name: ch.name, calc: ch.calc, count: ch.kind === "count" ? rows.reduce((a, r) => a + r.qty, 0) : null, amount: rows.reduce((a, r) => a + r.amount, 0) };
      }),
      attendant_ids: att.map((a) => a.id),
      attendant_names: att.map((a) => a.full_name),
      warning: warning || null,
    })
    .select("id")
    .single();
  if (error || !rep) return { ok: false, message: "Хадгалж чадсангүй. Дахин оролдоно уу." };

  const fail = async (what: string): Promise<DailyResult> => {
    await db.from("measure_reports").delete().eq("id", rep.id);
    return { ok: false, message: `${what} хадгалж чадсангүй. Дахин оролдоно уу.` };
  };

  const { error: lErr } = await db.from("measure_lines").insert(
    lines.map((l) => ({
      report_id: rep.id,
      organization_id: org,
      branch_id: stationId,
      tank_id: l.t.id,
      fuel_type_id: l.t.fuelId,
      tank_no: tankNo(l.t.label, l.t.no),
      product: l.t.product,
      measured_at: now,
      opening_l: l.openL,
      opening_kg: l.openKg,
      receipt_l: l.rcptL,
      receipt_kg: l.rcptKg,
      receipt_doc: l.rcptDoc,
      run_l: l.c.runL,
      test_l: l.testL,
      sold_l: l.c.soldL,
      sold_kg: l.c.soldKg,
      avg_sg: l.c.avgSg,
      volume_l: l.closeL,
      mass_kg: l.c.closeKg,
      density: density(l.closeL, l.c.closeKg!, l.sg),
      height_cm: l.h,
      level_mm: Math.round(l.h * 100) / 10, // ААНБ: мм
      sg: l.sg,
      temp_c: l.temp,
      expected_l: l.c.expectedL,
      expected_kg: l.c.expectedKg,
      diff_l: l.c.diffL,
      diff_kg: l.c.diffKg,
      price: depot ? null : l.t.price,
      sales: depot ? null : Math.round((l.c.soldL ?? 0) * l.t.price * 100) / 100,
    })),
  );
  if (lErr) return fail("Савны мэдээлэл");

  if (readings.length) {
    const { error: rErr } = await db.from("measure_readings").insert(
      readings.map((r) => ({
        report_id: rep.id,
        organization_id: org,
        branch_id: stationId,
        nozzle_id: r.n.id,
        tank_id: r.t.id,
        nozzle_name: r.n.name,
        start_reading: r.start,
        end_reading: r.end,
        run_l: r.run,
      })),
    );
    if (rErr) return fail("Тоолуурын заалт");
  }

  if (totals.rows.length) {
    const { error: pErr } = await db.from("measure_pays").insert(
      totals.rows.map((r) => {
        const ch = chName.get(r.payId)!;
        return {
          report_id: rep.id,
          organization_id: org,
          branch_id: stationId,
          pay_type_id: r.payId,
          pay_name: ch.name,
          kind: ch.kind,
          calc: ch.calc,
          fuel_type_id: r.fuelId,
          product: r.fuelId ? productMap.get(r.fuelId)?.name ?? null : null,
          qty: r.qty,
          amount: r.amount,
          liters: r.liters,
        };
      }),
    );
    if (pErr) return fail("Төлбөрийн задаргаа");
  }

  // Энэ өдрийн өмнөх тайланг солино (нэг өдөр = нэг тайлан)
  await db.from("measure_reports").delete().eq("branch_id", stationId).eq("report_date", reportDate).neq("id", rep.id);

  // Ээлжийн «Савны үлдэгдэл (дансаар)» энэ хэмжилтээс эхэлнэ
  await db.from("tank_measurements").insert(
    lines.map((l) => ({
      organization_id: org,
      branch_id: stationId,
      tank_id: l.t.id,
      liters: l.closeL,
      book_liters: l.c.expectedL,
      measured_by: emp.id,
      measured_at: now,
    })),
  );

  revalidatePath(`/station/${stationId}`, "layout");
  return {
    ok: true,
    message: `${station.name} · ${reportDate.replace(/-/g, ".")}-ны тайлан амжилттай бүртгэгдлээ.`,
    sales: totals.sales,
    cash: totals.cash,
    diff: totals.diff,
    warning,
    depot,
  };
}
