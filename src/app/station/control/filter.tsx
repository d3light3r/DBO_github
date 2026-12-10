import { RememberRange } from "@/components/remember-range";
import type { ControlFilter } from "./data";

/** Огноо + станцын шүүлт (GET форм), баруун талд нэмэлт товч (Excel г.м.) */
export function ControlFilterBar({
  title,
  f,
  stations,
  extra,
}: {
  title: string;
  f: ControlFilter;
  stations: { id: string; name: string }[];
  extra?: React.ReactNode;
}) {
  return (
    <>
    <RememberRange from={f.from} to={f.to} />
    <div className="flex flex-wrap items-end justify-between gap-3">
      <h2 className="text-lg font-bold">{title}</h2>
      <div className="flex flex-wrap items-end gap-2">
        <form className="flex flex-wrap items-end gap-2">
          <div><label className="label">Эхлэх</label><input type="date" name="from" defaultValue={f.from} className="input" /></div>
          <div><label className="label">Дуусах</label><input type="date" name="to" defaultValue={f.to} className="input" /></div>
          <div>
            <label className="label">Станц</label>
            <select name="station" defaultValue={f.station} className="input">
              <option value="">Бүх станц</option>
              {stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <button className="btn-ghost">Харах</button>
        </form>
        {extra}
      </div>
    </div>
    {f.notice && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{f.notice}</p>}
    </>
  );
}
