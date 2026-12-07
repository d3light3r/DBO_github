import Link from "next/link";
import { notFound } from "next/navigation";
import { can } from "@/lib/permissions";
import { requireStationPage } from "@/lib/station-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadStationSetup } from "@/lib/station";
import { extrasOf, loadAanbSettings } from "@/lib/aanb";
import { fmt2 } from "@/lib/measure-calc";
import { fmtDateTime } from "@/lib/time";
import { loadPayTypes } from "./data";
import { MeasureForm } from "./measure-form";

type Line = { report_id: string; tank_no: string; product: string; sold_l: number; volume_l: number; mass_kg: number; aanb_status: string | null };
type Report = {
  id: string;
  submitted_at: string;
  is_depot: boolean;
  total_sales: number | null;
  cash_due: number | null;
  deposit: number | null;
  difference: number | null;
  attendant_names: string[];
  warning: string | null;
  employee: { full_name: string } | null;
};

const statusCls = (s: string | null) =>
  !s ? "text-gray-400" : s.startsWith("ИЛГЭЭСЭН") ? "text-emerald-600" : "text-brand";

export default async function MeasurePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { emp, station, isAdmin } = await requireStationPage(id);
  if (!can(emp, "station.measure")) notFound();
  const db = createAdminClient();
  const org = emp.organization_id;
  const depot = !!station.is_depot;

  const [{ tanks }, settings, pays, { data: staff }, { data: reps }] = await Promise.all([
    loadStationSetup(org, id),
    loadAanbSettings(org),
    loadPayTypes(org, id),
    db.from("employees").select("id, full_name").eq("organization_id", org).eq("unit_id", id).eq("is_active", true).order("full_name"),
    db.from("measure_reports")
      .select("id, submitted_at, is_depot, total_sales, cash_due, deposit, difference, attendant_names, warning, employee:employees!measure_reports_submitted_by_fkey(full_name)")
      .eq("branch_id", id)
      .order("submitted_at", { ascending: false })
      .limit(10),
  ]);
  const reports = (reps ?? []) as unknown as Report[];
  const { data: ln } = reports.length
    ? await db.from("measure_lines").select("report_id, tank_no, product, sold_l, volume_l, mass_kg, aanb_status").in("report_id", reports.map((r) => r.id)).order("tank_no")
    : { data: [] };
  const lines = (ln ?? []) as Line[];

  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <section className="card">
        <h1 className="text-lg font-bold">⛽ {depot ? "Савны хэмжилт" : "Ээлжийн тайлан"}</h1>
        <p className="text-xs text-gray-500">
          Сав бүрийн үлдэгдлийг литр, кг-аар оруулна. Хэмжилт өдөр бүр ААНБ (api.petroleum.mrpam.gov.mn) руу илгээгдэнэ.
        </p>
        {!station.aanb_code && (
          <p className="mt-1 text-xs text-amber-700">
            ⚠️ Энэ станцын ААНБ код (station_code) бичигдээгүй тул хэмжилт API руу явахгүй.{" "}
            {isAdmin && <Link href={`/station/${id}/settings`} className="underline">Тохиргоо</Link>}
          </p>
        )}
      </section>

      {tanks.length === 0 ? (
        <p className="card text-sm text-gray-500">
          Энэ станцад сав тохируулаагүй байна.{" "}
          {isAdmin ? <Link href={`/station/${id}/settings`} className="text-brand underline">Тохиргоо → Сав нэмэх</Link> : "Админд хандана уу."}
        </p>
      ) : (
        <MeasureForm
          stationId={id}
          depot={depot}
          tanks={tanks.map((t) => ({ id: t.id, name: t.name, product: t.fuel.name, price: t.fuel.price }))}
          pays={pays}
          staff={(staff ?? []).map((e) => ({ id: e.id as string, name: e.full_name as string }))}
          extras={extrasOf(settings)}
        />
      )}

      {reports.length > 0 && (
        <section className="card">
          <h2 className="mb-2 text-sm font-semibold">Сүүлийн илгээлтүүд</h2>
          <ul className="divide-y divide-gray-100 text-sm">
            {reports.map((r) => (
              <li key={r.id} className="space-y-1 py-2">
                <div className="flex justify-between gap-2">
                  <span className="text-xs text-gray-500">{fmtDateTime(r.submitted_at)} · {r.employee?.full_name ?? ""}</span>
                  {!r.is_depot && r.cash_due != null && (
                    <span className="text-right text-xs">
                      Борлуулалт <b>{fmt2(Number(r.total_sales ?? 0))}</b> · Бэлэн <b>{fmt2(Number(r.cash_due))}</b>
                      {r.difference != null && Number(r.difference) !== 0 && (
                        <span className="block text-brand">Зөрүү {fmt2(Number(r.difference))}</span>
                      )}
                    </span>
                  )}
                </div>
                <ul className="text-xs">
                  {lines.filter((l) => l.report_id === r.id).map((l) => (
                    <li key={l.tank_no + l.product} className="flex justify-between gap-2">
                      <span>Сав {l.tank_no} · {l.product}: {Number(l.sold_l)} л зарлага, {Number(l.volume_l)} л / {Number(l.mass_kg)} кг</span>
                      <span className={`shrink-0 ${statusCls(l.aanb_status)}`}>{l.aanb_status ?? "Илгээх дараалалд"}</span>
                    </li>
                  ))}
                </ul>
                {r.attendant_names.length > 0 && <p className="text-xs text-gray-500">Түгээгч: {r.attendant_names.join(", ")}</p>}
                {r.warning && <p className="text-xs text-amber-700">⚠️ {r.warning}</p>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
