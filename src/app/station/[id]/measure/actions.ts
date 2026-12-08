"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { DEVICE_MESSAGES, deviceState } from "@/lib/device";
import { can } from "@/lib/permissions";
import { stationContext } from "@/lib/station-access";
import { loadStationSetup, tankStatuses } from "@/lib/station";
import { round2, round3 } from "@/lib/station-calc";
import { addDays, todayUB } from "@/lib/time";
import { extrasOf, loadAanbSettings } from "@/lib/aanb";
import { density, parseNum, reportTotals, tankNo, validateTankLine, type PayType } from "@/lib/measure-calc";
import { loadPayTypes } from "./data";

export type MeasureResult =
  | { ok: true; message: string; sales: number; cash: number; deposit: number | null; diff: number | null; warning: string; depot: boolean }
  | { ok: false; message: string }
  | null;

/** Клиентээс ирэх өгөгдөл (тоонууд нь бичсэн хэвээрээ текст) */
type Payload = {
  tanks: Record<string, { sold?: string; volume?: string; mass?: string; level?: string; sg?: string; temp?: string }>;
  pays: Record<string, string>;
  attendants: string[];
  deposit: string;
};

const opt = (v: string | undefined) => (v == null || v.trim() === "" ? null : parseNum(v));

export async function submitMeasure(_prev: MeasureResult, f: FormData): Promise<MeasureResult> {
  const { emp, stations } = await stationContext();
  const stationId = String(f.get("station_id") ?? "");
  const station = stations.find((x) => x.id === stationId);
  if (!station || !can(emp, "station.measure")) return { ok: false, message: "Энэ ШТС-д хэмжилт оруулах эрхгүй байна." };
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
  const [{ tanks }, { data: unit }, settings, payTypes, { data: staff }] = await Promise.all([
    loadStationSetup(org, stationId),
    db.from("units").select("is_depot").eq("id", stationId).maybeSingle(),
    loadAanbSettings(org),
    loadPayTypes(org, stationId),
    db.from("employees").select("id, full_name").eq("organization_id", org).eq("unit_id", stationId).eq("is_active", true),
  ]);
  const depot = !!unit?.is_depot;
  const extras = extrasOf(settings);
  if (tanks.length === 0) return { ok: false, message: `${station.name}: сав тохируулаагүй байна.` };

  // ---- Сав бүр ----
  const lines = [];
  for (const t of tanks) {
    const x = p.tanks?.[t.id] ?? {};
    const v = {
      sold: depot ? (opt(x.sold) ?? 0) : parseNum(x.sold),
      volume: parseNum(x.volume),
      mass: parseNum(x.mass),
      level: extras.level ? opt(x.level) : null,
      sg: extras.sg ? opt(x.sg) : null,
      temp: extras.temp ? opt(x.temp) : null,
    };
    const err = validateTankLine(v, extras);
    if (err) return { ok: false, message: `${t.name} (${t.fuel.name}): ${err}.` };
    const price = depot ? null : t.fuel.price;
    lines.push({
      tank: t,
      sold: round3(v.sold),
      volume: round3(v.volume),
      mass: round3(v.mass),
      level: v.level,
      sg: v.sg,
      temp: v.temp,
      price,
      sales: price != null ? round2(v.sold * price) : null,
      density: density(v.volume, v.mass, v.sg),
    });
  }

  // ---- Төлбөр, түгээгч (зөвхөн ШТС) ----
  const pays: PayType[] = depot ? [] : payTypes;
  const payIn: Record<string, number> = {};
  for (const pt of pays) {
    const raw = p.pays?.[pt.id] ?? "";
    if (raw.trim() === "") continue;
    const n = parseNum(raw);
    if (!(n >= 0) || (pt.kind === "count" && n % 1 !== 0)) return { ok: false, message: `${pt.name}: тоо буруу байна.` };
    payIn[pt.id] = n;
  }
  const staffList = (staff ?? []) as { id: string; full_name: string }[];
  const att = depot ? [] : staffList.filter((e) => (p.attendants ?? []).includes(e.id));
  if (!depot && staffList.length && !att.length) return { ok: false, message: "Ээлжинд гарсан түгээгчийг сонгоно уу." };
  const deposit = depot || p.deposit?.trim() === "" || p.deposit == null ? null : parseNum(p.deposit);
  if (deposit != null && !(deposit >= 0)) return { ok: false, message: "Банканд тушаасан дүн буруу байна." };

  const totals = reportTotals(lines.map((l) => ({ sold: l.sold, price: l.price })), pays, payIn, deposit);

  // ---- Анхааруулга: энэ огноогоор давхар илгээсэн, нэг түгээгч өөр станцад бүртгэгдсэн ----
  const w: string[] = [];
  const { count: dup } = await db
    .from("measure_reports")
    .select("id", { count: "exact", head: true })
    .eq("branch_id", stationId)
    .eq("report_date", reportDate);
  if (dup) w.push(`${reportDate}-ны тайлан өмнө нь ${dup} удаа илгээгдсэн`);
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
  const warning = [...new Set(w)].join("; ");

  // ---- Хадгалах ----
  const now = new Date().toISOString();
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
      pays: pays.map((pt) => ({ id: pt.id, name: pt.name, calc: pt.calc, ...totals.pays[pt.id] })),
      attendant_ids: att.map((a) => a.id),
      attendant_names: att.map((a) => a.full_name),
      warning: warning || null,
    })
    .select("id")
    .single();
  if (error || !rep) return { ok: false, message: "Хадгалж чадсангүй. Дахин оролдоно уу." };

  const { error: lErr } = await db.from("measure_lines").insert(
    lines.map((l) => ({
      report_id: rep.id,
      organization_id: org,
      branch_id: stationId,
      tank_id: l.tank.id,
      tank_no: tankNo(l.tank.name, l.tank.tank_no),
      product: l.tank.fuel.name,
      measured_at: now,
      sold_l: l.sold,
      volume_l: l.volume,
      mass_kg: l.mass,
      density: l.density,
      level_mm: l.level,
      sg: l.sg,
      temp_c: l.temp,
      price: l.price,
      sales: l.sales,
    })),
  );
  if (lErr) {
    await db.from("measure_reports").delete().eq("id", rep.id);
    return { ok: false, message: "Савны мэдээлэл хадгалж чадсангүй. Дахин оролдоно уу." };
  }

  // Ээлжийн «Савны үлдэгдэл (дансаар)»-ыг энэ хэмжилтээс эхлэн тооцно
  const statuses = await tankStatuses(stationId, tanks);
  const book = new Map(statuses.map((s) => [s.tank.id, s.book]));
  await db.from("tank_measurements").insert(
    lines.map((l) => ({
      organization_id: org,
      branch_id: stationId,
      tank_id: l.tank.id,
      liters: l.volume,
      book_liters: book.get(l.tank.id) ?? null,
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
    deposit,
    diff: totals.diff,
    warning,
    depot,
  };
}
