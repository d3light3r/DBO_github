import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { CalibrationForm } from "../../forms";

/** Савны таблиц (өндөр см → литр) засах: Excel-ээс 2 багана хуулж буулгана */
export default async function TankCalibrationPage({ params }: { params: Promise<{ tankId: string }> }) {
  const me = await requireAdmin();
  const { tankId } = await params;
  const db = createAdminClient();
  const { data: tank } = await db
    .from("station_tanks")
    .select("id, name, tank_no, capacity_liters, branch_id, fuel:fuel_types(name), station:units!station_tanks_branch_id_fkey(name)")
    .eq("id", tankId)
    .eq("organization_id", me.organization_id)
    .maybeSingle();
  if (!tank) notFound();
  const t = tank as unknown as { id: string; name: string; tank_no: string | null; capacity_liters: number | null; branch_id: string; fuel: { name: string } | null; station: { name: string } | null };

  // Supabase нэг удаад 1000 мөр буцаадаг тул хуудаслаж уншина
  const rows: { height_cm: number; liters: number }[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await db.from("tank_calibration").select("height_cm, liters").eq("tank_id", tankId).order("height_cm").range(from, from + 999);
    rows.push(...((data ?? []) as typeof rows));
    if (!data || data.length < 1000) break;
  }
  const initial = rows.map((r) => `${Number(r.height_cm)}\t${Number(r.liters)}`).join("\n");

  return (
    <div className="space-y-3">
      <Link href={`/admin/settings/station?s=${t.branch_id}`} className="text-sm text-brand underline">← ШТС тохиргоо</Link>
      <section className="card space-y-3">
        <div>
          <h2 className="font-semibold">📏 Савны таблиц · {t.station?.name} · {t.name}</h2>
          <p className="text-xs text-gray-500">
            {t.fuel?.name}{t.tank_no ? ` · №${t.tank_no}` : ""}{t.capacity_liters ? ` · багтаамж ${Number(t.capacity_liters).toLocaleString("en-US")} л` : ""} ·
            одоо {rows.length} мөр
          </p>
        </div>
        <ol className="list-decimal space-y-0.5 pl-5 text-xs text-gray-600">
          <li>Excel-ийн «Савны таблиц» хуудаснаас тухайн савны <b>өндөр (см)</b> ба <b>литр</b> 2 баганыг сонгоод Ctrl+C.</li>
          <li>Доорх талбарт Ctrl+V. Гарчгийн мөр, хоосон мөрийг өөрөө алгасна.</li>
          <li>Баруун талын «Шалгах»-аар өндөр оруулж литр зөв гарч байгааг шалгаад хадгална. Хадгалахад хуучин таблицыг бүхэлд нь солино.</li>
        </ol>
        <CalibrationForm tankId={t.id} initial={initial} />
      </section>
    </div>
  );
}
