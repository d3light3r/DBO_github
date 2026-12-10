import { notFound } from "next/navigation";
import { can } from "@/lib/permissions";
import { requireStationPage } from "@/lib/station-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { fmt2 } from "@/lib/measure-calc";
import { addDays, fmtDateTime, todayUB } from "@/lib/time";
import { loadDailyContext, loadPayTypes } from "./data";
import { DailyForm } from "./daily-form";

type Line = { report_id: string; tank_no: string; product: string; sold_l: number; volume_l: number; mass_kg: number; diff_l: number | null; diff_kg: number | null };
type Report = {
  id: string;
  report_date: string;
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

const dot = (d: string) => d.replace(/-/g, ".");
const n2 = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** ШТС: өдрийн тайлан (сав, тоолуур, хэмжилт, төлбөр). Тохиргоо нь Удирдлага → Тохиргоо → ШТС тохиргоо */
export default async function MeasurePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ date?: string }> }) {
  const { id } = await params;
  const { date: qd } = await searchParams;
  const { emp, station } = await requireStationPage(id);
  if (!can(emp, "station.measure")) notFound();
  const db = createAdminClient();
  const org = emp.organization_id;
  const depot = !!station.is_depot;
  const today = todayUB();
  const minDate = addDays(today, -31);
  const date = qd && /^\d{4}-\d{2}-\d{2}$/.test(qd) && qd <= today && qd >= minDate ? qd : addDays(today, -1);

  const [ctx, channels, { data: staff }, { data: reps }] = await Promise.all([
    loadDailyContext(org, id, date),
    loadPayTypes(org, id),
    db.from("employees").select("id, full_name").eq("organization_id", org).eq("unit_id", id).eq("is_active", true).order("full_name"),
    db.from("measure_reports")
      .select("id, report_date, submitted_at, is_depot, total_sales, cash_due, deposit, difference, attendant_names, warning, employee:employees!measure_reports_submitted_by_fkey(full_name)")
      .eq("branch_id", id)
      .order("report_date", { ascending: false })
      .order("submitted_at", { ascending: false })
      .limit(10),
  ]);
  const reports = (reps ?? []) as unknown as Report[];
  const { data: ln } = reports.length
    ? await db.from("measure_lines").select("report_id, tank_no, product, sold_l, volume_l, mass_kg, diff_l, diff_kg").in("report_id", reports.map((r) => r.id)).order("tank_no")
    : { data: [] };
  const lines = (ln ?? []) as Line[];

  return (
    <div className="mx-auto max-w-4xl space-y-3">
      <section className="card">
        <h1 className="text-lg font-bold">⛽ {depot ? "Савны хэмжилт" : "Өдрийн тайлан"}</h1>
        <p className="text-xs text-gray-500">
          Шар нүдэнд бичнэ. Тоог цэгээр бичнэ (ж: 512.099). Эхний үлдэгдэл, эхний заалт өмнөх өдрийн тайлангаас автоматаар орно;
          эцсийн литр савны таблицаар бодогдоно.
        </p>
      </section>

      {ctx.tanks.length === 0 ? (
        <p className="card text-sm text-gray-500">Энэ станцад сав тохируулаагүй байна. Админд хандана уу.</p>
      ) : (
        <DailyForm
          key={date}
          stationId={id}
          date={date}
          minDate={minDate}
          maxDate={today}
          depot={depot}
          tanks={ctx.tanks}
          channels={channels}
          staff={(staff ?? []).map((e) => ({ id: e.id as string, name: e.full_name as string }))}
          existing={ctx.existing}
        />
      )}

      {reports.length > 0 && (
        <section className="card max-w-3xl">
          <h2 className="mb-2 text-sm font-semibold">Сүүлийн тайлангууд</h2>
          <ul className="divide-y divide-gray-100 text-sm">
            {reports.map((r) => (
              <li key={r.id} className="space-y-1 py-2">
                <div className="flex justify-between gap-2">
                  <span>
                    <b>{dot(r.report_date)}</b>
                    <span className="block text-xs text-gray-500">{fmtDateTime(r.submitted_at)} · {r.employee?.full_name ?? ""}</span>
                  </span>
                  {!r.is_depot && r.cash_due != null && (
                    <span className="text-right text-xs">
                      Борлуулалт <b>{fmt2(Number(r.total_sales ?? 0))}</b> · Тушаах бэлэн <b>{fmt2(Number(r.cash_due))}</b>
                      {r.difference != null && Number(r.difference) !== 0 && <span className="block text-brand">Зөрүү {fmt2(Number(r.difference))}</span>}
                    </span>
                  )}
                </div>
                <ul className="text-xs text-gray-600">
                  {lines.filter((l) => l.report_id === r.id).map((l) => (
                    <li key={l.tank_no + l.product}>
                      {l.tank_no}-р сав · {l.product}: зарлага {n2(Number(l.sold_l))} л, үлдэгдэл {n2(Number(l.volume_l))} л / {n2(Number(l.mass_kg))} кг
                      {l.diff_l != null && (
                        <span className={Number(l.diff_l) < 0 ? "text-brand" : "text-emerald-700"}>
                          {" "}· {Number(l.diff_l) < 0 ? "дутуу" : "илүү"} {n2(Math.abs(Number(l.diff_l)))} л / {n2(Math.abs(Number(l.diff_kg ?? 0)))} кг
                        </span>
                      )}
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
