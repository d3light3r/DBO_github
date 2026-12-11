import Form from "next/form";
import { requireStationPage } from "@/lib/station-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadStationSetup } from "@/lib/station";
import { stationRangeFrom } from "@/lib/station-range";
import { fmtLiters, fmtMoney, round2, round3 } from "@/lib/station-calc";
import { isTankMove, MOVE_META, testErrorPct, type MoveKind } from "@/lib/fuel-moves";
import { addDays, fmtDateTime, todayUB } from "@/lib/time";
import { DateRangeFields } from "@/components/date-range-fields";
import { RememberRange } from "@/components/remember-range";
import { ConfirmButton } from "@/components/confirm-button";
import { PagedTable } from "@/components/paged-table";
import { can } from "@/lib/permissions";
import { EditMove } from "./edit-move";
import { deleteMove } from "./actions";
import { MoveForm, type MoveTank, type MoveTarget } from "./move-form";

type Move = {
  id: string;
  shift_id: string;
  nozzle_name: string | null;
  tank_id?: string | null;
  target_name?: string | null;
  product: string | null;
  liters: number;
  price: number | null;
  amount: number | null;
  meter_liters: number | null;
  measure_no: string | null;
  company: string | null;
  contract_customer_id?: string | null;
  driver: string | null;
  plate: string | null;
  purpose: string | null;
  approver: string | null;
  doc_no: string | null;
  note: string | null;
  created_by: string;
  created_at: string;
  shift?: { status: string } | null;
};

/** Засах / устгах: нээлттэй ээлжийнхийг хэн ч, хаагдсан ээлжийнхийг эрхтэй хүн */
type Rights = { openId: string | null; edit: boolean; del: boolean };

