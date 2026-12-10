/** ААНБ автомат илгээлтийн хуваарь (цэвэр функц — сервер, клиент хоёуланд) */

export type AutoCfg = { auto_send?: boolean | null; auto_time?: string | null; last_auto_date?: string | null };

export const DEFAULT_AUTO_TIME = "09:00";
export const isHHMM = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** УБ цагаар: огноо (YYYY-MM-DD), цаг (HH:MM) */
export function ubNow(now: Date): { date: string; time: string } {
  const iso = new Date(now.getTime() + 8 * 3600_000).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

const timeOf = (c: AutoCfg) => (c.auto_time && isHHMM(c.auto_time) ? c.auto_time : DEFAULT_AUTO_TIME);

/** Одоо илгээх цаг болсон уу: асаалттай, өнөөдөр илгээгээгүй, цаг нь өнгөрсөн */
export function isAutoDue(c: AutoCfg, now: Date): boolean {
  if (!c.auto_send) return false;
  const u = ubNow(now);
  return c.last_auto_date !== u.date && u.time >= timeOf(c);
}

/** Дараагийн автомат илгээлт (УБ огноо + цаг). Унтраастай бол null; цаг нь болсон бол due = true */
export function nextAutoRun(c: AutoCfg, now: Date): { date: string; time: string; due: boolean } | null {
  if (!c.auto_send) return null;
  const u = ubNow(now);
  const t = timeOf(c);
  if (c.last_auto_date !== u.date) {
    if (u.time >= t) return { date: u.date, time: t, due: true };
    return { date: u.date, time: t, due: false };
  }
  const d = new Date(`${u.date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return { date: d.toISOString().slice(0, 10), time: t, due: false };
}
