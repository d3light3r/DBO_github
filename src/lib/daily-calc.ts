// ШТС өдрийн тайлангийн тооцоо — цэвэр функц (сервер, клиент хоёуланд).
// Excel «N-р сав» хуудасны өдрийн мөрийн томьёотой адил:
//   гүйлт = Σ(эцсийн заалт − эхний заалт), зарлага = гүйлт − залин
//   эцсийн кг = ROUND(литр × хувийн жин, 2)
//   дундаж хувийн жин = ROUND((эхний кг + орлого кг + эцсийн кг) / (эхний л + орлого л + эцсийн л), 4)
//   зарлага кг = ROUND(зарлага л × дундаж хувийн жин, 0)
//   байвал зохих = ROUND(эхний + орлого − зарлага, 2); илүү(+)/дутуу(−) = эцсийн − байвал зохих

import { round2, round3 } from "./station-calc";

const round4 = (n: number) => Math.round(n * 10000) / 10000;
const fin = (n: number | null | undefined): n is number => typeof n === "number" && Number.isFinite(n);
const z = (n: number | null | undefined) => (fin(n) ? n : 0);

export type TankCalcIn = {
  openL: number | null;
  openKg: number | null;
  receiptL?: number | null;
  receiptKg?: number | null;
  readings: { start: number | null; end: number | null }[];
  testL?: number | null;
  closeL: number | null; // таблицаас эсвэл гараар
  closeSg: number | null;
};

export type TankCalc = {
  runL: number | null;
  soldL: number | null;
  closeKg: number | null;
  avgSg: number | null;
  soldKg: number | null;
  expectedL: number | null;
  expectedKg: number | null;
  diffL: number | null;
  diffKg: number | null;
  errors: string[];
};

export function calcTank(t: TankCalcIn): TankCalc {
  const errors: string[] = [];
  let runL: number | null = 0;
  for (const r of t.readings) {
    if (!fin(r.start) || !fin(r.end)) {
      runL = null;
      continue;
    }
    if (r.end < r.start) errors.push("тоолуурын эцсийн заалт эхнийхээс бага");
    if (runL != null) runL += r.end - r.start;
  }
  runL = runL == null ? null : round3(runL);
  const soldL = runL == null ? null : round3(runL - z(t.testL));
  if (soldL != null && soldL < 0) errors.push("залин гүйлтээс их");

  const closeKg = fin(t.closeL) && fin(t.closeSg) ? round2(t.closeL * t.closeSg) : null;
  const sumL = z(t.openL) + z(t.receiptL) + z(t.closeL);
  const sumKg = z(t.openKg) + z(t.receiptKg) + z(closeKg);
  const avgSg = closeKg != null && sumL > 0 ? round4(sumKg / sumL) : null;
  const soldKg = soldL != null && avgSg != null ? Math.round(soldL * avgSg) : null;

  const haveOpen = fin(t.openL) && fin(t.openKg);
  const expectedL = haveOpen && soldL != null ? round2(z(t.openL) + z(t.receiptL) - soldL) : null;
  const expectedKg = haveOpen && soldKg != null ? round2(z(t.openKg) + z(t.receiptKg) - soldKg) : null;
  const diffL = expectedL != null && fin(t.closeL) ? round2(t.closeL - expectedL) : null;
  const diffKg = expectedKg != null && closeKg != null ? round2(closeKg - expectedKg) : null;
  return { runL, soldL, closeKg, avgSg, soldKg, expectedL, expectedKg, diffL, diffKg, errors };
}

// ---------------- Төлбөр ----------------

export type PayKind3 = "amount" | "count" | "liters";
export type PayChannel = {
  id: string;
  name: string;
  kind: PayKind3;
  face_value: number;
  calc: "minus" | "plus" | "none";
  per_product: boolean;
  /** Бүртгэлээс автоматаар бөглөгдөх суваг (Гэрээт / Дотоод хэрэгцээ). null = гараар */
  source?: "contract" | "internal" | null;
};
export type DailyProduct = {
  id: string;
  name: string;
  price: number;
  soldL: number | null;
  /** Борлуулалтын дүн (үнэ ээлжийн дундуур өөрчлөгдсөн бол хоёр үнээр бодсон). Байхгүй бол soldL × price */
  sales?: number;
};

/** Оруулсан утгын түлхүүр: «сувгийн id|бүтээгдэхүүний id» (бүтээгдэхүүнгүй бол «id|») */
export const payKey = (payId: string, fuelId: string | null) => `${payId}|${fuelId ?? ""}`;

export type PayRow = { payId: string; fuelId: string | null; qty: number; amount: number; liters: number | null };
export type ProductTotals = { sales: number; nonCash: number; nonCashL: number; cash: number; cashL: number | null };
export type DailyTotals = {
  rows: PayRow[];
  byProduct: Record<string, ProductTotals>;
  sales: number; // Σ зарлага × үнэ
  nonCash: number; // «Хасах» сувгууд
  plus: number; // «Нэмэх» сувгууд (ж: тосны борлуулалт)
  cash: number; // тушаах бэлэн = борлуулалт − бэлэн бус + нэмэх
  deposit: number | null;
  diff: number | null; // тушаах − банканд тушаасан
};

/** Нэг нүдний ₮ ба литр. «Тоо» = ширхэг × нэрлэсэн үнэ, «Литр» = литр × үнэ, «Дүн» = ₮ */
export function payCell(ch: PayChannel, qty: number, price: number | null): { amount: number; liters: number | null } {
  if (ch.kind === "liters") return { amount: price != null ? round2(qty * price) : 0, liters: round3(qty) };
  const amount = round2(ch.kind === "count" ? qty * (ch.face_value || 0) : qty);
  return { amount, liters: price ? round3(amount / price) : null };
}

export function dailyTotals(channels: PayChannel[], products: DailyProduct[], input: Record<string, number>, deposit: number | null): DailyTotals {
  const byProduct: Record<string, ProductTotals> = {};
  let sales = 0;
  for (const p of products) {
    const s = p.sales != null ? round2(p.sales) : p.soldL != null ? round2(p.soldL * p.price) : 0;
    sales += s;
    byProduct[p.id] = { sales: s, nonCash: 0, nonCashL: 0, cash: s, cashL: p.soldL };
  }
  const rows: PayRow[] = [];
  let nonCash = 0;
  let plus = 0;
  for (const ch of channels) {
    const targets: (DailyProduct | null)[] = ch.per_product ? products : [null];
    for (const p of targets) {
      const qty = input[payKey(ch.id, p?.id ?? null)];
      if (!fin(qty) || qty === 0) continue;
      const { amount, liters } = payCell(ch, qty, p?.price ?? null);
      rows.push({ payId: ch.id, fuelId: p?.id ?? null, qty, amount, liters });
      if (ch.calc === "minus") {
        nonCash += amount;
        if (p) {
          const b = byProduct[p.id];
          b.nonCash = round2(b.nonCash + amount);
          b.nonCashL = round3(b.nonCashL + (liters ?? 0));
        }
      } else if (ch.calc === "plus") plus += amount;
    }
  }
  for (const p of products) {
    const b = byProduct[p.id];
    b.cash = round2(b.sales - b.nonCash);
    b.cashL = p.soldL != null ? round3(p.soldL - b.nonCashL) : null;
  }
  sales = round2(sales);
  nonCash = round2(nonCash);
  plus = round2(plus);
  const cash = round2(sales - nonCash + plus);
  const diff = fin(deposit) ? round2(cash - deposit) : null;
  return { rows, byProduct, sales, nonCash, plus, cash, deposit: fin(deposit) ? deposit : null, diff };
}
