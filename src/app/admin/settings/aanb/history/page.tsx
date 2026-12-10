import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { density, tankNo } from "@/lib/measure-calc";
import { addDays, fmtDate, fmtDateTime, stationRange } from "@/lib/time";

type Row = {
  key: string;
  source: "Ээлж хаасан" | "Өдрийн тайлан";
  station: string;
  tank_no: string;
  product: string;
  measured_at: string;
  sent_at: string | null;
  volume_l: number;
  mass_kg: number | null;
  density: number | null;
  status: string;
};

const STATUS = [
  { v: "", label: "Бүгд" },
  { v: "sent", label: "Илгээсэн" },
  { v: "rejected", label: "Татгалзсан" },
  { v: "error", label: "Алдаа / хуучирсан" },
] as const;

const kindOf = (s: string) => (s.startsWith("ИЛГЭЭСЭН") ? "sent" : s.startsWith("ТАТГАЛЗСАН") ? "rejected" : "error");
const statusCls = (s: string) => (kindOf(s) === "sent" ? "text-emerald-600" : "text-brand");
const PAGE_SIZE = 200;

/**
 * ААНБ → Илгээсэн түүх: ямар хэмжилт хэзээ илгээгдсэн, төлөв — огноо, станц, төлөв, текстээр хайна.
 * Хэмжсэн огноогоор шүүнэ (хамгийн уртдаа нэг сар).
 */
