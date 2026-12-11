// Хөнгөн .xlsx уншигч (хөтөч ба Node хоёуланд): нүдний хадгалсан утга (Excel-ийн бодсон үр дүн) ба томьёоны текст.
// ZIP-ийг DecompressionStream("deflate-raw")-ээр задална — гадны сан шаардлагагүй.
// Зөвхөн унших зориулалттай: хэв маяг, огнооны формат, merge-ийг уншихгүй (огноог тоогоор — Excel serial — буцаана).

export type XCell = { v: number | string | boolean | null; f?: string };
export type XSheet = { name: string; cells: Map<string, XCell>; maxRow: number; maxCol: number };
export type XBook = { sheets: XSheet[] };

// ---------------- Хаяг ----------------

export function colNum(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
export function colName(n: number): string {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
export const addr = (col: number, row: number) => `${colName(col)}${row}`;
export function parseAddr(a: string): { col: number; row: number } | null {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)$/i.exec(a);
  return m ? { col: colNum(m[1]), row: Number(m[2]) } : null;
}

// ---------------- ZIP ----------------

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate-raw");
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzip(buf: ArrayBuffer, want: (name: string) => boolean): Promise<Map<string, string>> {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  // End of central directory (сүүлийн 64КБ дотор)
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Excel (.xlsx) файл биш байна.");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  const out = new Map<string, string>();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error("ZIP бүтэц эвдэрсэн байна.");
    const method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true);
    const xlen = dv.getUint16(p + 30, true);
    const clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    p += 46 + nlen + xlen + clen;
    if (!want(name)) continue;
    const ln = dv.getUint16(local + 26, true);
    const lx = dv.getUint16(local + 28, true);
    const start = local + 30 + ln + lx;
    const raw = u8.subarray(start, start + csize);
    const data = method === 0 ? raw : method === 8 ? await inflateRaw(raw) : null;
    if (!data) throw new Error(`Дэмжихгүй шахалт (${method}).`);
    out.set(name, dec.decode(data));
  }
  return out;
}

// ---------------- XML ----------------

const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1)));
    return ENT[e] ?? m;
  });
}
const attr = (tag: string, name: string) => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? unescapeXml(m[1]) : null;
};
/** <t>…</t> бүгдийг нийлүүлнэ (rich text-ийн r/t) — фонетик (rPh) хэсгийг алгасна */
const textOf = (xml: string) => {
  const clean = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
  let s = "";
  for (const m of clean.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g)) s += m[1] ? unescapeXml(m[1]) : "";
  return s;
};

// ---------------- Томьёо: shared formula-г тухайн нүдэнд шилжүүлэх ----------------

