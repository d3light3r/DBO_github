import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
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
