"use client";

import { useActionState, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { submitDaily, type DailyResult } from "./actions";
import type { DailyTank } from "./data";
import { fmt2, litersAtHeight, parseNum } from "@/lib/measure-calc";
import { calcTank, dailyTotals, payCell, payKey, type DailyProduct, type PayChannel } from "@/lib/daily-calc";

const num = (v: string | undefined) => (v == null || v.trim() === "" ? null : parseNum(v));
const fin = (n: number | null): n is number => n != null && Number.isFinite(n);
const fmtN = (n: number | null | undefined, d = 2) => (n == null || !Number.isFinite(n) ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: d }));
const signed = (n: number | null, d = 2) => (n == null ? "—" : `${n > 0 ? "+" : ""}${fmtN(n, d)}`);
const UNIT: Record<PayChannel["kind"], string> = { amount: "₮", count: "ширхэг", liters: "литр" };

/**
 * ШТС өдрийн тайлан (Excel-ийн «N-р сав» хуудасны нэг өдрийн мөр):
 * сав бүр → тоолуур, залин, орлого, эцсийн хэмжилт → зарлага, байвал зохих, илүү/дутуу;
 * төлбөр бүтээгдэхүүнээр → бэлэн мөнгө; түгээгч; илгээх (2 алхамт баталгаажуулалт).
 */
