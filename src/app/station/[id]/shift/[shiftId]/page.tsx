import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStationPage } from "@/lib/station-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { fmtLiters, fmtMoney, round3 } from "@/lib/station-calc";
import { fmtDateTime } from "@/lib/time";
import type { FuelReceipt, StationShift } from "@/lib/types";
import { shiftChain } from "@/lib/station-data";
import { can } from "@/lib/permissions";
import { ShiftAdminActions } from "./admin-actions";

type Reading = {
  id: string;
  start_reading: number;
  end_reading: number | null;
  price: number | null;
  liters: number | null;
  amount: number | null;
  /** залин (0024-өөс хойш) */
  test_liters?: number | null;
  /** ээлжийн дундуур үнэ өөрчлөгдсөн бол хуучин үнээр бодсон хэсэг (0026-аас хойш) */
  old_price?: number | null;
  old_liters?: number | null;
  nozzle: { name: string; tank: { name: string; fuel: { name: string } | null } | null } | null;
};
type PayLine = { pay_name: string; product: string | null; qty: number; amount: number; calc: string; kind: string };
type Measure = { id: string; liters: number; book_liters: number | null; aanb_status?: string | null; tank: { name: string; fuel: { name: string } | null } | null };

export default async function ShiftDetail({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; shiftId: string }>;
  searchParams: Promise<Record<string, string>>;
}) {
  const { id: stationId, shiftId: id } = await params;
  const { emp: me, station } = await requireStationPage(stationId);
  const q = await searchParams;
  // back=all (эсвэл хуучин back=control): «Бүх станц» тайлангаас ирсэн
  const fromAll = q.back === "all" || q.back === "control";
  const back = new URLSearchParams({ ...(q.from ? { from: q.from } : {}), ...(q.to ? { to: q.to } : {}), ...(fromAll ? { station: "all" } : {}) }).toString();
  const db = createAdminClient();
  const { data } = await db.from("station_shifts").select("*").eq("id", id).eq("branch_id", station.id).maybeSingle();
  const s = data as StationShift | null;
  if (!s) notFound();

  const [{ data: rd }, { data: ms }, { data: rc }, { data: emps }, { data: sp }] = await Promise.all([
    db.from("shift_readings").select("*, nozzle:station_nozzles(name, tank:station_tanks(name, fuel:fuel_types(name)))").eq("shift_id", id),
    db.from("tank_measurements").select("*, tank:station_tanks(name, fuel:fuel_types(name))").eq("shift_id", id),
    db.from("fuel_receipts").select("*").eq("shift_id", id).order("received_at"),
    db.from("employees").select("id, full_name").eq("organization_id", me.organization_id),
    db.from("shift_pays").select("pay_name, product, qty, amount, calc, kind").eq("shift_id", id).order("pay_name"),
  ]);
  // Сувгаар нэгтгэсэн задаргаа (0016-аас хойших ээлжүүд)
  const payLines = (sp ?? []) as PayLine[];
  const byChannel = new Map<string, { amount: number; calc: string; parts: string[] }>();
  for (const l of payLines) {
    const g = byChannel.get(l.pay_name) ?? { amount: 0, calc: l.calc, parts: [] };
    g.amount += Number(l.amount);
    if (l.product) g.parts.push(`${l.product}: ${l.kind === "amount" ? fmtMoney(Number(l.amount)) : `${Number(l.qty)} ${l.kind === "count" ? "ш" : "л"}`}`);
    byChannel.set(l.pay_name, g);
  }
  const readings = ((rd ?? []) as unknown as Reading[]).sort((a, b) => (a.nozzle?.name ?? "").localeCompare(b.nozzle?.name ?? ""));
  const hasTest = readings.some((r) => Number(r.test_liters ?? 0) > 0);
  const measures = (ms ?? []) as unknown as Measure[];
  const receipts = (rc ?? []) as FuelReceipt[];
  const name = (eid: string | null) => (emps ?? []).find((e) => e.id === eid)?.full_name ?? "";
  const d = Number(s.difference ?? 0);
  const handDiff = Number(s.handover_received) - Number(s.handover_expected);
  // Ээлжийн гинж: өмнөх дуусах = энэ эхлэх, энэ дуусах = дараагийн эхлэх (дундаас нь засах / устгахад алдагдана)
  const chain = await shiftChain(id);
  const shiftHref = (sid: string) => `/station/${station.id}/shift/${sid}${back ? `?${back}${fromAll ? "&back=all" : ""}` : ""}`;
  const mayReopen = can(me, "station.shift.reopen");
  const mayDelete = can(me, "station.shift.delete");
  const { data: openOther } = mayReopen
    ? await db.from("station_shifts").select("id").eq("branch_id", station.id).eq("status", "open").neq("id", id).maybeSingle()
    : { data: null };
  const aanbSent = measures.some((m) => /^ИЛГЭЭСЭН/.test(m.aanb_status ?? ""));

  return (
    <div className="max-w-4xl space-y-6">
      <Link href={`/station/${station.id}/report?${back}`} className="text-sm text-brand">
        ← Ээлжийн тайлан
      </Link>
      <div>
        <h2 className="text-lg font-bold">Ээлжийн дэлгэрэнгүй</h2>
        <p className="text-sm text-gray-500">
          Нээсэн: {fmtDateTime(s.opened_at)} ({name(s.opened_by)}) · {s.closed_at ? `Хаасан: ${fmtDateTime(s.closed_at)} (${name(s.closed_by)})` : "Нээлттэй"}
        </p>
        {(s.attendant_names?.length ?? 0) > 0 && <p className="text-sm text-gray-600">👥 Түгээгчид: {s.attendant_names!.join(", ")}</p>}
      </div>

      {chain.mismatches.prev.length > 0 && chain.prev && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          ⚠️ Энэ ээлжийн эхлэх заалт <Link href={shiftHref(chain.prev.id)} className="underline">өмнөх ээлжийн</Link> дуусах заалттай таарахгүй:{" "}
          {chain.mismatches.prev.map((m) => `${m.nozzle}: ${m.expected} ≠ ${m.actual}`).join(", ")}. Энэ ээлжийг дахин нээж шинэчилнэ үү.
        </p>
      )}
      {chain.mismatches.next.length > 0 && chain.next && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
          ⚠️ <Link href={shiftHref(chain.next.id)} className="underline">Дараагийн ээлжийн</Link> эхлэх заалт энэ ээлжийн дуусах заалттай таарахгүй:{" "}
          {chain.mismatches.next.map((m) => `${m.nozzle}: ${m.expected} ≠ ${m.actual}`).join(", ")}. Дараагийн ээлжийг дахин нээж шинэчилнэ үү.
        </p>
      )}

      <section className="card overflow-x-auto p-0">
        <h2 className="px-3 pt-3 font-semibold">Тоолуур</h2>
        <table className="table">
          <thead><tr><th>Хошуу</th><th className="text-right">Эхлэх</th><th className="text-right">Дуусах</th>{hasTest && <th className="text-right">Залин</th>}<th className="text-right">Литр</th><th className="text-right">Үнэ</th><th className="text-right">Дүн</th></tr></thead>
          <tbody>
            {readings.map((r) => (
              <tr key={r.id}>
                <td>{r.nozzle?.name} <span className="text-xs text-gray-400">· {r.nozzle?.tank?.fuel?.name}</span></td>
                <td className="text-right tabular-nums">{Number(r.start_reading)}</td>
                <td className="text-right tabular-nums">{r.end_reading ?? "—"}</td>
                {hasTest && <td className="text-right tabular-nums text-sky-700">{Number(r.test_liters ?? 0) > 0 ? `−${fmtLiters(Number(r.test_liters))}` : ""}</td>}
                <td className="text-right tabular-nums">{fmtLiters(r.liters)}</td>
                <td className="text-right tabular-nums">
                  {fmtMoney(r.price)}
                  {r.old_price != null && (
                    <span className="block text-[11px] text-violet-700">
                      {fmtLiters(Number(r.old_liters ?? 0))} × {fmtMoney(Number(r.old_price))} хуучин үнээр
                    </span>
                  )}
                </td>
                <td className="text-right tabular-nums">{fmtMoney(r.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <div className="grid gap-6 md:grid-cols-2">
        <section className="card text-sm">
          <h2 className="mb-2 font-semibold">Төлбөрийн хэлбэр</h2>
          <dl className="grid grid-cols-2 gap-y-1">
            <dt className="text-gray-500">Борлуулалтын нийт дүн</dt><dd className="text-right font-semibold tabular-nums">{fmtMoney(s.sales_amount)}</dd>
            {byChannel.size > 0 ? (
              <>
                {[...byChannel].map(([nm, g]) => (
                  <div key={nm} className="col-span-2 grid grid-cols-2">
                    <dt className="text-gray-500">
                      {nm}{g.calc === "plus" ? " (+)" : g.calc === "none" ? " (тооцохгүй)" : ""}
                      {g.parts.length > 0 && <span className="block text-[11px] text-gray-400">{g.parts.join(" · ")}</span>}
                    </dt>
                    <dd className="text-right tabular-nums">{fmtMoney(g.amount)}</dd>
                  </div>
                ))}
                {s.cash_due != null && <><dt className="border-t border-gray-100 pt-1 text-gray-500">Байх ёстой бэлэн</dt><dd className="border-t border-gray-100 pt-1 text-right tabular-nums">{fmtMoney(s.cash_due)}</dd></>}
                <dt className="text-gray-500">Тушаасан бэлэн</dt><dd className="text-right tabular-nums">{fmtMoney(s.pay_cash)}</dd>
              </>
            ) : (
              <>
                <dt className="text-gray-500">Бэлэн</dt><dd className="text-right tabular-nums">{fmtMoney(s.pay_cash)}</dd>
                <dt className="text-gray-500">Карт</dt><dd className="text-right tabular-nums">{fmtMoney(s.pay_card)}</dd>
                <dt className="text-gray-500">Талон</dt><dd className="text-right tabular-nums">{fmtMoney(s.pay_coupon)}</dd>
                <dt className="text-gray-500">Зээл</dt><dd className="text-right tabular-nums">{fmtMoney(s.pay_credit)}</dd>
              </>
            )}
            <dt className="border-t border-gray-100 pt-1">{d < 0 ? "Дутагдал" : d > 0 ? "Илүүдэл" : "Зөрүү"}</dt>
            <dd className={`border-t border-gray-100 pt-1 text-right font-semibold tabular-nums ${d < 0 ? "text-brand" : d > 0 ? "text-amber-600" : "text-emerald-600"}`}>{fmtMoney(Math.abs(d))}</dd>
          </dl>
        </section>
        <section className="card text-sm">
          <h2 className="mb-2 font-semibold">Ээлж хүлээлцэх (бэлэн мөнгө)</h2>
          <dl className="grid grid-cols-2 gap-y-1">
            <dt className="text-gray-500">Өмнөх ээлж шилжүүлсэн</dt><dd className="text-right tabular-nums">{fmtMoney(s.handover_expected)}</dd>
            <dt className="text-gray-500">Тоолж хүлээн авсан</dt><dd className="text-right tabular-nums">{fmtMoney(s.handover_received)}</dd>
            <dt className="text-gray-500">Хүлээн авахад зөрүү</dt><dd className={`text-right tabular-nums ${handDiff < 0 ? "text-brand" : ""}`}>{handDiff === 0 ? "—" : fmtMoney(handDiff)}</dd>
            <dt className="text-gray-500">Дараагийн ээлжид үлдээсэн</dt><dd className="text-right tabular-nums">{fmtMoney(s.handover_cash)}</dd>
          </dl>
          {s.note && <p className="mt-3 rounded-lg bg-gray-50 p-2 text-gray-700">📝 {s.note}</p>}
        </section>
      </div>

      <section className="card overflow-x-auto p-0">
        <h2 className="px-3 pt-3 font-semibold">Савны хэмжилт</h2>
        <table className="table">
          <thead><tr><th>Сав</th><th className="text-right">Дансаар</th><th className="text-right">Бодит</th><th className="text-right">Зөрүү</th></tr></thead>
          <tbody>
            {measures.map((m) => {
              const diff = m.book_liters == null ? null : round3(Number(m.liters) - Number(m.book_liters));
              return (
                <tr key={m.id}>
                  <td>{m.tank?.name} <span className="text-xs text-gray-400">· {m.tank?.fuel?.name}</span></td>
                  <td className="text-right tabular-nums">{m.book_liters == null ? <span className="text-xs text-gray-400">анхны хэмжилт</span> : fmtLiters(m.book_liters)}</td>
                  <td className="text-right tabular-nums">{fmtLiters(Number(m.liters))}</td>
                  <td className={`text-right tabular-nums ${diff != null && diff < 0 ? "text-brand" : ""}`}>{diff == null ? "—" : fmtLiters(diff)}</td>
                </tr>
              );
            })}
            {measures.length === 0 && <tr><td colSpan={4} className="py-6 text-center text-gray-400">Хэмжилт алга</td></tr>}
          </tbody>
        </table>
      </section>

      {receipts.length > 0 && (
        <section className="card max-w-3xl text-sm">
          <h2 className="mb-2 font-semibold">Энэ ээлжид хүлээн авсан түлш</h2>
          <ul className="divide-y divide-gray-100">
            {receipts.map((r) => (
              <li key={r.id} className="flex justify-between py-1.5">
                <span>{fmtDateTime(r.received_at)} · №{r.doc_no ?? "—"} · {r.supplier ?? ""} · {name(r.received_by)}</span>
                <b className="tabular-nums">
                  {fmtLiters(Number(r.liters))}
                  {r.mass_kg != null && <span className="ml-1 text-xs font-normal text-gray-500">· {Number(r.mass_kg).toLocaleString("en-US")} кг{r.sg != null ? ` · ${Number(r.sg)}` : ""}</span>}
                </b>
              </li>
            ))}
          </ul>
        </section>
      )}
      {(mayReopen || mayDelete) && (
        <ShiftAdminActions
          mayReopen={mayReopen}
          mayDelete={mayDelete}
          stationId={station.id}
          shiftId={s.id}
          closed={s.status === "closed"}
          aanbSent={aanbSent}
          canReopen={!openOther}
          backHref={`/station/${station.id}/report?${back}`}
        />
      )}
    </div>
  );
}
