import { test } from "node:test";
import assert from "node:assert/strict";
import ExcelJS from "exceljs";
import { readXlsx, shiftFormula, serialDate, colNum, type XBook, type XCell, type XSheet } from "../src/lib/xlsx-lite";
import { classify, parseStationReport, sumRefs } from "../src/lib/station-import";
import { buildPlan, guessMapping, normCompany, paySources, previewDay, type ImportSetup } from "../src/lib/station-import-plan";

// ---------------- xlsx-lite ----------------

test("shared formula: харьцангуй хаяг шилжинэ, $ ба хуудасны нэр хөдлөхгүй", () => {
  assert.equal(shiftFormula("X15-V15-T15", 0, 11), "X26-V26-T26");
  assert.equal(shiftFormula("SUMIFS($G$7:$G$41,$F$7:$F$41,J7)", 0, 3), "SUMIFS($G$7:$G$41,$F$7:$F$41,J10)");
  assert.equal(shiftFormula("'Qpay-1'!B11+'хаан-70226039'!H11", 1, 2), "'Qpay-1'!C13+'хаан-70226039'!I13");
  assert.equal(shiftFormula('IF(A1>0,"B2",C3)', 0, 1), 'IF(A2>0,"B2",C4)');
});

test("Excel serial огноо", () => {
  assert.equal(serialDate(46341), "2026-11-15");
  assert.equal(serialDate(12), null);
});

test("readXlsx: exceljs-ээр бичсэн файлын утга, томьёо, текст", async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Qpay-1");
  ws.getCell("A1").value = "Сар өдөр";
  ws.getCell("B2").value = 12.5;
  ws.getCell("C2").value = { formula: "B2*2", result: 25 };
  ws.getCell("D2").value = "Тест & <ок>";
  const raw = new Uint8Array(await wb.xlsx.writeBuffer());
  const buf = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
  const book = await readXlsx(buf);
  const s = book.sheets[0];
  assert.equal(s.name, "Qpay-1");
  assert.deepEqual(s.cells.get("B2"), { v: 12.5 });
  assert.deepEqual(s.cells.get("C2"), { v: 25, f: "B2*2" });
  assert.equal(s.cells.get("D2")?.v, "Тест & <ок>");
  assert.equal(s.cells.get("A1")?.v, "Сар өдөр");
});

// ---------------- Томьёо, ангилал ----------------

test("sumRefs: лавлагаа ба тогтмол", () => {
  assert.deepEqual(sumRefs("'Qpay-2'!H23+'Qpay-1'!H23"), {
    refs: [
      { sheet: "Qpay-2", col: 8, row: 23, sign: 1 },
      { sheet: "Qpay-1", col: 8, row: 23, sign: 1 },
    ],
    constant: 0,
  });
  assert.deepEqual(sumRefs("'Гэрээт'!K20+Мобайл!B3-2900")?.constant, -2900);
  assert.equal(sumRefs("X26-V26"), null); // энэ хуудасны нүд
  assert.equal(sumRefs("SUM('A'!B1:B3)"), null);
});

test("сувгийн ангилал", () => {
  assert.equal(classify("Бэлнээр"), "cash");
  assert.equal(classify("Бэлэн борлуулалт"), "cash");
  assert.equal(classify("Цахим карт"), "card");
  assert.equal(classify("Агуулахруу"), "transfer");
  assert.equal(classify("ШТС-2 руу"), "transfer");
  assert.equal(classify("Сав сулласан"), "transfer");
  assert.equal(classify("Актаар"), "act");
  assert.equal(classify("Дотоодын хэрэгцээнд"), "internal");
  assert.equal(classify("Гэрээтээр"), "contract");
});

test("харилцагчийн нэр харьцуулах", () => {
  assert.equal(normCompany("Нефть проект ХХК"), normCompany("«Нефть  проект» ххк"));
});

// ---------------- Бүтэн урсгал: жижиг ажлын ном ----------------

function sheet(name: string, cells: Record<string, number | string | [number | string | null, string]>): XSheet {
  const m = new Map<string, XCell>();
  let maxRow = 0;
  let maxCol = 0;
  for (const [a, v] of Object.entries(cells)) {
    const col = colNum(a.replace(/\d+$/, ""));
    const row = Number(a.replace(/^[A-Z]+/, ""));
    m.set(a, Array.isArray(v) ? { v: v[0], f: v[1] } : { v });
    maxRow = Math.max(maxRow, row);
    maxCol = Math.max(maxCol, col);
  }
  return { name, cells: m, maxRow, maxCol };
}

