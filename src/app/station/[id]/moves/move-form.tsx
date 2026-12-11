"use client";

import { useActionState, useState } from "react";
import { addMove, type MoveState } from "./actions";
import { CustomerPicker, type PickerCustomer } from "@/components/customer-picker";
import { fmtMoney } from "@/lib/station-calc";
import { testErrorPct, type MoveKind } from "@/lib/fuel-moves";

export type MoveNozzle = { id: string; name: string; fuel: string; price: number; tank: string };

const PURPOSES = ["Албаны машин", "Генератор", "Халаалт", "Түгээгүүр засвар"];

/** Залин / дотоод хэрэгцээ / гэрээт борлуулалт бүртгэх маягт (нээлттэй ээлжинд) */
export function MoveForm({
  stationId,
  kind,
  nozzles,
  customers = [],
  employees = [],
}: {
  stationId: string;
  kind: MoveKind;
  nozzles: MoveNozzle[];
  /** ШТС-ийн гэрээт харилцагч (ШТС тохиргоо → Гэрээт харилцагч) */
  customers?: PickerCustomer[];
  /** Зөвшөөрсөн хүн сонгох ажилтнууд */
  employees?: PickerCustomer[];
}) {
  const [state, action, pending] = useActionState<MoveState, FormData>(addMove, null);
  return (
    <form action={action} className="card space-y-3" autoComplete="off">
      <input type="hidden" name="station_id" value={stationId} />
      <input type="hidden" name="kind" value={kind} />
      {/* Амжилттай бүртгэсний дараа талбаруудыг цэвэрлэнэ (хошууг хадгална) */}
      <Fields key={state?.ok ? state.n : "draft"} kind={kind} nozzles={nozzles} customers={customers} employees={employees} />
      {state && (
        <p className={`rounded-lg px-3 py-2 text-sm ${state.ok ? "bg-emerald-50 text-emerald-700" : "bg-brand-soft text-brand"}`}>{state.message}</p>
      )}
      <button disabled={pending} className="btn-primary w-full">{pending ? "Бүртгэж байна..." : "Бүртгэх"}</button>
    </form>
  );
}

function Fields({ kind, nozzles, customers, employees }: { kind: MoveKind; nozzles: MoveNozzle[]; customers: PickerCustomer[]; employees: PickerCustomer[] }) {
  const [nozzleId, setNozzleId] = useState(nozzles.length === 1 ? nozzles[0].id : "");
  const [liters, setLiters] = useState("");
  const [meter, setMeter] = useState("");
  const n = nozzles.find((x) => x.id === nozzleId);
  const num = (v: string) => Number(v.replace(/[\s,]/g, ""));
  const l = num(liters);
  const amount = n && l > 0 ? Math.round(l * n.price * 100) / 100 : null;
  const err = kind === "test" && meter.trim() ? testErrorPct(l, num(meter)) : null;

  const nozzleSelect = (
    <div>
      <label className="label">Хошуу</label>
      <select name="nozzle_id" value={nozzleId} onChange={(e) => setNozzleId(e.target.value)} required className="input">
        <option value="">— сонгох —</option>
        {nozzles.map((x) => (
          <option key={x.id} value={x.id}>{x.name} · {x.fuel} ({x.tank})</option>
        ))}
      </select>
    </div>
  );

  if (kind === "test")
    return (
      <>
        <div className="grid gap-2 sm:grid-cols-2">
          {nozzleSelect}
          <div>
            <label className="label">Мерникийн дугаар <span className="font-normal text-gray-400">(заавал биш)</span></label>
            <input name="measure_no" className="input" placeholder="М-10" />
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <label className="label">Тоолуураар гарсан литр</label>
            <input name="meter_liters" value={meter} onChange={(e) => setMeter(e.target.value)} inputMode="decimal" required placeholder="0" className="input text-right tabular-nums" />
            <p className="mt-0.5 text-[11px] text-gray-400">Түгээгүүрийн дэлгэц дээр гарсан литр — борлуулалтаас хасагдана</p>
          </div>
          <div>
            <label className="label">Мерникийн литр</label>
            <input name="liters" value={liters} onChange={(e) => setLiters(e.target.value)} inputMode="decimal" required placeholder="0" className="input text-right tabular-nums" />
            {err != null && (
              <p className={`mt-0.5 text-right text-xs tabular-nums ${Math.abs(err) > 0.5 ? "font-semibold text-brand" : "text-gray-500"}`}>
                Алдаа: {err > 0 ? "+" : ""}{err}%{Math.abs(err) > 0.5 ? " — хязгаараас (±0.5%) хэтэрсэн" : ""}
              </p>
            )}
          </div>
        </div>
        <div>
          <label className="label">Тайлбар <span className="font-normal text-gray-400">(заавал биш)</span></label>
          <input name="note" className="input" />
        </div>
      </>
    );

  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2">
        {nozzleSelect}
        <div>
          <label className="label">Литр</label>
          <input name="liters" value={liters} onChange={(e) => setLiters(e.target.value)} inputMode="decimal" required placeholder="0" className="input text-right tabular-nums" />
          {amount != null && <p className="mt-0.5 text-right text-xs text-gray-500">{fmtMoney(amount)} ({fmtMoney(n!.price)}/л)</p>}
        </div>
      </div>

      {kind === "internal" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <label className="label">Зориулалт</label>
            <input name="purpose" list="move-purposes" required className="input" placeholder="Албаны машин" />
            <datalist id="move-purposes">{PURPOSES.map((p) => <option key={p} value={p} />)}</datalist>
          </div>
          <div>
            <label className="label">Зөвшөөрсөн хүн</label>
            <CustomerPicker customers={employees} name="approver_id" placeholder="Ажилтны нэрээр хайх..." />
          </div>
        </div>
      )}

      {kind === "contract" && (
        <div>
          <label className="label">Гэрээт харилцагч</label>
          {customers.length ? (
            <CustomerPicker customers={customers} name="contract_customer_id" placeholder="Нэр эсвэл регистрээр хайх..." />
          ) : (
            <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700">Гэрээт харилцагч бүртгээгүй байна. Админ: Удирдлага → ШТС тохиргоо → Гэрээт харилцагч.</p>
          )}
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="label">Машины дугаар <span className="font-normal text-gray-400">(заавал биш)</span></label>
          <input name="plate" className="input uppercase" placeholder="1234УБА" />
        </div>
        <div>
          <label className="label">Жолооч <span className="font-normal text-gray-400">(заавал биш)</span></label>
          <input name="driver" className="input" />
        </div>
      </div>

      <div>
        <label className="label">Тайлбар <span className="font-normal text-gray-400">(заавал биш)</span></label>
        <input name="note" className="input" />
      </div>
    </>
  );
}
