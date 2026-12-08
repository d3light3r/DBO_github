"use client";

import { useActionState, useRef, useState } from "react";
import { submitMeasure, type MeasureResult } from "./actions";
import { EXTRA_FIELDS, fmt2, parseNum, payAmount, reportTotals, type Extras, type PayType } from "@/lib/measure-calc";

export type MeasureTank = { id: string; name: string; product: string; price: number };
type TankKey = "sold" | "volume" | "mass" | "level" | "sg" | "temp";
type TankVals = Partial<Record<TankKey, string>>;

const num = (v: string | undefined) => (v == null || v.trim() === "" ? NaN : parseNum(v));

/** Excel шиг нэг нүүр: сав → төлбөр → түгээгч → илгээх (2 алхамт баталгаажуулалт) */
export function MeasureForm({
  stationId,
  depot,
  tanks,
  pays,
  staff,
  extras,
  defaultDate,
  minDate,
  maxDate,
}: {
  /** Тайлангийн огноо: анхдагч нь өчигдөр (өчигдрийн өглөө → өнөөдрийн өглөөний ээлж) */
  defaultDate: string;
  minDate: string;
  maxDate: string;
  stationId: string;
  depot: boolean;
  tanks: MeasureTank[];
  pays: PayType[];
  staff: { id: string; name: string }[];
  extras: Extras;
}) {
  const [vals, setVals] = useState<Record<string, TankVals>>({});
  const [payIn, setPayIn] = useState<Record<string, string>>({});
  const [att, setAtt] = useState<string[]>([]);
  const [deposit, setDeposit] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [bad, setBad] = useState<Set<string>>(new Set());
  const formRef = useRef<HTMLFormElement>(null);
  const [state, action, pending] = useActionState(async (prev: MeasureResult, f: FormData) => {
    const r = await submitMeasure(prev, f);
    setConfirm(false);
    // Амжилттай бол маягтыг цэвэрлэнэ
    if (r?.ok) {
      setVals({});
      setPayIn({});
      setAtt([]);
      setDeposit("");
      window.scrollTo(0, 0);
    }
    return r;
  }, null);

  const ex = EXTRA_FIELDS.filter((e) => extras[e.key]);
  const showPays = !depot && pays.length > 0;
  const showAtt = !depot && staff.length > 0;

  const totals = reportTotals(
    tanks.map((t) => ({ sold: num(vals[t.id]?.sold), price: depot ? null : t.price })),
    depot ? [] : pays,
    Object.fromEntries(Object.entries(payIn).map(([k, v]) => [k, num(v)])),
    num(deposit) >= 0 ? num(deposit) : null,
  );

  const touch = () => {
    setConfirm(false);
    setError("");
  };
  const setTank = (id: string, k: TankKey, v: string) => {
    setVals((s) => ({ ...s, [id]: { ...s[id], [k]: v } }));
    setBad((b) => { const n = new Set(b); n.delete(`${id}:${k}`); return n; });
    touch();
  };

  /** Enter дарахад дараагийн нүд рүү */
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const all = Array.from(formRef.current?.querySelectorAll<HTMLInputElement>("input[data-cell]") ?? []);
    all[all.indexOf(e.currentTarget) + 1]?.focus();
  };

  function validate(): string[] {
    const b: string[] = [];
    for (const t of tanks) {
      const v = vals[t.id] ?? {};
      for (const k of ["sold", "volume", "mass"] as const) {
        const n = num(v[k]);
        if (depot && k === "sold" && (v[k] ?? "").trim() === "") continue;
        if (Number.isNaN(n) || n < 0 || (k === "volume" && n === 0)) b.push(`${t.id}:${k}`);
      }
      for (const e of ex) {
        const raw = v[e.key] ?? "";
        if (raw.trim() === "") continue;
        const n = num(raw);
        if (Number.isNaN(n) || (e.key === "temp" ? n < -50 || n > 60 : n < 0)) b.push(`${t.id}:${e.key}`);
      }
    }
    if (showPays) {
      for (const p of pays) {
        const raw = payIn[p.id] ?? "";
        if (raw.trim() === "") continue;
        const n = num(raw);
        if (Number.isNaN(n) || n < 0 || (p.kind === "count" && n % 1 !== 0)) b.push(`pay:${p.id}`);
      }
      if (deposit.trim() !== "" && !(num(deposit) >= 0)) b.push("deposit");
    }
    return b;
  }

  const onSubmit = (e: React.FormEvent) => {
    const b = validate();
    if (b.length) {
      e.preventDefault();
      setBad(new Set(b));
      setError("Улаан болсон нүднүүдийг шалгана уу. Тоог цэгээр бичнэ (ж: 512.099).");
      formRef.current?.querySelector<HTMLInputElement>(`input[data-cell="${b[0]}"]`)?.focus();
      return;
    }
    if (showAtt && !att.length) {
      e.preventDefault();
      setError("Ээлжинд гарсан түгээгчийг сонгоно уу.");
      return;
    }
    if (!confirm) {
      e.preventDefault();
      setConfirm(true);
      setError("");
    }
  };

  const cellCls = (key: string) =>
    `w-full min-w-[4.5rem] border-0 px-1.5 py-2.5 text-right tabular-nums outline-none focus:bg-white focus:ring-2 focus:ring-inset focus:ring-blue-500 ${
      bad.has(key) ? "bg-red-100" : "bg-amber-50"
    }`;

  const payload = JSON.stringify({ tanks: vals, pays: payIn, attendants: att, deposit });

  return (
    <form ref={formRef} action={action} onSubmit={onSubmit} className="space-y-3">
      <input type="hidden" name="station_id" value={stationId} />
      <input type="hidden" name="payload" value={payload} />

      {state?.ok && (
        <div className="card bg-emerald-50 text-sm leading-relaxed text-emerald-800">
          ✅ <b>{state.message}</b>
          {!state.depot && (
            <>
              <br />Нийт борлуулалт: <b>{fmt2(state.sales)}</b>
              <br />Тушаах бэлэн мөнгө: <b>{fmt2(state.cash)}</b>
            </>
          )}
          {state.deposit != null && state.diff != null && (
            <><br />Банканд тушаасан: <b>{fmt2(state.deposit)}</b> · Зөрүү: <b>{fmt2(state.diff)}</b></>
          )}
          {state.warning && <><br />⚠️ {state.warning}</>}
        </div>
      )}
      {state && !state.ok && <p className="rounded-lg bg-brand-soft px-3 py-2 text-sm text-brand">{state.message}</p>}

      {/* ---- Огноо ---- */}
      <section className="card flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-2 text-sm font-semibold">
          Тайлангийн огноо
          <input
            type="date"
            name="report_date"
            defaultValue={defaultDate}
            min={minDate}
            max={maxDate}
            required
            onChange={touch}
            className="input w-auto py-1.5"
          />
        </label>
        <span className="text-xs text-gray-500">Өчигдрийн өглөөнөөс өнөөдрийн өглөө хүртэлх ээлж = өчигдрийн огноо</span>
      </section>

      {/* ---- Сав ---- */}
      <section className="card overflow-hidden p-0">
        <h2 className="border-b border-gray-200 bg-gray-50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Савны мэдээлэл</h2>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="bg-gray-100 text-xs">
                <th className="border border-gray-200 px-1.5 py-1.5">Сав</th>
                <th className="border border-gray-200 px-1.5 py-1.5">Зарлага (л)</th>
                <th className="border border-gray-200 px-1.5 py-1.5">Үлдэгдэл (л)</th>
                <th className="border border-gray-200 px-1.5 py-1.5">Үлдэгдэл (кг)</th>
                {ex.map((e) => <th key={e.key} className="border border-gray-200 px-1.5 py-1.5">{e.label}</th>)}
                {!depot && <th className="border border-gray-200 px-1.5 py-1.5">Борлуулалт</th>}
              </tr>
            </thead>
            <tbody>
              {tanks.map((t) => {
                const sold = num(vals[t.id]?.sold);
                return (
                  <tr key={t.id}>
                    <td className="sticky left-0 z-[1] border border-gray-200 bg-white px-2 py-1.5 text-left">
                      <b className="block">{t.name} · {t.product}</b>
                      {!depot && <small className="text-xs text-gray-500">{t.price.toLocaleString("en-US")}₮/л</small>}
                    </td>
                    {(["sold", "volume", "mass", ...ex.map((e) => e.key)] as TankKey[]).map((k) => (
                      <td key={k} className="border border-gray-200 p-0">
                        <input
                          data-cell={`${t.id}:${k}`}
                          inputMode="decimal"
                          autoComplete="off"
                          value={vals[t.id]?.[k] ?? ""}
                          onChange={(e) => setTank(t.id, k, e.target.value)}
                          onKeyDown={onKey}
                          placeholder={depot && k === "sold" ? "0" : ""}
                          className={cellCls(`${t.id}:${k}`)}
                        />
                      </td>
                    ))}
                    {!depot && (
                      <td className="border border-gray-200 bg-gray-50 px-1.5 text-right text-xs tabular-nums">
                        {fmt2(Number.isNaN(sold) ? 0 : sold * t.price).replace("₮", "")}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
            {!depot && (
              <tfoot>
                <tr className="bg-gray-50 font-bold">
                  <td colSpan={4 + ex.length} className="border border-gray-200 px-2 py-2 text-left">Нийт борлуулалт</td>
                  <td className="border border-gray-200 px-1.5 text-right tabular-nums">{fmt2(totals.sales)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      {/* ---- Төлбөр ---- */}
      {showPays && (
        <section className="card overflow-hidden p-0">
          <h2 className="border-b border-gray-200 bg-gray-50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-gray-500">Төлбөрийн задаргаа</h2>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="bg-gray-100 text-xs">
                  <th className="border border-gray-200 px-1.5 py-1.5">Төрөл</th>
                  <th className="border border-gray-200 px-1.5 py-1.5">Ширхэг</th>
                  <th className="border border-gray-200 px-1.5 py-1.5">Дүн (₮)</th>
                </tr>
              </thead>
              <tbody>
                {pays.map((p) => {
                  const sign = p.calc === "plus" ? "+" : p.calc === "minus" ? "−" : "";
                  const input = (
                    <input
                      data-cell={`pay:${p.id}`}
                      inputMode={p.kind === "count" ? "numeric" : "decimal"}
                      autoComplete="off"
                      value={payIn[p.id] ?? ""}
                      onChange={(e) => {
                        setPayIn({ ...payIn, [p.id]: e.target.value });
                        setBad((b) => { const n = new Set(b); n.delete(`pay:${p.id}`); return n; });
                        touch();
                      }}
                      onKeyDown={onKey}
                      className={cellCls(`pay:${p.id}`)}
                    />
                  );
                  return (
                    <tr key={p.id}>
                      <td className="border border-gray-200 px-2 py-1.5 text-left">
                        <span className="inline-block w-4 font-bold text-gray-400">{sign}</span>
                        {p.name}
                        {p.kind === "count" && <small className="text-xs text-gray-500"> × {p.face_value.toLocaleString("en-US")}</small>}
                      </td>
                      {p.kind === "count" ? (
                        <>
                          <td className="border border-gray-200 p-0">{input}</td>
                          <td className="border border-gray-200 bg-gray-50 px-1.5 text-right text-xs tabular-nums">
                            {fmt2(payAmount(p, num(payIn[p.id]))).replace("₮", "")}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="border border-gray-200 bg-gray-50 text-center text-gray-300">—</td>
                          <td className="border border-gray-200 p-0">{input}</td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className={`flex items-center justify-between border-t border-gray-200 bg-emerald-50 px-3 py-3.5 text-base font-extrabold ${totals.cash < 0 ? "text-brand" : ""}`}>
            <span>Тушаах бэлэн мөнгө</span>
            <span className="tabular-nums">{fmt2(totals.cash)}</span>
          </div>
          <label className="flex items-center justify-between gap-3 border-t border-gray-200 px-3 py-2 font-semibold">
            <span>Банканд тушаасан</span>
            <input
              data-cell="deposit"
              inputMode="decimal"
              autoComplete="off"
              placeholder="0"
              value={deposit}
              onChange={(e) => {
                setDeposit(e.target.value);
                setBad((b) => { const n = new Set(b); n.delete("deposit"); return n; });
                touch();
              }}
              onKeyDown={onKey}
              className={`input w-1/2 text-right tabular-nums ${bad.has("deposit") ? "bg-red-100" : "bg-amber-50"}`}
            />
          </label>
          <div className="flex justify-between border-t border-gray-200 px-3 py-3 font-extrabold">
            <span>Зөрүү</span>
            <span className={`tabular-nums ${totals.diff == null ? "" : totals.diff === 0 ? "text-emerald-700" : "text-brand"}`}>
              {totals.diff == null ? "—" : fmt2(totals.diff)}
            </span>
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
                    touch();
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
        {pending
          ? "Илгээж байна…"
          : confirm
            ? depot
              ? `Баталгаажуулах · ${tanks.length} сав`
              : `Баталгаажуулах · бэлэн мөнгө ${fmt2(totals.cash)}`
            : "Илгээх"}
      </button>
    </form>
  );
}
