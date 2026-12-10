import "server-only";
import { cookies } from "next/headers";
import { customerLabel, FORM_PREFIXES, talonAmount } from "./talon";
import { talonQuery, parseFilters, type TalonFilters, type TalonRow } from "./talon-query";
import { addDays, fmtDate, RANGE_COOKIE, stationRange, todayUB } from "./time";

/**
 * «Талон шүүх» (ШТС апп-ын станц бүр, Талон апп-ын бүх станц) — шүүлт, нэгтгэл, Excel-д нэг логик.
 * Оруулсан (ашигласан) огноогоор, хамгийн уртдаа нэг сар. Сериалаар хайвал огноогоор хязгаарлахгүй.
 */
export async function resolveTalonSearch(sp: Record<string, string | undefined>, fixedBranch: string | null, stationIds: string[] = []) {
  const today = todayUB();
  const pf = parseFilters(sp);
  if (!pf.from && !pf.to && !pf.serial) {
    // Бусад ШТС тайланд сүүлд сонгосон огноо
    const [cf, ct] = ((await cookies()).get(RANGE_COOKIE)?.value ?? "").split("_");
    if (/^\d{4}-\d{2}-\d{2}$/.test(cf ?? "") && /^\d{4}-\d{2}-\d{2}$/.test(ct ?? "")) {
      pf.from = cf;
      pf.to = ct;
    }
  }
  const from0 = pf.from || today;
  // Дуусах огноо сонгоогүй бол эхлэх огнооны сарын сүүлийн өдөр (өнөөдрөөс хэтрэхгүй)
  const monthEnd = addDays(`${addDays(`${from0.slice(0, 8)}28`, 4).slice(0, 8)}01`, -1);
  const range = stationRange(from0, pf.to || (monthEnd > today ? today : monthEnd), today);
  const { from, to } = range;
  const bySerial = !!pf.serial;
  const branch = fixedBranch ?? (stationIds.includes(pf.branch) ? pf.branch : "");
  const f: TalonFilters = { ...pf, status: "redeemed", field: "redeemed", branch, from: bySerial ? "" : from, to: bySerial ? "" : to };
  return {
    today,
    f,
    from,
    to,
    bySerial,
    notice: bySerial ? "" : range.notice,
    period: bySerial ? `сериал «${pf.serial}» · бүх огноо` : `${fmtDate(from)} – ${fmtDate(to)}`,
    types: FORM_PREFIXES.filter((x) => !f.type || x === f.type) as string[],
  };
}

/** Шүүлтэд тохирох бүх талоныг 1000-аар хуудаслан уншина */
export async function loadAllTalons<T = TalonRow>(org: string, f: TalonFilters, ids: string[] | null, columns?: string, max = 40000): Promise<T[]> {
  const out: T[] = [];
  for (let off = 0; off < max; off += 1000) {
    const { data } = await talonQuery(org, f, false, ids, columns).range(off, off + 999);
    out.push(...((data ?? []) as unknown as T[]));
    if (!data || data.length < 1000) break;
  }
  return out;
}

type Light = { serial: string; customer_id?: string; customer: { name: string; register: string | null } | null };

/** Төрлөөр болон харилцагчаар нэгтгэнэ */
export function summarizeTalons(all: Light[], types: string[]) {
  const typeCnt = new Map<string, number>();
  const byCust = new Map<string, { id: string; label: string; register: string; cnt: Map<string, number> }>();
  for (const r of all) {
    const t = r.serial.slice(0, 2);
    typeCnt.set(t, (typeCnt.get(t) ?? 0) + 1);
    const key = r.customer_id ?? customerLabel(r.customer);
    const c = byCust.get(key) ?? { id: key, label: customerLabel(r.customer), register: r.customer?.register ?? "", cnt: new Map<string, number>() };
    c.cnt.set(t, (c.cnt.get(t) ?? 0) + 1);
    byCust.set(key, c);
  }
  const amt = (x: string) => talonAmount(x) ?? 0;
  const byType = types.map((x) => ({ prefix: x, amount: amt(x), cnt: typeCnt.get(x) ?? 0 }));
  const custRows = [...byCust.values()]
    .map((c) => ({ ...c, n: types.reduce((s, x) => s + (c.cnt.get(x) ?? 0), 0), sum: types.reduce((s, x) => s + (c.cnt.get(x) ?? 0) * amt(x), 0) }))
    .sort((a, b) => b.sum - a.sum || a.label.localeCompare(b.label));
  return {
    amt,
    byType,
    custRows,
    sumCnt: byType.reduce((t, x) => t + x.cnt, 0),
    sumAmt: byType.reduce((t, x) => t + x.cnt * x.amount, 0),
  };
}

/** Excel-ийн хаяг: одоогийн шүүлт (огноо, төрөл, харилцагч, сериал, станц) */
export function exportQuery(r: Awaited<ReturnType<typeof resolveTalonSearch>>, fixedBranch: string | null) {
  const p = new URLSearchParams();
  const f = r.f;
  if (!r.bySerial) {
    p.set("from", r.from);
    p.set("to", r.to);
  }
  for (const [k, v] of Object.entries({ type: f.type, cq: f.cq, serial: f.serial, customer: f.customer, branch: fixedBranch ? "" : f.branch })) if (v) p.set(k, v);
  return p.toString();
}
