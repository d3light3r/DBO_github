import Link from "next/link";
import { Kpi } from "@/app/app/dashboard/kpi";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadStationSetup, tankStatuses, type TankStatus } from "@/lib/station";
import { fmtLiters, fmtMoney, round2, round3 } from "@/lib/station-calc";
import { addDays, fmtDate, fmtDateTime } from "@/lib/time";
import type { Employee, FuelReceipt } from "@/lib/types";
import { ControlFilterBar } from "./filter";
import {
  type ControlFilter,
  hoursOpen,
  loadShiftControl,
  measureDiff,
  nowMs,
  OPEN_ALERT_HOURS,
  shiftCashDue,
  shiftNonCash,
  ubDate,
} from "./data";

const tone = (d: number) => (d < 0 ? "font-semibold text-brand" : d > 0 ? "text-amber-600" : "text-gray-400");
const signed = (d: number, fmt: (n: number) => string) => (d === 0 ? "—" : `${d > 0 ? "+" : ""}${fmt(d)}`);

type ReadingRow = { liters: number | null; amount: number | null; nozzle: { tank: { fuel_type_id: string } | null } | null };

/**
 * ШТС → Ээлжийн тайлан (станцын цэс): сонгосон станц (эсвэл бүх станц)-ын ээлж, бэлэн мөнгө,
 * шатахууны төрлөөр, савны үлдэгдэл ба зөрүү, төлбөрийн суваг, түлш хүлээн авалт
 */