// 2026-11-01 = 46327, 11-02 = 46328
const book: XBook = {
  sheets: [
    sheet("1-р сав ДТ", {
      A1: "Сар өдөр", B1: "Эхний үлдэгдэл", G1: "Орлого", J1: "Зарлага", AB1: "Байвал зохих", AD1: "Эцсийн үлдэгдэл", AM1: "Тоолуурын заалт", AS1: "Ажил хүлээлцсэн",
      J2: "Бэлнээр", L2: "Qpay", N2: "Гэрээтээр", P2: "Талоноор", X2: "Бүгд", Z2: "Залин", AA2: "Агуулахруу", AM2: "Хошуу-1",
      E3: "Литр", G3: "Литр", AB3: "Литр", AD3: "Өндөр", AE3: "Хувийн жин", AF3: "Температур", AG3: "Литр", AM3: "Ээлжийн эхэнд", AN3: "Ээлжийн эцэст",
      A4: 46327, G4: 1000, J4: [40, "X4-L4-N4-P4"], L4: [30, "'Qpay-1'!B4"], N4: [20, "'Гэрээт ДТ'!K7"], P4: [10, "'Талон'!H4"], X4: 100, Z4: 5, AA4: 50,
      AB4: 850, AD4: 100.5, AE4: 0.84, AF4: 5, AG4: 848, AM4: 1000, AN4: 1105, AS4: "Б.Бат", AT4: "Д.Дорж",
      A5: 46328, J5: [0, "X5"], L5: [0, "'Qpay-1'!B5"], X5: 0, AB5: 848, AD5: 100.5, AE5: 0.84, AG5: 848, AM5: 1105, AN5: 1105, AS5: "Д.Дорж",
      A6: "ДҮН",
    }),
    sheet("Qpay-1", { A4: 46327, B4: 30, C4: 5000, D4: 150000, A5: 46328, C5: 5000 }),
    sheet("Талон", { C2: 50000, D2: 20000, E2: 10000, A4: 46327, D4: 1, E4: 3, F4: 50000, G4: 5000, H4: 10 }),
    sheet("Гэрээт ДТ", {
      C5: "Компанийн нэр", D5: "Жолоочийн нэр", E5: "Машины дугаар", F5: "Он сар", G6: "Литр", H6: "Нэгж үнэ", I6: "Үнийн дүн", J6: "огноо", K6: "литр",
      C7: "Нефть проект ХХК", D7: "Бат", E7: "1234УБА", F7: 46327, G7: 12, H7: 5000, I7: 60000, J7: 46327, K7: [20, "SUMIFS($G$7:$G$9,$F$7:$F$9,J7)"],
      C8: "Акума ХХК", D8: "Дорж", F8: 46327, G8: 8, H8: 5000, I8: 40000,
    }),
    sheet("Үнэ өөрчлөх акт", { G2: "2026.11.02", C4: "ГТБ-ний нэр", D4: "Хошууны дугаар", E4: "Эцсийн заалт", F4: "Хуучин үнэ", G4: "Шинэ үнэ", C5: "ДТ", D5: "1", E5: 1105, F5: 5000, G5: 5200 }),
  ],
};

const setup: ImportSetup = {
  stationId: "st1",
  stationName: "ШТС-1",
  tanks: [{ id: "t1", name: "1-р сав", fuelId: "dt", fuelName: "ДТ", price: 5000 }],
  nozzles: [{ id: "n1", name: "1", tankId: "t1", lastEnd: 1000 }],
  payTypes: [
    { id: "q1", name: "Qpay 1", kind: "amount", face_value: 0, per_product: true, source: null },
    { id: "t20", name: "Талон 20000", kind: "count", face_value: 20000, per_product: true, source: null },
    { id: "gr", name: "Гэрээт", kind: "amount", face_value: 0, per_product: true, source: "contract" },
  ],
  customers: [
    { id: "c1", name: "Нефть проект ХХК" },
    { id: "c2", name: "Акума ХХК" },
  ],
  units: [{ id: "w1", name: "Агуулах", is_station: false, tanks: [] }],
  employees: [{ id: "e1", name: "Б.Бат" }],
};

