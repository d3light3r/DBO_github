import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadStationSetup } from "@/lib/station";
import type { CalPoint } from "@/lib/measure-calc";
import type { PayChannel } from "@/lib/daily-calc";

/** Станцад хамаарах идэвхтэй төлбөрийн сувгууд: тухайн станцынх + бүх ШТС-д нийтлэг (branch_id = null) */
export async function loadPayTypes(orgId: string, stationId: string): Promise<PayChannel[]> {
  const { data } = await createAdminClient()
    .from("station_pay_types")
    .select("id, name, kind, face_value, calc, per_product, branch_id, sort")
    .eq("organization_id", orgId)
    .eq("is_active", true)
    .or(`branch_id.is.null,branch_id.eq.${stationId}`)
    .order("sort")
    .order("created_at");
  return (data ?? []).map((p) => ({
    id: p.id as string,
    name: p.name as string,
    kind: p.kind as PayChannel["kind"],
    face_value: Number(p.face_value),
    calc: p.calc as PayChannel["calc"],
    per_product: p.per_product !== false,
  }));
}

export type PrevClose = { l: number; kg: number; h: number | null; sg: number | null; temp: number | null; date: string };
export type DailyTank = {
  id: string;
  no: string;
  label: string; // «1-р сав»
  fuelId: string;
  product: string;
  price: number;
  calibration: CalPoint[];
  nozzles: { id: string; name: string; start: number | null }[];
  prev: PrevClose | null;
};
export type DailyContext = {
  tanks: DailyTank[];
  existing: { id: string; submitted_at: string; by: string } | null;
};

/** Савны таблиц (өндөр см → литр). Supabase нэг удаад 1000 мөр буцаадаг тул хуудаслана. */
export async function loadCalibration(tankIds: string[]): Promise<Map<string, CalPoint[]>> {
  const db = createAdminClient();
  const cal = new Map<string, CalPoint[]>();
  if (!tankIds.length) return cal;
  for (let from = 0; ; from += 1000) {
    const { data } = await db
      .from("tank_calibration")
      .select("tank_id, height_cm, liters")
      .in("tank_id", tankIds)
      .order("tank_id")
      .order("height_cm")
      .range(from, from + 999);
    for (const r of data ?? []) {
      const list = cal.get(r.tank_id) ?? [];
      list.push({ h: Number(r.height_cm), l: Number(r.liters) });
      cal.set(r.tank_id, list);
    }
    if (!data || data.length < 1000) break;
  }
  return cal;
}

/**
 * Өдрийн тайлангийн эх өгөгдөл: сав, хошуу, таблиц, өмнөх тайлангийн эцсийн үлдэгдэл
 * (= энэ өдрийн эхний үлдэгдэл), хошуу бүрийн сүүлийн заалт (= эхний заалт).
 */
export async function loadDailyContext(orgId: string, stationId: string, reportDate: string): Promise<DailyContext> {
  const db = createAdminClient();
  const { tanks, nozzles } = await loadStationSetup(orgId, stationId);
  const tankIds = tanks.map((t) => t.id);
  const cal = await loadCalibration(tankIds);

  // Өмнөх тайлангууд (энэ огнооноос өмнөх, шинэ нь эхэндээ)
  const [{ data: prevReps }, { data: same }] = await Promise.all([
    db.from("measure_reports").select("id, report_date").eq("branch_id", stationId).lt("report_date", reportDate)
      .order("report_date", { ascending: false }).order("submitted_at", { ascending: false }).limit(30),
    db.from("measure_reports").select("id, submitted_at, employee:employees!measure_reports_submitted_by_fkey(full_name)")
      .eq("branch_id", stationId).eq("report_date", reportDate).order("submitted_at", { ascending: false }).limit(1),
  ]);
  const order = (prevReps ?? []).map((r) => r.id as string);
  const dateOf = new Map((prevReps ?? []).map((r) => [r.id as string, r.report_date as string]));
  const rank = new Map(order.map((id, i) => [id, i]));
  const [{ data: lines }, { data: reads }] = order.length
    ? await Promise.all([
        db.from("measure_lines").select("report_id, tank_id, volume_l, mass_kg, height_cm, sg, temp_c").in("report_id", order),
        db.from("measure_readings").select("report_id, nozzle_id, end_reading").in("report_id", order),
      ])
    : [{ data: [] }, { data: [] }];

  const prev = new Map<string, PrevClose & { r: number }>();
  for (const l of lines ?? []) {
    const r = rank.get(l.report_id)!;
    const cur = prev.get(l.tank_id);
    if (l.tank_id && (!cur || r < cur.r)) {
      prev.set(l.tank_id, {
        r,
        l: Number(l.volume_l),
        kg: Number(l.mass_kg),
        h: l.height_cm == null ? null : Number(l.height_cm),
        sg: l.sg == null ? null : Number(l.sg),
        temp: l.temp_c == null ? null : Number(l.temp_c),
        date: dateOf.get(l.report_id) ?? "",
      });
    }
  }
  const lastRead = new Map<string, { v: number; r: number }>();
  for (const x of reads ?? []) {
    const r = rank.get(x.report_id)!;
    const cur = lastRead.get(x.nozzle_id);
    if (x.nozzle_id && (!cur || r < cur.r)) lastRead.set(x.nozzle_id, { v: Number(x.end_reading), r });
  }

  const out: DailyTank[] = tanks
    .map((t) => {
      const p = prev.get(t.id);
      return {
        id: t.id,
        no: t.tank_no ?? "",
        label: t.tank_no ? `${t.tank_no}-р сав` : t.name,
        fuelId: t.fuel.id,
        product: t.fuel.name,
        price: t.fuel.price,
        calibration: cal.get(t.id) ?? [],
        nozzles: nozzles.filter((n) => n.tank_id === t.id).map((n) => ({ id: n.id, name: n.name, start: lastRead.get(n.id)?.v ?? null })),
        prev: p ? { l: p.l, kg: p.kg, h: p.h, sg: p.sg, temp: p.temp, date: p.date } : null,
      };
    })
    .sort((a, b) => Number(a.no || 1e9) - Number(b.no || 1e9));

  const s = (same ?? [])[0] as unknown as { id: string; submitted_at: string; employee: { full_name: string } | null } | undefined;
  return { tanks: out, existing: s ? { id: s.id, submitted_at: s.submitted_at, by: s.employee?.full_name ?? "" } : null };
}
