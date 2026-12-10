import { notFound } from "next/navigation";
import { requireStationPage } from "@/lib/station-access";
import { createAdminClient } from "@/lib/supabase/admin";
import Link from "next/link";

export default async function StationSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { emp, isAdmin } = await requireStationPage(id);
  if (!isAdmin) notFound();
  const db = createAdminClient();
  const org = emp.organization_id;
  const [{ data: emps }] = await Promise.all([
    db.from("employees").select("id, full_name, emp_code, branch:branches(name)").eq("organization_id", org).eq("unit_id", id).eq("is_active", true).order("full_name"),
  ]);
  const staff = (emps ?? []) as unknown as { id: string; full_name: string; emp_code: string; branch: { name: string } | null }[];

  return (
    <div className="space-y-4">
      {/* ---- Ажилтан (Ажилтан хэсгээс салбар сонгож ононо) ---- */}
      <section className="card max-w-2xl space-y-2">
        <h2 className="font-semibold">👥 Энэ ШТС-ийн ажилтан ({staff.length})</h2>
        <ul className="divide-y divide-gray-100 text-sm">
          {staff.map((e) => (
            <li key={e.id} className="flex justify-between py-1.5">
              <span>{e.full_name} <span className="text-xs text-gray-400">· {e.emp_code}</span></span>
              <span className="text-xs text-gray-500">📍 {e.branch?.name ?? "координатгүй"}</span>
            </li>
          ))}
          {staff.length === 0 && <li className="py-1.5 text-gray-400">Ажилтан оноогоогүй байна.</li>}
        </ul>
        <p className="text-xs text-gray-500">
          Ажилтныг <Link href="/app/employees" className="text-brand underline">Цаг бүртгэл апп → Ажилтан</Link> хэсгээс засаж «Салбар»-т энэ ШТС-ийг сонгоно.
          📍 Координат нь ажилтан «Ирлээ» дарах цэг.
        </p>
      </section>

      <section className="card space-y-1 text-sm">
        <h2 className="font-semibold">🛢 Сав, хошуу, үнэ, савны таблиц</h2>
        <p className="text-gray-600">
          Удирдлага → Тохиргоо →{" "}
          <Link href={`/admin/settings/station?s=${id}`} className="text-brand underline">ШТС тохиргоо</Link> хэсэгт тохируулна.
        </p>
      </section>
    </div>
  );
}
