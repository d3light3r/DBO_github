import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { round2, round3 } from "@/lib/station-calc";
import { stationRangeFrom } from "@/lib/station-range";
import { addDays } from "@/lib/time";
import type { StationShift } from "@/lib/types";

export type ControlFilter = { from: string; to: string; station: string; ids: string[]; qs: string; notice: string };

/** Огноо (хамгийн уртдаа нэг сар; URL-д байхгүй бол сүүлд сонгосон огноо) + станцын шүүлт */
export async function parseControlFilter(sp: Record<string, string | undefined>, stations: { id: string }[]): Promise<ControlFilter> {
  const { from, to, notice } = await stationRangeFrom(sp);
  const station = stations.some((s) => s.id === sp.station) ? sp.station! : "";
  const ids = station ? [station] : stations.map((s) => s.id);
  const qs = new URLSearchParams({ from, to, ...(station ? { station } : {}) }).toString();
  return { from, to, station, ids, qs, notice };
}

/**
 * Станцын цэс доторх тайлан (/station/[id]/report г.м.): `station` байхгүй бол энэ станц,
 * «all» бол хэрэглэгчийн бүх станц, эсвэл сонгосон станц
 */
export async function parseStationFilter(sp: Record<string, string | undefined>, stations: { id: string }[], currentId: string): Promise<ControlFilter> {
  const station = sp.station === "all" ? "" : stations.some((s) => s.id === sp.station) ? sp.station! : currentId;
  const f = await parseControlFilter({ ...sp, station }, stations);
  return f.station ? f : { ...f, qs: `${f.qs}&station=all` };
}

/** ISO цаг → Улаанбаатарын огноо (YYYY-MM-DD) */
export const ubDate = (iso: string) => new Date(new Date(iso).getTime() + 8 * 3600_000).toISOString().slice(0, 10);

const tsRange = (from: string, to: string) => [`${from}T00:00:00+08:00`, `${addDays(to, 1)}T00:00:00+08:00`] as const;

/** Олон id-аар .in() хийхэд URL урт болохоос сэргийлж 150-аар хуваана */
async function inChunks<T>(ids: string[], load: (part: string[]) => PromiseLike<{ data: unknown[] | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data } = await load(ids.slice(i, i + 150));
    out.push(...((data ?? []) as T[]));
  }
  return out;
}

export type PayLine = { shift_id: string; branch_id: string; pay_type_id: string | null; pay_name: string; kind: string; calc: string; qty: number; amount: number; liters: number | null };
export type MeasureLine = {
  id: string;
  shift_id: string | null;
  branch_id: string;
  liters: number;
  book_liters: number | null;
  sg?: number | null;
  mass_kg?: number | null;
  measured_at: string;
  tank: { name: string; fuel: { name: string } | null } | null;
};

/** Ээлжийн тайлан (ээлж НЭЭСЭН өдрөөр шүүнэ): хаагдсан ээлж, нээлттэй ээлж, төлбөрийн задаргаа, савны хэмжилт */
export async function loadShiftControl(orgId: string, f: ControlFilter) {
  const db = createAdminClient();
  const [fromTs, toTs] = tsRange(f.from, f.to);
  const none = ["00000000-0000-0000-0000-000000000000"];
  const ids = f.ids.length ? f.ids : none;
  const [{ data: sh }, { data: openSh }, { data: emps }] = await Promise.all([
    db.from("station_shifts").select("*").in("branch_id", ids).eq("status", "closed").gte("opened_at", fromTs).lt("opened_at", toTs).order("opened_at", { ascending: false }).limit(3000),
    db.from("station_shifts").select("*").in("branch_id", ids).eq("status", "open").order("opened_at"),
    db.from("employees").select("id, full_name").eq("organization_id", orgId),
  ]);
  const shifts = (sh ?? []) as StationShift[];
  const shiftIds = shifts.map((s) => s.id);
  const [pays, measures] = await Promise.all([
    inChunks<PayLine>(shiftIds, (part) =>
      db.from("shift_pays").select("shift_id, branch_id, pay_type_id, pay_name, kind, calc, qty, amount, liters").in("shift_id", part),
    ),
    // «*» — 0015-аас өмнөх бааз дээр sg/mass_kg багана байхгүй ч алдаа гарахгүй
    inChunks<MeasureLine>(shiftIds, (part) =>
      db.from("tank_measurements").select("*, tank:station_tanks(name, fuel:fuel_types(name))").in("shift_id", part).order("measured_at", { ascending: false }),
    ),
  ]);
  const empName = new Map((emps ?? []).map((e) => [e.id as string, e.full_name as string]));
  return { shifts, openShifts: (openSh ?? []) as StationShift[], pays, measures, empName };
}

