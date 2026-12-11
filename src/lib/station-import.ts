// ШТС-ийн сарын Excel тайлангаас (НХМаягт-05 «N-р сав» хуудсууд) өдөр бүрийн өгөгдлийг задлах — цэвэр функц.
// Баганыг байрлалаар биш гарчгаар нь танина (станц бүрийн загвар өөр: «Тоолуурын заалт» / «Милль», «Цахим» / «Цахим карт» …).
// Төлбөрийн сувгийн нүдний томьёог задалж ('Qpay-1'!H23+'хаан-70226039'!H23 …) аль дэд хуудаснаас хэдэн литр, хэдэн ₮
// орж ирснийг, талоныг дэвсгэртээр, гэрээт / дотоодыг харилцагч бүрийн мөрөөр гаргана.

import { cellAt, numAt, serialDate, textAt, parseAddr, type XBook, type XSheet } from "./xlsx-lite";

export type ChanKind = "cash" | "mobile" | "talon" | "qpay" | "contract" | "internal" | "card" | "total" | "test" | "transfer" | "act" | "other";

/** Төлбөрийн нэг эх сурвалж (дэд хуудас эсвэл талоны дэвсгэрт) */
export type PayPart = {
  /** Тааруулах түлхүүр: дэд хуудасны нэр («Qpay-1»), «Талон 50000», гараар бичсэн бол «#Цахим» */
  source: string;
  liters: number;
  amount: number | null;
  price: number | null;
  /** талон: ширхэг ба нэрлэсэн үнэ */
  count?: number;
  face?: number;
};
export type RegRow = { id: string; company: string; driver: string; plate: string; liters: number; price: number | null; amount: number | null };
export type DayChannel = {
  kind: ChanKind;
  label: string;
  liters: number;
  parts: PayPart[];
  /** гэрээт / дотоод: энэ сувагт хуваарилсан бүртгэлийн мөрүүд */
  regs?: RegRow[];
  /** задлах үеийн нэр дэвшигч мөрүүд (лавласан нүдний огноогоор) */
  cands?: RegRow[];
  issue?: string;
};
export type TankDay = {
  date: string;
  row: number;
  receiptL: number | null;
  endL: number | null;
  endH: number | null;
  endSg: number | null;
  endT: number | null;
  /** «Байвал зохих» — дансны үлдэгдэл */
  expectedL: number | null;
  nozzles: { start: number | null; end: number | null }[];
  channels: DayChannel[];
  attendants: string[];
  /** Тухайн өдрийн нэгж үнэ (дэд хуудаснаас) */
  price: number | null;
};
export type ParsedTank = { sheet: string; title: string; nozzleLabels: string[]; days: TankDay[]; issues: string[] };
export type PriceActRow = { product: string; nozzle: string; reading: number; oldPrice: number; newPrice: number };
export type PriceAct = { sheet: string; date: string | null; rows: PriceActRow[] };
export type ParsedReport = { tanks: ParsedTank[]; priceActs: PriceAct[]; dates: string[]; issues: string[] };

const lc = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Нүдний огноо: Excel serial, эсвэл «2026.11.18» / «2026-11-18» текст */
export function cellDate(s: XSheet, col: number, row: number): string | null {
  const v = cellAt(s, col, row)?.v;
  if (typeof v === "number") return serialDate(v);
  if (typeof v === "string") {
    const m = /(20\d\d)[.\-/ ](\d{1,2})[.\-/ ](\d{1,2})/.exec(v);
    if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  }
  return null;
}

// ---------------- Томьёоны лавлагаа ----------------

export type Ref = { sheet: string; col: number; row: number; sign: 1 | -1 };
const REF_RE = /(?:'((?:[^']|'')+)'|([^\s'!+\-*/(),=&<>^"]+))!\$?([A-Z]{1,3})\$?(\d+)/g;

/**
 * «='A'!B1+'C'!D2-2900» шиг зөвхөн нэмэх / хасах үйлдэлтэй томьёо: бусад хуудасны лавлагаа ба тогтмол тоо.
 * Өөр үйлдэл (×, ÷, хаалт, функц) эсвэл энэ хуудасны нүд байвал null
 */
