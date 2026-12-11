// ШТС-ийн залин, дотоод хэрэгцээ, гэрээт борлуулалтын бүртгэл — цэвэр функц (сервер, клиент хоёуланд).
// Ээлжийн дотор бүртгэж, ээлж хаахад:
//   хошууны борлуулалт (л) = дуусах − эхлэх − залин  (залин саванд буцаж ордог, мөнгө авахгүй)
//   «Гэрээт» / «Дотоод хэрэгцээ» төлбөрийн суваг = бүртгэлийн литр (× үнэ)

import { payKey, type DailyProduct, type PayChannel } from "./daily-calc";
import { round2, round3 } from "./station-calc";

export type MoveKind = "test" | "internal" | "contract";
export const MOVE_KINDS: MoveKind[] = ["test", "internal", "contract"];

export const MOVE_META: Record<MoveKind, { title: string; icon: string; path: string; desc: string }> = {
  test: {
    title: "Залин",
    icon: "🧪",
    path: "zalin",
    desc: "Түгээгүүрийг мерникээр шалгаад түлшийг саванд буцааж хийсэн. Тоолуураар гарсан литр ээлж хаахад тухайн хошууны борлуулалтаас хасагдана, мерникийн литрээр тоолуурын алдааг бодно.",
  },
  internal: {
    title: "Дотоод хэрэгцээ",
    icon: "🚙",
    path: "internal",
    desc: "Албаны машин, генератор г.м.-д олгосон түлш. Ээлж хаахад «Дотоод хэрэгцээ» төлбөрийн сувагт автоматаар орно.",
  },
  contract: {
    title: "Гэрээт борлуулалт",
    icon: "🤝",
    path: "contract",
    desc: "Гэрээт харилцагчид зээлээр түгээсэн түлш. Ээлж хаахад «Гэрээт» төлбөрийн сувагт автоматаар орно.",
  },
};

export const isMoveKind = (v: string): v is MoveKind => (MOVE_KINDS as string[]).includes(v);

export type MoveRow = { kind: MoveKind; nozzle_id: string | null; fuel_type_id: string | null; liters: number; meter_liters?: number | null };

export type MoveSums = {
  /** хошуу → залин литр (тоолуураар гарсан литр — хошууны заалтад орсон тул борлуулалтаас хасна) */
  test: Record<string, number>;
  /** бүтээгдэхүүн → литр */
  internal: Record<string, number>;
  contract: Record<string, number>;
};

export function sumMoves(rows: MoveRow[]): MoveSums {
  const out: MoveSums = { test: {}, internal: {}, contract: {} };
  for (const r of rows) {
    const key = r.kind === "test" ? r.nozzle_id : r.fuel_type_id;
    if (!key) continue;
    const m = out[r.kind];
    const l = r.kind === "test" && r.meter_liters != null ? Number(r.meter_liters) : Number(r.liters);
    m[key] = round3((m[key] ?? 0) + l);
  }
  return out;
}

/**
 * Бүртгэлээс бөглөгдөх сувгуудын утга (payKey → оруулах утга).
 * «Литр» төрлийн суваг бол литр, бусад нь ₮ (литр × бүтээгдэхүүний үнэ).
 */
export function autoPayInput(channels: PayChannel[], products: DailyProduct[], sums: MoveSums): Record<string, number> {
  const out: Record<string, number> = {};
  for (const ch of channels) {
    if (!ch.source) continue;
    const src = sums[ch.source];
    const qtyOf = (p: DailyProduct) => {
      const l = src[p.id] ?? 0;
      return ch.kind === "liters" ? round3(l) : round2(l * p.price);
    };
    if (ch.per_product) {
      for (const p of products) {
        const q = qtyOf(p);
        if (q) out[payKey(ch.id, p.id)] = q;
      }
    } else {
      const q = products.reduce((a, p) => a + qtyOf(p), 0);
      if (q) out[payKey(ch.id, null)] = ch.kind === "liters" ? round3(q) : round2(q);
    }
  }
  return out;
}

/** Залины алдаа %: (тоолуур − мерник) / мерник × 100 */
export function testErrorPct(measureL: number, meterL: number | null | undefined): number | null {
  if (meterL == null || !Number.isFinite(meterL) || !(measureL > 0)) return null;
  return Math.round(((meterL - measureL) / measureL) * 10000) / 100;
}
