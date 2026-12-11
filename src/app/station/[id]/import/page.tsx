import { redirect } from "next/navigation";
import { requireStationPage } from "@/lib/station-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { can } from "@/lib/permissions";
import { lastReadings, loadStationSetup } from "@/lib/station";
import { loadPayTypes } from "@/lib/station-data";
import { fmtDateTime } from "@/lib/time";
import type { ImportSetup } from "@/lib/station-import-plan";
import { ImportClient } from "./import-client";
import { UndoImportButton } from "./undo-button";

/** Сарын Excel тайлангаас (НХМаягт-05 «N-р сав» хуудсууд) өмнөх ээлжүүдийг оруулах */
export default async function ImportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { emp, station } = await requireStationPage(id);
  if (!can(emp, "station.import")) redirect(`/station/${id}`);
  const db = createAdminClient();
  const org = emp.organization_id;

  const [{ tanks, nozzles }, last, pays, { data: units }, { data: allTanks }, { data: custs }, { data: emps }, imports] = await Promise.all([
    loadStationSetup(org, station.id),
    lastReadings(station.id),
    loadPayTypes(org, station.id),
    db.from("units").select("id, name, is_station").eq("organization_id", org).eq("is_active", true).neq("id", station.id).order("name"),
    db.from("station_tanks").select("id, name, branch_id, fuel_type_id").eq("organization_id", org).eq("is_active", true).order("name"),
    db.from("station_contract_customers").select("id, name, branch_id").eq("organization_id", org).eq("is_active", true).order("name"),
    db.from("employees").select("id, full_name").eq("organization_id", org).eq("is_active", true),
    db.from("station_imports").select("*").eq("branch_id", station.id).order("created_at", { ascending: false }).limit(50),
  ]);

  const setup: ImportSetup = {
    stationId: station.id,
    stationName: station.name,
    tanks: tanks.map((t) => ({ id: t.id, name: t.name, fuelId: t.fuel.id, fuelName: t.fuel.name, price: t.fuel.price })),
    nozzles: nozzles.map((n) => ({ id: n.id, name: n.name, tankId: n.tank_id, lastEnd: last.get(n.id) ?? null })),
    payTypes: pays.map((p) => ({ id: p.id, name: p.name, kind: p.kind, face_value: p.face_value, per_product: p.per_product, source: p.source ?? null })),
    customers: (custs ?? []).filter((c) => !c.branch_id || c.branch_id === station.id).map((c) => ({ id: c.id, name: c.name })),
    units: (units ?? []).map((u) => ({
      id: u.id,
      name: u.name,
      is_station: !!u.is_station,
      tanks: (allTanks ?? []).filter((t) => t.branch_id === u.id).map((t) => ({ id: t.id, name: t.name, fuelId: t.fuel_type_id })),
    })),
    employees: (emps ?? []).map((e) => ({ id: e.id, name: e.full_name })),
  };
  const migrated = !imports.error;
  const empIds = [...new Set((imports.data ?? []).map((x) => x.created_by as string))];
  const { data: byEmp } = empIds.length ? await db.from("employees").select("id, full_name").in("id", empIds) : { data: [] };
  const empName = new Map((byEmp ?? []).map((e) => [e.id as string, e.full_name as string]));

  return (
    <div className="max-w-5xl space-y-4">
      <section className="card">
        <h1 className="text-lg font-bold">📥 Тайлан импорт</h1>
        <p className="mt-1 text-sm text-gray-500">
          Сарын шатахууны тайлангийн Excel файлаас (сав бүрийн «Сар өдөр» хуудас) өдөр бүрийг нэг ээлж болгон оруулна: тоолуурын заалт, савны хэмжилт, орлого, төлбөрийн
          задаргаа (Qpay, терминал, мобайл, талон — дэвсгэртээр), гэрээт / дотоод (харилцагч бүрээр), залин, шилжүүлэг, акт, үнэ өөрчлөх акт. Файлыг хөтөч дээр уншина —
          оруулахаас өмнө тааруулалт ба өдөр бүрийн дүнг харуулна. Импортын хэмжилт ААНБ руу илгээгдэхгүй.
        </p>
      </section>

      {!migrated ? (
        <section className="card text-sm text-amber-700">
          Админ: Supabase дээр <b>0028_transfer_act_import.sql</b> migration-ийг ажиллуулсны дараа импорт ажиллана.
        </section>
      ) : (
        <ImportClient setup={setup} />
      )}

      {migrated && (imports.data ?? []).length > 0 && (
        <section className="card">
          <h2 className="mb-2 font-semibold">Өмнөх импортууд</h2>
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Хугацаа</th>
                  <th className="text-right">Ээлж</th>
                  <th>Файл</th>
                  <th>Оруулсан</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {(imports.data ?? []).map((x) => (
                  <tr key={x.id}>
                    <td className="whitespace-nowrap">{x.date_from} – {x.date_to}</td>
                    <td className="text-right tabular-nums">{x.shifts}</td>
                    <td className="max-w-[16rem] truncate text-xs">{x.file_name}</td>
                    <td className="whitespace-nowrap text-xs text-gray-500">{empName.get(x.created_by) ?? ""} · {fmtDateTime(x.created_at)}</td>
                    <td>
                      <UndoImportButton stationId={station.id} batch={x.id} label={`${x.date_from} – ${x.date_to}`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
