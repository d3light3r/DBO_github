"use client";

import { useActionState, useState } from "react";
import { addReceipt, closeShift, openShift, type StationState } from "./shift-actions";
import { fmtLiters, fmtMoney, readingSales, round2, shiftTotals } from "@/lib/station-calc";
import { litersAtHeight, type CalPoint } from "@/lib/measure-calc";

export type NozzleView = { id: string; name: string; fuelName: string; price: number; tankId: string };
export type TankView = { id: string; name: string; fuelName: string; book: number; calibration?: CalPoint[] };

const parse = (v: string) => {
  const n = Number(v.replace(/[\s,]/g, ""));
  return v.trim() === "" || !Number.isFinite(n) ? null : n;
};

function Message({ state }: { state: StationState }) {
  if (!state) return null;
  return (
    <p className={`rounded-lg px-3 py-2 text-sm ${state.ok ? "bg-emerald-50 text-emerald-700" : "bg-brand-soft text-brand"}`}>{state.message}</p>
  );
}

function NumInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input inputMode="decimal" autoComplete="off" className="input text-right tabular-nums" {...props} />;
}

/** Шошго + нүд: утсанд хоёр тал, компьютерт ойрхон (хол зайгүй) */
const FIELD = "grid grid-cols-[1fr_9rem] items-center gap-2 text-sm sm:grid-cols-[16rem_11rem]";
/** Хошууны мөр: утсанд [нэр+эхлэх | нүд] + доор үр дүн; компьютерт Хошуу | Эхлэх | Дуусах | Зарсан */
const NOZZLE_ROW =
  "grid grid-cols-[1fr_9rem] items-center gap-x-3 gap-y-0.5 rounded-lg px-2 py-1.5 text-sm odd:bg-gray-50 sm:grid-cols-[8rem_9rem_11rem_1fr]";

const nozzleLabel = (name: string) => (/^\d+$/.test(name.trim()) ? `Хошуу ${name.trim()}` : name);

/** Хошуунуудыг савоор нь бүлэглэнэ (тохиргооны дарааллаар) */
function byTank<T extends { n: NozzleView }>(rows: T[], tanks: TankView[]) {
  const name = new Map(tanks.map((t) => [t.id, t.name]));
  const groups: { tankId: string; title: string; fuel: string; rows: T[] }[] = [];
  for (const r of rows) {
    let g = groups.find((x) => x.tankId === r.n.tankId);
    if (!g) groups.push((g = { tankId: r.n.tankId, title: name.get(r.n.tankId) ?? "Сав", fuel: r.n.fuelName, rows: [] }));
    g.rows.push(r);
  }
  return groups;
}

function TankHeader({ title, fuel }: { title: string; fuel: string }) {
  return (
    <p className="mt-2 flex items-center gap-2 border-b border-gray-200 pb-1 text-sm font-semibold">
      🛢 {title} <span className="text-xs font-normal text-gray-500">· {fuel}</span>
    </p>
  );
}

function NozzleHead({ start, end }: { start: string; end: string }) {
  return (
    <div className="hidden grid-cols-[8rem_9rem_11rem_1fr] gap-x-3 px-2 text-[11px] text-gray-400 sm:grid">
      <span>Хошуу</span>
      <span className="text-right">{start}</span>
      <span className="text-right">{end}</span>
      <span />
    </div>
  );
}

