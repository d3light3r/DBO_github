"use client";

import { useActionState, useState } from "react";
import { addPriceChange, type PriceState } from "./actions";
import { fmtMoney } from "@/lib/station-calc";

export type PriceNozzle = { id: string; name: string; fuel: string; tank: string; start: number; oldPrice: number | null; newPrice: number };

/** Үнэ өөрчлөгдсөн хошуу сонгоод шинэ үнэ эхэлсэн милл заалтыг бичнэ */
export function PriceForm({ stationId, nozzles }: { stationId: string; nozzles: PriceNozzle[] }) {
  const [state, action, pending] = useActionState<PriceState, FormData>(addPriceChange, null);
  return (
    <form action={action} className="card space-y-3" autoComplete="off">
      <input type="hidden" name="station_id" value={stationId} />
      <Fields key={state?.ok ? state.n : "draft"} nozzles={nozzles} />
      {state && (
        <p className={`rounded-lg px-3 py-2 text-sm ${state.ok ? "bg-emerald-50 text-emerald-700" : "bg-brand-soft text-brand"}`}>{state.message}</p>
      )}
      <button disabled={pending} className="btn-primary w-full">{pending ? "Бүртгэж байна..." : "Бүртгэх"}</button>
    </form>
  );
}

function Fields({ nozzles }: { nozzles: PriceNozzle[] }) {
  const [id, setId] = useState(nozzles.length === 1 ? nozzles[0].id : "");
  const n = nozzles.find((x) => x.id === id);
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <label className="label">Хошуу</label>
          <select name="nozzle_id" value={id} onChange={(e) => setId(e.target.value)} required className="input">
            <option value="">— сонгох —</option>
            {nozzles.map((x) => (
              <option key={x.id} value={x.id}>{x.name} · {x.fuel} ({x.tank})</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Шинэ үнэ эхэлсэн милл заалт</label>
          <input name="reading" inputMode="decimal" required placeholder={n ? String(n.start) : "0"} className="input text-right tabular-nums" />
          {n && <p className="mt-0.5 text-[11px] text-gray-400">Ээлжийн эхлэх заалт: {n.start}</p>}
        </div>
      </div>
      {n && (
        <p className="rounded-lg bg-violet-50 px-3 py-2 text-sm text-violet-900">
          Хуучин үнэ <b className="tabular-nums">{n.oldPrice != null ? fmtMoney(n.oldPrice) : "—"}</b> → шинэ үнэ <b className="tabular-nums">{fmtMoney(n.newPrice)}</b>
        </p>
      )}
      <div>
        <label className="label">Шийдвэрийн дугаар, тайлбар <span className="font-normal text-gray-400">(заавал биш)</span></label>
        <input name="note" className="input" />
      </div>
    </>
  );
}
