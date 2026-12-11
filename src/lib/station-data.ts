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
  const { data, error } = await createAdminClient().from("station_fuel_moves").select("kind, nozzle_id, fuel_type_id, liters, meter_liters, amount, created_at").eq("shift_id", shiftId);
  if (error) return { rows: [], missing: true };
  return { rows: (data ?? []).map((r) => ({ kind: r.kind as MoveKind, nozzle_id: r.nozzle_id, fuel_type_id: r.fuel_type_id, liters: Number(r.liters), meter_liters: r.meter_liters != null ? Number(r.meter_liters) : null, amount: r.amount != null ? Number(r.amount) : null, created_at: r.created_at as string })), missing: false };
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

export type ShiftPriceChange = { id: string; nozzle_id: string; reading: number; old_price: number; new_price: number; created_at: string };
export type ChangedFuel = { fuel_type_id: string; old_price: number | null; new_price: number; effective_at: string; history_id: string };

/**
 * Ээлжийн дундуур үнэ өөрчлөлт: ээлж нээснээс хойш үнэ нь өөрчлөгдсөн бүтээгдэхүүн (ШТС тохиргоо → Бүтээгдэхүүн ба үнэ),
 * хошуу бүрт бичсэн үнэ өөрчлөгдсөн заалт. missing = 0026 migration ажиллаагүй
 */
export async function loadShiftPriceChanges(orgId: string, branchId: string, shift: { id: string; opened_at: string }) {
  const db = createAdminClient();
  const histQ = () =>
    db.from("fuel_price_history").select("*").eq("organization_id", orgId).gt("effective_at", shift.opened_at).order("effective_at");
  const [ch, hist0] = await Promise.all([
    db.from("station_price_changes").select("id, nozzle_id, reading, old_price, new_price, created_at").eq("shift_id", shift.id),
    histQ().or(`branch_id.is.null,branch_id.eq.${branchId}`),
  ]);
  // 0027-оос өмнөх бааз: branch_id багана байхгүй — бүх түүх бүх ШТС-д хамаарна
  const hist = hist0.error && /branch_id/i.test(hist0.error.message) ? await histQ() : hist0;
  const changes = new Map<string, ShiftPriceChange>(
    (ch.data ?? []).map((c) => [
      c.nozzle_id as string,
      { id: c.id, nozzle_id: c.nozzle_id, reading: Number(c.reading), old_price: Number(c.old_price), new_price: Number(c.new_price), created_at: c.created_at },
    ]),
  );
  // Бүтээгдэхүүн бүрийн ээлжийн доторх анхны өөрчлөлтийн хуучин үнэ, сүүлийн шинэ үнэ
  const fuels = new Map<string, ChangedFuel>();
  for (const h of hist.data ?? []) {
    const prev = fuels.get(h.fuel_type_id);
    fuels.set(h.fuel_type_id, {
      fuel_type_id: h.fuel_type_id,
      old_price: prev ? prev.old_price : h.old_price != null ? Number(h.old_price) : null,
      new_price: Number(h.new_price),
      effective_at: h.effective_at,
      history_id: h.id,
    });
  }
  // Хуучин = шинэ болсон (буцааж зассан) бол өөрчлөлт гэж үзэхгүй
  for (const [k, v] of fuels) if (v.old_price === v.new_price) fuels.delete(k);
  return { changes, fuels, missing: !!ch.error };
}

export type ChainMismatch = { nozzle: string; expected: number; actual: number };
type ChainShift = { id: string; opened_at: string; closed_at: string | null; status: string };

/**
 * Ээлжийн гинж: өмнөх ээлжийн дуусах заалт = энэ ээлжийн эхлэх, энэ ээлжийн дуусах = дараагийн эхлэх.
 * Дундаас нь засах / устгахад таарахгүй болсон хошуунуудыг буцаана.
 */
export async function shiftChain(shiftId: string) {
  const db = createAdminClient();
  const { data: me } = await db.from("station_shifts").select("id, branch_id, opened_at, closed_at, status").eq("id", shiftId).maybeSingle();
  const empty = { prev: null as ChainShift | null, next: null as ChainShift | null, mismatches: { prev: [] as ChainMismatch[], next: [] as ChainMismatch[] } };
  if (!me) return empty;
  const [{ data: prev }, { data: next }] = await Promise.all([
    db.from("station_shifts").select("id, opened_at, closed_at, status").eq("branch_id", me.branch_id).lt("opened_at", me.opened_at).order("opened_at", { ascending: false }).limit(1).maybeSingle(),
    db.from("station_shifts").select("id, opened_at, closed_at, status").eq("branch_id", me.branch_id).gt("opened_at", me.opened_at).order("opened_at").limit(1).maybeSingle(),
  ]);
  const ids = [me.id, prev?.id, next?.id].filter(Boolean) as string[];
  const { data: rd } = await db.from("shift_readings").select("shift_id, nozzle_id, start_reading, end_reading, nozzle:station_nozzles(name)").in("shift_id", ids);
  type R = { shift_id: string; nozzle_id: string; start_reading: number; end_reading: number | null; nozzle: { name: string } | null };
  const rows = (rd ?? []) as unknown as R[];
  const of = (sid?: string) => new Map(rows.filter((r) => r.shift_id === sid).map((r) => [r.nozzle_id, r]));
  const mine = of(me.id);
  const cmp = (ends: Map<string, R>, startsOf: Map<string, R>) => {
    const out: ChainMismatch[] = [];
    for (const [nid, a] of ends) {
      const b = startsOf.get(nid);
      if (!b || a.end_reading == null) continue;
      if (Math.abs(Number(a.end_reading) - Number(b.start_reading)) > 0.0005)
        out.push({ nozzle: a.nozzle?.name ?? b.nozzle?.name ?? "Хошуу", expected: Number(a.end_reading), actual: Number(b.start_reading) });
    }
    return out;
  };
  return {
    prev: (prev as ChainShift | null) ?? null,
    next: (next as ChainShift | null) ?? null,
    mismatches: { prev: prev ? cmp(of(prev.id), mine) : [], next: next ? cmp(mine, of(next.id)) : [] },
  };
}