export function sumRefs(f: string): { refs: Ref[]; constant: number } | null {
  const refs: Ref[] = [];
  let constant = 0;
  let i = 0;
  const src = f.replace(/^\s*=/, "");
  let sign: 1 | -1 = 1;
  let expectTerm = true;
  while (i < src.length) {
    const ch = src[i];
    if (ch === " ") {
      i++;
      continue;
    }
    if (ch === "+" || ch === "-") {
      if (ch === "-") sign = (sign * -1) as 1 | -1;
      expectTerm = true;
      i++;
      continue;
    }
    if (!expectTerm) return null;
    REF_RE.lastIndex = i;
    const m = REF_RE.exec(src);
    if (m && m.index === i) {
      const p = parseAddr(`${m[3]}${m[4]}`)!;
      refs.push({ sheet: (m[1] ?? m[2] ?? "").replace(/''/g, "'"), col: p.col, row: p.row, sign });
      i += m[0].length;
    } else {
      const n = /^\d+(?:\.\d+)?/.exec(src.slice(i));
      if (!n) return null;
      constant += sign * Number(n[0]);
      i += n[0].length;
    }
    sign = 1;
    expectTerm = false;
  }
  return refs.length ? { refs, constant } : null;
}

// ---------------- Гарчиг (3 мөр: бүлэг / дэд бүлэг / нэгж) ----------------

type Header = { hdr: number; top: string[]; mid: string[]; midStart: number[]; leaf: string[]; topStart: number[] };

function readHeader(s: XSheet, hdr: number): Header {
  const n = s.maxCol + 1;
  const top: string[] = Array(n).fill("");
  const topStart: number[] = Array(n).fill(0);
  const mid: string[] = Array(n).fill("");
  const midStart: number[] = Array(n).fill(0);
  const leaf: string[] = Array(n).fill("");
  let t = "";
  let ts = 0;
  let m = "";
  let ms = 0;
  for (let c = 1; c < n; c++) {
    const tt = textAt(s, c, hdr);
    if (tt) {
      t = lc(tt);
      ts = c;
      m = "";
      ms = c;
    }
    const mm = textAt(s, c, hdr + 1);
    if (mm) {
      m = lc(mm);
      ms = c;
    }
    top[c] = t;
    topStart[c] = ts;
    mid[c] = m;
    midStart[c] = ms;
    leaf[c] = lc(textAt(s, c, hdr + 2));
  }
  return { hdr, top, mid, midStart, leaf, topStart };
}

const findTop = (h: Header, re: RegExp) => {
  const c = h.top.findIndex((x, i) => i > 0 && re.test(x));
  if (c < 0) return null;
  let end = c;
  while (end + 1 < h.top.length && h.topStart[end + 1] === h.topStart[c]) end++;
  return { start: c, end };
};

export function classify(label: string): ChanKind {
  const l = lc(label);
  if (/бүгд|нийт/.test(l)) return "total";
  if (/залин/.test(l)) return "test";
  if (/акт/.test(l)) return "act";
  if (/агуулах|руу|шилжүүл|суллас/.test(l)) return "transfer";
  if (/бэлэн|бэлн/.test(l)) return "cash";
  if (/мобайл|mobile/.test(l)) return "mobile";
  if (/талон|ваучер/.test(l)) return "talon";
  if (/qpay|кюпэй/.test(l)) return "qpay";
  if (/гэрээ/.test(l)) return "contract";
  if (/дотоод/.test(l)) return "internal";
  if (/цахим|карт|терминал|пос|pos/.test(l)) return "card";
  return "other";
}

// ---------------- Дэд хуудсууд ----------------

const DENOMS = new Set([1000, 2000, 5000, 10000, 20000, 30000, 50000, 100000]);

function talonParts(s: XSheet, col: number, row: number, liters: number): PayPart[] {
  const price = numAt(s, col - 1, row);
  const amount = numAt(s, col - 2, row);
  const parts: PayPart[] = [];
  let sum = 0;
  for (let c = col - 3; c >= Math.max(1, col - 12); c--) {
    let face: number | null = null;
    for (let r = 1; r < Math.min(row, 15); r++) {
      const v = numAt(s, c, r);
      if (v != null && DENOMS.has(v)) {
        face = v;
        break;
      }
    }
    if (face == null) break;
    const cnt = numAt(s, c, row);
    if (cnt && cnt > 0) {
      parts.push({ source: `Талон ${face}`, count: cnt, face, amount: cnt * face, price, liters: price ? r3((cnt * face) / price) : 0 });
      sum += cnt * face;
    }
  }
  // Дэвсгэртээр задлах боломжгүй (тоо нь дүнтэй таарахгүй) бол нэг дүнгээр
  if (!parts.length || (amount != null && Math.abs(sum - amount) > 1)) return [{ source: s.name.trim(), liters: r3(liters), amount: amount ?? (price ? r2(liters * price) : null), price }];
  return parts;
}

