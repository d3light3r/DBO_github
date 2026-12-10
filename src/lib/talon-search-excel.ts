import "server-only";
import ExcelJS from "exceljs";
import { NextResponse } from "next/server";
import { customerLabel, serialSortKey } from "./talon";
import { customerIdsFor, type TalonRow } from "./talon-query";
import { loadAllTalons, resolveTalonSearch, summarizeTalons } from "./talon-search";
import { fmtDate, fmtDateTime } from "./time";

const MONEY = "#,##0";

/**
 * «Талон шүүх»-ийн Excel: Нийлбэр · Харилцагчаар · Талоноор (дэлгэцийн шүүлттэй яг ижил).
 * fixedBranch — ШТС апп-ын станц; null бол Талон апп (станцаар шүүж болно).
 */
export async function talonSearchExcel(
  org: string,
  sp: Record<string, string | undefined>,
  fixedBranch: string | null,
  stations: { id: string; name: string }[],
): Promise<NextResponse> {
  const r = await resolveTalonSearch(sp, fixedBranch, stations.map((s) => s.id));
  const ids = await customerIdsFor(org, r.f.cq);
  const rows = (await loadAllTalons<TalonRow & { customer_id: string }>(org, r.f, ids, undefined, 200000)).sort(
    (a, b) => (a.redeemed_date ?? "").localeCompare(b.redeemed_date ?? "") || serialSortKey(a.serial).localeCompare(serialSortKey(b.serial)),
  );
  const { amt, byType, custRows, sumCnt, sumAmt } = summarizeTalons(rows, r.types);
  const stName = stations.find((s) => s.id === r.f.branch)?.name ?? (fixedBranch ? stations.find((s) => s.id === fixedBranch)?.name : "") ?? "";
  const title = `Ашигласан талон · ${r.period}${stName ? ` · ${stName}` : " · бүх станц"}`;

  const wb = new ExcelJS.Workbook();
  const head = (ws: ExcelJS.Worksheet, cols: number) => {
    ws.spliceRows(1, 0, [title], []);
    ws.mergeCells(1, 1, 1, Math.max(cols, 1));
    ws.getRow(1).font = { bold: true, size: 12 };
    ws.getRow(3).font = { bold: true };
    ws.views = [{ state: "frozen", ySplit: 3 }];
  };

  // ---- Нийлбэр ----
  const s1 = wb.addWorksheet("Нийлбэр");
  s1.columns = [
    { header: "Төрөл", key: "t", width: 10 },
    { header: "Нэрлэсэн үнэ", key: "face", width: 14, style: { numFmt: MONEY } },
    { header: "Ширхэг", key: "n", width: 10, style: { numFmt: MONEY } },
    { header: "Дүн", key: "sum", width: 16, style: { numFmt: MONEY } },
  ];
  for (const t of byType) s1.addRow({ t: t.prefix, face: t.amount, n: t.cnt, sum: t.cnt * t.amount });
  s1.addRow({ t: "Нийт", n: sumCnt, sum: sumAmt }).font = { bold: true };
  head(s1, 4);

  // ---- Харилцагчаар ----
  const s2 = wb.addWorksheet("Харилцагчаар");
  s2.columns = [
    { header: "№", key: "no", width: 6 },
    { header: "Харилцагч", key: "name", width: 32 },
    { header: "Регистр", key: "reg", width: 13 },
    ...r.types.flatMap((x) => [
      { header: `${x} ш`, key: `${x}n`, width: 9, style: { numFmt: MONEY } },
      { header: `${x} дүн`, key: `${x}s`, width: 14, style: { numFmt: MONEY } },
    ]),
    { header: "Нийт ш", key: "n", width: 10, style: { numFmt: MONEY } },
    { header: "Нийт дүн", key: "sum", width: 16, style: { numFmt: MONEY } },
  ];
  custRows.forEach((c, i) => {
    const row: Record<string, string | number> = { no: i + 1, name: c.label, reg: c.register, n: c.n, sum: c.sum };
    for (const x of r.types) {
      row[`${x}n`] = c.cnt.get(x) ?? 0;
      row[`${x}s`] = (c.cnt.get(x) ?? 0) * amt(x);
    }
    s2.addRow(row);
  });
  const tot: Record<string, string | number> = { name: "Нийт", n: sumCnt, sum: sumAmt };
  for (const t of byType) {
    tot[`${t.prefix}n`] = t.cnt;
    tot[`${t.prefix}s`] = t.cnt * t.amount;
  }
  s2.addRow(tot).font = { bold: true };
  head(s2, 5 + r.types.length * 2);

  // ---- Талоноор ----
  const s3 = wb.addWorksheet("Талоноор");
  s3.columns = [
    { header: "№", key: "no", width: 7 },
    { header: "Сериал", key: "serial", width: 13 },
    { header: "Дүн", key: "amount", width: 11, style: { numFmt: MONEY } },
    { header: "Харилцагч", key: "customer", width: 30 },
    { header: "Регистр", key: "reg", width: 13 },
    { header: "Зарсан огноо", key: "sold", width: 13 },
    { header: "Оруулсан огноо", key: "redeemed", width: 14 },
    { header: "Станц", key: "branch", width: 18 },
    { header: "Ажилтан", key: "emp", width: 22 },
    { header: "Бүртгэсэн цаг", key: "rec", width: 17 },
  ];
  rows.forEach((t, i) =>
    s3.addRow({
      no: i + 1,
      serial: t.serial,
      amount: Number(t.denomination),
      customer: customerLabel(t.customer),
      reg: t.customer?.register ?? "",
      sold: t.sold_date ? fmtDate(t.sold_date) : "",
      redeemed: t.redeemed_date ? fmtDate(t.redeemed_date) : "",
      branch: t.branch?.name ?? "",
      emp: t.redeemer?.full_name ?? "",
      rec: t.redeemed_recorded_at ? fmtDateTime(t.redeemed_recorded_at) : "",
    }),
  );
  head(s3, 10);

  const buf = await wb.xlsx.writeBuffer();
  const name = r.bySerial ? `talon-${r.f.serial}` : `talon-${r.from}_${r.to}`;
  return new NextResponse(buf as ArrayBuffer, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${name}.xlsx"`,
    },
  });
}
