import { test } from "node:test";
import assert from "node:assert/strict";
import { calcTank, dailyTotals, payKey, type PayChannel } from "../src/lib/daily-calc";

test("сав: Excel ШТС-1 3-р сав 2026.10.31-тэй адил", () => {
  // Эхний 21102 л / 16111.38 кг; хошуу-1 547975.16→548995.59, хошуу-2 851122.87→852528.37; эцсийн 18765 л, х.ж 0.763
  const r = calcTank({
    openL: 21102,
    openKg: 16111.38,
    readings: [{ start: 547975.16, end: 548995.59 }, { start: 851122.87, end: 852528.37 }],
    closeL: 18765,
    closeSg: 0.763,
  });
  assert.equal(r.runL, 2425.93);
  assert.equal(r.soldL, 2425.93);
  assert.equal(r.closeKg, 14317.7);
  assert.equal(r.avgSg, 0.7633);
  assert.equal(r.soldKg, 1852);
  assert.equal(r.expectedL, 18676.07);
  assert.equal(r.expectedKg, 14259.38);
  assert.equal(r.diffL, 88.93);
  assert.equal(r.diffKg, 58.32);
  assert.deepEqual(r.errors, []);
});

test("сав: залин, орлого, дутуу заалт", () => {
  const r = calcTank({ openL: 1000, openKg: 830, receiptL: 500, receiptKg: 415, readings: [{ start: 10, end: 210 }], testL: 20, closeL: 1310, closeSg: 0.83 });
  assert.equal(r.soldL, 180);
  assert.equal(r.expectedL, 1320);
  assert.equal(r.diffL, -10);
  const bad = calcTank({ openL: 1, openKg: 1, readings: [{ start: 10, end: null }], closeL: null, closeSg: null });
  assert.equal(bad.soldL, null);
  assert.equal(bad.diffL, null);
  assert.ok(calcTank({ openL: 1, openKg: 1, readings: [{ start: 10, end: 5 }], closeL: 1, closeSg: 1 }).errors.length > 0);
});

test("төлбөр: бүтээгдэхүүнээр задалж бэлэн бодно", () => {
  const ch: PayChannel[] = [
    { id: "qpay", name: "Qpay", kind: "amount", face_value: 0, calc: "minus", per_product: true },
    { id: "t50", name: "Талон 50000", kind: "count", face_value: 50000, calc: "minus", per_product: true },
    { id: "gr", name: "Гэрээт", kind: "liters", face_value: 0, calc: "minus", per_product: true },
    { id: "oil", name: "Тос", kind: "amount", face_value: 0, calc: "plus", per_product: false },
  ];
  const products = [
    { id: "a92", name: "АИ-92", price: 5000, soldL: 100 },
    { id: "dt", name: "ДТ", price: 6000, soldL: 50 },
  ];
  const t = dailyTotals(
    ch,
    products,
    { [payKey("qpay", "a92")]: 100000, [payKey("t50", "a92")]: 2, [payKey("gr", "dt")]: 10, [payKey("oil", null)]: 15000 },
    700000,
  );
  assert.equal(t.sales, 800000);
  assert.equal(t.nonCash, 100000 + 100000 + 60000);
  assert.equal(t.plus, 15000);
  assert.equal(t.cash, 800000 - 260000 + 15000);
  assert.equal(t.diff, 555000 - 700000);
  assert.equal(t.byProduct.a92.cash, 300000);
  assert.equal(t.byProduct.a92.cashL, 60);
  assert.equal(t.byProduct.dt.cashL, 40);
});