const stripDate = (r: RegRow & { date: string }): RegRow => ({ id: r.id, company: r.company, driver: r.driver, plate: r.plate, liters: r.liters, price: r.price, amount: r.amount });

type Register = { rows: (RegRow & { date: string })[]; dateCol: number };
export function readRegister(s: XSheet): Register | null {
  let hr = 0;
  for (let r = 1; r <= Math.min(20, s.maxRow) && !hr; r++) for (let c = 1; c <= Math.min(s.maxCol, 12); c++) if (/компани|байгууллаг/i.test(textAt(s, c, r))) hr = r;
  if (!hr) return null;
  const roles: Record<string, number> = {};
  for (let c = 1; c <= s.maxCol; c++) {
    const l = lc(`${textAt(s, c, hr - 1)} ${textAt(s, c, hr)} ${textAt(s, c, hr + 1)}`);
    const set = (k: string) => {
      if (roles[k] == null) roles[k] = c;
    };
    if (/компани|байгууллаг/.test(l)) set("company");
    else if (/жолооч|борлуулалтын нэр|овог нэр|^нэр$/.test(l)) set("driver");
    else if (/машин/.test(l)) set("plate");
    else if (/нэгж үнэ/.test(l)) set("price");
    else if (/үнийн дүн/.test(l)) set("amount");
    else if (/литр/.test(l)) set("liters");
    else if (/он сар|огноо/.test(l)) set("date");
  }
  if (roles.date == null || roles.liters == null) return null;
  const rows: Register["rows"] = [];
  for (let r = hr + 1; r <= s.maxRow; r++) {
    const date = cellDate(s, roles.date, r);
    const liters = numAt(s, roles.liters, r);
    if (!date || !liters || liters <= 0) continue;
    rows.push({
      id: `${s.name.trim()}#${r}`,
      date,
      company: roles.company ? textAt(s, roles.company, r) : "",
      driver: roles.driver ? textAt(s, roles.driver, r) : "",
      plate: roles.plate ? textAt(s, roles.plate, r) : "",
      liters: r3(liters),
      price: roles.price ? numAt(s, roles.price, r) : null,
      amount: roles.amount ? numAt(s, roles.amount, r) : null,
    });
  }
  return { rows, dateCol: roles.date };
}

// ---------------- Савны хуудас ----------------

const isTankSheet = (s: XSheet) => {
  for (let r = 1; r <= Math.min(25, s.maxRow); r++) if (/^сар өдөр$/i.test(textAt(s, 1, r))) return r;
  return 0;
};

