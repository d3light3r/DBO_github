export const TZ = "Asia/Ulaanbaatar";

/** Огноог Улаанбаатарын цагаар задлана */
export function zoned(d: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    weekday: "short",
    hourCycle: "h23",
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  const weekdayMap: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
  return {
    date: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
    weekday: weekdayMap[get("weekday")],
  };
}

export function todayUB(): string {
  return zoned(new Date()).date;
}

/** "YYYY-MM-DD" + "HH:MM[:SS]" (УБ цаг) -> Date */
export function ubDateTime(date: string, time: string): Date {
  const t = time.length === 5 ? `${time}:00` : time.slice(0, 8);
  return new Date(`${date}T${t}+08:00`);
}

export function timeToMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const MAX_RANGE_DAYS = 366;
const isDate = (s?: string | null): s is string =>
  /^\d{4}-\d{2}-\d{2}$/.test(s ?? "") && !Number.isNaN(Date.parse(s!));

/** URL-аас ирсэн огноог шалгаж, тайлангийн мужийг 1 жилээр хязгаарлана (хэт том давталтаас сэргийлнэ) */
export function reportRange(
  fromParam?: string | null,
  toParam?: string | null,
  today: string = todayUB(),
): { from: string; to: string } {
  let from = isDate(fromParam) ? fromParam : `${today.slice(0, 7)}-01`;
  const to = isDate(toParam) ? toParam : today;
  if (from > to) from = to;
  const minFrom = addDays(to, -(MAX_RANGE_DAYS - 1));
  if (from < minFrom) from = minFrom;
  return { from, to };
}

/** ШТС тайлангийн сүүлд сонгосон огноо (from_to) хадгалах cookie */
export const RANGE_COOKIE = "st_range";

/** Нэг сарын дараах өдөр: 10-05 → 11-05, 01-31 → 02-28 (сарын сүүлээр таслана) */
export function oneMonthAfter(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/**
 * ШТС тайлангийн огнооны муж: хамгийн уртдаа нэг сар (11-01 – 11-30 бүтэн сар, эсвэл 10-05 – 11-05).
 * Урт бол эхлэх огнооноос нэг сараар таслаж, notice-оор мэдэгдэнэ.
 */
export function stationRange(
  fromParam?: string | null,
  toParam?: string | null,
  today: string = todayUB(),
): { from: string; to: string; notice: string } {
  const from = isDate(fromParam) ? fromParam : `${today.slice(0, 7)}-01`;
  let to = isDate(toParam) ? toParam : today;
  // Сарын 1-нээс эхэлбэл тухайн сарын сүүлийн өдөр хүртэл (бүтэн сар), бусад үед дараа сарын мөн өдөр хүртэл
  const maxTo = from.endsWith("-01") ? addDays(oneMonthAfter(from), -1) : oneMonthAfter(from);
  if (to >= from && to <= maxTo) return { from, to, notice: "" };
  const days = daysBetween(from, to) + 1;
  to = maxTo > today && from <= today ? today : maxTo;
  const why = days < 1 ? "Дуусах огноо эхлэх огнооноос өмнө байсан" : `Хугацаа ${days} хоног байсан`;
  return { from, to, notice: `${why} тул хамгийн уртдаа нэг сараар (${fmtDate(from)} – ${fmtDate(to)}) харууллаа.` };
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

export function weekdayOf(date: string): number {
  const w = new Date(`${date}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

export function fmtDate(date: string): string {
  const [y, m, d] = date.split("-");
  return `${y}.${m}.${d}`;
}

export function fmtMinutes(min: number | null | undefined): string {
  if (min == null) return "—";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h}ц ${m}м` : `${m}м`;
}

export const WEEKDAY_SHORT = ["", "Да", "Мя", "Лх", "Пү", "Ба", "Бя", "Ня"];

export function fmtDateTime(iso: string): string {
  return `${fmtDate(zoned(new Date(iso)).date)} ${fmtTime(iso)}`;
}
