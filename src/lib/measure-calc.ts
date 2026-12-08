// Савны хэмжилт + ээлжийн тайлан (ААНБ) — цэвэр функц, сервер болон клиент хоёуланд ашиглана.
// Google Apps Script «shts-tailan» v6-ийн тооцооллыг хөрвүүлсэн.

import { round2 } from "./station-calc";

export type PayKind = "amount" | "count";
export type PayCalc = "minus" | "plus" | "none";
export type PayType = { id: string; name: string; kind: PayKind; face_value: number; calc: PayCalc };

export const PAY_CALC_LABELS: Record<PayCalc, string> = { minus: "Хасах", plus: "Нэмэх", none: "Тооцохгүй" };
export const PAY_KIND_LABELS: Record<PayKind | "liters", string> = { amount: "Дүн (₮)", count: "Тоо (ширхэг)", liters: "Литр" };

export type Extras = { level: boolean; sg: boolean; temp: boolean };
export const EXTRA_FIELDS = [
  { key: "level", label: "Өндөр (мм)" },
  { key: "sg", label: "Хувийн жин" },
  { key: "temp", label: "Градус (°C)" },
] as const;

/**
 * Тоо уншина: зай хасна, мянгатын таслалыг (1,234.5) хасна, аравтын таслалыг (512,09) цэг болгоно.
 * Хоосон эсвэл буруу бол NaN.
 */