function parseTank(book: XBook, s: XSheet, hdr: number, regCache: Map<string, Register | null>): ParsedTank | null {
  const h = readHeader(s, hdr);
  const noz = findTop(h, /тоолуурын заалт|милл/);
  if (!noz) return null;
  const issues: string[] = [];
  const end = findTop(h, /эцсийн үлдэгдэл/);
  const rec = findTop(h, /^орлого/);
  const exp = findTop(h, /байвал зохих/);
  const att = findTop(h, /ажил хүлээлцсэн/);
  const out = findTop(h, /^зарлага/);

  // Хошууны хос: эхлэх → дуусах
  const pairs: { s: number; e: number; label: string }[] = [];
  for (let c = noz.start; c <= noz.end; c++) {
    if (!/эх(ний|энд|лэх)/.test(h.leaf[c])) continue;
    for (let d = c + 1; d <= Math.min(noz.end, c + 2); d++)
      if (/эц(сийн|эст)|дуусах/.test(h.leaf[d])) {
        pairs.push({ s: c, e: d, label: h.mid[c] && h.midStart[c] >= noz.start ? h.mid[c].replace(/^./, (x) => x.toUpperCase()) : `Хошуу #${pairs.length + 1}` });
        break;
      }
  }
  if (!pairs.length) issues.push(`${s.name}: тоолуурын эхлэх / дуусах багана олдсонгүй`);

  // Төлбөр, зарлагын сувгууд: «Зарлага» бүлгийн дэд бүлэг бүрийн эхний багана (литр)
  const chans: { col: number; kind: ChanKind; label: string }[] = [];
  if (out) {
    const seen = new Set<number>();
    for (let c = out.start; c <= out.end; c++) {
      const ms = h.midStart[c];
      if (!h.mid[c] || ms < out.start || seen.has(ms)) continue;
      seen.add(ms);
      chans.push({ col: ms, kind: classify(h.mid[c]), label: textAt(s, ms, hdr + 1) });
    }
  }
  // Залин / шилжүүлэг «Зарлага»-аас гадуур байж болно
  for (let c = 1; c < h.mid.length; c++) {
    const ms = h.midStart[c];
    if (ms !== c || chans.some((x) => x.col === c) || !h.mid[c]) continue;
    const k = classify(h.mid[c]);
    if ((k === "test" || k === "transfer" || k === "act") && (!out || c > out.end)) chans.push({ col: c, kind: k, label: textAt(s, c, hdr + 1) });
  }
  const col = (g: { start: number; end: number } | null, re: RegExp) => {
    if (!g) return null;
    for (let c = g.start; c <= g.end; c++) if (re.test(h.leaf[c])) return c;
    return null;
  };
  const endL = col(end, /^литр/);
  const endH = col(end, /өндөр|^h$/);
  const endSg = col(end, /хувийн жин|^p$|нягт/);
  const endT = col(end, /темп|^t$/);
  const recL = rec ? (col(rec, /^литр/) ?? rec.start) : null;
  const expL = exp ? (col(exp, /^литр/) ?? exp.start) : null;

  const days: TankDay[] = [];
  for (let r = hdr + 1; r <= s.maxRow; r++) {
    const date = cellDate(s, 1, r);
    if (!date) {
      if (days.length && textAt(s, 1, r)) break; // «ДҮН»
      continue;
    }
    const channels: DayChannel[] = [];
    let price: number | null = null;
    for (const ch of chans) {
      const cell = cellAt(s, ch.col, r);
      const liters = typeof cell?.v === "number" ? r3(cell.v) : 0;
      const sr = cell?.f ? sumRefs(cell.f) : null;
      const isReg = ch.kind === "contract" || ch.kind === "internal";
      // Төлбөрийн дэд хуудас руу хасах лавлагаатай бол задлахгүй (гараар засварласан)
      const refs = sr && (isReg || (sr.refs.every((x) => x.sign === 1) && !sr.constant)) ? sr.refs : null;
      const parts: PayPart[] = [];
      let cands: RegRow[] | undefined;
      let issue: string | undefined;
      if (refs && ch.kind !== "total" && ch.kind !== "cash") {
        let got = sr!.constant;
        for (const ref of refs) {
          const sub = book.sheets.find((x) => x.name.trim() === ref.sheet.trim());
          if (!sub) continue;
          const v = numAt(sub, ref.col, ref.row) ?? 0;
          const name = sub.name.trim();
          if (/гэрээ|дотоод/i.test(name)) {
            if (!regCache.has(name)) regCache.set(name, readRegister(sub));
            const reg = regCache.get(name);
            if (v !== 0 && reg) {
              // SUMIFS-ийн огноо: лавласан нүдний мөрөн дэх огноо (бүртгэлийн «Он сар»-аас зөрж болно)
              let key: string | null = null;
              for (let c = ref.col - 1; c >= Math.max(1, ref.col - 4) && !key; c--) key = cellDate(sub, c, ref.row);
              const rows = reg.rows.filter((x) => x.date === (key ?? date));
              cands = [...(cands ?? []), ...rows.map(stripDate)];
            }
            got += ref.sign * v;
            continue;
          }
          if (/талон/i.test(name)) {
            if (v > 0) parts.push(...talonParts(sub, ref.col, ref.row, v));
            const p = numAt(sub, ref.col - 1, ref.row);
            if (price == null && p && p > 100) price = p;
            got += v;
            continue;
          }
          // Төлбөрийн дэд хуудас: литр | нэгж үнэ | дүн
          const p = numAt(sub, ref.col + 1, ref.row);
          if (price == null && p && p > 100) price = p;
          if (v > 0) {
            const amt = numAt(sub, ref.col + 2, ref.row);
            parts.push({ source: name, liters: r3(v), price: p && p > 100 ? p : null, amount: amt != null && amt > 0 ? r2(amt) : p && p > 100 ? r2(v * p) : null });
          }
          got += v;
        }
        if (Math.abs(r3(got) - liters) > 0.01) issue = issue ?? `${ch.label}: дэд хуудсуудын нийлбэр (${r3(got)} л) нүдний утгатай (${liters} л) таарахгүй`;
      } else if (liters > 0 && ch.kind !== "total" && ch.kind !== "cash" && !isReg) {
        // Гараар бичсэн тоо: задаргаагүй
        parts.push({ source: `#${ch.label}`, liters, amount: null, price: null });
      }
      if (liters || parts.length || cands?.length) channels.push({ kind: ch.kind, label: ch.label, liters, parts, ...(cands ? { cands } : {}), ...(issue ? { issue } : {}) });
    }
    const attendants: string[] = [];
    if (att) for (let c = att.start; c <= att.end && attendants.length < 2; c++) {
      const t = textAt(s, c, r);
      if (t && !/^[\d.,\s-]+$/.test(t)) attendants.push(t);
    }
    days.push({
      date,
      row: r,
      receiptL: recL ? numAt(s, recL, r) : null,
      endL: endL ? numAt(s, endL, r) : null,
      endH: endH ? numAt(s, endH, r) : null,
      endSg: endSg ? numAt(s, endSg, r) : null,
      endT: endT ? numAt(s, endT, r) : null,
      expectedL: expL ? numAt(s, expL, r) : null,
      nozzles: pairs.map((p) => ({ start: numAt(s, p.s, r), end: numAt(s, p.e, r) })),
      channels,
      attendants,
      price,
    });
  }
  const title = [textAt(s, 8, 3), textAt(s, 12, 10)].find((x) => /сав/i.test(x)) ?? s.name.trim();
  return { sheet: s.name.trim(), title, nozzleLabels: pairs.map((p) => p.label), days, issues };
}

