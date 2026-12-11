"use client";

import { useActionState, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { readXlsx } from "@/lib/xlsx-lite";
import { parseStationReport, type ParsedReport } from "@/lib/station-import";
import {
  buildPlan,
  guessMapping,
  newPaysOf,
  nozzleKey,
  paySources,
  previewDay,
  transferLabels,
  type ImportMapping,
  type ImportSetup,
} from "@/lib/station-import-plan";
import { fmtLiters, fmtMoney } from "@/lib/station-calc";
import { commitImport, type ImportState } from "./actions";

const storeKey = (id: string) => `station-import-map:${id}`;

/** Тааруулалтыг дараагийн сард ашиглахаар хадгална (сав / хошуу хуудасны нэрээр, суваг эх сурвалжаар) */
function loadSaved(id: string): Partial<ImportMapping> {
  try {
    return JSON.parse(localStorage.getItem(storeKey(id)) ?? "{}") as Partial<ImportMapping>;
  } catch {
    return {};
  }
}

export function ImportClient({ setup }: { setup: ImportSetup }) {
  const router = useRouter();
  const [fileName, setFileName] = useState("");
  const [busy, setBusy] = useState(false);
  const [readErr, setReadErr] = useState("");
  const [rep, setRep] = useState<ParsedReport | null>(null);
  const [map, setMap] = useState<ImportMapping | null>(null);
  const [state, action, pending] = useActionState<ImportState, FormData>(async (prev, f) => {
    const r = await commitImport(prev, f);
    if (r?.ok) {
      setRep(null);
      setMap(null);
      setFileName("");
      router.refresh();
    }
    return r;
  }, null);

  async function onFile(file: File | undefined) {
    setReadErr("");
    setRep(null);
    setMap(null);
    if (!file) return;
    setBusy(true);
    try {
      const parsed = parseStationReport(await readXlsx(await file.arrayBuffer()));
      const saved = loadSaved(setup.stationId);
      const m = guessMapping(parsed, setup, saved);
      // Өмнө хадгалсан сав / хошууны тааруулалт (ижил хуудасны нэр, систем дэх id хүчинтэй бол)
      for (const t of parsed.tanks) {
        const st = saved.tanks?.[t.sheet];
        if (st && setup.tanks.some((x) => x.id === st)) m.tanks[t.sheet] = st;
        t.nozzleLabels.forEach((_, i) => {
          const k = nozzleKey(t.sheet, i);
          const sn = saved.nozzles?.[k];
          if (sn !== undefined && (sn === "" || setup.nozzles.some((x) => x.id === sn)) && !m.nozzles[k]) m.nozzles[k] = sn;
        });
      }
      setRep(parsed);
      setMap(m);
      setFileName(file.name);
    } catch (e) {
      setReadErr(e instanceof Error ? e.message : "Файлыг уншиж чадсангүй.");
    } finally {
      setBusy(false);
    }
  }

  const sources = useMemo(() => (rep ? paySources(rep) : []), [rep]);
  const transfers = useMemo(() => (rep ? transferLabels(rep) : []), [rep]);
  const plan = useMemo(() => (rep && map ? buildPlan(rep, setup, map) : null), [rep, map, setup]);
  const newPays = useMemo(() => (map ? newPaysOf(map, sources) : {}), [map, sources]);
  const previews = useMemo(() => (plan ? plan.days.map((d) => previewDay(d, setup, newPays)) : []), [plan, setup, newPays]);

  const update = (fn: (m: ImportMapping) => void) =>
    setMap((m) => {
      if (!m) return m;
      const next: ImportMapping = { ...m, tanks: { ...m.tanks }, nozzles: { ...m.nozzles }, pays: { ...m.pays }, transfers: { ...m.transfers } };
      fn(next);
      try {
        localStorage.setItem(storeKey(setup.stationId), JSON.stringify(next));
      } catch {
        /* хадгалах боломжгүй — алгасна */
      }
      return next;
    });

  const total = previews.reduce((a, p) => ({ l: a.l + p.salesL, s: a.s + p.sales, n: a.n + p.nonCash, c: a.c + p.cash }), { l: 0, s: 0, n: 0, c: 0 });
  const payOptions = setup.payTypes.filter((p) => !p.source);

  return (
    <div className="space-y-4">
      <section className="card space-y-3">
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <div>
            <label className="label">Excel файл (.xlsx)</label>
            <input type="file" accept=".xlsx" className="input" disabled={busy || pending} onChange={(e) => onFile(e.target.files?.[0])} />
          </div>
          {map && (
            <div>
              <label className="label">Ээлж хүлээлцдэг цаг</label>
              <input value={map.openTime} onChange={(e) => update((m) => (m.openTime = e.target.value))} className="input w-28 text-center tabular-nums" placeholder="09:00" />
            </div>
          )}
        </div>
        {busy && <p className="text-sm text-gray-500">Уншиж байна...</p>}
        {readErr && <p className="rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand">{readErr}</p>}
        {rep && (
          <p className="text-sm text-gray-600">
            <b>{fileName}</b> · {rep.dates[0]} – {rep.dates[rep.dates.length - 1]} ({rep.dates.length} өдөр) · {rep.tanks.length} сав
            {rep.priceActs.length > 0 && ` · үнэ өөрчлөх акт ${rep.priceActs.map((a) => a.date ?? "?").join(", ")}`}
          </p>
        )}
        {state && (
          <div className={`rounded-lg px-3 py-2 text-sm ${state.ok ? "bg-emerald-50 text-emerald-700" : "bg-brand-soft text-brand"}`}>
            {state.message}
            {state.details?.map((x) => <p key={x} className="text-xs">{x}</p>)}
          </div>
        )}
      </section>

      {rep && map && (
        <>
          {/* Сав ба хошуу */}
          <section className="card">
            <h2 className="mb-2 font-semibold">1. Сав ба хошуу</h2>
            <div className="space-y-3">
              {rep.tanks.map((t) => {
                const tankId = map.tanks[t.sheet] ?? "";
                const first = t.days.find((d) => d.nozzles.some((n) => n.start != null));
                return (
                  <div key={t.sheet} className="rounded-lg bg-gray-50 p-2">
                    <div className="grid items-center gap-2 sm:grid-cols-[1fr_16rem]">
                      <p className="text-sm font-medium">📄 {t.sheet}</p>
                      <select value={tankId} onChange={(e) => update((m) => (m.tanks[t.sheet] = e.target.value))} className={`input ${tankId ? "" : "border-brand"}`}>
                        <option value="">— сав сонгох —</option>
                        {setup.tanks.map((x) => (
                          <option key={x.id} value={x.id}>{x.name} · {x.fuelName}</option>
                        ))}
                      </select>
                    </div>
                    <div className="mt-1 space-y-1 pl-4">
                      {t.nozzleLabels.map((label, i) => {
                        const k = nozzleKey(t.sheet, i);
                        const st = first?.nozzles[i]?.start;
                        return (
                          <div key={k} className="grid items-center gap-2 text-sm sm:grid-cols-[1fr_16rem]">
                            <span className="text-gray-600">
                              {label} <span className="text-xs text-gray-400">{st != null ? `эхлэх ${st}` : "заалтгүй"}</span>
                            </span>
                            <select value={map.nozzles[k] ?? ""} onChange={(e) => update((m) => (m.nozzles[k] = e.target.value))} className="input py-1">
                              <option value="">— ашиглахгүй —</option>
                              {setup.nozzles
                                .filter((n) => !tankId || n.tankId === tankId)
                                .map((n) => (
                                  <option key={n.id} value={n.id}>
                                    {n.name} хошуу{n.lastEnd != null ? ` (сүүлийн заалт ${n.lastEnd})` : ""}
                                  </option>
                                ))}
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Төлбөрийн суваг */}
          <section className="card">
            <h2 className="mb-1 font-semibold">2. Төлбөрийн суваг</h2>
            <p className="mb-2 text-xs text-gray-500">Дэд хуудас (эсвэл талоны дэвсгэрт) бүрийг системийн сувагт тааруулна. «Шинээр үүсгэх» бол энэ станцад ижил нэртэй суваг нэмнэ. Бэлэн мөнгө нь үлдэгдлээр бодогдоно.</p>
            <div className="space-y-1">
              {sources.map((s) => (
                <div key={s.source} className="grid items-center gap-2 text-sm sm:grid-cols-[1fr_16rem]">
                  <span>
                    {s.source.replace(/^#/, "")}
                    {s.source.startsWith("#") && <span className="text-xs text-amber-600"> (гараар бичсэн тоо)</span>}{" "}
                    <span className="text-xs text-gray-400">· {fmtLiters(s.liters)}{s.amount ? ` · ${fmtMoney(s.amount)}` : ""}</span>
                  </span>
                  <select value={map.pays[s.source] ?? ""} onChange={(e) => update((m) => (m.pays[s.source] = e.target.value))} className={`input py-1 ${map.pays[s.source] ? "" : "border-brand"}`}>
                    <option value="">— сонгох —</option>
                    {payOptions.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}{p.kind === "count" ? ` (${p.face_value}₮/ш)` : ""}</option>
                    ))}
                    <option value="new">➕ Шинээр үүсгэх: {s.source.replace(/^#/, "")}</option>
                    <option value="skip">Орхих (бэлэнд тооцно)</option>
                  </select>
                </div>
              ))}
              {sources.length === 0 && <p className="text-sm text-gray-400">Бэлэн бус төлбөр алга.</p>}
            </div>
          </section>

          {/* Шилжүүлэг, акт */}
          {transfers.length > 0 && (
            <section className="card">
              <h2 className="mb-1 font-semibold">3. Шилжүүлэг ба акт</h2>
              <p className="mb-2 text-xs text-gray-500">Борлуулалтад орохгүй, савны үлдэгдлээс хасагдана. ШТС руу бол тэр станцын саванд орлого болно.</p>
              <div className="space-y-1">
                {transfers.map((t) => {
                  const v = map.transfers[t.label] ?? { to: "" };
                  const u = setup.units.find((x) => x.id === v.to);
                  return (
                    <div key={t.label} className="grid items-center gap-2 text-sm sm:grid-cols-[1fr_16rem_12rem]">
                      <span>
                        «{t.label}» <span className="text-xs text-gray-400">· {fmtLiters(t.liters)} · {t.fuels.join(", ")}</span>
                      </span>
                      <select value={v.to} onChange={(e) => update((m) => (m.transfers[t.label] = { to: e.target.value }))} className={`input py-1 ${v.to ? "" : "border-brand"}`}>
                        <option value="">— сонгох —</option>
                        <option value="act">📝 Акт (савнаас хасах)</option>
                        {setup.units.map((x) => (
                          <option key={x.id} value={x.id}>🚚 {x.name}{x.is_station ? " (ШТС)" : ""}</option>
                        ))}
                        {!setup.units.some((x) => /агуулах/i.test(x.name)) && <option value="new:Агуулах">➕ Шинэ салбар: Агуулах</option>}
                      </select>
                      {u?.is_station ? (
                        <select value={v.tankId ?? ""} onChange={(e) => update((m) => (m.transfers[t.label] = { to: v.to, tankId: e.target.value }))} className={`input py-1 ${v.tankId ? "" : "border-brand"}`}>
                          <option value="">— хүлээн авах сав —</option>
                          {u.tanks.map((x) => (
                            <option key={x.id} value={x.id}>{x.name}</option>
                          ))}
                        </select>
                      ) : (
                        <span />
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Урьдчилан харах */}
          <section className="card">
            <h2 className="mb-2 font-semibold">{transfers.length ? 4 : 3}. Урьдчилан харах</h2>
            {plan?.errors.length ? (
              <ul className="mb-2 space-y-1 rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand">
                {plan.errors.map((e) => <li key={e}>• {e}</li>)}
              </ul>
            ) : null}
            {transfers.some((t) => {
              const v = map.transfers[t.label];
              return v && setup.units.find((u) => u.id === v.to)?.is_station && !v.tankId;
            }) && <p className="mb-2 rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand">ШТС руу шилжүүлгийн хүлээн авах савыг сонгоно уу.</p>}
            {plan && plan.warnings.length > 0 && (
              <details className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                <summary className="cursor-pointer">⚠️ {plan.warnings.length} анхааруулга</summary>
                <ul className="mt-1 space-y-0.5 text-xs">{plan.warnings.map((w) => <li key={w}>• {w}</li>)}</ul>
              </details>
            )}
            {previews.length > 0 && (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Огноо</th>
                      <th className="text-right">Борлуулалт л</th>
                      <th className="text-right">Борлуулалт ₮</th>
                      <th className="text-right">Бэлэн бус ₮</th>
                      <th className="text-right">Бэлэн ₮</th>
                      <th className="text-right">Бүртгэл</th>
                      <th className="text-right">Хэмжилт</th>
                    </tr>
                  </thead>
                  <tbody>
                    {previews.map((p) => (
                      <tr key={p.date}>
                        <td className="whitespace-nowrap">{p.date}</td>
                        <td className="text-right tabular-nums">{fmtLiters(p.salesL)}</td>
                        <td className="text-right tabular-nums">{fmtMoney(p.sales)}</td>
                        <td className="text-right tabular-nums">{fmtMoney(p.nonCash)}</td>
                        <td className={`text-right tabular-nums ${p.cash < 0 ? "font-semibold text-brand" : ""}`}>{fmtMoney(p.cash)}</td>
                        <td className="text-right tabular-nums">{p.moves || ""}</td>
                        <td className="text-right tabular-nums">{p.measures}{p.receipts ? ` · орлого ${p.receipts}` : ""}</td>
                      </tr>
                    ))}
                    <tr className="font-semibold">
                      <td>Нийт</td>
                      <td className="text-right tabular-nums">{fmtLiters(Math.round(total.l * 1000) / 1000)}</td>
                      <td className="text-right tabular-nums">{fmtMoney(Math.round(total.s * 100) / 100)}</td>
                      <td className="text-right tabular-nums">{fmtMoney(Math.round(total.n * 100) / 100)}</td>
                      <td className="text-right tabular-nums">{fmtMoney(Math.round(total.c * 100) / 100)}</td>
                      <td />
                      <td />
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
            {plan && !plan.errors.length && plan.days.length > 0 && (
              <form
                action={action}
                className="mt-3"
                onSubmit={(e) => {
                  if (!confirm(`${plan.days.length} ээлж (${plan.days[0].date} – ${plan.days[plan.days.length - 1].date}) импортлох уу?\n\nДараа нь «Өмнөх импортууд»-аас бүхэлд нь буцааж болно.`)) e.preventDefault();
                }}
              >
                <input type="hidden" name="station_id" value={setup.stationId} />
                <input type="hidden" name="file_name" value={fileName} />
                <input type="hidden" name="plan" value={JSON.stringify({ days: plan.days, openTime: map.openTime, newPays })} />
                <button
                  disabled={pending || transfers.some((t) => {
                    const v = map.transfers[t.label];
                    return v && setup.units.find((u) => u.id === v.to)?.is_station && !v.tankId;
                  })}
                  className="btn-primary w-full"
                >
                  {pending ? "Импортлож байна..." : `${plan.days.length} ээлж импортлох`}
                </button>
              </form>
            )}
          </section>
        </>
      )}
    </div>
  );
}