// ---------------- Ээлж нээх ----------------
export function OpenShiftForm({
  stationId,
  nozzles,
  lastEnd,
  handoverExpected,
  tanks = [],
}: {
  stationId: string;
  nozzles: NozzleView[];
  tanks?: TankView[];
  lastEnd: Record<string, number>;
  handoverExpected: number;
}) {
  const [state, action, pending] = useActionState(openShift, null);
  const [received, setReceived] = useState("");
  const r = parse(received);
  const handoverDiff = r == null ? null : round2(r - handoverExpected);

  return (
    <form action={action} className="card space-y-4">
      <input type="hidden" name="station_id" value={stationId} />
      <h2 className="font-semibold">Ээлж нээх</h2>

      <div className="space-y-1">
        <p className="text-sm font-medium">1. Тоолуурын эхлэх заалт</p>
        {byTank(nozzles.map((n) => ({ n })), tanks).map((g) => (
          <div key={g.tankId} className="space-y-0.5">
            <TankHeader title={g.title} fuel={g.fuel} />
            <NozzleHead start="Өмнөх ээлж" end="Эхлэх заалт" />
            {g.rows.map(({ n }) => (
              <label key={n.id} className={NOZZLE_ROW}>
                <span>
                  <b className="font-medium">{nozzleLabel(n.name)}</b>
                  {lastEnd[n.id] != null && <span className="block text-[11px] text-gray-400 sm:hidden">Өмнөх ээлж: {lastEnd[n.id]}</span>}
                </span>
                <span className="hidden text-right text-xs tabular-nums text-gray-500 sm:block">{lastEnd[n.id] ?? "—"}</span>
                <NumInput name={`start_${n.id}`} defaultValue={lastEnd[n.id] ?? ""} required />
              </label>
            ))}
          </div>
        ))}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">2. Өмнөх ээлжээс хүлээн авсан бэлэн мөнгө</p>
        <p className="text-xs text-gray-500">Өмнөх ээлж шилжүүлсэн гэж бүртгэсэн: <b>{fmtMoney(handoverExpected)}</b>. Бодитоор тоолоод оруулна уу.</p>
        <NumInput name="handover_received" value={received} onChange={(e) => setReceived(e.target.value)} placeholder="0" required className="input text-right tabular-nums sm:w-[11rem]" />
        {handoverDiff != null && handoverDiff !== 0 && (
          <p className="text-xs text-amber-700">Зөрүү: {fmtMoney(handoverDiff)} — ээлж нээсний дараа менежерт мэдэгдээрэй.</p>
        )}
      </div>

      <Message state={state} />
      <button className="btn-primary w-full py-3" disabled={pending}>{pending ? "Нээж байна..." : "Ээлж нээх"}</button>
    </form>
  );
}

// ---------------- Түлш хүлээн авах ----------------
export function ReceiptForm({ stationId, tanks }: { stationId: string; tanks: TankView[] }) {
  const [state, action, pending] = useActionState(addReceipt, null);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="station_id" value={stationId} />
      <select name="tank_id" className="input" required defaultValue="">
        <option value="" disabled>Сав сонгох</option>
        {tanks.map((t) => (
          <option key={t.id} value={t.id}>{t.name} · {t.fuelName}</option>
        ))}
      </select>
      <div className="grid grid-cols-2 gap-2">
        <NumInput name="liters" placeholder="Литр" required />
        <input name="doc_no" className="input" placeholder="Падааны №" />
      </div>
      <input name="supplier" className="input" placeholder="Нийлүүлэгч" />
      <Message state={state} />
      <button className="btn-ghost w-full" disabled={pending}>{pending ? "Хадгалж байна..." : "Хүлээн авснаа бүртгэх"}</button>
    </form>
  );
}