export function parseNum(v: unknown): number {
  if (typeof v === "number") return v;
  if (v == null) return NaN;
  const s = String(v).replace(/\s/g, "").replace(/,(?=\d{3}(\D|$))/g, "").replace(",", ".");
  if (s === "") return NaN;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

/** Нягт кг/м³: хувийн жин өгсөн бол түүгээр (0.7365 → 736.5), үгүй бол кг / литр × 1000 */
export function density(volumeL: number, massKg: number, sg?: number | null): number | null {
  if (sg != null && sg > 0) return sg < 2 ? Math.round(sg * 10000) / 10 : sg;
  if (volumeL > 0 && massKg >= 0) return Math.round((massKg / volumeL) * 10000) / 10;
  return null;
}

export type TankLineInput = {
  sold: number;
  volume: number;
  mass: number;
  level?: number | null;
  sg?: number | null;
  temp?: number | null;
};

/** Савны мөр шалгах. Алдаатай бол мессеж буцаана. */
export function validateTankLine(t: TankLineInput, extras: Extras): string | null {
  if (!(t.volume > 0)) return "үлдэгдэл литр 0-ээс их байх ёстой";
  if (!(t.mass >= 0)) return "үлдэгдэл кг буруу";
  if (!(t.sold >= 0)) return "зарлага литр буруу";
  if (extras.level && t.level != null && !(t.level >= 0)) return "өндөр буруу";
  if (extras.sg && t.sg != null && !(t.sg >= 0)) return "хувийн жин буруу";
  if (extras.temp && t.temp != null && !(t.temp >= -50 && t.temp <= 60)) return "градус −50…60 хооронд байна";
  return null;
}

/** Төлбөрийн мөрийн дүн: «Тоо» төрөл бол ширхэг × нэрлэсэн үнэ */
export function payAmount(p: Pick<PayType, "kind" | "face_value">, raw: number): number {
  const v = Number.isFinite(raw) ? raw : 0;
  return round2(p.kind === "count" ? v * (p.face_value || 0) : v);
}

export type ReportTotals = {
  sales: number; // нийт борлуулалт ₮
  cash: number; // тушаах бэлэн мөнгө ₮
  diff: number | null; // тушаах − банканд тушаасан
  pays: Record<string, { count: number | null; amount: number }>;
};

/**
 * Ээлжийн тайлан: борлуулалт = Σ зарлага × үнэ; бэлэн мөнгө = борлуулалт ∓ төлбөрийн мөрүүд.
 * payIn: төлбөрийн төрлийн id → оруулсан тоо (дүн эсвэл ширхэг).
 */
export function reportTotals(
  tanks: { sold: number; price: number | null }[],
  pays: PayType[],
  payIn: Record<string, number>,
  deposit: number | null,
): ReportTotals {
  let sales = 0;
  for (const t of tanks) if (t.price != null && Number.isFinite(t.sold)) sales += round2(t.sold * t.price);
  sales = round2(sales);
  let cash = sales;
  const out: ReportTotals["pays"] = {};
  for (const p of pays) {
    const raw = payIn[p.id] ?? 0;
    const amount = payAmount(p, raw);
    out[p.id] = { count: p.kind === "count" ? (Number.isFinite(raw) ? raw : 0) : null, amount };
    if (p.calc === "minus") cash -= amount;
    else if (p.calc === "plus") cash += amount;
  }
  cash = round2(cash);
  const diff = deposit != null && Number.isFinite(deposit) ? round2(cash - deposit) : null;
  return { sales, cash, diff, pays: out };
}

// ---------------- ААНБ API ----------------

export type AanbReading = {
  company_code: string;
  station_code: string;
  tank_no: string;
  measured_at: string;
  fuel_volume_l: number;
  mass_kg: number;
  density_kg_m3: number;
  fuel_level_mm?: number;
  temperature_c?: number;
};

/** Огноог УБ цагаар ISO (+08:00) болгоно: 2026-12-07T09:15:00+08:00 */
export function ubIso(d: Date): string {
  const u = new Date(d.getTime() + 8 * 3600_000);
  return `${u.toISOString().slice(0, 19)}+08:00`;
}

export type LineForApi = {
  measured_at: string;
  station_code: string | null;
  tank_no: string;
  volume_l: number;
  mass_kg: number;
  density: number | null;
  level_mm: number | null;
  temp_c: number | null;
};

/** ААНБ-ийн 7 хоногоос хуучин хэмжилтийг хүлээж авдаггүй (1 цагийн нөөцтэй) */
export const MAX_AGE_MS = 7 * 86400_000 - 3600_000;

/** Нэг мөрийг API-ийн хэлбэрт оруулна. Илгээх боломжгүй бол { error } */
export function toReading(l: LineForApi, companyCode: string, now: Date): AanbReading | { error: string; stale?: boolean } {
  const ts = new Date(l.measured_at);
  if (now.getTime() - ts.getTime() > MAX_AGE_MS) return { error: "ХУУЧИРСАН (7 хоногоос хэтэрсэн)", stale: true };
  if (!l.station_code) return { error: "АЛДАА: станцын ААНБ код бичээгүй" };
  if (!isTankNo(l.tank_no)) return { error: "АЛДАА: савны дугаар зөвхөн цифр байх ёстой (Тохиргоо)" };
  if (!(l.volume_l > 0) || !(l.mass_kg >= 0)) return { error: "АЛДАА: үлдэгдэл литр/кг буруу" };
  const dens = l.density != null && l.density > 0 ? l.density : density(l.volume_l, l.mass_kg)!;
  const r: AanbReading = {
    company_code: companyCode,
    station_code: l.station_code,
    tank_no: l.tank_no,
    measured_at: ubIso(ts),
    fuel_volume_l: l.volume_l,
    mass_kg: l.mass_kg,
    density_kg_m3: dens,
  };
  if (l.level_mm != null && l.level_mm >= 0) r.fuel_level_mm = l.level_mm;
  if (l.temp_c != null && l.temp_c >= -50 && l.temp_c <= 60) r.temperature_c = l.temp_c;
  return r;
}

/** ААНБ: савны дугаар зөвхөн цифр, 10 тэмдэгт хүртэл («03» нь «3»-тай ижил) */
export const isTankNo = (v: string) => /^\d{1,10}$/.test(v);

/** Савны дугаар: тусгай дугаар өгсөн бол түүнийг, үгүй бол нэрээс тоо («Сав-3» → «3»). Олдохгүй бол "" */
export function tankNo(name: string, explicit?: string | null): string {
  const e = (explicit ?? "").trim();
  if (e) return isTankNo(e) ? e : "";
  return name.match(/\d+/)?.[0]?.slice(0, 10) ?? "";
}

export function fmt2(n: number): string {
  return `${round2(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}₮`;
}

// ---------------- Савны таблиц (өндөр см → литр) ----------------
export type CalPoint = { h: number; l: number };

/**
 * Excel-ээс хуулсан 2 баганыг (өндөр, литр) уншина. Мөр бүрт таб / зай / «;» тусгаарлагч.
 * Гарчиг, хоосон мөрийг алгасна. Өндрөөр эрэмбэлж, давхардсан өндрийг сүүлийнхээр нь авна.
 */
export function parseCalibration(text: string): { points: CalPoint[]; errors: string[] } {
  const map = new Map<number, number>();
  const errors: string[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const parts = line.split(/\t|;|\s{2,}|\s(?=\S+$)/).map((x) => x.trim()).filter(Boolean);
    if (parts.length < 2) {
      if (/\d/.test(line)) errors.push(`${i + 1}-р мөр: 2 багана байх ёстой («${line.slice(0, 30)}»)`);
      return;
    }
    const h = parseNum(parts[0]);
    const l = parseNum(parts[1]);
    if (Number.isNaN(h) || Number.isNaN(l)) {
      if (i > 0 || /^\d/.test(line)) errors.push(`${i + 1}-р мөр: тоо биш («${line.slice(0, 30)}»)`);
      return;
    }
    if (h < 0 || l < 0) return void errors.push(`${i + 1}-р мөр: сөрөг утга`);
    map.set(Math.round(h * 100) / 100, Math.round(l * 100) / 100);
  });
  const points = [...map].map(([h, l]) => ({ h, l })).sort((a, b) => a.h - b.h);
  for (let i = 1; i < points.length; i++) {
    if (points[i].l < points[i - 1].l) {
      errors.push(`${points[i].h} см-ийн литр (${points[i].l}) өмнөхөөсөө (${points[i - 1].l}) бага байна`);
      break;
    }
  }
  return { points, errors };
}

/**
 * Өндрөөс литр: хөрш 2 цэгийн хооронд шугаман интерполяц (Excel-ийн LOOKUP томьёотой адил),
 * бүхэл литр болгон тойруулна. Эхний цэгээс доош бол (0,0)-ээс, сүүлийн цэгээс дээш бол null.
 */
export function litersAtHeight(points: CalPoint[], h: number): number | null {
  if (!points.length || !Number.isFinite(h) || h < 0) return null;
  const last = points[points.length - 1];
  if (h > last.h) return null;
  let lo: CalPoint = { h: 0, l: 0 };
  for (const p of points) {
    if (p.h === h) return Math.round(p.l);
    // Excel шиг 15 оронтой нарийвчлалаар тойруулна (146.7 − 146 = 0.69999… алдаанаас сэргийлнэ)
    if (p.h > h) return Math.round(Number((lo.l + ((p.l - lo.l) * (h - lo.h)) / (p.h - lo.h)).toPrecision(15)));
    lo = p;
  }
  return Math.round(lo.l);
}
