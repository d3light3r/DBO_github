import Form from "next/form";
import { requireStationPage } from "@/lib/station-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadStationSetup } from "@/lib/station";
import { loadShiftPriceChanges } from "@/lib/station-data";
import { stationRangeFrom } from "@/lib/station-range";
import { fmtMoney } from "@/lib/station-calc";
import { addDays, fmtDateTime, todayUB } from "@/lib/time";
import { DateRangeFields } from "@/components/date-range-fields";
import { RememberRange } from "@/components/remember-range";
import { ConfirmButton } from "@/components/confirm-button";
import { PagedTable } from "@/components/paged-table";
import { can } from "@/lib/permissions";
import { EditPrice } from "./edit-price";
import { deletePriceChange } from "./actions";
import { PriceForm, type PriceNozzle } from "./price-form";

type Row = {
  id: string;
  shift_id: string;
  nozzle_name: string | null;
  product: string | null;
  reading: number;
  old_price: number;
  new_price: number;
  note: string | null;
  created_by: string;
  created_at: string;
  shift?: { status: string } | null;
};

type Rights = { openId: string | null; edit: boolean; del: boolean };

/** Үнэ өөрчлөлт: ээлжийн дундуур үнэ өөрчлөгдөхөд хошуу бүрийн шинэ үнэ эхэлсэн заалт (3.5 Үнэ өөрчилсөн акт) */
export default async function PricePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const { emp, station } = await requireStationPage(id);
  const db = createAdminClient();
  const { from, to, notice } = await stationRangeFrom(sp);

  const [{ nozzles }, { data: open }, hist] = await Promise.all([
    loadStationSetup(emp.organization_id, station.id),
    db.from("station_shifts").select("id, opened_at").eq("branch_id", station.id).eq("status", "open").maybeSingle(),
    db
      .from("station_price_changes")
      .select("*, shift:station_shifts(status)")
      .eq("branch_id", station.id)
      .gte("created_at", `${from}T00:00:00+08:00`)
      .lt("created_at", `${addDays(to, 1)}T00:00:00+08:00`)
      .order("created_at", { ascending: false })
      .limit(1000),
  ]);
  const missing = !!hist.error;
  const rows = (hist.data ?? []) as Row[];

  // Нээлттэй ээлж: үнэ нь өөрчлөгдсөн бүтээгдэхүүний хошуунууд
  let fuels: { name: string; old: number | null; neu: number; at: string }[] = [];
  let formNozzles: PriceNozzle[] = [];
  let current: Row[] = [];
  if (open && !missing) {
    const [pc, { data: rs }, { data: cur }] = await Promise.all([
      loadShiftPriceChanges(emp.organization_id, station.id, open),
      db.from("shift_readings").select("nozzle_id, start_reading").eq("shift_id", open.id),
      db.from("station_price_changes").select("*").eq("shift_id", open.id).order("created_at"),
    ]);
    current = (cur ?? []) as Row[];
    const startOf = new Map((rs ?? []).map((r) => [r.nozzle_id as string, Number(r.start_reading)]));
    const fuelName = new Map(nozzles.map((n) => [n.fuel.id, n.fuel.name]));
    fuels = [...pc.fuels.values()].filter((f) => fuelName.has(f.fuel_type_id)).map((f) => ({ name: fuelName.get(f.fuel_type_id)!, old: f.old_price, neu: f.new_price, at: f.effective_at }));
    formNozzles = nozzles
      .filter((n) => startOf.has(n.id) && pc.fuels.has(n.fuel.id) && !pc.changes.has(n.id))
      .map((n) => ({ id: n.id, name: n.name, fuel: n.fuel.name, tank: n.tank.name, start: startOf.get(n.id)!, oldPrice: pc.fuels.get(n.fuel.id)!.old_price, newPrice: n.fuel.price }));
  }

  const rights: Rights = { openId: open?.id ?? null, edit: can(emp, "station.record.edit"), del: can(emp, "station.record.delete") };
  const empIds = [...new Set([...rows, ...current].map((r) => r.created_by))];
  const { data: emps } = empIds.length ? await db.from("employees").select("id, full_name").in("id", empIds) : { data: [] };
  const empName = new Map((emps ?? []).map((e) => [e.id as string, e.full_name as string]));

  return (
    <div className="space-y-4">
      <section className="card max-w-2xl">
        <h1 className="text-lg font-bold">💲 Үнэ өөрчлөлт</h1>
        <p className="mt-1 text-sm text-gray-500">
          Шинэ үнийг админ Удирдлага → ШТС тохиргоо → «Бүтээгдэхүүн ба үнэ»-ээс тогтооно. Ээлжийн дундуур үнэ өөрчлөгдвөл энд хошуу бүрийн шинэ үнэ
          эхэлсэн милл заалтыг бичнэ — ээлж хаахад тэр заалт хүртэл хуучин үнээр, түүнээс хойш шинэ үнээр бодогдоно.
        </p>
      </section>

      {missing ? (
        <section className="card max-w-2xl text-sm text-amber-700">Админ: Supabase дээр <b>0026_price_change_act.sql</b> migration-ийг ажиллуулсны дараа энэ цэс ажиллана.</section>
      ) : !open ? (
        <section className="card max-w-2xl text-sm text-gray-500">Ээлж хаалттай. Ээлжгүй үед үнэ өөрчлөгдвөл дараагийн ээлж шинэ үнээр эхэлнэ — заалт бичих шаардлагагүй.</section>
      ) : (
        <div className="max-w-2xl space-y-4">
          {fuels.length === 0 ? (
            <section className="card text-sm text-gray-500">Энэ ээлжид үнэ өөрчлөгдөөгүй байна.</section>
          ) : (
            <>
              <section className="card space-y-1 text-sm">
                <h2 className="font-semibold">Энэ ээлжид өөрчлөгдсөн үнэ</h2>
                {fuels.map((f) => (
                  <p key={f.name} className="flex justify-between gap-3">
                    <span>{f.name} <span className="text-xs text-gray-400">· {fmtDateTime(f.at)}</span></span>
                    <span className="tabular-nums">{f.old != null ? fmtMoney(f.old) : "—"} → <b>{fmtMoney(f.neu)}</b></span>
                  </p>
                ))}
              </section>
              {formNozzles.length > 0 ? (
                <PriceForm stationId={station.id} nozzles={formNozzles} />
              ) : (
                <p className="text-sm text-emerald-700">✓ Бүх хошууны заалтыг бичсэн. Ээлжээ хааж болно.</p>
              )}
            </>
          )}
          {current.length > 0 && (
            <section className="card">
              <h2 className="mb-2 font-semibold">Энэ ээлжийн заалт</h2>
              <PriceTable rows={current} empName={empName} stationId={station.id} rights={rights} />
            </section>
          )}
        </div>
      )}

      {!missing && (
        <>
          <RememberRange from={from} to={to} />
          <Form action="" className="card max-w-2xl">
            <DateRangeFields from={from} to={to} today={todayUB()}>
              <button className="btn-primary">Харах</button>
            </DateRangeFields>
          </Form>
          {notice && <p className="text-xs text-amber-600">{notice}</p>}
          <section className="card max-w-4xl">
            <h2 className="mb-2 font-semibold">Үнэ өөрчилсөн акт</h2>
            {rows.length === 0 ? (
              <p className="py-6 text-center text-sm text-gray-400">Энэ хугацаанд үнэ өөрчлөлт алга</p>
            ) : (
              <PriceTable rows={rows} empName={empName} stationId={station.id} rights={rights} />
            )}
          </section>
        </>
      )}
    </div>
  );
}

