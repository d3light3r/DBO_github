import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell } from "@/components/app-shell";
import { stationContext } from "@/lib/station-access";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadAanbSettings } from "@/lib/aanb";
import { PAY_CALC_LABELS, PAY_KIND_LABELS } from "@/lib/measure-calc";
import { fmtDateTime } from "@/lib/time";
import { savePayType, saveAanbSettings } from "../actions";
import { AanbButtons } from "./aanb-buttons";

type PayRow = { id: string; branch_id: string | null; name: string; kind: string; face_value: number; calc: string; sort: number; is_active: boolean };
const row = "grid items-center gap-2 border-b border-gray-100 py-2 last:border-0";

/** ААНБ тохиргоо, төлбөрийн төрөл, илгээх, лог (зөвхөн админ) */
export default async function AanbPage() {
  const { emp, isAdmin, stations } = await stationContext();
  if (!isAdmin) notFound();
  const db = createAdminClient();
  const org = emp.organization_id;
  const [s, { data: pt }, { data: logs }, { count: pending }] = await Promise.all([
    loadAanbSettings(org),
    db.from("station_pay_types").select("*").eq("organization_id", org).order("sort").order("created_at"),
    db.from("aanb_send_log").select("*").eq("organization_id", org).order("ran_at", { ascending: false }).limit(15),
    db.from("measure_lines").select("id", { count: "exact", head: true }).eq("organization_id", org).is("aanb_status", null),
  ]);
  const pays = (pt ?? []) as PayRow[];
  const secretSet = !!process.env["AANB_CLIENT_SECRET"];
  const stOptions = (
    <>
      <option value="">Бүх ШТС</option>
      {stations.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
    </>
  );

  return (
    <AppShell
      me={emp}
      app="station"
      title="⛽ ААНБ илгээлт"
      items={[
        { href: "/station", label: "Станцууд", icon: "fuel", exact: true },
        { href: "/station/aanb", label: "ААНБ илгээлт", icon: "send" },
      ]}
    >
      <div className="grid gap-4 lg:grid-cols-2">
        {/* ---- Илгээх ---- */}
        <section className="card space-y-3">
          <h2 className="font-semibold">📤 Илгээх</h2>
          <p className="text-sm">
            Илгээгээгүй хэмжилт: <b>{pending ?? 0}</b> мөр
          </p>
          <AanbButtons />
          <p className="text-xs text-gray-500">
            Өдөр бүр автоматаар илгээх бол <code>/api/aanb/cron</code> хаягийг хуваарьт дуудна (README → «ААНБ»).
            7 хоногоос хуучин хэмжилтийг ААНБ хүлээж авахгүй.
          </p>
        </section>

        {/* ---- Станцууд ---- */}
        <section className="card space-y-2">
          <h2 className="font-semibold">⛽ Станцын код (station_code)</h2>
          <ul className="divide-y divide-gray-100 text-sm">
            {stations.map((x) => (
              <li key={x.id} className="flex justify-between py-1.5">
                <Link href={`/station/${x.id}/settings`} className="underline-offset-2 hover:underline">
                  {x.name} {x.is_depot && <span className="text-xs text-gray-400">· агуулах</span>}
                </Link>
                {x.aanb_code ? <code className="text-xs">{x.aanb_code}</code> : <span className="text-xs text-brand">код бичээгүй</span>}
              </li>
            ))}
          </ul>
          <p className="text-xs text-gray-500">Станц бүрийн код, савны дугаарыг станцын «Тохиргоо» хэсгээс оруулна.</p>
        </section>

        {/* ---- Тохиргоо ---- */}
        <section className="card space-y-3">
          <h2 className="font-semibold">⚙️ API тохиргоо</h2>
          <form action={saveAanbSettings} className="space-y-2 text-sm">
            <label className="block">
              <span className="text-xs text-gray-500">Token авах хаяг (AUTH_URL)</span>
              <input name="auth_url" defaultValue={s?.auth_url ?? ""} className="input" placeholder="https://<host>/realms/<realm>/protocol/openid-connect/token" />
            </label>
            <label className="block">
              <span className="text-xs text-gray-500">API хаяг (API_HOST)</span>
              <input name="api_host" defaultValue={s?.api_host ?? "https://api.petroleum.mrpam.gov.mn"} className="input" />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-xs text-gray-500">CLIENT_ID (secret_id)</span>
                <input name="client_id" defaultValue={s?.client_id ?? ""} className="input" />
              </label>
              <label className="block">
                <span className="text-xs text-gray-500">Компанийн код</span>
                <input name="company_code" defaultValue={s?.company_code ?? ""} className="input" />
              </label>
            </div>
            <label className="block">
              <span className="text-xs text-gray-500">Teams webhook (заавал биш)</span>
              <input name="teams_webhook_url" defaultValue={s?.teams_webhook_url ?? ""} className="input" placeholder="https://…" />
            </label>
            <div className="space-y-1">
              <span className="text-xs text-gray-500">Маягтад нэмэлт талбар харуулах</span>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-1"><input type="checkbox" name="show_level" defaultChecked={s?.show_level} className="accent-brand" />Өндөр (мм)</label>
                <label className="flex items-center gap-1"><input type="checkbox" name="show_sg" defaultChecked={s?.show_sg} className="accent-brand" />Хувийн жин</label>
                <label className="flex items-center gap-1"><input type="checkbox" name="show_temp" defaultChecked={s?.show_temp} className="accent-brand" />Градус (°C)</label>
              </div>
            </div>
            <p className={`text-xs ${secretSet ? "text-emerald-700" : "text-amber-700"}`}>
              client_secret: {secretSet ? "тохируулсан ✓" : "тохируулаагүй — AANB_CLIENT_SECRET орчны хувьсагчид (Cloudflare secret / .env.local) бичнэ"}
            </p>
            <button className="btn-primary text-sm">Хадгалах</button>
          </form>
        </section>

        {/* ---- Лог ---- */}
        <section className="card space-y-2">
          <h2 className="font-semibold">🧾 Илгээсэн түүх</h2>
          <ul className="divide-y divide-gray-100 text-sm">
            {(logs ?? []).map((l) => (
              <li key={l.id} className="py-1.5">
                <div className="flex justify-between">
                  <span className="text-xs text-gray-500">{fmtDateTime(l.ran_at)}</span>
                  <span className="text-xs">{l.total} мөр · ✅ {l.accepted} · ❌ {l.rejected}</span>
                </div>
                {l.note && l.note !== "OK" && <p className="text-xs text-gray-500">{l.note}</p>}
              </li>
            ))}
            {(logs ?? []).length === 0 && <li className="py-1.5 text-gray-400">Одоогоор илгээгээгүй.</li>}
          </ul>
        </section>
      </div>

      {/* ---- Төлбөрийн төрөл ---- */}
      <section className="card space-y-1">
        <h2 className="font-semibold">💳 Төлбөрийн задаргааны мөрүүд</h2>
        <p className="text-xs text-gray-500">
          Тушаах бэлэн мөнгө = борлуулалт − «Хасах» мөрүүд + «Нэмэх» мөрүүд. «Тоо» төрөл (талон) бол ширхэг × нэрлэсэн үнэ.
        </p>
        {pays.map((p) => (
          <form key={p.id} action={savePayType} className={`${row} grid-cols-2 md:grid-cols-[3rem_1fr_8rem_7rem_6rem_7rem_auto_auto]`}>
            <input type="hidden" name="id" value={p.id} />
            <input name="sort" defaultValue={p.sort} inputMode="numeric" className="input py-1 text-right" title="Дараалал" />
            <input name="name" defaultValue={p.name} className="input py-1" required />
            <select name="branch_id" defaultValue={p.branch_id ?? ""} className="input py-1">{stOptions}</select>
            <select name="kind" defaultValue={p.kind} className="input py-1">
              {Object.entries(PAY_KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <input name="face_value" defaultValue={p.kind === "count" ? Number(p.face_value) : ""} inputMode="decimal" className="input py-1 text-right" placeholder="Нэг ширхэг ₮" />
            <select name="calc" defaultValue={p.calc} className="input py-1">
              {Object.entries(PAY_CALC_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="is_active" defaultChecked={p.is_active} className="accent-brand" />Идэвхтэй</label>
            <button className="btn-ghost px-2 py-1 text-xs">Хадгалах</button>
          </form>
        ))}
        <form action={savePayType} className={`${row} grid-cols-2 pt-3 md:grid-cols-[3rem_1fr_8rem_7rem_6rem_7rem_auto]`}>
          <input name="sort" defaultValue={pays.length + 1} inputMode="numeric" className="input py-1 text-right" />
          <input name="name" className="input py-1" placeholder="Qpay 1 / Талон 20000" required />
          <select name="branch_id" defaultValue="" className="input py-1">{stOptions}</select>
          <select name="kind" defaultValue="amount" className="input py-1">
            {Object.entries(PAY_KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input name="face_value" inputMode="decimal" className="input py-1 text-right" placeholder="Нэг ширхэг ₮" />
          <select name="calc" defaultValue="minus" className="input py-1">
            {Object.entries(PAY_CALC_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <button className="btn-primary px-3 py-1 text-xs">Нэмэх</button>
        </form>
      </section>
    </AppShell>
  );
}
