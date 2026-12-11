"use client";

import { useActionState } from "react";
import { Modal } from "@/components/modal";
import { isTankMove, type MoveKind } from "@/lib/fuel-moves";
import { updateMove, type MoveState } from "./actions";

export type EditableMove = {
  id: string;
  liters: number;
  meter_liters: number | null;
  measure_no: string | null;
  contract_customer_id?: string | null;
  company: string | null;
  purpose: string | null;
  driver: string | null;
  plate: string | null;
  doc_no: string | null;
  note: string | null;
};

/** Бичилт засах цонх (хаагдсан ээлжийнх бол ээлжийн дүн дахин бодогдоно) */
export function EditMove({
  stationId,
  kind,
  row,
  closed,
  customers,
}: {
  stationId: string;
  kind: MoveKind;
  row: EditableMove;
  closed: boolean;
  customers: { id: string; name: string }[];
}) {
  const [state, action, pending] = useActionState<MoveState, FormData>(updateMove, null);
  const custOpts = row.contract_customer_id && !customers.some((c) => c.id === row.contract_customer_id) ? [{ id: row.contract_customer_id, name: row.company ?? "" }, ...customers] : customers;
  return (
    <Modal label="Засах" title="Бичилт засах" buttonClassName="text-xs text-gray-400 hover:text-brand">
      <form action={action} className="space-y-3">
        <input type="hidden" name="station_id" value={stationId} />
        <input type="hidden" name="id" value={row.id} />
        {closed && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">Хаагдсан ээлжийн бичилт: хадгалахад тэр ээлжийн борлуулалт, төлбөрийн задаргаа, бэлэн мөнгөний зөрүү дахин бодогдоно.</p>}
        {kind === "contract" && (
          <div>
            <label className="label">Гэрээт харилцагч</label>
            <select name="contract_customer_id" defaultValue={row.contract_customer_id ?? ""} className="input" required>
              <option value="">— сонгох —</option>
              {custOpts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          {kind === "test" && (
            <div>
              <label className="label">Тоолуур (л)</label>
              <input name="meter_liters" defaultValue={row.meter_liters ?? ""} inputMode="decimal" className="input" required />
            </div>
          )}
          <div>
            <label className="label">{kind === "test" ? "Мерник (л)" : "Литр"}</label>
            <input name="liters" defaultValue={row.liters} inputMode="decimal" className="input" required />
          </div>
          {kind === "test" && (
            <div>
              <label className="label">Мерник №</label>
              <input name="measure_no" defaultValue={row.measure_no ?? ""} className="input" />
            </div>
          )}
          {isTankMove(kind) && (
            <div>
              <label className="label">{kind === "act" ? "Акт №" : "Падаан №"}</label>
              <input name="doc_no" defaultValue={row.doc_no ?? ""} className="input" />
            </div>
          )}
        </div>
        {(kind === "internal" || kind === "act") && (
          <div>
            <label className="label">{kind === "act" ? "Шалтгаан" : "Зориулалт"}</label>
            <input name="purpose" defaultValue={row.purpose ?? ""} className="input" required />
          </div>
        )}
        {kind !== "test" && (
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Машины дугаар</label>
              <input name="plate" defaultValue={row.plate ?? ""} className="input" />
            </div>
            <div>
              <label className="label">Жолооч</label>
              <input name="driver" defaultValue={row.driver ?? ""} className="input" />
            </div>
          </div>
        )}
        <div>
          <label className="label">Тэмдэглэл</label>
          <input name="note" defaultValue={row.note ?? ""} className="input" />
        </div>
        {state && <p className={`rounded-lg px-3 py-2 text-sm ${state.ok ? "bg-emerald-50 text-emerald-700" : "bg-brand-soft text-brand"}`}>{state.message}</p>}
        <button disabled={pending} className="btn-primary w-full">
          {pending ? "Хадгалж байна..." : "Хадгалах"}
        </button>
      </form>
    </Modal>
  );
}
