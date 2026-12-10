import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import Link from "next/link";
import { apiHost, envAuth, loadAanbSettings, previewPending, type AanbResponse, type SentRow } from "@/lib/aanb";
import { DEFAULT_AUTO_TIME, nextAutoRun } from "@/lib/aanb-schedule";
import { fmtDate, fmtDateTime } from "@/lib/time";
import { saveAanbSettings, saveStationAanb } from "./actions";
import { AanbAutoForm, AanbButtons } from "./aanb-buttons";

/** HTTP кодын утга (хүн уншихаар) */
function httpMeaning(code: number | null): string {
  if (code == null) return "Сервертэй холбогдож чадсангүй";
  if (code >= 200 && code < 300) return "Амжилттай хүлээн авсан";
  const m: Record<number, string> = {
    400: "Буруу хүсэлт (өгөгдлийн хэлбэр буруу)",
    401: "Нэвтрэх эрх (token) хүчингүй",
    403: "Эрхгүй",
    404: "Хаяг олдсонгүй",
    409: "Давхардсан",
    413: "Хэт их өгөгдөл",
    422: "Өгөгдөл шалгалтад тэнцээгүй",
    429: "Хэт олон хүсэлт — түр хүлээх",
    500: "ААНБ-ийн серверийн алдаа",
    502: "ААНБ-ийн сервер хариу өгөөгүй",
    503: "ААНБ-ийн сервер түр ажиллахгүй",
  };
  return m[code] ?? (code >= 500 ? "ААНБ-ийн серверийн алдаа" : "Алдаа");
}

type Rejected = { index?: number; reason_code?: string; field?: string; message?: string };

/** ААНБ-ийн нэг хариу: HTTP код, ойлгомжтой тайлбар, түүхий код */
function ResponseView({ r }: { r: AanbResponse }) {
  let json: unknown = null;
  try {
    json = r.body ? JSON.parse(r.body) : null;
  } catch {
    json = null;
  }
  const obj = json && typeof json === "object" && !Array.isArray(json) ? (json as Record<string, unknown>) : null;
  const rejected = obj && Array.isArray(obj.rejected) ? (obj.rejected as Rejected[]) : [];
  // Энгийн утгатай талбарууд (тоо, текст) — шууд уншихаар
  const simple = obj ? Object.entries(obj).filter(([, v]) => v == null || ["string", "number", "boolean"].includes(typeof v)) : [];
  const ok = r.status != null && r.status >= 200 && r.status < 300;
  return (
    <div className="mt-1 space-y-1 rounded-lg bg-gray-50 p-2 text-xs">
      <p>
        {r.batch > 1 || r.rows ? <span className="text-gray-500">Багц {r.batch} ({r.rows} мөр) · </span> : null}
        <b className={ok ? "text-emerald-700" : "text-brand"}>HTTP {r.status ?? "—"}</b> — {httpMeaning(r.status)}
      </p>
      {simple.length > 0 && (
        <ul className="space-y-0.5">
          {simple.map(([k, v]) => (
            <li key={k}><span className="text-gray-500">{k}:</span> {String(v)}</li>
          ))}
        </ul>
      )}
      {obj && (
        <p className={rejected.length ? "text-brand" : "text-emerald-700"}>
          {rejected.length ? `Татгалзсан ${rejected.length} мөр:` : "Татгалзсан мөр алга."}
        </p>
      )}
      {rejected.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-brand">
          {rejected.map((x, i) => (
            <li key={i}>
              {x.index != null && <>#{x.index + 1} мөр · </>}
              {[x.reason_code, x.field && `талбар: ${x.field}`, x.message].filter(Boolean).join(" · ")}
            </li>
          ))}
        </ul>
      )}
      {!obj && r.body && <p className="whitespace-pre-wrap break-all">{r.body.slice(0, 2000)}</p>}
      <details>
        <summary className="cursor-pointer text-gray-500">Түүхий хариу (код)</summary>
        <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-white p-2">{json != null ? JSON.stringify(json, null, 2) : r.body || "(хоосон)"}</pre>
      </details>
    </div>
  );
}

/** ISO цагийг УБ огноо болгож n хоног нэмнэ (түүхийн хуудсын шүүлтэд) */
const fmtUb = (iso: string, n: number) => new Date(new Date(iso).getTime() + 8 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);