export async function ShiftReport({ emp, stations, f }: { emp: Employee; stations: { id: string; name: string; is_active: boolean }[]; f: ControlFilter }) {
  const { shifts, openShifts, pays, measures, empName } = await loadShiftControl(emp.organization_id, f);
  const stName = new Map(stations.map((s) => [s.id, s.name]));
  const shown = stations.filter((s) => f.ids.includes(s.id));

  // ---- Нэгтгэл ----
  const sum = (pick: (s: (typeof shifts)[number]) => number) => round2(shifts.reduce((a, s) => a + pick(s), 0));
  const sales = sum((s) => Number(s.sales_amount ?? 0));
  const liters = round3(shifts.reduce((a, s) => a + Number(s.sales_liters ?? 0), 0));
  const due = sum(shiftCashDue);
  const deposited = sum((s) => Number(s.pay_cash ?? 0));
  const shortage = sum((s) => Math.min(0, Number(s.difference ?? 0)));
  const surplus = sum((s) => Math.max(0, Number(s.difference ?? 0)));

  // ---- Станц бүрээр ----
  const byStation = shown.map((st) => {
    const list = shifts.filter((s) => s.branch_id === st.id);
    const ms = measures.filter((m) => m.branch_id === st.id);
    return {
      st,
      count: list.length,
      liters: round3(list.reduce((a, s) => a + Number(s.sales_liters ?? 0), 0)),
      sales: round2(list.reduce((a, s) => a + Number(s.sales_amount ?? 0), 0)),
      due: round2(list.reduce((a, s) => a + shiftCashDue(s), 0)),
      deposited: round2(list.reduce((a, s) => a + Number(s.pay_cash ?? 0), 0)),
      diff: round2(list.reduce((a, s) => a + Number(s.difference ?? 0), 0)),
      tankDiff: round3(ms.reduce((a, m) => a + (measureDiff(m) ?? 0), 0)),
      lastClosed: list[0]?.closed_at ?? null,
      open: openShifts.find((o) => o.branch_id === st.id) ?? null,
    };
  });

  // ---- Анхааруулга ----
  const now = nowMs();
  const longOpen = openShifts.filter((o) => hoursOpen(o.opened_at, now) >= OPEN_ALERT_HOURS);
  const noShiftOnLastDay = shown.filter((st) => st.is_active && !shifts.some((s) => s.branch_id === st.id && ubDate(s.closed_at!) === f.to) && !openShifts.some((o) => o.branch_id === st.id));

  // ---- Төлбөрийн суваг ----
  const channels = new Map<string, { kind: string; qty: number; amount: number; byStation: Map<string, number> }>();
  for (const p of pays) {
    const c = channels.get(p.pay_name) ?? { kind: p.kind, qty: 0, amount: 0, byStation: new Map() };
    c.qty = round3(c.qty + Number(p.qty));
    c.amount = round2(c.amount + Number(p.amount));
    c.byStation.set(p.branch_id, round2((c.byStation.get(p.branch_id) ?? 0) + Number(p.amount)));
    channels.set(p.pay_name, c);
  }
  const channelRows = [...channels].sort((a, b) => b[1].amount - a[1].amount);
  const multi = shown.length > 1;
  const unit = (kind: string) => (kind === "count" ? "ш" : kind === "liters" ? "л" : "");

  const tankRows = measures.filter((m) => m.book_liters != null);
  const firstMeasures = measures.length - tankRows.length;

  // ---- Шатахууны төрлөөр, савны үлдэгдэл, түлш хүлээн авалт ----
  const db = createAdminClient();
  const [{ data: rd }, { data: rc }, { data: fu }] = await Promise.all([
    shifts.length
      ? db.from("shift_readings").select("liters, amount, nozzle:station_nozzles(tank:station_tanks(fuel_type_id))").in("shift_id", shifts.slice(0, 300).map((s) => s.id))
      : Promise.resolve({ data: [] }),
    db.from("fuel_receipts").select("*").in("branch_id", f.ids.length ? f.ids : [""]).gte("received_at", `${f.from}T00:00:00+08:00`).lt("received_at", `${addDays(f.to, 1)}T00:00:00+08:00`).order("received_at", { ascending: false }),
    db.from("fuel_types").select("id, name").eq("organization_id", emp.organization_id),
  ]);
  const fuelName = new Map((fu ?? []).map((x) => [x.id as string, x.name as string]));
  const byFuel = new Map<string, { liters: number; amount: number }>();
  for (const r of (rd ?? []) as unknown as ReadingRow[]) {
    const fid = r.nozzle?.tank?.fuel_type_id ?? "?";
    const cur = byFuel.get(fid) ?? { liters: 0, amount: 0 };
    byFuel.set(fid, { liters: round3(cur.liters + Number(r.liters ?? 0)), amount: round2(cur.amount + Number(r.amount ?? 0)) });
  }
  const receipts = (rc ?? []) as FuelReceipt[];
  const tankState: { station: string; s: TankStatus }[] = [];
  for (const st of shown) {
    const { tanks } = await loadStationSetup(emp.organization_id, st.id);
    for (const s of await tankStatuses(st.id, tanks)) tankState.push({ station: st.name, s });
  }
  const tankLabel = new Map(tankState.map(({ s }) => [s.tank.id, `${s.tank.name} · ${s.tank.fuel.name}`]));

  return (
    <div className="space-y-6">
      <ControlFilterBar
        title={multi ? "Ээлжийн тайлан · бүх станц" : "Ээлжийн тайлан"}
        f={f}
        stations={stations}
        extra={<a href={`/station/control/export?${f.qs}`} className="btn-ghost">⬇ Excel</a>}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        <Kpi label="Борлуулалтын нийт дүн" value={fmtMoney(sales)} hint={`${shifts.length} ээлж`} />
        <Kpi label="Литр" value={fmtLiters(liters)} />
        <Kpi label="Байх ёстой бэлэн" value={fmtMoney(due)} tone="text-gray-700" />
        <Kpi label="Тушаасан бэлэн" value={fmtMoney(deposited)} tone="text-gray-700" />
        <Kpi label="Дутагдал" value={fmtMoney(Math.abs(shortage))} tone={shortage < 0 ? "text-brand" : "text-emerald-600"} />
        <Kpi label="Илүүдэл" value={fmtMoney(surplus)} tone={surplus > 0 ? "text-amber-600" : "text-gray-400"} />
      </div>

      {(longOpen.length > 0 || noShiftOnLastDay.length > 0) && (
        <section className="card space-y-1 border-l-4 border-amber-400 text-sm">
          <h3 className="font-semibold">⚠ Анхааруулга</h3>
          {longOpen.map((o) => (
            <p key={o.id}>
              <b>{stName.get(o.branch_id)}</b>: ээлж {fmtDateTime(o.opened_at)}-аас хойш <b className="text-brand">{hoursOpen(o.opened_at, now)} цаг</b> нээлттэй
              {o.attendant_names?.length ? ` · ${o.attendant_names.join(", ")}` : ""}
            </p>
          ))}
          {noShiftOnLastDay.length > 0 && (
            <p>
              {fmtDate(f.to)}-нд хаагдсан ээлжгүй (нээлттэй ч биш): <b>{noShiftOnLastDay.map((s) => s.name).join(", ")}</b>
            </p>
          )}
        </section>
      )}

      {/* Станц бүрээр */}
      {multi && (
      <section className="card overflow-x-auto p-0">
        <h3 className="px-3 pt-3 font-semibold">Станц бүрээр</h3>
        <table className="table">
          <thead>
            <tr>
              <th>Станц</th><th>Одоо</th><th className="text-right">Ээлж</th><th className="text-right">Литр</th><th className="text-right">Борлуулалт</th>
              <th className="text-right">Байх ёстой бэлэн</th><th className="text-right">Тушаасан</th><th className="text-right">Бэлэн зөрүү</th><th className="text-right">Савны зөрүү</th>
            </tr>
          </thead>
          <tbody>
            {byStation.map((r) => (
              <tr key={r.st.id}>
                <td><Link href={`/station/${r.st.id}/report?from=${f.from}&to=${f.to}&station=${r.st.id}`} className="font-medium hover:text-brand">{r.st.name}</Link></td>
                <td className="text-xs">
                  {r.open ? (
                    <span className={`rounded-full px-2 py-0.5 ${hoursOpen(r.open.opened_at, now) >= OPEN_ALERT_HOURS ? "bg-red-100 text-brand" : "bg-emerald-100 text-emerald-700"}`}>
                      Нээлттэй · {hoursOpen(r.open.opened_at, now)} ц
                    </span>
                  ) : (
                    <span className="text-gray-400">Хаалттай{r.lastClosed ? ` · ${fmtDateTime(r.lastClosed)}` : ""}</span>
                  )}
                </td>
                <td className="text-right tabular-nums">{r.count}</td>
                <td className="text-right tabular-nums">{fmtLiters(r.liters)}</td>
                <td className="text-right tabular-nums">{fmtMoney(r.sales)}</td>
                <td className="text-right tabular-nums">{fmtMoney(r.due)}</td>
                <td className="text-right tabular-nums">{fmtMoney(r.deposited)}</td>
                <td className={`text-right tabular-nums ${tone(r.diff)}`}>{signed(r.diff, fmtMoney)}</td>
                <td className={`text-right tabular-nums ${tone(r.tankDiff)}`}>{signed(r.tankDiff, fmtLiters)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      )}
      {!multi && byStation[0]?.open && (
        <p className="card text-sm">
          <b>Нээлттэй ээлж:</b> {fmtDateTime(byStation[0].open.opened_at)}-аас ({hoursOpen(byStation[0].open.opened_at, now)} цаг)
          {byStation[0].open.attendant_names?.length ? ` · ${byStation[0].open.attendant_names.join(", ")}` : ""}
        </p>
      )}

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="card overflow-x-auto p-0">
          <h3 className="px-3 pt-3 font-semibold">Шатахууны төрлөөр</h3>
          <table className="table">
            <thead><tr><th>Шатахуун</th><th className="text-right">Литр</th><th className="text-right">Дүн</th></tr></thead>
            <tbody>
              {[...byFuel].map(([fid, v]) => (
                <tr key={fid}><td>{fuelName.get(fid) ?? "—"}</td><td className="text-right tabular-nums">{fmtLiters(v.liters)}</td><td className="text-right tabular-nums">{fmtMoney(v.amount)}</td></tr>
              ))}
              {byFuel.size === 0 && <tr><td colSpan={3} className="py-6 text-center text-gray-400">Хаагдсан ээлж алга</td></tr>}
            </tbody>
          </table>
        </section>

        <section className="card overflow-x-auto p-0">
          <h3 className="px-3 pt-3 font-semibold">Савны үлдэгдэл (одоо)</h3>
          <table className="table">
            <thead><tr><th>Сав</th><th className="text-right">Дансаар</th><th className="text-right">Сүүлийн хэмжилт</th></tr></thead>
            <tbody>
              {tankState.map(({ station, s }) => (
                <tr key={s.tank.id}>
                  <td>{s.tank.name} <span className="text-xs text-gray-400">· {s.tank.fuel.name}{multi ? ` · ${station}` : ""}</span></td>
                  <td className="text-right tabular-nums">{fmtLiters(s.book)}</td>
                  <td className="text-right tabular-nums">
                    {s.lastMeasured ? <>{fmtLiters(s.lastMeasured.liters)}<span className="block text-[11px] text-gray-400">{fmtDateTime(s.lastMeasured.at)}</span></> : "—"}
                  </td>
                </tr>
              ))}
              {tankState.length === 0 && <tr><td colSpan={3} className="py-6 text-center text-gray-400">Сав тохируулаагүй</td></tr>}
            </tbody>
          </table>
        </section>
      </div>

      {/* Бүх ээлж */}
      <section className="card overflow-x-auto p-0">
        <h3 className="px-3 pt-3 font-semibold">Ээлжүүд</h3>
        <table className="table">
          <thead>
            <tr>
              {multi && <th>Станц</th>}
              <th>Нээсэн · Хаасан</th><th>Түгээгчид</th><th className="text-right">Литр</th><th className="text-right">Борлуулалт</th>
              <th className="text-right">Бэлэн бус</th><th className="text-right">Байх ёстой бэлэн</th><th className="text-right">Тушаасан</th><th className="text-right">Зөрүү</th><th></th>
            </tr>
          </thead>
          <tbody>
            {shifts.map((s) => {
              const d = Number(s.difference ?? 0);
              return (
                <tr key={s.id} className={d < 0 ? "bg-red-50/60" : ""}>
                  {multi && <td className="font-medium">{stName.get(s.branch_id)}</td>}
                  <td className="whitespace-nowrap text-xs">{fmtDateTime(s.opened_at)}<span className="block text-gray-400">{s.closed_at ? fmtDateTime(s.closed_at) : ""}</span></td>
                  <td className="text-xs">
                    {s.attendant_names?.length ? s.attendant_names.join(", ") : empName.get(s.opened_by) ?? ""}
                    {s.closed_by && <span className="block text-gray-400">хаасан: {empName.get(s.closed_by)}</span>}
                  </td>
                  <td className="text-right tabular-nums">{fmtLiters(Number(s.sales_liters))}</td>
                  <td className="text-right tabular-nums">{fmtMoney(Number(s.sales_amount))}</td>
                  <td className="text-right tabular-nums">{fmtMoney(shiftNonCash(s))}</td>
                  <td className="text-right tabular-nums">{fmtMoney(shiftCashDue(s))}</td>
                  <td className="text-right tabular-nums">{fmtMoney(Number(s.pay_cash ?? 0))}</td>
                  <td className={`text-right tabular-nums ${tone(d)}`}>{signed(d, fmtMoney)}</td>
                  <td><Link href={`/station/${s.branch_id}/shift/${s.id}?from=${f.from}&to=${f.to}${multi ? "&back=all" : ""}`} className="text-sm text-brand">Дэлгэрэнгүй</Link></td>
                </tr>
              );
            })}
            {shifts.length === 0 && <tr><td colSpan={multi ? 10 : 9} className="py-8 text-center text-gray-400">Энэ хугацаанд хаагдсан ээлж алга</td></tr>}
          </tbody>
        </table>
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        {/* Савны зөрүү */}
        <section className="card overflow-x-auto p-0">
          <h3 className="px-3 pt-3 font-semibold">Савны хэмжилтийн зөрүү</h3>
          <table className="table">
            <thead>
              <tr>
                <th>Огноо · Сав</th><th className="text-right">Байвал зохих</th><th className="text-right">Хэмжсэн</th><th className="text-right">Зөрүү (л)</th><th className="text-right">Зөрүү (кг)</th>
              </tr>
            </thead>
            <tbody>
              {tankRows.map((m) => {
                const d = measureDiff(m) ?? 0;
                const sg = m.sg != null ? Number(m.sg) : null;
                const dKg = sg ? Math.round(d * sg) : null;
                return (
                  <tr key={m.id}>
                    <td className="text-xs">
                      {fmtDateTime(m.measured_at)}
                      <span className="block text-sm text-gray-900">
                        {multi ? `${stName.get(m.branch_id)} · ` : ""}{m.tank?.name} <span className="text-xs text-gray-400">· {m.tank?.fuel?.name}</span>
                      </span>
                    </td>
                    <td className="text-right tabular-nums">{fmtLiters(Number(m.book_liters))}</td>
                    <td className="text-right tabular-nums">
                      {fmtLiters(Number(m.liters))}
                      {m.mass_kg ? <span className="block text-[11px] text-gray-400">{Number(m.mass_kg).toLocaleString("en-US")} кг{sg ? ` · ${sg}` : ""}</span> : null}
                    </td>
                    <td className={`text-right tabular-nums ${tone(d)}`}>{signed(d, fmtLiters)}</td>
                    <td className={`text-right tabular-nums ${tone(dKg ?? 0)}`}>{dKg == null ? "—" : signed(dKg, (n) => `${n.toLocaleString("en-US")} кг`)}</td>
                  </tr>
                );
              })}
              {tankRows.length === 0 && <tr><td colSpan={5} className="py-6 text-center text-gray-400">Хэмжилт алга</td></tr>}
            </tbody>
          </table>
          <p className="px-3 pb-3 text-[11px] text-gray-400">
            Зөрүү = хэмжсэн − байвал зохих (өмнөх хэмжилт + хүлээн авсан − борлуулсан). Хасах бол дутагдал.
            {firstMeasures > 0 && ` Анхны хэмжилт (харьцуулах өмнөх үлдэгдэлгүй) ${firstMeasures} мөрийг тооцоогүй.`}
          </p>
        </section>

        {/* Төлбөрийн суваг */}
        <section className="card overflow-x-auto p-0">
          <h3 className="px-3 pt-3 font-semibold">Төлбөрийн сувгаар</h3>
          <table className="table">
            <thead>
              <tr>
                <th>Суваг</th><th className="text-right">Тоо / литр</th><th className="text-right">Дүн</th>
                {multi && shown.map((s) => <th key={s.id} className="text-right">{s.name}</th>)}
              </tr>
            </thead>
            <tbody>
              {channelRows.map(([name, c]) => (
                <tr key={name}>
                  <td>{name}</td>
                  <td className="text-right tabular-nums text-gray-500">{c.kind === "amount" ? "" : `${c.qty.toLocaleString("en-US")} ${unit(c.kind)}`}</td>
                  <td className="text-right font-medium tabular-nums">{fmtMoney(c.amount)}</td>
                  {multi && shown.map((s) => <td key={s.id} className="text-right tabular-nums text-gray-600">{c.byStation.get(s.id) ? fmtMoney(c.byStation.get(s.id)!) : "—"}</td>)}
                </tr>
              ))}
              {channelRows.length > 0 && (
                <tr className="border-t-2">
                  <td className="font-semibold">Тушаасан бэлэн</td>
                  <td></td>
                  <td className="text-right font-semibold tabular-nums">{fmtMoney(deposited)}</td>
                  {multi && shown.map((s) => <td key={s.id} className="text-right tabular-nums text-gray-600">{fmtMoney(byStation.find((r) => r.st.id === s.id)?.deposited ?? 0)}</td>)}
                </tr>
              )}
              {channelRows.length === 0 && <tr><td colSpan={3 + (multi ? shown.length : 0)} className="py-6 text-center text-gray-400">Төлбөрийн задаргаа алга</td></tr>}
            </tbody>
          </table>
          <p className="px-3 pb-3 text-[11px] text-gray-400">Банкны хуулга (Qpay, терминал), талоны бүртгэлтэй тулгахад ашиглана.</p>
        </section>
      </div>

      <section className="card overflow-x-auto p-0">
        <h3 className="px-3 pt-3 font-semibold">Түлш хүлээн авалт</h3>
        <table className="table">
          <thead><tr><th>Огноо</th>{multi && <th>Станц</th>}<th>Сав</th><th className="text-right">Литр</th><th>Падаан</th><th>Нийлүүлэгч</th><th>Хүлээн авсан</th></tr></thead>
          <tbody>
            {receipts.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap text-xs">{fmtDateTime(r.received_at)}</td>
                {multi && <td>{stName.get(r.branch_id)}</td>}
                <td>{tankLabel.get(r.tank_id) ?? "—"}</td>
                <td className="text-right tabular-nums">{fmtLiters(Number(r.liters))}</td>
                <td>{r.doc_no ?? "—"}</td>
                <td>{r.supplier ?? "—"}</td>
                <td className="text-xs">{empName.get(r.received_by) ?? ""}</td>
              </tr>
            ))}
            {receipts.length === 0 && <tr><td colSpan={multi ? 7 : 6} className="py-6 text-center text-gray-400">Хүлээн авалт алга</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  );
}