/** Харьцангуй хаягуудыг (dc, dr)-ээр шилжүүлнэ ($-тай хэсэг хөдлөхгүй). Хашилт доторх текстэд хүрэхгүй. */
export function shiftFormula(f: string, dc: number, dr: number): string {
  if (!dc && !dr) return f;
  let out = "";
  let i = 0;
  while (i < f.length) {
    const ch = f[i];
    if (ch === '"') {
      const j = f.indexOf('"', i + 1);
      const end = j < 0 ? f.length : j + 1;
      out += f.slice(i, end);
      i = end;
      continue;
    }
    if (ch === "'") {
      // 'Хуудасны нэр'! — '' нь хашилт доторх '
      let j = i + 1;
      while (j < f.length && !(f[j] === "'" && f[j + 1] !== "'")) j += f[j] === "'" ? 2 : 1;
      out += f.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    const m = /^(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\w(])/.exec(f.slice(i));
    const prev = i > 0 ? f[i - 1] : "";
    if (m && !/[A-Za-z0-9_.]/.test(prev)) {
      const c = m[1] ? colNum(m[2]) : colNum(m[2]) + dc;
      const r = m[3] ? Number(m[4]) : Number(m[4]) + dr;
      out += `${m[1]}${colName(Math.max(1, c))}${m[3]}${Math.max(1, r)}`;
      i += m[0].length;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function parseSheet(name: string, xml: string, shared: string[]): XSheet {
  const cells = new Map<string, XCell>();
  const masters = new Map<string, { f: string; col: number; row: number }>();
  let maxRow = 0;
  let maxCol = 0;
  const data = xml.slice(xml.indexOf("<sheetData"), xml.lastIndexOf("</sheetData>"));
  for (const m of data.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
    const tag = m[1];
    const body = m[2] ?? "";
    const r = attr(tag, "r");
    if (!r) continue;
    const pos = parseAddr(r);
    if (!pos) continue;
    const t = attr(tag, "t");
    let v: XCell["v"] = null;
    const vm = /<v>([\s\S]*?)<\/v>/.exec(body);
    if (t === "s") v = vm ? (shared[Number(vm[1])] ?? null) : null;
    else if (t === "inlineStr") v = textOf(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? "");
    else if (t === "str") v = vm ? unescapeXml(vm[1]) : null;
    else if (t === "b") v = vm ? vm[1] === "1" : null;
    else if (t === "e") v = null;
    else if (vm) {
      const n = Number(vm[1]);
      v = Number.isFinite(n) ? n : null;
    }
    let f: string | undefined;
    const fm = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(body);
    if (fm) {
      const ft = fm[1];
      const text = fm[2] != null ? unescapeXml(fm[2]) : "";
      if (attr(ft, "t") === "shared") {
        const si = attr(ft, "si") ?? "";
        if (text) {
          masters.set(si, { f: text, col: pos.col, row: pos.row });
          f = text;
        } else {
          const ms = masters.get(si);
          if (ms) f = shiftFormula(ms.f, pos.col - ms.col, pos.row - ms.row);
        }
      } else if (text) f = text;
    }
    if (v === null && f === undefined) continue;
    cells.set(`${colName(pos.col)}${pos.row}`, f !== undefined ? { v, f } : { v });
    if (pos.row > maxRow) maxRow = pos.row;
    if (pos.col > maxCol) maxCol = pos.col;
  }
  return { name, cells, maxRow, maxCol };
}

/** .xlsx-ийг уншина. onlySheets өгвөл зөвхөн тэр нэртэй хуудсуудыг задална (хурдан). */
export async function readXlsx(buf: ArrayBuffer): Promise<XBook> {
  const files = await unzip(buf, (n) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(n));
  const wb = files.get("xl/workbook.xml");
  const rels = files.get("xl/_rels/workbook.xml.rels");
  if (!wb || !rels) throw new Error("Excel (.xlsx) файл биш байна.");
  const shared: string[] = [];
  const ss = files.get("xl/sharedStrings.xml");
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1]));
  const target = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b([^>]*)\/?>/g)) {
    const id = attr(m[1], "Id");
    let t = attr(m[1], "Target");
    if (!id || !t) continue;
    t = t.startsWith("/") ? t.slice(1) : `xl/${t}`;
    target.set(id, t.replace(/\/\.\//g, "/"));
  }
  const sheets: XSheet[] = [];
  for (const m of wb.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = attr(m[1], "name");
    const rid = attr(m[1], "r:id");
    const path = rid ? target.get(rid) : undefined;
    const xml = path ? files.get(path) : undefined;
    if (name == null || !xml) continue;
    sheets.push(parseSheet(name, xml, shared));
  }
  return { sheets };
}

// ---------------- Туслах ----------------

export const cellAt = (s: XSheet, col: number, row: number) => s.cells.get(addr(col, row));
export const numAt = (s: XSheet, col: number, row: number): number | null => {
  const v = cellAt(s, col, row)?.v;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
};
export const textAt = (s: XSheet, col: number, row: number): string => {
  const v = cellAt(s, col, row)?.v;
  return v == null ? "" : String(v).replace(/\s+/g, " ").trim();
};

/** Excel огнооны serial → «YYYY-MM-DD» (1900 систем) */
export function serialDate(n: number): string | null {
  if (!Number.isFinite(n) || n < 20000 || n > 80000) return null;
  const d = new Date(Math.round((n - 25569) * 86400000));
  return d.toISOString().slice(0, 10);
}
