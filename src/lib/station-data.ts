import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { CalPoint } from "@/lib/measure-calc";
import type { PayChannel } from "@/lib/daily-calc";
import type { MoveKind, MoveRow } from "@/lib/fuel-moves";

/** Станцад хамаарах идэвхтэй төлбөрийн сувгууд: тухайн станцынх + бүх ШТС-д нийтлэг (branch_id = null) */
export async function loadPayTypes(orgId: string, stationId: string): Promise<PayChannel[]> {
  const { data } = await createAdminClient()
    .from("station_pay_types")
    // «*» — 0024-өөс өмнөх бааз дээр source багана байхгүй ч алдаа гарахгүй
    .select("*")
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
    // 0024 migration ажиллаагүй бол (source багана, бүртгэлийн хүснэгт байхгүй) бүх суваг гараар бөглөгдөнө
    source: (p.source as PayChannel["source"]) ?? null,
  }));
}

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

/** Ээлжийн залин / дотоод хэрэгцээ / гэрээт бүртгэл. missing = 0024 migration ажиллаагүй */
export async function loadShiftMoves(shiftId: string): Promise<{ rows: MoveRow[]; missing: boolean }> {
  const { data, error } = await createAdminClient().from("station_fuel_moves").select("kind, nozzle_id, fuel_type_id, liters, meter_liters").eq("shift_id", shiftId);
  if (error) return { rows: [], missing: true };
  return { rows: (data ?? []).map((r) => ({ kind: r.kind as MoveKind, nozzle_id: r.nozzle_id, fuel_type_id: r.fuel_type_id, liters: Number(r.liters), meter_liters: r.meter_liters != null ? Number(r.meter_liters) : null })), missing: false };
}

/** Идэвхтэй бүх харилцагч (Supabase нэг удаад 1000 мөр буцаадаг тул хуудаслаж авна) */
export async function loadCustomers(org: string) {
  const db = createAdminClient();
  const all: { id: string; name: string; register: string | null }[] = [];
  for (let off = 0; off < 20000; off += 1000) {
    const { data } = await db.from("customers").select("id, name, register").eq("organization_id", org).eq("is_active", true).order("name").range(off, off + 999);
    all.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return all;
}