// ---------------- Ээлж хаах ----------------
export function CloseShiftForm({
  stationId,
  nozzles,
  starts,
  tanks,
  talonAmount = 0,
}: {
  stationId: string;
  nozzles: NozzleView[];
  starts: Record<string, number>;
  tanks: TankView[];
  /** Энэ ээлжинд "Талон" хэсгээс оруулсан талоны нийт дүн */
  talonAmount?: number;
}) {
  const [state, action, pending] = useActionState(closeShift, null);
  const [ends, setEnds] = useState<Record<string, string>>({});
  const [dip, setDip] = useState<Record<string, string>>({});
  const [pay, setPay] = useState({ pay_cash: "", pay_card: "", pay_coupon: talonAmount ? String(talonAmount) : "", pay_credit: "" });

  const rows = nozzles
    .filter((n) => starts[n.id] != null)
    .map((n) => {
      const end = parse(ends[n.id] ?? "");
      const start = starts[n.id];
      const bad = end != null && end < start;
      return { n, start, end, bad, sales: end != null && !bad ? readingSales({ start, end, price: n.price }) : null };
    });
  const totals = shiftTotals(
    rows.filter((r) => r.sales).map((r) => ({ start: r.start, end: r.end!, price: r.n.price })),
    {
      cash: parse(pay.pay_cash) ?? 0,
      card: parse(pay.pay_card) ?? 0,
      coupon: parse(pay.pay_coupon) ?? 0,
      credit: parse(pay.pay_credit) ?? 0,
    },
  );
  const allEntered = rows.every((r) => r.sales);
  // Энэ ээлжийн борлуулалтыг хассан дансны үлдэгдэл
  const soldByTank = new Map<string, number>();
  for (const r of rows) if (r.sales) soldByTank.set(r.n.tankId, (soldByTank.get(r.n.tankId) ?? 0) + r.sales.liters);

  return (
    <form action={action} className="card space-y-5">
      <input type="hidden" name="station_id" value={stationId} />
      <h2 className="font-semibold">Ээлж хаах</h2>

      <div className="space-y-1">
        <p className="text-sm font-medium">1. Тоолуурын дуусах заалт</p>
        {byTank(rows, tanks).map((g) => (
          <div key={g.tankId} className="space-y-0.5">
            <TankHeader title={g.title} fuel={`${g.fuel} · ${fmtMoney(g.rows[0].n.price)}/л`} />
            <NozzleHead start="Эхлэх" end="Дуусах заалт" />
            {g.rows.map(({ n, start, bad, sales }) => (
              <label key={n.id} className={NOZZLE_ROW}>
                <span>
                  <b className="font-medium">{nozzleLabel(n.name)}</b>
                  <span className="block text-[11px] text-gray-400 sm:hidden">Эхлэх: {start}</span>
                </span>
                <span className="hidden text-right text-xs tabular-nums text-gray-500 sm:block">{start}</span>
                <NumInput
                  name={`end_${n.id}`}
                  value={ends[n.id] ?? ""}
                  onChange={(e) => setEnds({ ...ends, [n.id]: e.target.value })}
                  required
                  className={`input py-1.5 text-right tabular-nums ${bad ? "border-brand" : ""}`}
                />
                <span className={`col-span-2 text-right text-xs tabular-nums sm:col-span-1 sm:text-left ${bad ? "text-brand" : "text-gray-500"}`}>
                  {bad ? "Эхлэхээс бага байна" : sales ? `${fmtLiters(sales.liters)} · ${fmtMoney(sales.amount)}` : ""}
                </span>
              </label>
            ))}
          </div>
        ))}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">2. Орлого</p>
        {(
          [
            ["pay_cash", "Бэлэн"],
            ["pay_card", "Карт"],
            ["pay_coupon", "Талон"],
            ["pay_credit", "Зээл"],
          ] as const
        ).map(([k, label]) => (
          <label key={k} className={FIELD}>
            <span>
              {label}
              {k === "pay_coupon" && talonAmount > 0 && (
                <span className={`block text-[11px] ${parse(pay.pay_coupon) === talonAmount ? "text-gray-400" : "text-amber-600"}`}>
                  Бүртгэсэн талон: {fmtMoney(talonAmount)}
                </span>
              )}
            </span>
            <NumInput name={k} value={pay[k]} onChange={(e) => setPay({ ...pay, [k]: e.target.value })} placeholder="0" />
          </label>
        ))}
      </div>

      <div className="rounded-xl bg-gray-50 p-3 text-sm sm:max-w-[27.5rem]">
        <div className="flex justify-between"><span className="text-gray-500">Тоолуураар борлуулалт</span><b className="tabular-nums">{fmtMoney(totals.amount)}</b></div>
        <div className="flex justify-between"><span className="text-gray-500">Нийт литр</span><span className="tabular-nums">{fmtLiters(totals.liters)}</span></div>
        <div className="flex justify-between"><span className="text-gray-500">Нийт орлого</span><span className="tabular-nums">{fmtMoney(totals.paid)}</span></div>
        <div className="mt-1 flex justify-between border-t border-gray-200 pt-1">
          <span>{totals.difference < 0 ? "Дутагдал" : totals.difference > 0 ? "Илүүдэл" : "Зөрүү"}</span>
          <b className={`tabular-nums ${totals.difference < 0 ? "text-brand" : totals.difference > 0 ? "text-amber-600" : "text-emerald-600"}`}>
            {fmtMoney(Math.abs(totals.difference))}
          </b>
        </div>
        {!allEntered && <p className="mt-1 text-xs text-gray-400">Бүх заалтыг оруулсны дараа зөрүү зөв харагдана.</p>}
      </div>

      {tanks.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium">3. Савны хэмжилт (эцсийн үлдэгдэл)</p>
          <p className="text-xs text-gray-500">Савыг хэмжээд өндөр (см), хувийн жин, температурыг бичнэ. Литр таблицаар, кг = литр × хувийн жин автоматаар бодогдоно.</p>
          {tanks.map((t) => {
            const hasCal = (t.calibration?.length ?? 0) > 0;
            const k = (x: string) => dip[`${x}:${t.id}`] ?? "";
            const put = (x: string) => (e: React.ChangeEvent<HTMLInputElement>) => setDip({ ...dip, [`${x}:${t.id}`]: e.target.value });
            const h = parse(k("h"));
            const liters = hasCal ? (h != null ? litersAtHeight(t.calibration!, h) : null) : parse(k("l"));
            const sg = parse(k("sg"));
            const kg = liters != null && sg != null && sg > 0 ? Math.round(liters * sg) : null;
            const book = t.book - (soldByTank.get(t.id) ?? 0);
            const diff = liters != null ? round2(liters - book) : null;
            const outOfTable = hasCal && h != null && liters == null;
            return (
              <div key={t.id} className="space-y-1.5 rounded-lg border border-gray-200 p-2 sm:max-w-[36rem]">
                <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
                  <span className="font-semibold">🛢 {t.name} <span className="text-xs font-normal text-gray-500">· {t.fuelName}</span></span>
                  <span className="text-[11px] text-gray-400">Дансаар: {fmtLiters(book)}</span>
                </p>
                <div className="grid grid-cols-3 gap-2 text-[11px] text-gray-500">
                  {hasCal ? (
                    <label className="space-y-0.5">
                      <span>Өндөр (см)</span>
                      <NumInput name={`tank_h_${t.id}`} value={k("h")} onChange={put("h")} placeholder="110.9" required className={`input py-1.5 text-right tabular-nums ${outOfTable ? "border-brand" : ""}`} />
                    </label>
                  ) : (
                    <label className="space-y-0.5">
                      <span>Литр</span>
                      <NumInput name={`tank_${t.id}`} value={k("l")} onChange={put("l")} placeholder="8288" required className="input py-1.5 text-right tabular-nums" />
                    </label>
                  )}
                  <label className="space-y-0.5">
                    <span>Хувийн жин</span>
                    <NumInput name={`tank_sg_${t.id}`} value={k("sg")} onChange={put("sg")} placeholder="0.842" required className="input py-1.5 text-right tabular-nums" />
                  </label>
                  <label className="space-y-0.5">
                    <span>Темп (°C)</span>
                    <NumInput name={`tank_t_${t.id}`} value={k("t")} onChange={put("t")} placeholder="10" className="input py-1.5 text-right tabular-nums" />
                  </label>
                </div>
                <p className="flex flex-wrap justify-between gap-x-3 text-xs tabular-nums">
                  {outOfTable ? (
                    <span className="text-brand">Таблицаас хэтэрсэн өндөр</span>
                  ) : (
                    <span className="text-gray-700">
                      {liters != null ? <b>{fmtLiters(liters)}</b> : "— л"} · {kg != null ? <b>{kg.toLocaleString("en-US")} кг</b> : "— кг"}
                    </span>
                  )}
                  {diff != null && diff !== 0 && (
                    <span className={diff < 0 ? "text-brand" : "text-emerald-700"}>
                      {diff < 0 ? "Дутуу" : "Илүү"} {fmtLiters(Math.abs(diff))}
                    </span>
                  )}
                </p>
                {!hasCal && <p className="text-[11px] text-amber-600">Энэ саванд таблиц оруулаагүй тул литрийг шууд бичнэ. (ШТС тохиргоо → Сав → 📏 Таблиц)</p>}
              </div>
            );
          })}
        </div>
      )}

      <div className="space-y-2">
        <p className="text-sm font-medium">{tanks.length > 0 ? "4" : "3"}. Ээлж хүлээлцэх</p>
        <label className={FIELD}>
          <span>Дараагийн ээлжид үлдээх бэлэн мөнгө</span>
          <NumInput name="handover_cash" placeholder="0" required />
        </label>
        <textarea name="note" className="input sm:max-w-[27.5rem]" rows={2} placeholder="Тэмдэглэл (зөрүүний шалтгаан г.м.)" maxLength={1000} />
      </div>

      <Message state={state} />
      <button
        className="btn-primary w-full py-3"
        disabled={pending}
        onClick={(e) => {
          if (!confirm("Ээлжийг хаах уу? Хаасны дараа засах боломжгүй.")) e.preventDefault();
        }}
      >
        {pending ? "Хааж байна..." : "Ээлж хаах"}
      </button>
    </form>
  );
}
