import Form from "next/form";
import { DateRangeFields } from "@/components/date-range-fields";
import { RememberRange } from "@/components/remember-range";
import { todayUB } from "@/lib/time";
import type { ControlFilter } from "./data";

/** Огноо + станцын шүүлт (GET форм), баруун талд нэмэлт товч (Excel г.м.). Нэг станцтай бол станц сонгохгүй */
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
  const today = todayUB();
  return (
    <>
    <RememberRange from={f.from} to={f.to} />
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 className="text-lg font-bold">{title}</h2>
      {extra}
    </div>
    <Form action="" className="card">
      <DateRangeFields from={f.from} to={f.to} today={today}>
        {stations.length > 1 && (
          <div>
            <label className="label">Станц</label>
            <select name="station" defaultValue={f.station || "all"} className="input">
              <option value="all">Бүх станц</option>
              {stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
        )}
        <button className="btn-primary">Харах</button>
      </DateRangeFields>
    </Form>
    {f.notice && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{f.notice}</p>}
    </>
  );
}
