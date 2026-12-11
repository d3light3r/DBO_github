import { test } from "node:test";
import assert from "node:assert/strict";
import { autoPayInput, sumMoves, testErrorPct, testsBefore } from "../src/lib/fuel-moves";
import { dailyTotals, payKey, type PayChannel } from "../src/lib/daily-calc";
import { readingSales, shiftTotals, validateSplit } from "../src/lib/station-calc";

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

test("үнэ өөрчлөлт: заалтаар 2 хувааж хуучин, шинэ үнээр бодно", () => {
  // 1000 → 1300 хуучин 2500₮, 1300 → 1500 шинэ 2700₮
  const r = readingSales({ start: 1000, end: 1500, price: 2700, change: { reading: 1300, oldPrice: 2500 } });
  assert.deepEqual(r, { liters: 500, amount: 300 * 2500 + 200 * 2700, oldLiters: 300, oldAmount: 750000 });
  // залин: өмнө 10, дараа 5 (нийт 15)
  const t = readingSales({ start: 1000, end: 1500, price: 2700, test: 15, change: { reading: 1300, oldPrice: 2500, testBefore: 10 } });
  assert.equal(t.oldLiters, 290);
  assert.equal(t.liters, 485);
  assert.equal(t.amount, 290 * 2500 + 195 * 2700);
  assert.equal(validateSplit(1000, 1500, 999), "үнэ өөрчлөгдсөн заалт (999) эхлэхээс (1000) бага байна");
  assert.equal(validateSplit(1000, 1500, 1501), "үнэ өөрчлөгдсөн заалт (1501) дуусах заалтаас (1500) их байна");
  assert.equal(validateSplit(1000, 1500, 1500), null);
});

test("залинг үнэ өөрчлөгдөхөөс өмнө / хойш гэж хуваана", () => {
  const rows = [
    { kind: "test" as const, nozzle_id: "n1", fuel_type_id: "f", liters: 10, meter_liters: 10.05, created_at: "2026-12-11T01:00:00Z" },
    { kind: "test" as const, nozzle_id: "n1", fuel_type_id: "f", liters: 10, meter_liters: 10, created_at: "2026-12-11T05:00:00Z" },
    { kind: "test" as const, nozzle_id: "n2", fuel_type_id: "f", liters: 10, created_at: "2026-12-11T01:00:00Z" },
  ];
  assert.deepEqual(testsBefore(rows, [{ nozzle_id: "n1", created_at: "2026-12-11T03:00:00Z" }]), { n1: 10.05 });
});

test("гэрээт сувагт бүртгэх үеийн үнээр бодсон дүн орно (үнэ дараа нь өөрчлөгдсөн ч)", () => {
  const channels = [{ id: "gt", name: "Гэрээт", kind: "amount" as const, face_value: 0, calc: "minus" as const, per_product: true, source: "contract" as const }];
  const products = [{ id: "f92", name: "А-92", price: 2700, soldL: 500 }];
  const sums = sumMoves([
    { kind: "contract", nozzle_id: "n1", fuel_type_id: "f92", liters: 100, amount: 250000 },
    { kind: "contract", nozzle_id: "n1", fuel_type_id: "f92", liters: 10, amount: 27000 },
  ]);
  assert.deepEqual(autoPayInput(channels, products, sums), { "gt|f92": 277000 });
});
