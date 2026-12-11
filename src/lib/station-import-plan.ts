// Задалсан Excel тайланг (station-import.ts) системийн сав / хошуу / төлбөрийн суваг / харилцагчид тааруулж,
// өдөр бүрийн ээлжийн бичлэг (ImportDay) болгох — цэвэр функц (хөтөч ба сервер хоёуланд).

import type { ParsedReport, PayPart, TankDay } from "./station-import";
import { readingSales } from "./station-calc";
import { dailyTotals, payKey, type DailyProduct, type PayChannel } from "./daily-calc";
import { autoPayInput, sumMoves } from "./fuel-moves";

const r2 = (n: number) => Math.round(n * 100) / 100;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

// ---------------- Системийн тохиргоо (серверээс) ----------------

export type SetupTank = { id: string; name: string; fuelId: string; fuelName: string; price: number };
export type SetupNozzle = { id: string; name: string; tankId: string; lastEnd: number | null };
export type SetupPay = { id: string; name: string; kind: "amount" | "count" | "liters"; face_value: number; per_product: boolean; source: string | null };
export type SetupUnit = { id: string; name: string; is_station: boolean; tanks: { id: string; name: string; fuelId: string }[] };
export type ImportSetup = {
  stationId: string;
  stationName: string;
  tanks: SetupTank[];
  nozzles: SetupNozzle[];
  payTypes: SetupPay[];
  customers: { id: string; name: string }[];
  units: SetupUnit[];
  employees: { id: string; name: string }[];
};

// ---------------- Тааруулалт ----------------

/** Төлбөрийн эх сурвалж → систем дэх суваг, эсвэл шинээр үүсгэх («new») / орхих («skip») */
export type PayMap = Record<string, string>;
/** Шилжүүлгийн багана → хүлээн авагч салбар (+ ШТС бол сав), «act» = акт, «new:<нэр>» = шинэ салбар үүсгэх */
export type TransferMap = Record<string, { to: string; tankId?: string }>;
export type ImportMapping = {
  tanks: Record<string, string>;
  nozzles: Record<string, string>;
  pays: PayMap;
  transfers: TransferMap;
  /** Ээлж хүлээлцдэг цаг (HH:MM, Улаанбаатар) */
  openTime: string;
};

