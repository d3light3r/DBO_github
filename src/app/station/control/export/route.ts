import ExcelJS from "exceljs";
import { NextResponse, type NextRequest } from "next/server";
import { fmtDateTime } from "@/lib/time";
import { stationContext } from "@/lib/station-access";
import { loadShiftControl, measureDiff, parseControlFilter, shiftCashDue, shiftNonCash } from "../data";

/** ШТС → Ээлжийн тайлан Excel (хэрэглэгчийн станцууд дотор): Ээлжүүд · Савны зөрүү · Төлбөрийн суваг */
export async function GET(req: NextRequest) {
  const { emp, stations } = await stationContext();
  const f = await parseControlFilter(Object.fromEntries(req.nextUrl.searchParams), stations);
  const { shifts, pays, measures, empName } = await loadShiftControl(emp.organization_id, f);
  const stName = new Map(stations.map((s) => [s.id, s.name]));

  const wb = new ExcelJS.Workbook();
  const money = "#,##0.00";
  const lit = "#,##0.000";

  const ws = wb.addWorksheet("Ээлжүүд");
  ws.columns = [
    { header: "Станц", key: "st", width: 18 },
    { header: "Нээсэн", key: "open", width: 17 },
    { header: "Хаасан", key: "close", width: 17 },
    { header: "Түгээгчид", key: "att", width: 28 },
    { header: "Литр", key: "l", width: 12, style: { numFmt: lit } },
    { header: "Борлуулалт", key: "sales", width: 15, style: { numFmt: money } },
    { header: "Бэлэн бус", key: "nc", width: 15, style: { numFmt: money } },
    { header: "Байх ёстой бэлэн", key: "due", width: 16, style: { numFmt: money } },
    { header: "Тушаасан бэлэн", key: "cash", width: 15, style: { numFmt: money } },
    { header: "Зөрүү", key: "diff", width: 13, style: { numFmt: money } },
  ];
  for (const s of shifts) {
    ws.addRow({
      st: stName.get(s.branch_id) ?? "",
      open: fmtDateTime(s.opened_at),
      close: s.closed_at ? fmtDateTime(s.closed_at) : "",
      att: s.attendant_names?.length ? s.attendant_names.join(", ") : empName.get(s.opened_by) ?? "",
      l: Number(s.sales_liters ?? 0),
      sales: Number(s.sales_amount ?? 0),
      nc: shiftNonCash(s),
      due: shiftCashDue(s),
      cash: Number(s.pay_cash ?? 0),
      diff: Number(s.difference ?? 0),
    });
  }

  const wt = wb.addWorksheet("Савны зөрүү");
  wt.columns = [
    { header: "Станц", key: "st", width: 18 },
    { header: "Огноо", key: "at", width: 17 },
    { header: "Сав", key: "tank", width: 14 },
    { header: "Шатахуун", key: "fuel", width: 16 },
    { header: "Байвал зохих (л)", key: "book", width: 16, style: { numFmt: lit } },
    { header: "Хэмжсэн (л)", key: "l", width: 14, style: { numFmt: lit } },
    { header: "Хувийн жин", key: "sg", width: 11 },
    { header: "Кг", key: "kg", width: 12, style: { numFmt: "#,##0" } },
    { header: "Зөрүү (л)", key: "diff", width: 13, style: { numFmt: lit } },
  ];
  for (const m of measures) {
    wt.addRow({
      st: stName.get(m.branch_id) ?? "",
      at: fmtDateTime(m.measured_at),
      tank: m.tank?.name ?? "",
      fuel: m.tank?.fuel?.name ?? "",
      book: m.book_liters != null ? Number(m.book_liters) : "анхны",
      l: Number(m.liters),
      sg: m.sg != null ? Number(m.sg) : "",
      kg: m.mass_kg ? Number(m.mass_kg) : "",
      diff: measureDiff(m) ?? "",
    });
  }

  const wp = wb.addWorksheet("Төлбөрийн суваг");
  wp.columns = [
    { header: "Станц", key: "st", width: 18 },
    { header: "Суваг", key: "name", width: 22 },
    { header: "Тоо / литр", key: "qty", width: 12, style: { numFmt: "#,##0.###" } },
    { header: "Дүн", key: "amount", width: 15, style: { numFmt: money } },
  ];
  const agg = new Map<string, { st: string; name: string; qty: number; amount: number; kind: string }>();
  for (const p of pays) {
    const k = `${p.branch_id}|${p.pay_name}`;
    const a = agg.get(k) ?? { st: stName.get(p.branch_id) ?? "", name: p.pay_name, qty: 0, amount: 0, kind: p.kind };
    a.qty += Number(p.qty);
    a.amount += Number(p.amount);
    agg.set(k, a);
  }
  for (const a of [...agg.values()].sort((x, y) => x.st.localeCompare(y.st) || y.amount - x.amount)) {
    wp.addRow({ st: a.st, name: a.name, qty: a.kind === "amount" ? "" : a.qty, amount: a.amount });
  }

  for (const sheet of [ws, wt, wp]) {
    sheet.getRow(1).font = { bold: true };
    sheet.views = [{ state: "frozen", ySplit: 1 }];
  }

  const buf = await wb.xlsx.writeBuffer();
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="shts-eelj-${f.from}_${f.to}.xlsx"`,
    },
  });
}
