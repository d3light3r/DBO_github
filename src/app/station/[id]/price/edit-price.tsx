"use client";

import { useActionState } from "react";
import { Modal } from "@/components/modal";
import { updatePriceChange, type PriceState } from "./actions";

/** Үнэ өөрчлөгдсөн милл заалтыг засах цонх */
export function EditPrice({ stationId, id, reading, note, closed }: { stationId: string; id: string; reading: number; note: string | null; closed: boolean }) {
  const [state, action, pending] = useActionState<PriceState, FormData>(updatePriceChange, null);
  return (
    <Modal label="Засах" title="Үнэ өөрчлөгдсөн заалт засах" buttonClassName="text-xs text-gray-400 hover:text-brand">
      <form action={action} className="space-y-3">
        <input type="hidden" name="station_id" value={stationId} />
        <input type="hidden" name="id" value={id} />
        {closed && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">Хаагдсан ээлжийн заалт: хадгалахад тэр ээлжийн борлуулалт, төлбөр, бэлэн мөнгөний зөрүү дахин бодогдоно.</p>}
        <div>
          <label className="label">Шинэ үнэ эхэлсэн милл заалт</label>
          <input name="reading" defaultValue={reading} inputMode="decimal" className="input" required />
        </div>
        <div>
          <label className="label">Тэмдэглэл</label>
          <input name="note" defaultValue={note ?? ""} className="input" />
        </div>
        {state && <p className={`rounded-lg px-3 py-2 text-sm ${state.ok ? "bg-emerald-50 text-emerald-700" : "bg-brand-soft text-brand"}`}>{state.message}</p>}
        <button disabled={pending} className="btn-primary w-full">
          {pending ? "Хадгалж байна..." : "Хадгалах"}
        </button>
      </form>
    </Modal>
  );
}