export default async function AanbHistoryPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await requireAdmin();
  const sp = await searchParams;
  const org = me.organization_id;
  const db = createAdminClient();
  const { from, to, notice } = stationRange(sp.from, sp.to);
  const station = sp.station ?? "";
  const st = STATUS.some((x) => x.v === sp.status) ? (sp.status as string) : "";
  const q = (sp.q ?? "").trim().toLowerCase().slice(0, 100);
  const page = Math.max(1, Math.trunc(Number(sp.page)) || 1);

  const fromTs = `${from}T00:00:00+08:00`;
  const toTs = `${addDays(to, 1)}T00:00:00+08:00`;
  const { data: units } = await db.from("units").select("id, name").eq("organization_id", org).eq("is_station", true).order("name");
  const stName = new Map((units ?? []).map((u) => [u.id as string, u.name as string]));
  const stationOk = !!station && stName.has(station);

  let tmQ = db
    .from("tank_measurements")
    .select("id, branch_id, liters, mass_kg, sg, measured_at, aanb_status, aanb_sent_at, tank:station_tanks(name, tank_no, fuel:fuel_types(name))")
    .eq("organization_id", org)
    .not("aanb_status", "is", null)
    .gte("measured_at", fromTs)
    .lt("measured_at", toTs)
    .order("measured_at", { ascending: false })
    .limit(5000);
  let mlQ = db
    .from("measure_lines")
    .select("id, branch_id, tank_no, product, volume_l, mass_kg, density, measured_at, aanb_status, aanb_sent_at")
    .eq("organization_id", org)
    .not("aanb_status", "is", null)
    .gte("measured_at", fromTs)
    .lt("measured_at", toTs)
    .order("measured_at", { ascending: false })
    .limit(5000);
  if (stationOk) {
    tmQ = tmQ.eq("branch_id", station);
    mlQ = mlQ.eq("branch_id", station);
  }
  const [tm, ml] = await Promise.all([tmQ, mlQ]);

  type Tm = { id: string; branch_id: string; liters: number; mass_kg: number | null; sg: number | null; measured_at: string; aanb_status: string; aanb_sent_at: string | null; tank: { name: string; tank_no: string | null; fuel: { name: string } | null } | null };
  type Ml = { id: string; branch_id: string; tank_no: string; product: string; volume_l: number; mass_kg: number; density: number | null; measured_at: string; aanb_status: string; aanb_sent_at: string | null };
  const all: Row[] = [
    ...((tm.data ?? []) as unknown as Tm[]).map((m): Row => {
      const vol = Number(m.liters);
      const kg = m.mass_kg == null ? null : Number(m.mass_kg);
      return {
        key: `t${m.id}`,
        source: "Ээлж хаасан",
        station: stName.get(m.branch_id) ?? "",
        tank_no: tankNo(m.tank?.name ?? "", m.tank?.tank_no),
        product: m.tank?.fuel?.name ?? "",
        measured_at: m.measured_at,
        sent_at: m.aanb_sent_at,
        volume_l: vol,
        mass_kg: kg,
        density: kg != null ? density(vol, kg, m.sg == null ? null : Number(m.sg)) : null,
        status: m.aanb_status,
      };
    }),
    ...((ml.data ?? []) as Ml[]).map((m): Row => ({
      key: `m${m.id}`,
      source: "Өдрийн тайлан",
      station: stName.get(m.branch_id) ?? "",
      tank_no: m.tank_no,
      product: m.product,
      measured_at: m.measured_at,
      sent_at: m.aanb_sent_at,
      volume_l: Number(m.volume_l),
      mass_kg: Number(m.mass_kg),
      density: m.density == null ? null : Number(m.density),
      status: m.aanb_status,
    })),
  ].sort((a, b) => b.measured_at.localeCompare(a.measured_at));

  // Төлөв + текстээр хайх (станц, сав, түлш, төлөв, литр)
  const rows = all.filter(
    (r) =>
      (!st || kindOf(r.status) === st) &&
      (!q || [r.station, `сав ${r.tank_no}`, r.tank_no, r.product, r.status, r.source, String(r.volume_l), fmtDateTime(r.measured_at)].some((x) => x.toLowerCase().includes(q))),
  );
  const counts = { sent: 0, rejected: 0, error: 0 } as Record<string, number>;
  for (const r of all) counts[kindOf(r.status)]++;
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const shown = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const qs = (p: number) => `?${new URLSearchParams({ from, to, ...(stationOk ? { station } : {}), ...(st ? { status: st } : {}), ...(q ? { q } : {}), page: String(p) })}`;
  const dbError = tm.error?.message ?? ml.error?.message;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">🧾 ААНБ — илгээсэн түүх</h2>
        <Link href="/admin/settings/aanb" className="btn-ghost text-sm">← ААНБ илгээлт</Link>
      </div>

      <form className="card flex flex-wrap items-end gap-2">
        <div><label className="label">Хэмжсэн: эхлэх</label><input type="date" name="from" defaultValue={from} className="input" /></div>
        <div><label className="label">Дуусах</label><input type="date" name="to" defaultValue={to} className="input" /></div>
        <div>
          <label className="label">Станц</label>
          <select name="station" defaultValue={stationOk ? station : ""} className="input">
            <option value="">Бүх станц</option>
            {(units ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Төлөв</label>
          <select name="status" defaultValue={st} className="input">
            {STATUS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
          </select>
        </div>
        <div className="min-w-48 flex-1">
          <label className="label">Хайх</label>
          <input name="q" defaultValue={sp.q ?? ""} className="input" placeholder="Сав 2, АИ-92, ТАТГАЛЗСАН, 18881…" />
        </div>
        <button className="btn-primary">Хайх</button>
      </form>

      {notice && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">{notice}</p>}
      {dbError && <p className="rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand">{/aanb_status/.test(dbError) ? "supabase/migrations/0022_tank_measure_aanb.sql-ийг ажиллуулна уу." : dbError}</p>}

      <p className="text-sm text-gray-600">
        {fmtDate(from)} – {fmtDate(to)}: нийт <b>{all.length}</b> мөр · <span className="text-emerald-600">илгээсэн {counts.sent}</span> ·{" "}
        <span className="text-brand">татгалзсан {counts.rejected}</span> · <span className="text-brand">алдаа {counts.error}</span>
        {(st || q) && <> · шүүлтэд таарсан <b>{rows.length}</b></>}
      </p>

      <section className="card overflow-x-auto p-0">
        <table className="table text-xs">
          <thead>
            <tr>
              <th>Илгээсэн</th><th>Хэмжсэн</th><th>Станц</th><th>Сав</th><th>Түлш</th>
              <th className="text-right">Литр</th><th className="text-right">Кг</th><th className="text-right">Нягт</th><th>Эх</th><th>Төлөв</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.key} className={kindOf(r.status) === "sent" ? "" : "bg-red-50/60"}>
                <td className="whitespace-nowrap">{r.sent_at ? fmtDateTime(r.sent_at) : "—"}</td>
                <td className="whitespace-nowrap">{fmtDateTime(r.measured_at)}</td>
                <td>{r.station}</td>
                <td>{r.tank_no || "?"}</td>
                <td>{r.product}</td>
                <td className="text-right tabular-nums">{r.volume_l.toLocaleString("en-US")}</td>
                <td className="text-right tabular-nums">{r.mass_kg?.toLocaleString("en-US") ?? "—"}</td>
                <td className="text-right tabular-nums">{r.density ?? "—"}</td>
                <td className="text-gray-500">{r.source}</td>
                <td className={statusCls(r.status)}>{r.status}</td>
              </tr>
            ))}
            {shown.length === 0 && <tr><td colSpan={10} className="py-6 text-center text-gray-400">Илгээсэн мэдээлэл олдсонгүй.</td></tr>}
          </tbody>
        </table>
      </section>

      {pages > 1 && (
        <div className="flex items-center justify-center gap-2 text-sm">
          {page > 1 && <Link href={qs(page - 1)} className="btn-ghost px-3 py-1">← Өмнөх</Link>}
          <span className="text-gray-500">{page} / {pages}</span>
          {page < pages && <Link href={qs(page + 1)} className="btn-ghost px-3 py-1">Дараах →</Link>}
        </div>
      )}
    </div>
  );
}
