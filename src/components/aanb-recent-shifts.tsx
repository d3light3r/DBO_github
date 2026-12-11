import { createAdminClient } from "@/lib/supabase/admin";
import { fmtDateTime } from "@/lib/time";

type ShiftRow = { id: string; branch_id: string; closed_at: string; attendant_names: string[] | null };
type TmRow = {
  id: string;
  shift_id: string;
  liters: number;
  mass_kg: number | null;
  aanb_status?: string | null;
  measured_at: string;
  tank: { name: string; tank_no: string | null; fuel: { name: string } | null } | null;
};
const statusCls = (s: string | null) => (!s ? "text-gray-400" : s.startsWith("ИЛГЭЭСЭН") ? "text-emerald-600" : "text-brand");
const tankNoOf = (m: TmRow) => m.tank?.tank_no || (m.tank?.name.match(/\d+/)?.[0] ?? "");

/**
 * ААНБ илгээсэн мэдээлэл: станц бүрийн сүүлийн 3 хаагдсан ээлж, тэдгээрт бичсэн савны хэмжилт, ААНБ-ийн төлөв.
 * Удирдлага → ААНБ (бүх станц) ба ШТС апп → ААНБ илгээлт (нэг станц) хоёуланд.
 */
export async function AanbRecentShifts({ stations }: { stations: { id: string; name: string }[] }) {
  const db = createAdminClient();
  const shiftRes = await Promise.all(
    stations.map((x) =>
      db.from("station_shifts").select("id, branch_id, closed_at, attendant_names").eq("branch_id", x.id).eq("status", "closed").order("closed_at", { ascending: false }).limit(3),
    ),
  );
  const recentShifts = shiftRes.flatMap((r) => (r.data ?? []) as ShiftRow[]);
  // «*» — 0022-оос өмнө aanb_status багана байхгүй ч алдаа гарахгүй
  const { data: tmData } = recentShifts.length
    ? await db.from("tank_measurements").select("*, tank:station_tanks(name, tank_no, fuel:fuel_types(name))").in("shift_id", recentShifts.map((x) => x.id))
    : { data: [] };
  const tmByShift = new Map<string, TmRow[]>();
  for (const m of (tmData ?? []) as unknown as TmRow[]) tmByShift.set(m.shift_id, [...(tmByShift.get(m.shift_id) ?? []), m]);

  return (
        <section className="card space-y-3">
          <h2 className="font-semibold">📡 ААНБ илгээсэн мэдээлэл <span className="text-xs font-normal text-gray-500">· сүүлийн 3 ээлж</span></h2>
          {stations.map((x) => {
            const list = recentShifts.filter((r) => r.branch_id === x.id);
            return (
              <div key={x.id} className="space-y-2">
                {stations.length > 1 && <h3 className="text-sm font-semibold text-gray-700">⛽ {x.name}</h3>}
                {list.map((sh) => {
                  const ms = (tmByShift.get(sh.id) ?? []).sort((p, q) => tankNoOf(p).localeCompare(tankNoOf(q), undefined, { numeric: true }));
                  return (
                    <div key={sh.id} className="rounded-lg bg-gray-50 px-3 py-2 text-xs">
                      <p className="font-semibold text-gray-800">
                        Ээлж хаасан {fmtDateTime(sh.closed_at)}
                        {sh.attendant_names?.length ? <span className="font-normal text-gray-500"> · {sh.attendant_names.join(", ")}</span> : null}
                      </p>
                      <ul className="mt-1 divide-y divide-gray-200">
                        {ms.map((m) => (
                          <li key={m.id} className="flex justify-between gap-2 py-1">
                            <span>Сав {tankNoOf(m) || "?"} {m.tank?.fuel?.name ?? ""}: {Number(m.liters).toLocaleString("en-US")} л{m.mass_kg != null ? ` / ${Number(m.mass_kg).toLocaleString("en-US")} кг` : ""}</span>
                            <span className={`shrink-0 text-right ${statusCls(m.aanb_status ?? null)}`}>{m.aanb_status ?? "Илгээх дараалалд"}</span>
                          </li>
                        ))}
                        {ms.length === 0 && <li className="py-1 text-gray-400">Энэ ээлжид савны хэмжилт бичээгүй.</li>}
                      </ul>
                    </div>
                  );
                })}
                {list.length === 0 && <p className="text-xs text-gray-400">Хаагдсан ээлж алга.</p>}
              </div>
            );
          })}
          {stations.length === 0 && <p className="text-sm text-gray-400">ШТС салбар алга.</p>}
        </section>
  );
}