/** Ээлжийн бэлэн бус төлбөр (₮): хасагдах сувгууд; 0016-аас өмнөх ээлжид pay_* нэгтгэлээр */
export function shiftNonCash(s: StationShift): number {
  return round2(Number(s.pay_card ?? 0) + Number(s.pay_coupon ?? 0) + Number(s.pay_credit ?? 0));
}

/** Байх ёстой бэлэн: хадгалсан cash_due, үгүй бол борлуулалт − бэлэн бус */
export function shiftCashDue(s: StationShift): number {
  return s.cash_due != null ? Number(s.cash_due) : round2(Number(s.sales_amount ?? 0) - shiftNonCash(s));
}

/** Савны хэмжилтийн зөрүү (литр). Анхны хэмжилт (дансгүй) бол null */
export function measureDiff(m: MeasureLine): number | null {
  return m.book_liters == null ? null : round3(Number(m.liters) - Number(m.book_liters));
}

/** Хяналтын хүснэгтэд «12 цагаас удаан нээлттэй» гэж тэмдэглэх босго */
export const OPEN_ALERT_HOURS = 12;

/** Хүсэлтийн үеийн цаг (серверт нэг удаа рендерлэнэ) */
export const nowMs = () => Date.now();

export function hoursOpen(openedAt: string, now = Date.now()): number {
  return Math.floor((now - new Date(openedAt).getTime()) / 3600_000);
}

export type TalonLine = { redeemed_branch_id: string; denomination: number; redeemed_date: string; customer: { name: string } | null };

/** Талоны тайлан: бүртгэлд оруулсан (ашигласан) талон ба ээлж хаахад мэдүүлсэн талон */
export async function loadTalonControl(orgId: string, f: ControlFilter) {
  const db = createAdminClient();
  const ids = f.ids.length ? f.ids : ["00000000-0000-0000-0000-000000000000"];
  const talons: TalonLine[] = [];
  for (let off = 0; off < 200000; off += 1000) {
    const { data } = await db
      .from("talons")
      .select("redeemed_branch_id, denomination, redeemed_date, customer:customers(name)")
      .eq("organization_id", orgId)
      .in("redeemed_branch_id", ids)
      .gte("redeemed_date", f.from)
      .lte("redeemed_date", f.to)
      .order("id")
      .range(off, off + 999);
    talons.push(...((data ?? []) as unknown as TalonLine[]));
    if (!data || data.length < 1000) break;
  }

  const [fromTs, toTs] = tsRange(f.from, f.to);
  const { data: sh } = await db
    .from("station_shifts")
    .select("id, branch_id, opened_at")
    .in("branch_id", ids)
    .eq("status", "closed")
    .gte("opened_at", fromTs)
    .lt("opened_at", toTs)
    .limit(3000);
  const shiftRows = (sh ?? []) as { id: string; branch_id: string; opened_at: string }[];
  const openedAt = new Map(shiftRows.map((s) => [s.id, s.opened_at]));
  // Ээлж хаахад «Тоо» төрлийн (талон) сувгаар мэдүүлсэн
  const declared = await inChunks<PayLine>(shiftRows.map((s) => s.id), (part) =>
    db.from("shift_pays").select("shift_id, branch_id, pay_type_id, pay_name, kind, calc, qty, amount, liters").in("shift_id", part).eq("kind", "count"),
  );
  return { talons, declared: declared.map((d) => ({ ...d, date: ubDate(openedAt.get(d.shift_id) ?? "") })) };
}

/** Мэдүүлсэн талоны нэрлэсэн үнэ: дүн ÷ ширхэг */
export const faceOf = (d: { qty: number; amount: number }) => (Number(d.qty) ? Math.round(Number(d.amount) / Number(d.qty)) : 0);