test("тайлан задлах: хошуу, хэмжилт, суваг, талон, гэрээт, акт", () => {
  const rep = parseStationReport(book);
  assert.deepEqual(rep.issues, []);
  assert.deepEqual(rep.dates, ["2026-11-01", "2026-11-02"]);
  const t = rep.tanks[0];
  assert.deepEqual(t.nozzleLabels, ["Хошуу-1"]);
  const d = t.days[0];
  assert.deepEqual(d.nozzles, [{ start: 1000, end: 1105 }]);
  assert.equal(d.endL, 848);
  assert.equal(d.endSg, 0.84);
  assert.equal(d.expectedL, 850);
  assert.equal(d.receiptL, 1000);
  assert.equal(d.price, 5000);
  assert.deepEqual(d.attendants, ["Б.Бат", "Д.Дорж"]);
  const by = Object.fromEntries(d.channels.map((c) => [c.kind, c]));
  assert.deepEqual(by.qpay.parts, [{ source: "Qpay-1", liters: 30, price: 5000, amount: 150000 }]);
  // Талон: 1×20000 + 3×10000 = 50000 → дэвсгэртээр
  assert.deepEqual(by.talon.parts.map((p) => [p.source, p.count]), [["Талон 10000", 3], ["Талон 20000", 1]]);
  assert.deepEqual(by.contract.regs?.map((r) => [r.company, r.liters]), [["Нефть проект ХХК", 12], ["Акума ХХК", 8]]);
  assert.equal(by.test.liters, 5);
  assert.equal(by.transfer.liters, 50);
  assert.deepEqual(rep.priceActs[0].rows[0], { product: "ДТ", nozzle: "1", reading: 1105, oldPrice: 5000, newPrice: 5200 });
});

test("тааруулалт ба төлөвлөгөө", () => {
  const rep = parseStationReport(book);
  const map = guessMapping(rep, setup);
  assert.equal(map.tanks["1-р сав ДТ"], "t1");
  assert.equal(map.nozzles["1-р сав ДТ#0"], "n1");
  assert.equal(map.pays["Qpay-1"], "q1");
  assert.equal(map.pays["Талон 20000"], "t20");
  assert.equal(map.pays["Талон 10000"], "new");
  assert.equal(map.transfers["Агуулахруу"].to, "w1");
  assert.deepEqual(paySources(rep).map((s) => s.source), ["Qpay-1", "Талон 10000", "Талон 20000"]);

  const plan = buildPlan(rep, setup, map);
  assert.deepEqual(plan.errors, []);
  assert.equal(plan.days.length, 2);
  const [d1, d2] = plan.days;
  assert.deepEqual(d1.readings, [{ nozzle_id: "n1", start: 1000, end: 1105, price: 5000, test: 5 }]);
  assert.deepEqual(d1.attendant_ids, ["e1"]);
  assert.deepEqual(d1.receipts, [{ tank_id: "t1", liters: 1000 }]);
  assert.deepEqual(d1.tanks[0], { tank_id: "t1", liters: 848, height: 100.5, sg: 0.84, temp: 5, book: 850 });
  assert.deepEqual(
    d1.moves.map((m) => [m.kind, m.liters, m.contract_customer_id ?? m.target ?? ""]),
    [["contract", 12, "c1"], ["contract", 8, "c2"], ["test", 5, ""], ["transfer", 50, "w1"]],
  );
  assert.deepEqual(
    d1.pays.map((p) => [p.pay, p.qty]),
    [["q1", 150000], ["new:Талон 10000", 3], ["t20", 1]],
  );
  // 11/02: үнэ өөрчлөх акт — заалт ээлжийн төгсгөлд
  assert.deepEqual(d2.readings[0].change, { reading: 1105, oldPrice: 5000 });
  assert.equal(d2.readings[0].price, 5200);

  // Урьдчилан харах: 100 л × 5000 = 500000; бэлэн бус = qpay 150000 + талон 50000 + гэрээт (бүртгэлийн дүн) 100000
  const pv = previewDay(d1, setup, { "Талон 10000": { name: "Талон 10000", kind: "count", face: 10000 } });
  assert.equal(pv.salesL, 100);
  assert.equal(pv.sales, 500000);
  assert.equal(pv.nonCash, 300000);
  assert.equal(pv.cash, 200000);
});

test("төлөвлөгөө: бүртгэлгүй гэрээт харилцагч бол алдаа", () => {
  const rep = parseStationReport(book);
  const s2 = { ...setup, customers: [setup.customers[0]] };
  const plan = buildPlan(rep, s2, guessMapping(rep, s2));
  assert.ok(plan.errors.some((e) => e.includes("Акума ХХК")));
});