function parsePriceAct(s: XSheet): PriceAct | null {
  let hr = 0;
  for (let r = 1; r <= Math.min(25, s.maxRow) && !hr; r++) for (let c = 1; c <= Math.min(12, s.maxCol); c++) if (/хуучин үнэ/i.test(textAt(s, c, r))) hr = r;
  if (!hr) return null;
  const roles: Record<string, number> = {};
  for (let c = 1; c <= Math.min(15, s.maxCol); c++) {
    const l = lc(textAt(s, c, hr));
    if (/хошуу/.test(l)) roles.nozzle ??= c;
    else if (/заалт/.test(l)) roles.reading ??= c;
    else if (/хуучин/.test(l)) roles.old ??= c;
    else if (/шинэ/.test(l)) roles.new ??= c;
    else if (/гтб|нэр|бүтээгдэхүүн/.test(l)) roles.product ??= c;
  }
  let date: string | null = null;
  for (let r = 1; r < hr && !date; r++) for (let c = 1; c <= Math.min(12, s.maxCol) && !date; c++) date = cellDate(s, c, r);
  const rows: PriceActRow[] = [];
  for (let r = hr + 1; r <= Math.min(s.maxRow, hr + 30); r++) {
    const reading = roles.reading ? numAt(s, roles.reading, r) : null;
    const oldPrice = roles.old ? numAt(s, roles.old, r) : null;
    const newPrice = roles.new ? numAt(s, roles.new, r) : null;
    if (reading == null || oldPrice == null || newPrice == null) continue;
    rows.push({ product: roles.product ? textAt(s, roles.product, r) : "", nozzle: roles.nozzle ? textAt(s, roles.nozzle, r) : "", reading, oldPrice, newPrice });
  }
  return rows.length ? { sheet: s.name.trim(), date, rows } : null;
}

/** Литрүүдээс target-д яг тэнцэх дэд олонлог (1000-аар үржүүлж бүхэл тоогоор) */
function subsetSum(items: RegRow[], target: number): RegRow[] | null {
  const t = Math.round(target * 1000);
  const xs = [...items].sort((a, b) => b.liters - a.liters).map((x) => ({ x, v: Math.round(x.liters * 1000) }));
  const rest: number[] = [];
  for (let i = xs.length - 1, acc = 0; i >= 0; i--) rest[i] = acc += xs[i].v;
  const pick: number[] = [];
  let steps = 0;
  const go = (i: number, left: number): boolean => {
    if (Math.abs(left) <= 10) return true; // 0.01 л хүлцэл
    if (i >= xs.length || left < 0 || rest[i] < left - 10 || ++steps > 200000) return false;
    pick.push(i);
    if (go(i + 1, left - xs[i].v)) return true;
    pick.pop();
    return go(i + 1, left);
  };
  return go(0, t) ? pick.map((i) => xs[i].x) : null;
}