export function DailyForm({
  stationId,
  date,
  minDate,
  maxDate,
  depot,
  tanks,
  channels,
  staff,
  existing,
}: {
  stationId: string;
  date: string;
  minDate: string;
  maxDate: string;
  depot: boolean;
  tanks: DailyTank[];
  channels: PayChannel[];
  staff: { id: string; name: string }[];
  existing: { submitted_at: string; by: string } | null;
}) {
  const router = useRouter();
  const [v, setV] = useState<Record<string, string>>({});
  const [att, setAtt] = useState<string[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(async (prev: DailyResult, f: FormData) => {
    const r = await submitDaily(prev, f);
    setConfirm(false);
    if (r?.ok) {
      setV({});
      setAtt([]);
      window.scrollTo(0, 0);
      router.refresh();
    }
    return r;
  }, null);

  const set = (k: string, val: string) => {
    setV((s) => ({ ...s, [k]: val }));
    setConfirm(false);
    setError("");
  };
  const showPays = !depot && channels.length > 0;
  const showAtt = staff.length > 0;

  // ---- Тооцоо (сервер дахин бодно) ----
  const calc = useMemo(
    () =>
      tanks.map((t) => {
        const k = (x: string) => v[`${x}:${t.id}`];
        const h = num(k("h"));
        const closeL = t.calibration.length ? (fin(h) ? litersAtHeight(t.calibration, h) : null) : num(k("closeL"));
        const readings = t.nozzles.map((n) => ({ start: n.start ?? num(v[`start:${n.id}`]), end: num(v[`end:${n.id}`]) }));
        const c = calcTank({
          openL: t.prev ? t.prev.l : num(k("openL")),
          openKg: t.prev ? t.prev.kg : num(k("openKg")),
          receiptL: num(k("rcptL")),
          receiptKg: num(k("rcptKg")),
          readings,
          testL: num(k("test")),
          closeL,
          closeSg: num(k("sg")),
        });
        return { t, h, closeL, readings, c, outOfTable: t.calibration.length > 0 && fin(h) && closeL == null };
      }),
    [tanks, v],
  );
  const products: DailyProduct[] = useMemo(() => {
    const m = new Map<string, DailyProduct>();
    for (const { t, c } of calc) {
      const cur = m.get(t.fuelId);
      m.set(t.fuelId, { id: t.fuelId, name: t.product, price: t.price, soldL: (cur?.soldL ?? 0) + (c.soldL ?? 0) });
    }
    return [...m.values()];
  }, [calc]);
  const payIn = Object.fromEntries(
    Object.entries(v)
      .filter(([k]) => k.startsWith("pay:"))
      .map(([k, x]) => [k.slice(4), num(x) ?? NaN]),
  );
  const totals = dailyTotals(showPays ? channels : [], products, payIn, num(v.deposit));

  /** Enter дарахад дараагийн нүд рүү */
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const all = Array.from(formRef.current?.querySelectorAll<HTMLInputElement>("input[data-cell]") ?? []);
    all[all.indexOf(e.currentTarget) + 1]?.focus();
  };

  function validate(): string {
    for (const { t, c, closeL, outOfTable, readings } of calc) {
      const name = `${t.label} (${t.product})`;
      if (!t.prev && !(fin(num(v[`openL:${t.id}`])) && fin(num(v[`openKg:${t.id}`])))) return `${name}: эхний үлдэгдэл (литр, кг) бичнэ үү.`;
      if (readings.some((r) => !fin(r.start))) return `${name}: хошууны эхний заалт бичнэ үү.`;
      if (readings.some((r) => !fin(r.end))) return `${name}: хошууны эцсийн заалт бичнэ үү.`;
      if (c.errors.length) return `${name}: ${c.errors.join(", ")}.`;
      if (!fin(num(v[`h:${t.id}`]))) return `${name}: эцсийн өндөр (см) бичнэ үү.`;
      if (outOfTable) return `${name}: өндөр савны таблицаас гадуур байна.`;
      const sg = num(v[`sg:${t.id}`]);
      if (!fin(sg) || sg < 0.6 || sg > 1.1) return `${name}: хувийн жин 0.6–1.1 хооронд (ж: 0.743).`;
      if (!fin(closeL)) return `${name}: эцсийн литр бичнэ үү.`;
    }
    for (const [k, x] of Object.entries(payIn)) if (!(x >= 0)) return `Төлбөрийн нүд буруу байна (${k}).`;
    if (showAtt && !depot && !att.length) return "Ээлжинд гарсан түгээгчийг сонгоно уу.";
    return "";
  }

  const onSubmit = (e: React.FormEvent) => {
    const err = validate();
    if (err) {
      e.preventDefault();
      setError(err);
      return;
    }
    if (!confirm) {
      e.preventDefault();
      setConfirm(true);
      setError("");
    }
  };

  const payload = JSON.stringify({
    tanks: Object.fromEntries(
      tanks.map((t) => [
        t.id,
        Object.fromEntries(["openL", "openKg", "rcptL", "rcptKg", "rcptDoc", "test", "h", "sg", "temp", "closeL"].map((k) => [k, v[`${k}:${t.id}`] ?? ""])),
      ]),
    ),
    starts: Object.fromEntries(tanks.flatMap((t) => t.nozzles.map((n) => [n.id, v[`start:${n.id}`] ?? ""]))),
    ends: Object.fromEntries(tanks.flatMap((t) => t.nozzles.map((n) => [n.id, v[`end:${n.id}`] ?? ""]))),
    pays: Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith("pay:")).map(([k, x]) => [k.slice(4), x])),
    attendants: att,
    deposit: v.deposit ?? "",
  });

  const cell = (key: string, ph = "", w = "w-28") => (
    <input
      data-cell
      value={v[key] ?? ""}
      onChange={(e) => set(key, e.target.value)}
      onKeyDown={onKey}
      inputMode="decimal"
      placeholder={ph}
      className={`input ${w} bg-amber-50 py-1.5 text-right tabular-nums`}
    />
  );

  return (
    <form ref={formRef} action={action} onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="station_id" value={stationId} />
      <input type="hidden" name="report_date" value={date} />
      <input type="hidden" name="payload" value={payload} />

      {state && (
        <div className={`rounded-lg px-3 py-2 text-sm ${state.ok ? "bg-emerald-50 text-emerald-800" : "bg-brand-soft text-brand"}`}>
          <p className="font-semibold">{state.message}</p>
          {state.ok && !state.depot && (
            <p>
              Борлуулалт {fmt2(state.sales)} · Тушаах бэлэн {fmt2(state.cash)}
              {state.diff != null && ` · Зөрүү ${fmt2(state.diff)}`}
            </p>
          )}
          {state.ok && state.warning && <p className="text-amber-700">⚠️ {state.warning}</p>}
        </div>
      )}

      {/* ---- Огноо ---- */}
      <section className="card flex flex-wrap items-center gap-3">
        <label className="text-sm">
          Тайлангийн огноо{" "}
          <input
            type="date"
            value={date}
            min={minDate}
            max={maxDate}
            onChange={(e) => e.target.value && router.push(`?date=${e.target.value}`)}
            className="input ml-1 inline-block w-auto py-1"
          />
        </label>
        <span className="text-xs text-gray-500">Өчигдрийн өглөөнөөс өнөөдрийн өглөө хүртэлх ээлж = өчигдрийн огноо.</span>
        {existing && (
          <p className="w-full rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
            ⚠️ Энэ өдрийн тайлан бөглөгдсөн байна ({existing.by}). Дахин илгээвэл өмнөхийг солино.
          </p>
        )}
      </section>

      {/* ---- Сав бүр ---- */}
      {calc.map(({ t, c, closeL, outOfTable }) => (
        <section key={t.id} className="card space-y-3">
          <h2 className="flex flex-wrap items-baseline gap-2 font-semibold">
            🛢 {t.label} · {t.product}
            {!depot && <span className="text-xs font-normal text-gray-500">{t.price.toLocaleString("en-US")} ₮/л</span>}
          </h2>

          {/* Эхний үлдэгдэл */}
          <div className="rounded-lg bg-gray-50 px-3 py-2 text-sm">
            <span className="text-xs text-gray-500">Эхний үлдэгдэл </span>
            {t.prev ? (
              <>
                <b className="tabular-nums">{fmtN(t.prev.l)} л · {fmtN(t.prev.kg)} кг</b>
                <span className="text-xs text-gray-400"> ({t.prev.date.replace(/-/g, ".")}-ны эцсийн{t.prev.h != null ? ` · ${t.prev.h} см` : ""}{t.prev.sg != null ? ` · ${t.prev.sg}` : ""})</span>
              </>
            ) : (
              <span className="inline-flex flex-wrap items-center gap-1.5">
                {cell(`openL:${t.id}`, "литр")} {cell(`openKg:${t.id}`, "кг")}
                <span className="text-xs text-amber-700">анхны тайлан — гараар бичнэ</span>
              </span>
            )}
          </div>

          {/* Тоолуур */}
          {t.nozzles.length === 0 && !depot && (
            <p className="rounded-lg bg-amber-50 px-3 py-1.5 text-xs text-amber-800">Энэ саванд хошуу тохируулаагүй тул зарлага 0. Удирдлага → ШТС тохиргоо → Хошуу.</p>
          )}
          {t.nozzles.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-gray-400">
                  <tr><th className="font-normal">Хошуу</th><th className="font-normal">Эхний заалт</th><th className="font-normal">Эцсийн заалт</th><th className="text-right font-normal">Гүйлт л</th></tr>
                </thead>
                <tbody>
                  {t.nozzles.map((n) => {
                    const start = n.start ?? num(v[`start:${n.id}`]);
                    const end = num(v[`end:${n.id}`]);
                    return (
                      <tr key={n.id}>
                        <td className="py-1 pr-2">{n.name}</td>
                        <td className="pr-2 tabular-nums">{n.start != null ? fmtN(n.start, 3) : cell(`start:${n.id}`, "эхний", "w-36")}</td>
                        <td className="pr-2">{cell(`end:${n.id}`, "эцсийн", "w-36")}</td>
                        <td className={`text-right tabular-nums ${fin(start) && fin(end) && end < start ? "text-brand" : ""}`}>{fin(start) && fin(end) ? fmtN(end - start, 3) : "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {/* Залин, орлого */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <label className="flex items-center gap-1.5">Залин {cell(`test:${t.id}`, "0", "w-20")} л</label>
            <label className="flex items-center gap-1.5">Орлого {cell(`rcptL:${t.id}`, "литр", "w-24")} {cell(`rcptKg:${t.id}`, "кг", "w-24")}</label>
            <input
              value={v[`rcptDoc:${t.id}`] ?? ""}
              onChange={(e) => set(`rcptDoc:${t.id}`, e.target.value)}
              placeholder="падаан №"
              className="input w-28 py-1.5 text-sm"
            />
          </div>

          {/* Эцсийн хэмжилт */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
            <span className="text-xs font-semibold text-gray-500">Эцсийн хэмжилт</span>
            <label className="flex items-center gap-1.5">Өндөр {cell(`h:${t.id}`, "см", "w-20")} см</label>
            <label className="flex items-center gap-1.5">Х.жин {cell(`sg:${t.id}`, "0.743", "w-20")}</label>
            <label className="flex items-center gap-1.5">Темп {cell(`temp:${t.id}`, "°C", "w-16")}</label>
            {t.calibration.length ? (
              <span className={`tabular-nums ${outOfTable ? "text-brand" : ""}`}>
                → <b>{outOfTable ? "таблицаас гадуур" : fmtN(closeL, 0)}</b> л · <b>{fmtN(c.closeKg)}</b> кг
              </span>
            ) : (
              <label className="flex items-center gap-1.5 text-amber-700">
                Таблиц алга, литр {cell(`closeL:${t.id}`, "литр", "w-24")} → <b className="tabular-nums">{fmtN(c.closeKg)}</b> кг
              </label>
            )}
          </div>

          {/* Үр дүн */}
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg bg-blue-50/60 px-3 py-2 text-sm md:grid-cols-4">
            <div><dt className="text-xs text-gray-500">Зарлага</dt><dd className="tabular-nums"><b>{fmtN(c.soldL)}</b> л · {fmtN(c.soldKg, 0)} кг</dd></div>
            <div><dt className="text-xs text-gray-500">Дундаж х.жин</dt><dd className="tabular-nums">{fmtN(c.avgSg, 4)}</dd></div>
            <div><dt className="text-xs text-gray-500">Байвал зохих</dt><dd className="tabular-nums">{fmtN(c.expectedL)} л · {fmtN(c.expectedKg)} кг</dd></div>
            <div>
              <dt className="text-xs text-gray-500">{c.diffL != null && c.diffL < 0 ? "Дутуу" : "Илүү"}</dt>
              <dd className={`font-semibold tabular-nums ${c.diffL != null && c.diffL < 0 ? "text-brand" : "text-emerald-700"}`}>
                {signed(c.diffL)} л · {signed(c.diffKg)} кг
              </dd>
            </div>
          </dl>
        </section>
      ))}

      {/* ---- Төлбөр бүтээгдэхүүнээр ---- */}
      {showPays && (
        <section className="card space-y-2">
          <h2 className="font-semibold">💳 Төлбөрийн задаргаа</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-gray-500">
                <tr>
                  <th className="py-1 pr-2 font-normal">Суваг</th>
                  {products.map((p) => <th key={p.id} className="pr-2 text-right font-normal">{p.name}</th>)}
                </tr>
              </thead>
              <tbody>
                <tr className="border-y border-gray-100 text-xs text-gray-500">
                  <td className="py-1">Борлуулалт (зарлага × үнэ)</td>
                  {products.map((p) => <td key={p.id} className="pr-2 text-right tabular-nums">{fmtN(totals.byProduct[p.id]?.sales)} ₮</td>)}
                </tr>
                {channels.map((ch) => (
                  <tr key={ch.id} className="border-b border-gray-50">
                    <td className="py-1 pr-2">
                      {ch.name}
                      <span className="text-xs text-gray-400"> · {UNIT[ch.kind]}{ch.calc === "plus" ? " · нэмэх" : ch.calc === "none" ? " · тооцохгүй" : ""}</span>
                    </td>
                    {ch.per_product ? (
                      products.map((p) => {
                        const key = `pay:${payKey(ch.id, p.id)}`;
                        const q = num(v[key]);
                        const sub = fin(q) && q > 0 ? payCell(ch, q, p.price) : null;
                        return (
                          <td key={p.id} className="py-1 pr-2 text-right">
                            {cell(key, "", "w-28 ml-auto")}
                            {sub && ch.kind !== "amount" && <span className="block text-xs text-gray-400">{fmtN(sub.amount)} ₮</span>}
                            {sub && ch.kind === "amount" && sub.liters != null && <span className="block text-xs text-gray-400">{fmtN(sub.liters)} л</span>}
                          </td>
                        );
                      })
                    ) : (
                      <td colSpan={Math.max(products.length, 1)} className="py-1 pr-2 text-right">{cell(`pay:${payKey(ch.id, null)}`, "", "w-32 ml-auto")}</td>
                    )}
                  </tr>
                ))}
                <tr className="border-t border-gray-200 font-semibold">
                  <td className="py-1.5">Бэлэн</td>
                  {products.map((p) => {
                    const b = totals.byProduct[p.id];
                    return (
                      <td key={p.id} className={`pr-2 text-right tabular-nums ${b && b.cash < 0 ? "text-brand" : ""}`}>
                        {fmtN(b?.cash)} ₮<span className="block text-xs font-normal text-gray-500">{fmtN(b?.cashL)} л</span>
                      </td>
                    );
                  })}
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ---- Нийт ---- */}
      {!depot && (
        <section className="card grid max-w-3xl gap-2 text-sm md:grid-cols-2">
          <dl className="space-y-1">
            <div className="flex justify-between"><dt>Нийт борлуулалт</dt><dd className="tabular-nums">{fmt2(totals.sales)}</dd></div>
            <div className="flex justify-between"><dt>Бэлэн бус (хасах)</dt><dd className="tabular-nums">− {fmt2(totals.nonCash)}</dd></div>
            {totals.plus > 0 && <div className="flex justify-between"><dt>Нэмэх (тос г.м)</dt><dd className="tabular-nums">+ {fmt2(totals.plus)}</dd></div>}
            <div className="flex justify-between border-t border-gray-200 pt-1 font-bold"><dt>Тушаах бэлэн</dt><dd className="tabular-nums">{fmt2(totals.cash)}</dd></div>
          </dl>
          <div className="space-y-1">
            <label className="flex items-center justify-between gap-2">Банканд тушаасан {cell("deposit", "₮", "w-36")}</label>
            {totals.diff != null && (
              <p className={`flex justify-between font-semibold ${totals.diff === 0 ? "text-emerald-700" : "text-brand"}`}>
                <span>Зөрүү</span><span className="tabular-nums">{fmt2(totals.diff)}</span>
              </p>
            )}
          </div>
        </section>
      )}

      {/* ---- Түгээгч ---- */}
      {showAtt && (
        <section className="card">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Ээлжинд гарсан түгээгч</h2>
          <div className="flex flex-wrap gap-2">
            {staff.map((s) => {
              const on = att.includes(s.id);
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setAtt(on ? att.filter((x) => x !== s.id) : [...att, s.id]);
                    setConfirm(false);
                  }}
                  className={`rounded-full border px-3.5 py-2 text-sm ${on ? "border-blue-600 bg-blue-600 text-white" : "border-gray-300 bg-white"}`}
                >
                  {on && "✓ "}{s.name}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {error && <p className="rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand">{error}</p>}
      {confirm && !pending && (
        <p className="rounded-lg bg-blue-50 px-3 py-2 text-sm">Тоогоо дахин нэг харчихаад <b>ногоон товчийг</b> дарж илгээнэ.</p>
      )}
      <button
        className={`w-full rounded-xl py-4 text-base font-extrabold text-white disabled:opacity-50 ${confirm ? "bg-emerald-700" : "bg-brand"}`}
        disabled={pending}
      >
        {pending ? "Илгээж байна…" : confirm ? (depot ? `Баталгаажуулах · ${tanks.length} сав` : `Баталгаажуулах · бэлэн ${fmt2(totals.cash)}`) : "Илгээх"}
      </button>
    </form>
  );
}
