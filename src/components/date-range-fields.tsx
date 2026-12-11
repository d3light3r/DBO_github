"use client";

import { useState } from "react";

const d = (s: string, n: number) => {
  const x = new Date(`${s}T00:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
};

/** Хурдан сонголтууд: өнөөдрөөс тооцно (7 хоног = Даваа–Ням) */
export function quickRanges(today: string) {
  const wd = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Даваа = 0
  const monday = d(today, -wd);
  const monthStart = `${today.slice(0, 8)}01`;
  const prevEnd = d(monthStart, -1);
  return [
    { key: "today", label: "Өнөөдөр", from: today, to: today },
    { key: "yesterday", label: "Өчигдөр", from: d(today, -1), to: d(today, -1) },
    { key: "week", label: "Энэ 7 хоног", from: monday, to: today },
    { key: "lastweek", label: "Өнгөрсөн 7 хоног", from: d(monday, -7), to: d(monday, -1) },
    { key: "month", label: "Энэ сар", from: monthStart, to: today },
    { key: "lastmonth", label: "Өмнөх сар", from: `${prevEnd.slice(0, 8)}01`, to: prevEnd },
  ];
}

/**
 * Хайлтын формын огнооны блок: дээд мөрөнд хурдан сонголт (Өнөөдөр … Өмнөх сар),
 * доод мөрөнд [before] Эхлэх, Дуусах, [children] (бусад талбар, товч) — бүгд нэг мөрөнд, багтахгүй бол доош ороно.
 * GET форм дотор тавина (name="from" / "to"). flex / grid формд бүтэн мөр эзэлнэ.
 * Сонгоход зөвхөн огноог тохируулна — формын товч дарж байж шүүнэ.
 */
export function DateRangeFields({
  from: from0,
  to: to0,
  today,
  fromLabel = "Эхлэх",
  toLabel = "Дуусах",
  required = false,
  inputClass = "input",
  before,
  children,
}: {
  from: string;
  to: string;
  today: string;
  fromLabel?: string;
  toLabel?: string;
  required?: boolean;
  inputClass?: string;
  before?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const [from, setFrom] = useState(from0);
  const [to, setTo] = useState(to0);
  // Маягт хуудсыг дахин ачаалахгүй (next/form) тул серверээс шинэ огноо ирвэл түүнийг авна
  const [seen, setSeen] = useState(`${from0}_${to0}`);
  if (seen !== `${from0}_${to0}`) {
    setSeen(`${from0}_${to0}`);
    setFrom(from0);
    setTo(to0);
  }
  const ranges = quickRanges(today);
  const quick = ranges.find((r) => r.from === from && r.to === to)?.key ?? "";

  return (
    <div className="col-span-full basis-full space-y-2">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {ranges.map((o) => (
          <label key={o.key} className="flex cursor-pointer items-center gap-1.5">
            <input
              type="radio"
              checked={quick === o.key}
              onChange={() => {
                setFrom(o.from);
                setTo(o.to);
              }}
            />
            {o.label}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2">
      {before}
      <div>
        <label className="label">{fromLabel}</label>
        <input type="date" name="from" value={from} onChange={(e) => setFrom(e.target.value)} max={today} required={required} className={inputClass} />
      </div>
      <div>
        <label className="label">{toLabel}</label>
        <input type="date" name="to" value={to} onChange={(e) => setTo(e.target.value)} max={today} required={required} className={inputClass} />
      </div>
      {children}
      </div>
    </div>
  );
}
