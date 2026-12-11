"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { deleteShift, reopenShift, type StationState } from "../../shift-actions";

/** Ээлжийг засварт дахин нээх, устгах (Апп эрх: station.shift.reopen / station.shift.delete) */
export function ShiftAdminActions({
  stationId,
  shiftId,
  closed,
  aanbSent,
  canReopen,
  backHref,
  mayReopen,
  mayDelete,
}: {
  mayReopen: boolean;
  mayDelete: boolean;
  stationId: string;
  shiftId: string;
  closed: boolean;
  /** Савны хэмжилт ААНБ руу илгээгдсэн эсэх */
  aanbSent: boolean;
  /** Станцад өөр нээлттэй ээлж байхгүй */
  canReopen: boolean;
  backHref: string;
}) {
  const router = useRouter();
  const [rState, reopen, rPending] = useActionState<StationState, FormData>((_, f) => reopenShift(f), null);
  const [dState, remove, dPending] = useActionState<StationState, FormData>((_, f) => deleteShift(f), null);
  useEffect(() => {
    if (rState?.ok) router.push(`/station/${stationId}`);
  }, [rState, router, stationId]);
  useEffect(() => {
    if (dState?.ok) router.push(backHref);
  }, [dState, router, backHref]);

  const aanb = aanbSent ? "\n\n⚠️ Энэ ээлжийн савны хэмжилт ААНБ руу илгээгдсэн. ААНБ дээрх мэдээлэл өөрчлөгдөхгүй; дахин хаахад шинэ хэмжилт дахин илгээгдэнэ." : "";
  const state = rState ?? dState;
  return (
    <section className="card space-y-2 border border-amber-200">
      <h2 className="text-sm font-semibold">🛠 Ээлж засах</h2>
      <div className="flex flex-wrap gap-2">
        {closed && mayReopen && (
          <form
            action={reopen}
            onSubmit={(e) => {
              if (!confirm(`Ээлжийг засварт дахин нээх үү?\n\nХаалтын утгууд маягтад буцаж бөглөгдөнө, савны хэмжилт ба төлбөрийн задаргаа дахин хаахад шинээр бичигдэнэ.${aanb}`)) e.preventDefault();
            }}
          >
            <input type="hidden" name="station_id" value={stationId} />
            <input type="hidden" name="shift_id" value={shiftId} />
            <button disabled={rPending || !canReopen} className="btn-ghost px-3 py-1.5 text-sm" title={canReopen ? "" : "Станцад нээлттэй ээлж байна — эхлээд түүнийг хаана"}>
              {rPending ? "Нээж байна..." : "🔓 Дахин нээж засах"}
            </button>
          </form>
        )}
        {mayDelete && (
        <form
          action={remove}
          onSubmit={(e) => {
            if (!confirm(`Ээлжийг бүхэлд нь УСТГАХ уу? Буцаах боломжгүй.\n\nЗаалт, төлбөрийн задаргаа, савны хэмжилт, залин / гэрээт / дотоод бүртгэл, үнэ өөрчлөлтийн заалт устна. Түлш хүлээн авалт, талон устахгүй.${aanb}`)) e.preventDefault();
          }}
        >
          <input type="hidden" name="station_id" value={stationId} />
          <input type="hidden" name="shift_id" value={shiftId} />
          <button disabled={dPending} className="px-3 py-1.5 text-sm text-brand hover:underline">{dPending ? "Устгаж байна..." : "🗑 Устгах"}</button>
        </form>
        )}
      </div>
      {closed && mayReopen && !canReopen && <p className="text-xs text-gray-500">Станцад нээлттэй ээлж байгаа тул дахин нээх боломжгүй — эхлээд түүнийг хаана.</p>}
      {state && !state.ok && <p className="rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand">{state.message}</p>}
    </section>
  );
}