export const nozzleKey = (sheet: string, i: number) => `${sheet}#${i}`;
const norm = (s: string) => s.toLowerCase().replace(/[^a-zа-яөүё0-9]/gi, "");
/** Харилцагчийн нэрийг харьцуулах: хашилт, ХХК, зай, тэмдэгт хаяна */
export const normCompany = (s: string) =>
  s
    .toLowerCase()
    .replace(/["'«»“”„]/g, "")
    .replace(/\b(ххк|хх|llc|ltd|ххн|тбб|төк|ббсб)\b/g, "")
    .replace(/хк$|ххк$/g, "")
    .replace(/[^a-zа-яөүё0-9]/gi, "");

/** Төлбөрийн эх сурвалжууд (бүх өдрийн) — тааруулах дэлгэцэнд */
export function paySources(rep: ParsedReport): { source: string; liters: number; amount: number; talonFace?: number }[] {
  const m = new Map<string, { liters: number; amount: number; talonFace?: number }>();
  for (const t of rep.tanks)
    for (const d of t.days)
      for (const c of d.channels) {
        if (c.kind === "contract" || c.kind === "internal" || c.kind === "test" || c.kind === "transfer" || c.kind === "act" || c.kind === "total" || c.kind === "cash") continue;
        for (const p of c.parts) {
          const g = m.get(p.source) ?? { liters: 0, amount: 0, ...(p.face ? { talonFace: p.face } : {}) };
          g.liters = r3(g.liters + p.liters);
          g.amount = r2(g.amount + (p.amount ?? 0));
          m.set(p.source, g);
        }
      }
  return [...m].map(([source, v]) => ({ source, ...v })).sort((a, b) => a.source.localeCompare(b.source));
}

/** Шилжүүлэг / актын баганууд */
export function transferLabels(rep: ParsedReport): { label: string; kind: "transfer" | "act"; liters: number; fuels: string[] }[] {
  const m = new Map<string, { kind: "transfer" | "act"; liters: number; sheets: Set<string> }>();
  for (const t of rep.tanks)
    for (const d of t.days)
      for (const c of d.channels) {
        if ((c.kind !== "transfer" && c.kind !== "act") || !(c.liters > 0)) continue;
        const g = m.get(c.label) ?? { kind: c.kind, liters: 0, sheets: new Set<string>() };
        g.liters = r3(g.liters + c.liters);
        g.sheets.add(t.sheet);
        m.set(c.label, g);
      }
  return [...m].map(([label, v]) => ({ label, kind: v.kind, liters: v.liters, fuels: [...v.sheets] }));
}

/** Анхны тааруулалт: хошууг заалтын үргэлжлэлээр, савыг нэрээр, сувгийг нэрээр нь таана */
export function guessMapping(rep: ParsedReport, setup: ImportSetup, prev?: Partial<ImportMapping>): ImportMapping {
  const tanks: Record<string, string> = {};
  const nozzles: Record<string, string> = {};
  const usedNoz = new Set<string>();
  // 1) Хошуу: эхний өдрийн эхлэх заалт = системийн сүүлийн дуусах заалт
  for (const t of rep.tanks) {
    const first = t.days.find((d) => d.nozzles.some((n) => n.start != null));
    t.nozzleLabels.forEach((_, i) => {
      const st = first?.nozzles[i]?.start;
      if (st == null) return;
      const hit = setup.nozzles.find((n) => !usedNoz.has(n.id) && n.lastEnd != null && Math.abs(n.lastEnd - st) < 0.01);
      if (hit) {
        nozzles[nozzleKey(t.sheet, i)] = hit.id;
        usedNoz.add(hit.id);
        tanks[t.sheet] = hit.tankId;
      }
    });
  }
  // 2) Сав: «N-р сав» дугаараар
  const usedTank = new Set(Object.values(tanks));
  for (const t of rep.tanks) {
    if (tanks[t.sheet]) continue;
    const no = /(\d+)\s*-?\s*р\s*сав/i.exec(t.sheet)?.[1];
    const hit = no ? setup.tanks.find((x) => !usedTank.has(x.id) && new RegExp(`(^|\\D)${no}\\s*-?\\s*р\\s*сав`, "i").test(x.name)) : undefined;
    if (hit) {
      tanks[t.sheet] = hit.id;
      usedTank.add(hit.id);
    }
  }
  // 3) Хошуу: савны хошуунуудыг дарааллаар (заалттай хосуудад)
  for (const t of rep.tanks) {
    const tankId = tanks[t.sheet];
    if (!tankId) continue;
    const free = setup.nozzles.filter((n) => n.tankId === tankId && !usedNoz.has(n.id)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    t.nozzleLabels.forEach((_, i) => {
      const k = nozzleKey(t.sheet, i);
      if (nozzles[k]) return;
      const has = t.days.some((d) => d.nozzles[i]?.start != null || d.nozzles[i]?.end != null);
      if (!has) return;
      const n = free.shift();
      if (n) {
        nozzles[k] = n.id;
        usedNoz.add(n.id);
      }
    });
  }
  // 4) Төлбөр
  const pays: PayMap = {};
  for (const src of paySources(rep)) {
    if (prev?.pays?.[src.source]) {
      pays[src.source] = prev.pays[src.source];
      continue;
    }
    const s = norm(src.source.replace(/^#/, ""));
    const digits = /\d{6,}/.exec(s)?.[0];
    const isQ = /qpay/.test(s);
    const cand = setup.payTypes.filter((p) => !p.source);
    const hit =
      (src.talonFace && cand.find((p) => p.kind === "count" && Number(p.face_value) === src.talonFace)) ||
      cand.find((p) => norm(p.name) === s) ||
      (digits && cand.find((p) => norm(p.name).includes(digits) && /qpay/.test(norm(p.name)) === isQ)) ||
      undefined;
    pays[src.source] = hit ? hit.id : "new";
  }
  // 5) Шилжүүлэг
  const transfers: TransferMap = {};
  for (const tl of transferLabels(rep)) {
    if (prev?.transfers?.[tl.label]) {
      transfers[tl.label] = prev.transfers[tl.label];
      continue;
    }
    if (tl.kind === "act") {
      transfers[tl.label] = { to: "act" };
      continue;
    }
    const st = /штс\s*-?\s*(\d+)/i.exec(tl.label)?.[1];
    const unit = st
      ? setup.units.find((u) => u.is_station && new RegExp(`штс\\s*-?\\s*0?${st}(\\D|$)`, "i").test(u.name))
      : /агуулах/i.test(tl.label)
        ? setup.units.find((u) => /агуулах/i.test(u.name))
        : undefined;
    transfers[tl.label] = unit ? { to: unit.id } : /агуулах/i.test(tl.label) ? { to: "new:Агуулах" } : { to: "" };
  }
  return { tanks, nozzles, pays, transfers, openTime: prev?.openTime ?? "09:00" };
}

// ---------------- Төлөвлөгөө ----------------

export type PlanReading = { nozzle_id: string; start: number; end: number; price: number; test: number; change?: { reading: number; oldPrice: number } };
export type PlanTank = { tank_id: string; liters: number; height: number | null; sg: number | null; temp: number | null; book: number | null };
export type PlanPay = { pay: string; fuel_type_id: string | null; qty: number };
export type PlanMove = {
  kind: "test" | "internal" | "contract" | "transfer" | "act";
  tank_id: string;
  nozzle_id: string | null;
  fuel_type_id: string;
  liters: number;
  meter_liters?: number;
  price: number;
  amount: number;
  company?: string;
  contract_customer_id?: string;
  driver?: string;
  plate?: string;
  purpose?: string;
  /** шилжүүлэг: салбарын id эсвэл «new:<нэр>» */
  target?: string;
  target_tank_id?: string;
  note?: string;
};
export type ImportDay = {
  date: string;
  attendants: string[];
  attendant_ids: string[];
  readings: PlanReading[];
  tanks: PlanTank[];
  receipts: { tank_id: string; liters: number }[];
  pays: PlanPay[];
  moves: PlanMove[];
};
export type ImportPlan = { days: ImportDay[]; errors: string[]; warnings: string[] };

/** Төлбөрийн нэг эх сурвалжийн оруулах утга (сувгийн төрлөөр) */
function payQty(p: PayPart, kind: SetupPay["kind"] | "new", face: number, price: number): number {
  if (kind === "liters") return r3(p.liters);
  if (kind === "count") return p.count ?? (face ? Math.round((p.amount ?? p.liters * price) / face) : 0);
  return r2(p.amount ?? p.liters * price);
}

export function buildPlan(rep: ParsedReport, setup: ImportSetup, map: ImportMapping): ImportPlan {
  const errors: string[] = [];
  const warnings: string[] = [];
  const tankById = new Map(setup.tanks.map((t) => [t.id, t]));
  const nozById = new Map(setup.nozzles.map((n) => [n.id, n]));
  const payById = new Map(setup.payTypes.map((p) => [p.id, p]));
  const custByName = new Map(setup.customers.map((c) => [normCompany(c.name), c]));
  const empByName = new Map(setup.employees.map((e) => [norm(e.name), e.id]));
  const missingCust = new Set<string>();

  // Тааруулалтын шалгалт
  const tankUse = new Map<string, string>();
  for (const t of rep.tanks) {
    const id = map.tanks[t.sheet];
    if (!id) {
      errors.push(`«${t.sheet}» хуудсыг системийн савтай тааруулна уу.`);
      continue;
    }
    if (tankUse.has(id)) errors.push(`«${t.sheet}» ба «${tankUse.get(id)}» нэг саванд тааруулагдсан байна.`);
    tankUse.set(id, t.sheet);
  }
  const nozUse = new Map<string, string>();
  for (const [k, id] of Object.entries(map.nozzles)) {
    if (!id) continue;
    if (nozUse.has(id)) errors.push(`${nozById.get(id)?.name ?? "Хошуу"} хошуу хоёр удаа тааруулагдсан байна.`);
    nozUse.set(id, k);
  }
  for (const [src, v] of Object.entries(map.pays)) if (!v) errors.push(`Төлбөрийн «${src.replace(/^#/, "")}» сувгийг тааруулна уу.`);
  for (const [label, v] of Object.entries(map.transfers)) if (!v?.to) errors.push(`«${label}» шилжүүлгийн хүлээн авагчийг сонгоно уу.`);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(map.openTime)) errors.push("Ээлж хүлээлцэх цагийг ЦЦ:ММ хэлбэрээр бичнэ үү (ж: 09:00).");
  for (const i of rep.issues) errors.push(i);
  if (errors.length) return { days: [], errors, warnings };

  const lastPrice = new Map<string, number>();
  const days: ImportDay[] = [];
  for (const date of rep.dates) {
    const day: ImportDay = { date, attendants: [], attendant_ids: [], readings: [], tanks: [], receipts: [], pays: [], moves: [] };
    const payAgg = new Map<string, PlanPay>();
    const addPay = (pay: string, fuel: string | null, qty: number) => {
      if (!qty) return;
      const k = `${pay}|${fuel ?? ""}`;
      const g = payAgg.get(k) ?? { pay, fuel_type_id: fuel, qty: 0 };
      g.qty = r3(g.qty + qty);
      payAgg.set(k, g);
    };
    for (const t of rep.tanks) {
      const d: TankDay | undefined = t.days.find((x) => x.date === date);
      if (!d) continue;
      const tank = tankById.get(map.tanks[t.sheet])!;
      const price = d.price ?? lastPrice.get(tank.id) ?? tank.price;
      lastPrice.set(tank.id, price);
      if (!day.attendants.length && d.attendants.length) day.attendants = d.attendants;

      // Хошуу
      const mine: { r: PlanReading; run: number }[] = [];
      d.nozzles.forEach((nz, i) => {
        const id = map.nozzles[nozzleKey(t.sheet, i)];
        if (!id) return;
        if (nz.start == null || nz.end == null) {
          if (nz.start != null || nz.end != null) warnings.push(`${date} ${t.sheet} ${t.nozzleLabels[i]}: эхлэх эсвэл дуусах заалт дутуу — алгаслаа.`);
          return;
        }
        if (nz.end < nz.start) errors.push(`${date} ${t.sheet} ${t.nozzleLabels[i]}: дуусах заалт (${nz.end}) эхлэхээс (${nz.start}) бага.`);
        const r: PlanReading = { nozzle_id: id, start: r3(nz.start), end: r3(nz.end), price, test: 0 };
        // Үнэ өөрчлөх акт: тухайн өдөр, хошууны дугаараар
        const noz = nozById.get(id);
        for (const a of rep.priceActs) {
          if (a.date !== date) continue;
          const row = a.rows.find((x) => noz && x.nozzle.trim() === noz.name.trim());
          if (!row) continue;
          if (row.reading < r.start - 0.01 || row.reading > r.end + 0.01) {
            warnings.push(`${date} ${noz!.name} хошуу: үнэ өөрчилсөн заалт (${row.reading}) ээлжийн заалтын (${r.start}–${r.end}) гадна — бүтэн өдрийг ${row.newPrice}₮-өөр бодлоо.`);
            r.price = row.newPrice;
          } else {
            r.price = row.newPrice;
            r.change = { reading: r3(row.reading), oldPrice: row.oldPrice };
          }
          lastPrice.set(tank.id, row.newPrice);
        }
        mine.push({ r, run: r3(r.end - r.start) });
        day.readings.push(r);
      });
      const fuelId = tank.fuelId;

      for (const c of d.channels) {
        if (c.issue) warnings.push(`${date} ${t.sheet}: ${c.issue}`);
        if (c.kind === "total" || c.kind === "cash") continue;
        if (c.kind === "test") {
          if (!(c.liters > 0)) continue;
          const best = [...mine].sort((a, b) => b.run - a.run)[0];
          if (!best || best.run < c.liters) {
            errors.push(`${date} ${t.sheet}: залин ${c.liters} л — тоолуурын гүйлт хүрэлцэхгүй байна.`);
            continue;
          }
          best.r.test = r3(best.r.test + c.liters);
          best.run = r3(best.run - c.liters);
          day.moves.push({ kind: "test", tank_id: tank.id, nozzle_id: best.r.nozzle_id, fuel_type_id: fuelId, liters: c.liters, meter_liters: c.liters, price, amount: r2(c.liters * price), note: "Excel импорт" });
          continue;
        }
        if (c.kind === "transfer" || c.kind === "act") {
          if (!(c.liters > 0)) continue;
          const tm = map.transfers[c.label];
          if (!tm?.to) continue;
          if (tm.to === "act" || c.kind === "act") {
            day.moves.push({ kind: "act", tank_id: tank.id, nozzle_id: null, fuel_type_id: fuelId, liters: c.liters, price, amount: r2(c.liters * price), purpose: c.label, note: "Excel импорт" });
          } else {
            day.moves.push({ kind: "transfer", tank_id: tank.id, nozzle_id: null, fuel_type_id: fuelId, liters: c.liters, price, amount: r2(c.liters * price), target: tm.to, ...(tm.tankId ? { target_tank_id: tm.tankId } : {}), purpose: c.label, note: "Excel импорт" });
          }
          continue;
        }
        if (c.kind === "contract" || c.kind === "internal") {
          const regs = c.regs ?? [];
          const firstNoz = mine[0]?.r.nozzle_id ?? null;
          if (!regs.length && c.liters > 0) {
            if (c.kind === "contract") errors.push(`${date} ${t.sheet}: гэрээт ${c.liters} л — харилцагчийн задаргаа олдсонгүй.`);
            else day.moves.push({ kind: "internal", tank_id: tank.id, nozzle_id: firstNoz, fuel_type_id: fuelId, liters: c.liters, price, amount: r2(c.liters * price), purpose: "Дотоод хэрэгцээ", note: "Excel импорт" });
            continue;
          }
          for (const g of regs) {
            const amount = r2(g.amount ?? g.liters * (g.price ?? price));
            const base = { tank_id: tank.id, nozzle_id: firstNoz, fuel_type_id: fuelId, liters: g.liters, price: g.price ?? price, amount, driver: g.driver || undefined, plate: g.plate || undefined, note: "Excel импорт" };
            if (c.kind === "contract") {
              const cust = custByName.get(normCompany(g.company));
              if (!cust) {
                missingCust.add(g.company || "(нэргүй)");
                continue;
              }
              day.moves.push({ kind: "contract", ...base, company: cust.name, contract_customer_id: cust.id });
            } else {
              day.moves.push({ kind: "internal", ...base, company: g.company || undefined, purpose: g.company || "Дотоод хэрэгцээ" });
            }
          }
          continue;
        }
        // Төлбөрийн суваг
        for (const p of c.parts) {
          const target = map.pays[p.source];
          if (!target || target === "skip") continue;
          const pt = target === "new" ? null : payById.get(target);
          const kind = pt?.kind ?? (p.face ? "count" : "amount");
          const face = pt ? Number(pt.face_value) : (p.face ?? 0);
          const fuel = pt && !pt.per_product ? null : fuelId;
          addPay(target === "new" ? `new:${p.source}` : target, fuel, payQty(p, kind, face, p.price ?? price));
        }
      }

      if (d.endL != null) day.tanks.push({ tank_id: tank.id, liters: r3(d.endL), height: d.endH, sg: d.endSg, temp: d.endT, book: d.expectedL != null ? r3(d.expectedL) : null });
      if (d.receiptL && d.receiptL > 0) day.receipts.push({ tank_id: tank.id, liters: r3(d.receiptL) });
    }
    day.pays = [...payAgg.values()];
    day.attendant_ids = day.attendants.map((n) => empByName.get(norm(n))).filter((x): x is string => !!x);
    if (day.readings.length) days.push(day);
  }
  if (missingCust.size)
    errors.push(`Гэрээт харилцагч бүртгэлгүй байна (ШТС тохиргоо → Гэрээт харилцагч-д нэмнэ үү): ${[...missingCust].sort().join(", ")}`);
  return { days, errors, warnings };
}

// ---------------- Урьдчилан харах (сервертэй ижил тооцоо) ----------------


export type NewPay = { name: string; kind: "amount" | "count"; face: number };

/** Тааруулалтад «new» гэсэн эх сурвалжуудаас шинээр үүсгэх сувгууд */
export function newPaysOf(map: ImportMapping, sources: { source: string; talonFace?: number }[]): Record<string, NewPay> {
  const out: Record<string, NewPay> = {};
  for (const s of sources)
    if (map.pays[s.source] === "new") out[s.source] = { name: s.source.replace(/^#/, "").slice(0, 60), kind: s.talonFace ? "count" : "amount", face: s.talonFace ?? 0 };
  return out;
}

export type DayPreview = { date: string; salesL: number; sales: number; nonCash: number; cash: number; moves: number; measures: number; receipts: number };

export function previewDay(day: ImportDay, setup: ImportSetup, newPays: Record<string, NewPay>): DayPreview {
  const fuelOf = new Map(setup.nozzles.map((n) => [n.id, setup.tanks.find((t) => t.id === n.tankId)]));
  const prod = new Map<string, DailyProduct>();
  for (const r of day.readings) {
    const t = fuelOf.get(r.nozzle_id);
    if (!t) continue;
    const s = readingSales({ start: r.start, end: r.end, price: r.price, test: r.test, change: r.change ? { reading: r.change.reading, oldPrice: r.change.oldPrice, testBefore: 0 } : null });
    const cur = prod.get(t.fuelId);
    prod.set(t.fuelId, { id: t.fuelId, name: t.fuelName, price: r.price, soldL: r3((cur?.soldL ?? 0) + s.liters), sales: r2((cur?.sales ?? 0) + s.amount) });
  }
  const products = [...prod.values()];
  const channels: PayChannel[] = setup.payTypes.map((p) => ({ id: p.id, name: p.name, kind: p.kind, face_value: p.face_value, calc: "minus", per_product: p.per_product, source: (p.source as PayChannel["source"]) ?? null }));
  for (const [src, p] of Object.entries(newPays)) channels.push({ id: `new:${src}`, name: p.name, kind: p.kind, face_value: p.face, calc: "minus", per_product: true, source: null });
  const input = autoPayInput(
    channels,
    products,
    sumMoves(day.moves.map((m) => ({ kind: m.kind, nozzle_id: m.nozzle_id, fuel_type_id: m.fuel_type_id, liters: m.liters, meter_liters: m.meter_liters ?? null, amount: m.amount }))),
  );
  for (const p of day.pays) {
    const ch = channels.find((c) => c.id === p.pay);
    if (!ch || ch.source) continue;
    const k = payKey(ch.id, ch.per_product ? p.fuel_type_id : null);
    input[k] = r3((input[k] ?? 0) + p.qty);
  }
  const t = dailyTotals(channels, products, input, null);
  return {
    date: day.date,
    salesL: r3(products.reduce((a, p) => a + (p.soldL ?? 0), 0)),
    sales: t.sales,
    nonCash: t.nonCash,
    cash: t.cash,
    moves: day.moves.length,
    measures: day.tanks.length,
    receipts: day.receipts.length,
  };
}
