import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import type { PayType } from "@/lib/measure-calc";

/** Станцад хамаарах идэвхтэй төлбөрийн төрлүүд: тухайн станцынх + бүх ШТС-д нийтлэг (branch_id = null) */
export async function loadPayTypes(orgId: string, stationId: string): Promise<PayType[]> {
  const { data } = await createAdminClient()
    .from("station_pay_types")
    .select("id, name, kind, face_value, calc, branch_id, sort")
    .eq("organization_id", orgId)
    .eq("is_active", true)
    .or(`branch_id.is.null,branch_id.eq.${stationId}`)
    .order("sort")
    .order("created_at");
  return (data ?? []).map((p) => ({
    id: p.id as string,
    name: p.name as string,
    kind: p.kind as PayType["kind"],
    face_value: Number(p.face_value),
    calc: p.calc as PayType["calc"],
  }));
}