/** Хүсэлтийн үеийн цаг (серверт нэг удаа рендерлэнэ) */
const nowDate = () => new Date();

type StationRow = { id: string; name: string; aanb_code: string | null; is_depot: boolean; is_active: boolean };
type TankRow = { id: string; branch_id: string; name: string; tank_no: string | null; is_active: boolean; fuel: { name: string } | null };
type LineRow = { report_id: string; branch_id: string; tank_no: string; product: string; volume_l: number; mass_kg: number; aanb_status: string | null; measured_at: string };
const statusCls = (s: string | null) => (!s ? "text-gray-400" : s.startsWith("ИЛГЭЭСЭН") ? "text-emerald-600" : "text-brand");

/** Удирдлага → Тохиргоо → ААНБ илгээлт (зөвхөн админ). client_secret нь .env.local / Cloudflare secret-д */
export default async function AanbSettingsPage() {
  const me = await requireAdmin();
  const db = createAdminClient();
  const org = me.organization_id;
  const [s, { data: logs }, preview, { data: st }, { data: tk }, { data: ln }, { data: tm }] = await Promise.all([
    loadAanbSettings(org),
    db.from("aanb_send_log").select("*").eq("organization_id", org).order("ran_at", { ascending: false }).limit(15),
    previewPending(org),
    db.from("units").select("id, name, aanb_code, is_depot, is_active").eq("organization_id", org).eq("is_station", true).order("name"),
    db.from("station_tanks").select("id, branch_id, name, tank_no, is_active, fuel:fuel_types(name)").eq("organization_id", org).order("name"),
    db.from("measure_lines").select("report_id, branch_id, tank_no, product, volume_l, mass_kg, aanb_status, measured_at").eq("organization_id", org).order("measured_at", { ascending: false }).limit(30),
    // Ээлж хаахад бичсэн хэмжилт («*» — 0022-оос өмнө aanb_status багана байхгүй ч алдаа гарахгүй)
    db.from("tank_measurements").select("*, tank:station_tanks(name, tank_no, fuel:fuel_types(name))").eq("organization_id", org).order("measured_at", { ascending: false }).limit(30),
  ]);
  const stations = (st ?? []) as StationRow[];
  const tanks = (tk ?? []) as unknown as TankRow[];
  type TmRow = { branch_id: string; liters: number; mass_kg: number | null; aanb_status?: string | null; measured_at: string; tank: { name: string; tank_no: string | null; fuel: { name: string } | null } | null };
  const lines = [
    ...((ln ?? []) as LineRow[]),
    ...((tm ?? []) as unknown as TmRow[]).map((m) => ({
      report_id: "",
      branch_id: m.branch_id,
      tank_no: m.tank?.tank_no || (m.tank?.name.match(/\d+/)?.[0] ?? ""),
      product: m.tank?.fuel?.name ?? "",
      volume_l: m.liters,
      mass_kg: m.mass_kg ?? 0,
      aanb_status: m.aanb_status ?? null,
      measured_at: m.measured_at,
    })),
  ]
    .sort((a, b) => b.measured_at.localeCompare(a.measured_at))
    .slice(0, 30);
  const stName = new Map(stations.map((x) => [x.id, x.name]));
  const secretSet = !!process.env["AANB_CLIENT_SECRET"];
  const ea = envAuth();
  const items = preview.items;
  const sendable = items.filter((i) => i.reading);
  const blocked = items.length - sendable.length;
  const autoTime = s?.auto_time ?? DEFAULT_AUTO_TIME;
  const next = nextAutoRun({ auto_send: s?.auto_send, auto_time: autoTime, last_auto_date: s?.last_auto_date }, nowDate());
  const lastAuto = (logs ?? []).find((l) => l.auto);
  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-500">
        ШТС-ийн ээлжийн тайлангаас савны хэмжилтийг ААНБ (api.petroleum.mrpam.gov.mn) руу API push аргаар илгээнэ. Зөвхөн админ харна.
      </p>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ---- Илгээх ---- */}
        <section className="card space-y-3">
          <h2 className="font-semibold">📤 Илгээх</h2>
          <p className="text-sm">
            Илгээх гэж буй: <b>{sendable.length}</b> мөр
            {blocked > 0 && <span className="text-brand"> · илгээх боломжгүй {blocked} (доорх жагсаалтаас шалтгааныг харна)</span>}
          </p>
          <AanbButtons />
          <div className="space-y-2 border-t border-gray-100 pt-3">
            <h3 className="text-sm font-semibold">⏰ Автомат илгээлт</h3>
            <AanbAutoForm on={!!s?.auto_send} time={autoTime} />
            <p className="text-sm">
              Дараагийн илгээлт:{" "}
              {!next ? (
                <b className="text-gray-500">унтраастай</b>
              ) : next.due ? (
                <b className="text-amber-700">одоо (1 минутын дотор)</b>
              ) : (
                <b>{fmtDate(next.date)} {next.time}</b>
              )}
              {next && !next.due && <span className="text-gray-500"> · илгээгээгүй {sendable.length} мөр явна</span>}
            </p>
            {lastAuto && (
              <p className="text-xs text-gray-500">
                Сүүлд автоматаар: {fmtDateTime(lastAuto.ran_at)} · {lastAuto.total} мөр · ✅ {lastAuto.accepted} · ❌ {lastAuto.rejected}
              </p>
            )}
            <p className="text-xs text-gray-500">
              УБ цагаар. Програм (сервер) асаалттай үед минут тутам шалгана. Тэр цагт унтраастай байсан бол асахад тухайн өдрийн илгээлтийг нөхөж илгээнэ.
              7 хоногоос хуучин хэмжилтийг ААНБ хүлээж авахгүй.
            </p>
          </div>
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

      {/* ---- Илгээх гэж буй мэдээлэл (урьдчилан харах) ---- */}
      <section className="card space-y-2 overflow-x-auto">
        <h2 className="font-semibold">🔍 Илгээх гэж буй мэдээлэл ({items.length} мөр)</h2>
        <p className="text-xs text-gray-500">
          «Одоо илгээх» дарвал, эсвэл автомат цаг болоход яг энэ мөрүүд ААНБ руу явна (одоогоор юу ч илгээгээгүй). Зөвхөн доорх талбарууд явна — борлуулалт,
          мөнгө, хошууны заалт, талон явахгүй.
        </p>
        {preview.error && <p className="rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand">{preview.error}</p>}
        <table className="table text-xs">
          <thead>
            <tr>
              <th>Станц</th><th>Эх</th><th>station_code</th><th>tank_no</th><th>Түлш</th><th>Хэмжсэн (measured_at)</th>
              <th className="text-right">Литр</th><th className="text-right">Кг</th><th className="text-right">Нягт кг/м³</th>
              <th className="text-right">Өндөр мм</th><th className="text-right">°C</th><th>Төлөв</th>
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <tr key={i.id} className={i.error ? "bg-red-50/60" : ""}>
                <td>{i.station}</td>
                <td className="text-gray-500">{i.source === "shift" ? "Ээлж хаасан" : "Өдрийн тайлан"}</td>
                <td>{i.reading?.station_code ?? "—"}</td>
                <td>{i.reading?.tank_no ?? (i.tank_no || "?")}</td>
                <td>{i.product}</td>
                <td className="whitespace-nowrap">{i.reading?.measured_at ?? fmtDateTime(i.measured_at)}</td>
                <td className="text-right tabular-nums">{i.reading?.fuel_volume_l ?? "—"}</td>
                <td className="text-right tabular-nums">{i.reading?.mass_kg ?? "—"}</td>
                <td className="text-right tabular-nums">{i.reading?.density_kg_m3 ?? "—"}</td>
                <td className="text-right tabular-nums">{i.reading?.fuel_level_mm ?? "—"}</td>
                <td className="text-right tabular-nums">{i.reading?.temperature_c ?? "—"}</td>
                <td className={i.error ? "text-brand" : "text-emerald-600"}>{i.error ?? "Илгээнэ"}</td>
              </tr>
            ))}
            {items.length === 0 && <tr><td colSpan={12} className="py-4 text-center text-gray-400">Илгээх шинэ хэмжилт алга.</td></tr>}
          </tbody>
        </table>
        {sendable.length > 0 && (
          <details className="text-xs">
            <summary className="cursor-pointer text-gray-500">ААНБ руу явах JSON (яг илгээх хэлбэрээр)</summary>
            <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-gray-50 p-3">{JSON.stringify({ readings: sendable.map((i) => i.reading) }, null, 2)}</pre>
          </details>
        )}
      </section>

      {/* ---- Станц, савны код ---- */}
      <section className="card space-y-3">
        <h2 className="font-semibold">⛽ Станцын код, савны дугаар</h2>
        <p className="text-xs text-gray-500">ААНБ-д бүртгэлтэй station_code-той яг ижил бичнэ. «Агуулах» = борлуулалтгүй сав (нефть бааз): зөвхөн савны хэмжилт бичнэ.
          Савны дугаар (tank_no) ШТС тохиргоонд хадгалагддаг — энд зөвхөн харуулна, <a href="/admin/settings/station" className="text-brand underline">ШТС тохиргооноос засна →</a></p>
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
                  <div key={t.id} className="flex items-center justify-between gap-2">
                    <span>{t.name} <span className="text-xs text-gray-400">· {t.fuel?.name ?? ""}</span></span>
                    {t.tank_no ? (
                      <span className="tabular-nums text-gray-600">tank_no <b>{t.tank_no}</b></span>
                    ) : (
                      <span className="text-xs text-brand">дугаар алга — ШТС тохиргоонд бичнэ</span>
                    )}
                  </div>
                ))}
                {my.length === 0 && <p className="text-xs text-gray-400">Сав алга — ШТС апп → станц → Тохиргоо-оос нэмнэ.</p>}
                <button className="btn-ghost px-3 py-1 text-xs">Хадгалах</button>
              </form>
            );
          })}
          {stations.length === 0 && <p className="text-sm text-gray-400">ШТС салбар алга.</p>}
        </div>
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
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">🧾 Илгээсэн түүх</h2>
            <Link href="/admin/settings/aanb/history" className="text-xs text-brand underline">Бүх илгээсэн мэдээлэл, хайх →</Link>
          </div>
          <ul className="divide-y divide-gray-100 text-sm">
            {(logs ?? []).map((l) => (
              <li key={l.id} className="py-1.5">
                <div className="flex justify-between">
                  <span className="text-xs text-gray-500">{fmtDateTime(l.ran_at)}{l.auto ? " · автомат" : ""}</span>
                  <span className="text-xs">{l.total} мөр · ✅ {l.accepted} · ❌ {l.rejected}</span>
                </div>
                {l.note && l.note !== "OK" && <p className="text-xs text-gray-500">{l.note}</p>}
                {Array.isArray(l.readings) && l.readings.length > 0 && (
                  <details className="mt-1 text-xs">
                    <summary className="cursor-pointer text-gray-600">Илгээсэн мэдээлэл ({l.readings.length} мөр)</summary>
                    <ul className="mt-1 divide-y divide-gray-100 rounded-lg bg-gray-50 px-2">
                      {(l.readings as SentRow[]).map((r, i) => (
                        <li key={i} className="flex justify-between gap-2 py-1">
                          <span>
                            {r.station} · Сав {r.tank_no || "?"} {r.product}: {Number(r.volume_l).toLocaleString("en-US")} л / {Number(r.mass_kg).toLocaleString("en-US")} кг
                            {r.density != null && <> · {r.density} кг/м³</>}
                            <span className="block text-gray-400">хэмжсэн {fmtDateTime(r.measured_at)}</span>
                          </span>
                          <span className={`shrink-0 text-right ${statusCls(r.status)}`}>{r.status}</span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {!l.readings && l.total > 0 && (
                  <Link href={`/admin/settings/aanb/history?${new URLSearchParams({ from: fmtUb(l.ran_at, -7), to: fmtUb(l.ran_at, 0) })}`} className="text-[11px] text-brand underline">
                    Энэ үед илгээсэн мэдээллийг харах →
                  </Link>
                )}
                {Array.isArray(l.response) && l.response.length > 0 ? (
                  (l.response as AanbResponse[]).map((r, i) => <ResponseView key={i} r={r} />)
                ) : l.total > 0 ? (
                  <p className="text-[11px] text-gray-400">ААНБ-ийн хариу хадгалагдаагүй (хариу хадгалдаг болохоос өмнө илгээсэн)</p>
                ) : null}
              </li>
            ))}
            {(logs ?? []).length === 0 && <li className="py-1.5 text-gray-400">Одоогоор илгээгээгүй.</li>}
          </ul>
        </section>
      </div>
    </div>
  );
}