/** Залин / Дотоод хэрэгцээ / Гэрээт борлуулалтын цэс: бүртгэх маягт, энэ ээлжийн бүртгэл, огноогоор түүвэр */
export async function MovesView({ id, kind, sp }: { id: string; kind: MoveKind; sp: Record<string, string | undefined> }) {
  const { emp, station } = await requireStationPage(id);
  const meta = MOVE_META[kind];
  const db = createAdminClient();
  const { from, to, notice } = await stationRangeFrom(sp);

  const [{ nozzles, tanks }, { data: open }, hist] = await Promise.all([
    loadStationSetup(emp.organization_id, station.id),
    db.from("station_shifts").select("id").eq("branch_id", station.id).eq("status", "open").maybeSingle(),
    db
      .from("station_fuel_moves")
      .select("*, shift:station_shifts(status)")
      .eq("branch_id", station.id)
      .eq("kind", kind)
      .gte("created_at", `${from}T00:00:00+08:00`)
      .lt("created_at", `${addDays(to, 1)}T00:00:00+08:00`)
      .order("created_at", { ascending: false })
      .limit(2000),
  ]);
  const missing = !!hist.error;
  const rows = (hist.data ?? []) as Move[];

  let current: Move[] = [];
  let formNozzles: { id: string; name: string; fuel: string; price: number; tank: string }[] = [];
  if (open && !missing) {
    const [{ data: cur }, { data: rs }] = await Promise.all([
      db.from("station_fuel_moves").select("*").eq("shift_id", open.id).eq("kind", kind).order("created_at", { ascending: false }),
      db.from("shift_readings").select("nozzle_id").eq("shift_id", open.id),
    ]);
    current = (cur ?? []) as Move[];
    const inShift = new Set((rs ?? []).map((r) => r.nozzle_id as string));
    formNozzles = nozzles.filter((n) => inShift.has(n.id)).map((n) => ({ id: n.id, name: n.name, fuel: n.fuel.name, price: n.fuel.price, tank: n.tank.name }));
  }
  // Шилжүүлэг / акт: станцын савнууд; шилжүүлэх салбарууд (бусад ШТС — савтай нь, агуулах г.м.)
  const tankOpts: MoveTank[] = tanks.map((t) => ({ id: t.id, name: t.name, fuel: t.fuel.name, fuelId: t.fuel.id, price: t.fuel.price }));
  const tankName = new Map(tanks.map((t) => [t.id, t.name]));
  let targets: MoveTarget[] = [];
  if (kind === "transfer" && open && !missing) {
    const [{ data: units }, { data: tts }, { data: fts }] = await Promise.all([
      db.from("units").select("id, name, is_station").eq("organization_id", emp.organization_id).eq("is_active", true).neq("id", station.id).order("name"),
      db.from("station_tanks").select("id, name, branch_id, fuel_type_id").eq("organization_id", emp.organization_id).eq("is_active", true).order("name"),
      db.from("fuel_types").select("id, name").eq("organization_id", emp.organization_id),
    ]);
    const fuelName = new Map((fts ?? []).map((x) => [x.id as string, x.name as string]));
    targets = (units ?? []).map((u) => ({
      id: u.id,
      name: u.name,
      is_station: !!u.is_station,
      tanks: (tts ?? []).filter((t) => t.branch_id === u.id).map((t) => ({ id: t.id, name: t.name, fuel: fuelName.get(t.fuel_type_id) ?? "", fuelId: t.fuel_type_id, price: 0 })),
    }));
  }
  // Гэрээт: ШТС-ийн гэрээт харилцагч (бүх ШТС эсвэл энэ станц); дотоод: зөвшөөрсөн хүн сонгох ажилтнууд
  const pick = (rows: { id: string; name: string; register?: string | null }[] | null) =>
    (rows ?? []).map((r) => ({ id: r.id, name: r.name, register: r.register ?? null }));
  const customers =
    kind === "contract" && !missing
      ? pick(
          (
            await db
              .from("station_contract_customers")
              .select("id, name, register")
              .eq("organization_id", emp.organization_id)
              .eq("is_active", true)
              .or(`branch_id.is.null,branch_id.eq.${station.id}`)
              .order("name")
          ).data,
        )
      : [];
  const employees =
    kind === "internal" && open && !missing
      ? pick(
          ((await db.from("employees").select("id, full_name").eq("organization_id", emp.organization_id).eq("is_active", true).order("full_name")).data ?? []).map(
            (e) => ({ id: e.id as string, name: e.full_name as string }),
          ),
        )
      : [];

  const rights: Rights = { openId: open?.id ?? null, edit: can(emp, "station.record.edit"), del: can(emp, "station.record.delete") };
  const empIds = [...new Set([...rows, ...current].map((r) => r.created_by))];
  const { data: emps } = empIds.length ? await db.from("employees").select("id, full_name").in("id", empIds) : { data: [] };
  const empName = new Map((emps ?? []).map((e) => [e.id as string, e.full_name as string]));

  return (
    <div className="space-y-4">
      <section className="card max-w-2xl">
        <h1 className="text-lg font-bold">{meta.icon} {meta.title}</h1>
        <p className="mt-1 text-sm text-gray-500">{meta.desc}</p>
      </section>

      {missing ? (
        <section className="card max-w-2xl text-sm text-amber-700">Админ: Supabase дээр <b>{isTankMove(kind) ? "0028_transfer_act_import.sql" : "0024_fuel_moves.sql"}</b> migration-ийг ажиллуулсны дараа энэ цэс ажиллана.</section>
      ) : open ? (
        <div className="max-w-2xl space-y-4">
          <MoveForm stationId={station.id} kind={kind} nozzles={formNozzles} customers={customers} employees={employees} tanks={tankOpts} targets={targets} />
          <section className="card">
            <h2 className="mb-2 font-semibold">Энэ ээлжийн бүртгэл</h2>
            {current.length === 0 ? (
              <p className="py-3 text-center text-sm text-gray-400">Бүртгэл алга</p>
            ) : (
              <>
                <MoveTable kind={kind} rows={current} empName={empName} stationId={station.id} tankName={tankName} rights={rights} customers={customers} />
                <p className="mt-2 text-[11px] text-gray-400">Ээлж хаагдтал устгаж засна. {kind === "test" ? "Ээлж хаахад хошууны борлуулалтаас хасагдана" : isTankMove(kind) ? "Савны дансны үлдэгдлээс хасагдсан (борлуулалтад орохгүй)" : "Ээлж хаахад төлбөрийн сувагт автоматаар орно"}.</p>
              </>
            )}
          </section>
        </div>
      ) : (
        <section className="card max-w-2xl text-sm text-gray-500">Ээлж хаалттай. «Ээлж» цэснээс ээлж нээсний дараа бүртгэнэ.</section>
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
          <section className="card max-w-5xl">
            <h2 className="mb-2 font-semibold">{meta.title} · түүвэр</h2>
            {rows.length === 0 ? (
              <p className="py-6 text-center text-sm text-gray-400">Энэ хугацаанд бүртгэл алга</p>
            ) : (
              <>
                <Summary kind={kind} rows={rows} />
                <div className="mt-3">
                  <MoveTable kind={kind} rows={rows} empName={empName} stationId={station.id} tankName={tankName} rights={rights} customers={customers} />
                </div>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

/** Бүтээгдэхүүнээр (гэрээт бол харилцагчаар) нийлбэр */
function Summary({ kind, rows }: { kind: MoveKind; rows: Move[] }) {
  // Залин: борлуулалтаас хасагдсан тоолуурын литр
  const lit = (r: Move) => Number(kind === "test" && r.meter_liters != null ? r.meter_liters : r.liters);
  const group = (key: (r: Move) => string) => {
    const m = new Map<string, Sum>();
    for (const r of rows) {
      const k = key(r);
      const g = m.get(k) ?? { l: 0, amt: 0, n: 0 };
      m.set(k, { l: round3(g.l + lit(r)), amt: round2(g.amt + Number(r.amount ?? 0)), n: g.n + 1 });
    }
    return [...m].sort((a, b) => b[1].l - a[1].l);
  };
  const byProduct = group((r) => r.product ?? "—");
  const byCompany = kind === "contract" ? group((r) => r.company ?? "—") : kind === "transfer" ? group((r) => r.target_name ?? "—") : kind === "act" ? group((r) => r.purpose ?? "—") : [];
  const total = rows.reduce((a, r) => ({ l: round3(a.l + lit(r)), amt: round2(a.amt + Number(r.amount ?? 0)) }), { l: 0, amt: 0 });
  return (
    <div className="flex flex-col gap-3 md:flex-row">
      <SumBlock title="Бүтээгдэхүүнээр" list={byProduct} total={total} money={kind === "internal" || kind === "contract"} />
      {byCompany.length > 0 && (
        <SumBlock title={kind === "transfer" ? "Хүлээн авагчаар" : kind === "act" ? "Шалтгаанаар" : "Харилцагчаар"} list={byCompany} total={total} money={kind === "contract"} />
      )}
    </div>
  );
}

type Sum = { l: number; amt: number; n: number };

function SumBlock({ title, list, total, money }: { title: string; list: [string, Sum][]; total: { l: number; amt: number }; money: boolean }) {
  return (
    <div className="min-w-0 flex-1 rounded-lg bg-gray-50 p-2 text-sm">
      <p className="mb-1 text-xs text-gray-500">{title}</p>
      {list.map(([k, v]) => (
        <div key={k} className="flex justify-between gap-3">
          <span className="truncate">{k} <span className="text-xs text-gray-400">· {v.n}</span></span>
          <span className="whitespace-nowrap tabular-nums">{fmtLiters(v.l)}{money && <span className="text-gray-500"> · {fmtMoney(v.amt)}</span>}</span>
        </div>
      ))}
      <div className="mt-1 flex justify-between border-t border-gray-200 pt-1 font-semibold">
        <span>Нийт</span>
        <span className="tabular-nums">{fmtLiters(total.l)}{money && <span> · {fmtMoney(total.amt)}</span>}</span>
      </div>
    </div>
  );
}

function MoveTable({
  kind,
  rows,
  empName,
  stationId,
  tankName,
  rights,
  customers,
}: {
  kind: MoveKind;
  rows: Move[];
  empName: Map<string, string>;
  stationId: string;
  tankName: Map<string, string>;
  rights: Rights;
  customers: { id: string; name: string }[];
}) {
  // Нээлттэй ээлжийнх (энэ ээлжийн хүснэгт эсвэл түүвэрт shift.status = open)
  const isOpen = (r: Move) => r.shift_id === rights.openId || r.shift?.status === "open";
  const anyAction = rows.some((r) => isOpen(r)) || rights.edit || rights.del;
  const actions = (r: Move) => {
    const open = isOpen(r);
    const mayEdit = open || rights.edit;
    const mayDel = open || rights.del;
    if (!mayEdit && !mayDel) return <td />;
    const msg =
      kind === "transfer"
        ? "Энэ шилжүүлгийг устгах уу? Хүлээн авагч станцын орлого хамт устна."
        : `Энэ бичилтийг устгах уу?${open ? "" : " Хаагдсан ээлжийн дүн дахин бодогдоно."}`;
    return (
      <td className="whitespace-nowrap">
        <div className="flex items-center gap-2">
          {mayEdit && <EditMove stationId={stationId} kind={kind} row={r} closed={!open} customers={customers} />}
          {mayDel && (
            <form action={deleteMove}>
              <input type="hidden" name="station_id" value={stationId} />
              <input type="hidden" name="id" value={r.id} />
              <ConfirmButton message={msg}>Устгах</ConfirmButton>
            </form>
          )}
        </div>
      </td>
    );
  };

  if (isTankMove(kind))
    return (
      <PagedTable
        head={
          <tr>
            <th>Огноо</th>
            <th>Сав</th>
            <th className="text-right">Литр</th>
            <th>{kind === "transfer" ? "Хаашаа" : "Шалтгаан"}</th>
            <th>{kind === "transfer" ? "Падаан · машин · жолооч" : "Акт №"}</th>
            <th>Бүртгэсэн</th>
            {anyAction && <th />}
          </tr>
        }
        rows={rows.map((r) => (
          <tr key={r.id}>
            <td className="whitespace-nowrap text-xs">{fmtDateTime(r.created_at)}</td>
            <td className="whitespace-nowrap">{(r.tank_id && tankName.get(r.tank_id)) ?? "—"} <span className="text-xs text-gray-400">· {r.product}</span></td>
            <td className="text-right tabular-nums">{fmtLiters(Number(r.liters))}</td>
            <td>{kind === "transfer" ? r.target_name : r.purpose}</td>
            <td className="whitespace-nowrap text-xs">{[r.doc_no, r.plate, r.driver].filter(Boolean).join(" · ")}</td>
            <td className="whitespace-nowrap text-xs text-gray-500">{empName.get(r.created_by) ?? ""}{r.note && <span className="block text-gray-400">{r.note}</span>}</td>
            {anyAction && actions(r)}
          </tr>
        ))}
      />
    );
  return (
    <PagedTable
      head={
        <tr>
          <th>Огноо</th>
          {kind === "contract" && <th>Харилцагч</th>}
          <th>Хошуу</th>
          {kind === "test" ? (
            <>
              <th className="text-right">Тоолуур л</th>
              <th className="text-right">Мерник л</th>
              <th className="text-right">Алдаа %</th>
              <th>Мерник №</th>
            </>
          ) : (
            <>
              <th className="text-right">Литр</th>
              <th className="text-right">Дүн</th>
              {kind === "internal" && <th>Зориулалт</th>}
              <th>Машин · жолооч</th>
              {kind === "internal" && <th>Зөвшөөрсөн</th>}
            </>
          )}
          <th>Бүртгэсэн</th>
          {anyAction && <th />}
        </tr>
      }
      rows={rows.map((r) => {
        const err = kind === "test" ? testErrorPct(Number(r.liters), r.meter_liters != null ? Number(r.meter_liters) : null) : null;
        return (
          <tr key={r.id}>
            <td className="whitespace-nowrap text-xs">{fmtDateTime(r.created_at)}</td>
            {kind === "contract" && <td className="font-medium">{r.company}</td>}
            <td className="whitespace-nowrap">{r.nozzle_name} <span className="text-xs text-gray-400">· {r.product}</span></td>
            {kind === "test" ? (
              <>
                <td className="text-right tabular-nums">{r.meter_liters != null ? fmtLiters(Number(r.meter_liters)) : "—"}</td>
                <td className="text-right tabular-nums">{fmtLiters(Number(r.liters))}</td>
                <td className={`text-right tabular-nums ${err != null && Math.abs(err) > 0.5 ? "font-semibold text-brand" : ""}`}>{err != null ? `${err > 0 ? "+" : ""}${err}%` : "—"}</td>
                <td className="text-xs">{r.measure_no ?? ""}</td>
              </>
            ) : (
              <>
                <td className="text-right tabular-nums">{fmtLiters(Number(r.liters))}</td>
                <td className="text-right tabular-nums">{fmtMoney(Number(r.amount ?? 0))}</td>
                {kind === "internal" && <td>{r.purpose}</td>}
                <td className="whitespace-nowrap text-xs">{[r.plate, r.driver].filter(Boolean).join(" · ")}</td>
                {kind === "internal" && <td className="text-xs">{r.approver ?? ""}</td>}
              </>
            )}
            <td className="whitespace-nowrap text-xs text-gray-500">{empName.get(r.created_by) ?? ""}{r.note && <span className="block text-gray-400">{r.note}</span>}</td>
            {anyAction && actions(r)}
          </tr>
        );
      })}
    />
  );
}