/**
 * Гэрээт / дотоод бүртгэлийн мөрүүдийг савны сувгуудад хуваарилна.
 * 1) Сувгийн өөрийн лавлагааны мөрүүд яг таарвал шууд;
 * 2) Үгүй бол (томьёонд «-2900» г.м. гар засвар, эсвэл гараар бичсэн тоо) тухайн өдрийн бүх савны үлдсэн мөрүүдээс дүнгээр нь тулгана.
 */
function assignRegisters(tanks: ParsedTank[], regCache: Map<string, Register | null>) {
  const dates = new Set(tanks.flatMap((t) => t.days.map((d) => d.date)));
  for (const date of dates)
    for (const kind of ["contract", "internal"] as const) {
      const chans = tanks.flatMap((t) => t.days.filter((d) => d.date === date).flatMap((d) => d.channels.filter((c) => c.kind === kind)));
      const used = new Set<string>();
      const pending: DayChannel[] = [];
      for (const c of chans) {
        const own = (c.cands ?? []).filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i);
        const sum = r3(own.reduce((a, x) => a + x.liters, 0));
        if (own.length && Math.abs(sum - c.liters) <= 0.01 && own.every((x) => !used.has(x.id))) {
          c.regs = own;
          own.forEach((x) => used.add(x.id));
        } else if (c.liters > 0) pending.push(c);
      }
      if (!pending.length) continue;
      const pool = new Map<string, RegRow>();
      for (const c of chans) for (const x of c.cands ?? []) if (!used.has(x.id)) pool.set(x.id, x);
      // Гараар бичсэн тоо: тухайн өдрийн (бүртгэлийн «Он сар»-аар) бүх гэрээт / дотоод бүртгэлийн мөр
      for (const [name, reg] of regCache)
        if (reg && (kind === "contract" ? /гэрээ/i : /дотоод/i).test(name))
          for (const row of reg.rows) if (row.date === date && !used.has(row.id) && !pool.has(row.id)) pool.set(row.id, stripDate(row));
      for (const c of pending) {
        // Өөрийн мөрүүдийг эхэнд нь тавьж тулгана
        const own = new Set((c.cands ?? []).map((x) => x.id));
        const items = [...pool.values()].filter((x) => !used.has(x.id)).sort((a, b) => Number(own.has(b.id)) - Number(own.has(a.id)));
        const got = items.length ? subsetSum(items, c.liters) : null;
        if (got) {
          c.regs = got;
          got.forEach((x) => used.add(x.id));
        } else {
          c.issue = `${c.label} ${c.liters} л: бүртгэлийн хуудаснаас (${kind === "contract" ? "гэрээт" : "дотоод"}) харилцагчийн задаргаа таарсангүй`;
        }
      }
    }
  for (const t of tanks) for (const d of t.days) for (const c of d.channels) delete c.cands;
}

/** Ажлын номыг бүхэлд нь задална */
export function parseStationReport(book: XBook): ParsedReport {
  const tanks: ParsedTank[] = [];
  const priceActs: PriceAct[] = [];
  const issues: string[] = [];
  const regCache = new Map<string, Register | null>();
  for (const s of book.sheets) {
    const hdr = isTankSheet(s);
    if (hdr) {
      const t = parseTank(book, s, hdr, regCache);
      if (t && t.days.length) tanks.push(t);
      continue;
    }
    if (/үнэ.*өөрчл/i.test(s.name)) {
      const a = parsePriceAct(s);
      if (a) priceActs.push(a);
    }
  }
  assignRegisters(tanks, regCache);
  if (!tanks.length) issues.push("Савны хуудас («Сар өдөр», «Тоолуурын заалт» / «Милль» гарчигтай) олдсонгүй.");
  const dates = [...new Set(tanks.flatMap((t) => t.days.map((d) => d.date)))].sort();
  return { tanks, priceActs, dates, issues: [...issues, ...tanks.flatMap((t) => t.issues)] };
}
