import Link from "next/link";
import { requireStationPage } from "@/lib/station-access";
import { can } from "@/lib/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { lastReadings, loadStationSetup, tankStatuses } from "@/lib/station";
import { fmtLiters, fmtMoney } from "@/lib/station-calc";
import { fmtDateTime } from "@/lib/time";
import type { FuelReceipt, ShiftReading, StationShift } from "@/lib/types";
import { CloseShiftForm, OpenShiftForm, ReceiptForm } from "./forms";
import { loadCalibration, loadPayTypes, loadShiftMoves, loadShiftPriceChanges } from "@/lib/station-data";
import { emptySums, sumMoves, testsBefore, type MoveSums } from "@/lib/fuel-moves";
import type { PriceSplit } from "@/lib/station-calc";

export default async function StationShiftPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { emp, station, isAdmin } = await requireStationPage(id);
  const db = createAdminClient();

  const [{ tanks, nozzles }, { data: openRow }, { data: recent }, { data: lastClosed }] = await Promise.all([
    loadStationSetup(emp.organization_id, station.id),
    db.from("station_shifts").select("*").eq("branch_id", station.id).eq("status", "open").maybeSingle(),
    db.from("station_shifts").select("*").eq("branch_id", station.id).eq("status", "closed").order("closed_at", { ascending: false }).limit(5),
    db.from("station_shifts").select("handover_cash").eq("branch_id", station.id).eq("status", "closed").order("closed_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const open = openRow as StationShift | null;
  const [statuses, cal, channels, { data: staffRows }] = await Promise.all([
    tankStatuses(station.id, tanks),
    loadCalibration(tanks.map((t) => t.id)),
    loadPayTypes(emp.organization_id, station.id),
    db.from("employees").select("id, full_name").eq("organization_id", emp.organization_id).eq("unit_id", station.id).eq("is_active", true).order("full_name"),
  ]);
  // Ээлжийн түгээгч сонгох жагсаалт: станцын ажилтнууд + одоо нэвтэрсэн хүн + ээлжинд аль хэдийн бүртгэгдсэн хүмүүс
  const staff = (staffRows ?? []).map((e) => ({ id: e.id as string, name: e.full_name as string }));
  const addStaff = (id: string, name: string) => {
    if (id && !staff.some((x) => x.id === id)) staff.push({ id, name });
  };
  addStaff(emp.id, emp.full_name);
  (open?.attendant_ids ?? []).forEach((id, i) => addStaff(id, open?.attendant_names?.[i] ?? ""));

  const nozzleViews = nozzles.map((n) => ({ id: n.id, name: n.name, fuelId: n.fuel.id, fuelName: n.fuel.name, price: n.fuel.price, tankId: n.tank_id }));
  // Засварт дахин нээсэн (хуучин) ээлж: дансны үлдэгдэл = тэр ээлжийн өмнөх үлдэгдэл (дахин нээхэд хадгалсан)
  const reopened = open?.closed_at != null;
  const prevBook = reopened ? ((open?.close_draft as { book?: Record<string, string> } | null)?.book ?? {}) : {};
  const tankViews = statuses.map((s) => ({
    id: s.tank.id,
    name: s.tank.name,
    fuelName: s.tank.fuel.name,
    book: prevBook[s.tank.id] != null ? Number(prevBook[s.tank.id]) : s.book,
    based: prevBook[s.tank.id] != null ? true : s.based,
    calibration: cal.get(s.tank.id) ?? [],
    prevSg: s.lastMeasured?.sg ?? null,
    prevL: s.lastMeasured?.liters ?? null,
  }));

  // Нээлттэй ээлжийн мэдээлэл
  let starts: Record<string, number> = {};
  let receipts: FuelReceipt[] = [];
  let openerName = "";
  let talonAmount = 0;
  let moveSums: MoveSums = emptySums();
  const priceChanges: Record<string, PriceSplit> = {};
  const pendingPrice: string[] = [];
  if (open) {
    const [{ data: rs }, { data: rc }, { data: opener }, { data: tl }, mv, pc] = await Promise.all([
      db.from("shift_readings").select("*").eq("shift_id", open.id),
      db.from("fuel_receipts").select("*").eq("shift_id", open.id).order("received_at"),
      db.from("employees").select("full_name").eq("id", open.opened_by).maybeSingle(),
      db.rpc("talon_station_totals", { p_unit: station.id, p_shift: open.id }).maybeSingle<{ shift_amount: number }>(),
      loadShiftMoves(open.id),
      loadShiftPriceChanges(emp.organization_id, station.id, open),
    ]);
    moveSums = sumMoves(mv.rows);
    const before = testsBefore(mv.rows, [...pc.changes.values()]);
    for (const [nid, c] of pc.changes) priceChanges[nid] = { reading: c.reading, oldPrice: c.old_price, testBefore: before[nid] ?? 0 };
    const inShift = new Set(((rs ?? []) as ShiftReading[]).map((r) => r.nozzle_id));
    if (!pc.missing)
      for (const n of nozzles) if (inShift.has(n.id) && pc.fuels.has(n.fuel.id) && !pc.changes.has(n.id)) pendingPrice.push(`${n.name} (${n.fuel.name})`);
    talonAmount = Number(tl?.shift_amount ?? 0);
    starts = Object.fromEntries(((rs ?? []) as ShiftReading[]).map((r) => [r.nozzle_id, Number(r.start_reading)]));
    receipts = (rc ?? []) as FuelReceipt[];
    openerName = opener?.full_name ?? "";
  }
  const lastEnd = open ? {} : Object.fromEntries(await lastReadings(station.id));
  const tankName = new Map(tanks.map((t) => [t.id, `${t.name} · ${t.fuel.name}`]));

  return (
    <>
      <section className="card">
        {open ? (
          <>
            {reopened ? (
              <h1 className="text-lg font-bold text-amber-700">🔓 Засварт дахин нээсэн ээлж</h1>
            ) : (
              <h1 className="text-lg font-bold text-emerald-700">Ээлж нээлттэй</h1>
            )}
            {reopened && (
              <p className="mt-1 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Анх {fmtDateTime(open.closed_at!)}-д хаагдсан. Утгуудыг засаад дахин хаана уу — хаасан цаг анхныхаараа үлдэнэ.
                {can(emp, "station.shift.reopen") && " Эхлэх заалтыг ч засаж болно."} Энэ хооронд шинэ ээлж нээх боломжгүй.
              </p>
            )}
            <p className="text-sm text-gray-500">{fmtDateTime(open.opened_at)} · {openerName}</p>
            {(open.attendant_names?.length ?? 0) > 0 && <p className="text-sm text-gray-600">👥 {open.attendant_names!.join(", ")}</p>}
            {Number(open.handover_received) !== Number(open.handover_expected) && (
              <p className="mt-1 text-xs text-amber-700">
                Хүлээн авахад мөнгөний зөрүү: {fmtMoney(Number(open.handover_received) - Number(open.handover_expected))}
              </p>
            )}
          </>
        ) : (
          <h1 className="text-lg font-bold text-gray-700">Ээлж хаалттай</h1>
        )}
      </section>

      {nozzles.length === 0 ? (
        <section className="card text-sm text-gray-500">
          Энэ станцад сав, хошуу тохируулаагүй байна.{" "}
          {isAdmin ? <Link href={`/admin/settings/station?s=${station.id}`} className="text-brand underline">ШТС тохиргоо → Сав, хошуу нэмэх</Link> : "Админд хандана уу."}
        </section>
      ) : open ? (
        <>
          <section className="card space-y-3">
            <h2 className="font-semibold">Түлш хүлээн авах</h2>
            <ReceiptForm stationId={station.id} tanks={tankViews} />
            {receipts.length > 0 && (
              <ul className="max-w-2xl divide-y divide-gray-100 border-t border-gray-100 text-sm">
                {receipts.map((r) => (
                  <li key={r.id} className="flex justify-between py-1.5">
                    <span>{tankName.get(r.tank_id)}{r.doc_no && <span className="text-xs text-gray-400"> · №{r.doc_no}</span>}</span>
                    <b className="tabular-nums">
                      {fmtLiters(Number(r.liters))}
                      {r.mass_kg != null && <span className="ml-1 text-xs font-normal text-gray-500">· {Number(r.mass_kg).toLocaleString("en-US")} кг{r.sg != null ? ` · ${Number(r.sg)}` : ""}</span>}
                    </b>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <CloseShiftForm stationId={station.id} shiftId={open.id} nozzles={nozzleViews} starts={starts} tanks={tankViews} channels={channels} talonAmount={talonAmount} draft={open.close_draft ?? null} draftAt={open.close_draft_at ?? null} staff={staff} attendants={open.attendant_ids ?? []} moveSums={moveSums} priceChanges={priceChanges} pendingPrice={pendingPrice} editStarts={reopened && can(emp, "station.shift.reopen")} />
        </>
      ) : (
        <OpenShiftForm stationId={station.id} nozzles={nozzleViews} tanks={tankViews} staff={staff} defaultAttendants={[emp.id]} lastEnd={lastEnd} handoverExpected={Number(lastClosed?.handover_cash ?? 0)} />
      )}

      {/* Том дэлгэцэнд хоёр карт зэрэгцэнэ: мөрийн нэр, утга хоорондоо ойр байна */}
      <div className="grid items-start gap-4 xl:grid-cols-2">
      {tankViews.length > 0 && (
        <section className="card">
          <h2 className="mb-2 text-sm font-semibold">Савны үлдэгдэл (дансаар)</h2>
          <ul className="space-y-1 text-sm">
            {statuses.map((s) => (
              <li key={s.tank.id} className="flex justify-between">
                <span>{s.tank.name} <span className="text-xs text-gray-400">· {s.tank.fuel.name}</span></span>
                <span className="tabular-nums">
                  {fmtLiters(s.book)}
                  {s.tank.capacity_liters ? <span className="text-xs text-gray-400"> / {fmtLiters(Number(s.tank.capacity_liters))}</span> : null}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[11px] text-gray-400">Сүүлийн хэмжилт + хүлээн авсан − хаагдсан ээлжүүдийн борлуулалт</p>
        </section>
      )}

      {(recent ?? []).length > 0 && (
        <section className="card">
          <h2 className="mb-2 text-sm font-semibold">Сүүлийн ээлжүүд</h2>
          <ul className="divide-y divide-gray-100 text-sm">
            {((recent ?? []) as StationShift[]).map((s) => (
              <li key={s.id}>
                <Link href={`/station/${station.id}/shift/${s.id}`} className="flex justify-between py-2">
                <span className="text-xs text-gray-500">{s.closed_at ? fmtDateTime(s.closed_at) : ""} ›</span>
                <span className="text-right">
                  <b className="tabular-nums">{fmtMoney(Number(s.sales_amount))}</b>
                  {Number(s.difference) !== 0 && (
                    <span className={`block text-xs ${Number(s.difference) < 0 ? "text-brand" : "text-amber-600"}`}>
                      {Number(s.difference) < 0 ? "Дутагдал" : "Илүүдэл"} {fmtMoney(Math.abs(Number(s.difference)))}
                    </span>
                  )}
                </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
      </div>
    </>
  );
}
