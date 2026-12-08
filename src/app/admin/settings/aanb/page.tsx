import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { apiHost, envAuth, loadAanbSettings } from "@/lib/aanb";
import { PAY_CALC_LABELS, PAY_KIND_LABELS } from "@/lib/measure-calc";
import { fmtDateTime } from "@/lib/time";
import { saveAanbSettings, savePayType, saveStationAanb } from "./actions";
import { AanbButtons } from "./aanb-buttons";

type PayRow = { id: string; branch_id: string | null; name: string; kind: string; face_value: number; calc: string; sort: number; is_active: boolean };
type StationRow = { id: string; name: string; aanb_code: string | null; is_depot: boolean; is_active: boolean };
type TankRow = { id: string; branch_id: string; name: string; tank_no: string | null; is_active: boolean; fuel: { name: string } | null };
type LineRow = { report_id: string; branch_id: string; tank_no: string; product: string; volume_l: number; mass_kg: number; aanb_status: string | null; measured_at: string };
const row = "grid items-center gap-2 border-b border-gray-100 py-2 last:border-0";
const statusCls = (s: string | null) => (!s ? "text-gray-400" : s.startsWith("ИЛГЭЭСЭН") ? "text-emerald-600" : "text-brand");

/** Удирдлага → Тохиргоо → ААНБ илгээлт (зөвхөн админ). client_secret нь .env.local / Cloudflare secret-д */
export default async function AanbSettingsPage() {
  const me = await requireAdmin();
  const db = createAdminClient();
  const org = me.organization_id;
  const [s, { data: pt }, { data: logs }, { count: pending }, { data: st }, { data: tk }, { data: ln }] = await Promise.all([
    loadAanbSettings(org),
    db.from("station_pay_types").select("*").eq("organization_id", org).order("sort").order("created_at"),
    db.from("aanb_send_log").select("*").eq("organization_id", org).order("ran_at", { ascending: false }).limit(15),
    db.from("measure_lines").select("id", { count: "exact", head: true }).eq("organization_id", org).is("aanb_status", null),
    db.from("units").select("id, name, aanb_code, is_depot, is_active").eq("organization_id", org).eq("is_station", true).order("name"),
    db.from("station_tanks").select("id, branch_id, name, tank_no, is_active, fuel:fuel_types(name)").eq("organization_id", org).order("name"),
    db.from("measure_lines").select("report_id, branch_id, tank_no, product, volume_l, mass_kg, aanb_status, measured_at").eq("organization_id", org).order("measured_at", { ascending: false }).limit(30),
  ]);
  const pays = (pt ?? []) as PayRow[];
  const stations = (st ?? []) as StationRow[];
  const tanks = (tk ?? []) as unknown as TankRow[];
  const lines = (ln ?? []) as LineRow[];
  const stName = new Map(stations.map((x) => [x.id, x.name]));
  const secretSet = !!process.env["AANB_CLIENT_SECRET"];
  const ea = envAuth();
  const stOptions = (
    <>
      <option value="">Бүх ШТС</option>
      {stations.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
    </>
  );

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-500">
        ШТС-ийн ээлжийн тайлангаас савны хэмжилтийг ААНБ (api.petroleum.mrpam.gov.mn) руу API push аргаар илгээнэ. Зөвхөн админ харна.
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ---- Илгээх ---- */}
        <section className="card space-y-3">
          <h2 className="font-semibold">📤 Илгээх</h2>
          <p className="text-sm">Илгээгээгүй хэмжилт: <b>{pending ?? 0}</b> мөр</p>
          <AanbButtons />
          <p className="text-xs text-gray-500">
            Өдөрт нэг удаа: «Одоо илгээх» эсвэл <code>/api/aanb/cron</code>-ийг хуваарьт дуудна. 7 хоногоос хуучин хэмжилтийг ААНБ хүлээж авахгүй.
          </p>
        </section>

        {/* ---- API тохиргоо ---- */}
        <section className="card space-y-3">
          <h2 className="font-semibold">⚙️ API тохиргоо</h2>
          <form action={saveAanbSettings} className="space-y-2 text-sm">
            {ea.authUrl ? (
              <p className="text-xs"><span className="text-gray-500">Token авах хаяг (.env.local: AANB_AUTH_HOST, AANB_REALM):</span><br /><code className="break-all">{ea.authUrl}</code></p>
            ) : (
              <label className="block">
                <span className="text-xs text-gray-500">Token авах хаяг (эсвэл .env.local-д AANB_AUTH_HOST, AANB_REALM)</span>
                <input name="auth_url" defaultValue={s?.auth_url ?? ""} className="input" placeholder="https://<host>/realms/<realm>/protocol/openid-connect/token" />
              </label>
            )}
            <p className="text-xs"><span className="text-gray-500">API хаяг</span><br /><code>{apiHost()}</code></p>
            <div className="grid grid-cols-2 gap-2">
              {ea.clientId ? (
                <p className="text-xs"><span className="text-gray-500">client_id (.env.local: AANB_CLIENT_ID)</span><br /><code>{ea.clientId}</code></p>
              ) : (
                <label className="block">
                  <span className="text-xs text-gray-500">client_id (secret_id)</span>
                  <input name="client_id" defaultValue={s?.client_id ?? ""} className="input" autoComplete="off" />
                </label>
              )}
              <p className="text-xs">
                <span className="text-gray-500">company_code (client_id-аас)</span>
                <br />
                {s?.company_code ? <code>{s.company_code}</code> : <span className="text-brand">client_id «org-…» хэлбэртэй биш — .env.local-д AANB_COMPANY_CODE бичнэ</span>}
              </p>
            </div>
            <label className="block">
              <span className="text-xs text-gray-500">Teams webhook (заавал биш)</span>
              <input name="teams_webhook_url" defaultValue={s?.teams_webhook_url ?? ""} className="input" placeholder="https://…" />
            </label>
            <div className="space-y-1">
              <span className="text-xs text-gray-500">ШТС-ийн маягтад нэмэлт талбар харуулах</span>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-1"><input type="checkbox" name="show_level" defaultChecked={s?.show_level} className="accent-brand" />Өндөр (мм)</label>
                <label className="flex items-center gap-1"><input type="checkbox" name="show_sg" defaultChecked={s?.show_sg} className="accent-brand" />Хувийн жин</label>
                <label className="flex items-center gap-1"><input type="checkbox" name="show_temp" defaultChecked={s?.show_temp} className="accent-brand" />Градус (°C)</label>
              </div>
            </div>
            <p className={`text-xs ${secretSet ? "text-emerald-700" : "text-amber-700"}`}>
              client_secret: {secretSet ? "тохируулсан ✓ (.env.local)" : "тохируулаагүй — .env.local-д AANB_CLIENT_SECRET=… гэж бичээд серверээ дахин асаана"}
            </p>
            <button className="btn-primary text-sm">Хадгалах</button>
          </form>
        </section>
      </div>

      {/* ---- Станц, савны код ---- */}
      <section className="card space-y-3">
        <h2 className="font-semibold">⛽ Станцын код, савны дугаар</h2>
        <p className="text-xs text-gray-500">ААНБ-д бүртгэлтэй station_code, tank_no-той яг ижил бичнэ. Савны дугаар зөвхөн цифр («03» = «3»). Хоосон бол савны нэрнээс тоо авна.</p>
        <div className="grid gap-3 md:grid-cols-2">
          {stations.map((x) => {
            const my = tanks.filter((t) => t.branch_id === x.id && t.is_active);
            return (
              <form key={x.id} action={saveStationAanb} className={`space-y-2 rounded-xl border border-gray-200 p-3 text-sm ${x.is_active ? "" : "opacity-60"}`}>
                <input type="hidden" name="station_id" value={x.id} />
                <div className="flex items-center justify-between gap-2">
                  <b>{x.name}</b>
                  {!x.aanb_code && <span className="text-xs text-brand">код бичээгүй</span>}
                </div>
                <div className="grid grid-cols-[1fr_auto] items-center gap-2">
                  <input name="aanb_code" defaultValue={x.aanb_code ?? ""} maxLength={30} className="input py-1" placeholder="station_code" />
                  <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="is_depot" defaultChecked={x.is_depot} className="accent-brand" />Агуулах</label>
                </div>
                {my.map((t) => (
                  <label key={t.id} className="grid grid-cols-[1fr_6rem] items-center gap-2">
                    <span>{t.name} <span className="text-xs text-gray-400">· {t.fuel?.name ?? ""}</span></span>
                    <input name={`tank_no_${t.id}`} defaultValue={t.tank_no ?? ""} className="input py-1 text-right" placeholder={t.name.match(/\d+/)?.[0] ?? ""} inputMode="numeric" pattern="\d{1,10}" title="Зөвхөн цифр" />
                  </label>
                ))}
                {my.length === 0 && <p className="text-xs text-gray-400">Сав алга — ШТС апп → станц → Тохиргоо-оос нэмнэ.</p>}
                <button className="btn-ghost px-3 py-1 text-xs">Хадгалах</button>
              </form>
            );
          })}
          {stations.length === 0 && <p className="text-sm text-gray-400">ШТС салбар алга.</p>}
        </div>
      </section>

      {/* ---- Төлбөрийн мөрүүд ---- */}
      <section className="card space-y-1">
        <h2 className="font-semibold">💳 Төлбөрийн задаргааны мөрүүд</h2>
        <p className="text-xs text-gray-500">
          Тушаах бэлэн мөнгө = борлуулалт − «Хасах» + «Нэмэх». «Тоо» төрөл (талон) бол ширхэг × нэг ширхэгийн үнэ.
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

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ---- Сүүлийн хэмжилт, төлөв ---- */}
        <section className="card space-y-2">
          <h2 className="font-semibold">📋 Сүүлийн хэмжилтүүд</h2>
          <ul className="divide-y divide-gray-100 text-xs">
            {lines.map((l, i) => (
              <li key={i} className="flex justify-between gap-2 py-1.5">
                <span>
                  {stName.get(l.branch_id) ?? ""} · Сав {l.tank_no || "?"} {l.product}: {Number(l.volume_l)} л / {Number(l.mass_kg)} кг
                  <span className="block text-gray-400">{fmtDateTime(l.measured_at)}</span>
                </span>
                <span className={`shrink-0 text-right ${statusCls(l.aanb_status)}`}>{l.aanb_status ?? "Илгээх дараалалд"}</span>
              </li>
            ))}
            {lines.length === 0 && <li className="py-1.5 text-gray-400">Хэмжилт алга.</li>}
          </ul>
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
    </div>
  );
}
