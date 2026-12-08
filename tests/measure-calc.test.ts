import { test } from "node:test";
import assert from "node:assert/strict";
import { density, litersAtHeight, parseCalibration, parseNum, reportTotals, tankNo, toReading, ubIso, validateTankLine, type PayType } from "../src/lib/measure-calc";

const NO_EXTRAS = { level: false, sg: false, temp: false };

test("тоо унших: зай, мянгатын таслал, аравтын таслал", () => {
  assert.equal(parseNum("512.099"), 512.099);
  assert.equal(parseNum("1,234.5"), 1234.5);
  assert.equal(parseNum("12 345"), 12345);
  assert.equal(parseNum("512,09"), 512.09);
  assert.ok(Number.isNaN(parseNum("")));
  assert.ok(Number.isNaN(parseNum("abc")));
});

test("нягт: кг/литр эсвэл хувийн жингээс", () => {
  assert.equal(density(1000, 736.5), 736.5);
  assert.equal(density(1000, 736.5, 0.7401), 740.1);
  assert.equal(density(1000, 736.5, 745.2), 745.2);
  assert.equal(density(0, 10), null);
});

test("савны мөр шалгах", () => {
  assert.equal(validateTankLine({ sold: 10, volume: 100, mass: 74 }, NO_EXTRAS), null);
  assert.match(validateTankLine({ sold: 10, volume: 0, mass: 74 }, NO_EXTRAS)!, /литр/);
  assert.match(validateTankLine({ sold: NaN, volume: 5, mass: 4 }, NO_EXTRAS)!, /зарлага/);
  assert.match(validateTankLine({ sold: 0, volume: 5, mass: 4, temp: 70 }, { ...NO_EXTRAS, temp: true })!, /градус/);
});

test("ээлжийн тайлан: борлуулалт, бэлэн мөнгө, зөрүү", () => {
  const pays: PayType[] = [
    { id: "qpay", name: "Qpay", kind: "amount", face_value: 0, calc: "minus" },
    { id: "t20", name: "Талон 20000", kind: "count", face_value: 20000, calc: "minus" },
    { id: "oil", name: "Тос", kind: "amount", face_value: 0, calc: "plus" },
    { id: "x", name: "Тооцохгүй", kind: "amount", face_value: 0, calc: "none" },
  ];
  const r = reportTotals(
    [{ sold: 100, price: 3990 }, { sold: 50.5, price: 5400 }, { sold: 10, price: null }],
    pays,
    { qpay: 100000, t20: 3, oil: 15000, x: 999 },
    500000,
  );
  // 399000 + 272700 = 671700; − 100000 − 60000 + 15000 = 526700
  assert.equal(r.sales, 671700);
  assert.equal(r.cash, 526700);
  assert.equal(r.diff, 26700);
  assert.deepEqual(r.pays.t20, { count: 3, amount: 60000 });
  assert.equal(reportTotals([], [], {}, null).diff, null);
});

test("ААНБ мөр: код, хугацаа, нэмэлт талбар", () => {
  const now = new Date("2026-12-07T02:00:00Z");
  const base = { measured_at: "2026-12-07T01:15:00Z", station_code: "ST1", tank_no: "2", volume_l: 1000, mass_kg: 736.5, density: null, level_mm: null, temp_c: null };
  assert.deepEqual(toReading(base, "C1", now), {
    company_code: "C1", station_code: "ST1", tank_no: "2", measured_at: "2026-12-07T09:15:00+08:00",
    fuel_volume_l: 1000, mass_kg: 736.5, density_kg_m3: 736.5,
  });
  const r = toReading({ ...base, level_mm: 1200, temp_c: 99 }, "C1", now);
  assert.ok(!("error" in r) && r.fuel_level_mm === 1200 && r.temperature_c === undefined);
  assert.match((toReading({ ...base, station_code: null }, "C1", now) as { error: string }).error, /код/);
  assert.ok((toReading({ ...base, measured_at: "2026-11-29T00:00:00Z" }, "C1", now) as { stale?: boolean }).stale);
  assert.equal(ubIso(new Date("2026-12-31T20:00:00Z")), "2027-01-01T04:00:00+08:00");
});

test("савны дугаар: зөвхөн цифр", () => {
  assert.equal(tankNo("Сав-3"), "3");
  assert.equal(tankNo("Сав-3", " 07 "), "07");
  assert.equal(tankNo("Том сав"), "");
  assert.equal(tankNo("Сав-3", "A1"), "");
  const now = new Date("2026-12-07T02:00:00Z");
  const r = toReading({ measured_at: "2026-12-07T01:00:00Z", station_code: "ST1", tank_no: "", volume_l: 1, mass_kg: 1, density: null, level_mm: null, temp_c: null }, "C1", now);
  assert.match((r as { error: string }).error, /цифр/);
});

test("савны таблиц: Excel-ээс хуулсан текст уншина", () => {
  const { points, errors } = parseCalibration("Өндөр\tЛитр\n1\t4\n2\t12\n3\t22\n\n2\t13\n");
  assert.deepEqual(errors, []);
  assert.deepEqual(points, [{ h: 1, l: 4 }, { h: 2, l: 13 }, { h: 3, l: 22 }]);
  assert.equal(parseCalibration("1 4\n2 3").errors.length, 1);
});

test("савны таблиц: өндрөөс литр (интерполяц)", () => {
  const pts = [{ h: 1, l: 4 }, { h: 2, l: 12 }, { h: 3, l: 22 }];
  assert.equal(litersAtHeight(pts, 2), 12);
  assert.equal(litersAtHeight(pts, 2.5), 17);
  assert.equal(litersAtHeight(pts, 0.5), 2);
  assert.equal(litersAtHeight(pts, 3.1), null);
  assert.equal(litersAtHeight([], 1), null);
  // ШТС-2 3-р сав: 146.7 см → 14371 (Excel-тэй адил, бутархайн алдаагүй)
  assert.equal(litersAtHeight([{ h: 146, l: 14283 }, { h: 147, l: 14408 }], 146.7), 14371);
});