function PriceTable({ rows, empName, stationId, rights }: { rows: Row[]; empName: Map<string, string>; stationId: string; rights: Rights }) {
  const isOpen = (r: Row) => r.shift_id === rights.openId || r.shift?.status === "open";
  const anyAction = rows.some(isOpen) || rights.edit || rights.del;
  return (
    <PagedTable
      head={
        <tr>
          <th>Огноо</th>
          <th>Хошуу</th>
          <th className="text-right">Милл заалт</th>
          <th className="text-right">Хуучин үнэ</th>
          <th className="text-right">Шинэ үнэ</th>
          <th>Бүртгэсэн</th>
          {anyAction && <th />}
        </tr>
      }
      rows={rows.map((r) => {
        const open = isOpen(r);
        const mayEdit = open || rights.edit;
        const mayDel = open || rights.del;
        return (
          <tr key={r.id}>
            <td className="whitespace-nowrap text-xs">{fmtDateTime(r.created_at)}</td>
            <td className="whitespace-nowrap">{r.nozzle_name} <span className="text-xs text-gray-400">· {r.product}</span></td>
            <td className="text-right tabular-nums">{Number(r.reading)}</td>
            <td className="text-right tabular-nums">{fmtMoney(Number(r.old_price))}</td>
            <td className="text-right font-medium tabular-nums">{fmtMoney(Number(r.new_price))}</td>
            <td className="whitespace-nowrap text-xs text-gray-500">{empName.get(r.created_by) ?? ""}{r.note && <span className="block text-gray-400">{r.note}</span>}</td>
            {anyAction && (
              <td className="whitespace-nowrap">
                <div className="flex items-center gap-2">
                  {mayEdit && <EditPrice stationId={stationId} id={r.id} reading={Number(r.reading)} note={r.note} closed={!open} />}
                  {mayDel && (
                    <form action={deletePriceChange}>
                      <input type="hidden" name="station_id" value={stationId} />
                      <input type="hidden" name="id" value={r.id} />
                      <ConfirmButton message={`Энэ заалтыг устгах уу?${open ? "" : " Хаагдсан ээлжийн дүн дахин бодогдоно."}`}>Устгах</ConfirmButton>
                    </form>
                  )}
                </div>
              </td>
            )}
          </tr>
        );
      })}
    />
  );
}