import { test } from "node:test";
import assert from "node:assert/strict";
import { autoPayInput, sumMoves, testErrorPct } from "../src/lib/fuel-moves";
import { dailyTotals, payKey, type PayChannel } from "../src/lib/daily-calc";
import { readingSales, shiftTotals } from "../src/lib/station-calc";

test("залин: хошууны борлуулалтаас хасагдана", () => {
  assert.deepEqual(readingSales({ start: 1000, end: 1250.5, price: 3000, test: 20 }), { liters: 230.5, amount: 691500 });
  assert.deepEqual(readingSales({ start: 1000, end: 1100, price: 3000 }), { liters: 100, amount: 300000 });
  const t = shiftTotals([{ start: 0, end: 100, price: 2000, test: 10 }, { start: 0, end: 50, price: 2000 }], { cash: 0, card: 0, coupon: 0, credit: 0 });
  assert.equal(t.liters, 140);
  assert.equal(t.amount, 280000);
});

test("бүртгэлийг төрлөөр нь нэгтгэнэ: залин хошуугаар, бусад бүтээгдэхүүнээр", () => {
  const s = sumMoves([
    { kind: "test", nozzle_id: "n1", fuel_type_id: "f92", liters: 10 },
    { kind: "test", nozzle_id: "n1", fuel_type_id: "f92", liters: 10.25 },
    { kind: "internal", nozzle_id: "n2", fuel_type_id: "fdt", liters: 40 },
    { kind: "contract", nozzle_id: "n1", fuel_type_id: "f92", liters: 100.5 },
    { kind: "contract", nozzle_id: "n3", fuel_type_id: "f92", liters: 50 },
  ]);
  assert.deepEqual(s.test, { n1: 20.25 });
  assert.deepEqual(s.internal, { fdt: 40 });
  assert.deepEqual(s.contract, { f92: 150.5 });
});

test("залин: тоолуураар гарсан литрийг хасна (мерникийн литр нь зөвхөн алдаа бодоход)", () => {
  const s = sumMoves([
    { kind: "test", nozzle_id: "n1", fuel_type_id: "f92", liters: 10, meter_liters: 10.05 },
    { kind: "test", nozzle_id: "n1", fuel_type_id: "f92", liters: 20, meter_liters: null },
  ]);
  assert.deepEqual(s.test, { n1: 30.05 });
});

test("Гэрээт / Дотоод суваг бүртгэлээс бөглөгдөнө: ₮ бол литр × үнэ, литр бол литр", () => {
  const ch = (id: string, kind: PayChannel["kind"], source: PayChannel["source"], per_product = true): PayChannel => ({
    id, name: id, kind, face_value: 0, calc: "minus", per_product, source,
  });
  const channels = [ch("gt", "amount", "contract"), ch("dt", "liters", "internal"), ch("qpay", "amount", null), ch("one", "amount", "contract", false)];
  const products = [{ id: "f92", name: "А-92", price: 2500, soldL: 500 }, { id: "fdt", name: "ДТ", price: 3000, soldL: 300 }];
  const sums = sumMoves([
    { kind: "contract", nozzle_id: "n1", fuel_type_id: "f92", liters: 100 },
    { kind: "contract", nozzle_id: "n2", fuel_type_id: "fdt", liters: 10 },
    { kind: "internal", nozzle_id: "n2", fuel_type_id: "fdt", liters: 40 },
  ]);
  const auto = autoPayInput(channels, products, sums);
  assert.deepEqual(auto, {
    [payKey("gt", "f92")]: 250000,
    [payKey("gt", "fdt")]: 30000,
    [payKey("dt", "fdt")]: 40,
    [payKey("one", null)]: 280000,
  });
  // Ээлжийн тооцоонд бэлэн бус болж хасагдана (one сувгийг хасвал)
  const t = dailyTotals(channels.slice(0, 2), products, auto, null);
  assert.equal(t.nonCash, 250000 + 30000 + 120000);
  assert.equal(t.cash, 500 * 2500 + 300 * 3000 - 400000);
});

test("залины алдаа %: (тоолуур − мерник) / мерник", () => {
  assert.equal(testErrorPct(10, 10.05), 0.5);
  assert.equal(testErrorPct(20, 19.9), -0.5);
  assert.equal(testErrorPct(10, null), null);
});
