"use client";

import { useActionState, useMemo, useState } from "react";
import { FormMessage } from "@/components/form-message";
import { litersAtHeight, parseCalibration, parseNum } from "@/lib/measure-calc";
import { saveCalibration } from "./actions";

/** Савны таблиц: Excel-ээс 2 багана (өндөр см, литр) хуулж буулгана. Шалгах тооцоолуур дагалдана. */
export function CalibrationForm({ tankId, initial }: { tankId: string; initial: string }) {
  const [state, action, pending] = useActionState(saveCalibration, null);
  const [text, setText] = useState(initial);
  const [h, setH] = useState("");
  const parsed = useMemo(() => parseCalibration(text), [text]);
  const { points, errors } = parsed;
  const hv = parseNum(h);
  const liters = Number.isNaN(hv) ? null : litersAtHeight(points, hv);

  return (
    <div className="grid gap-4 md:grid-cols-[1fr_16rem]">
      <form action={action} className="space-y-2">
        <input type="hidden" name="tank_id" value={tankId} />
        <textarea
          name="table"
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={18}
          spellCheck={false}
          className="input font-mono text-xs"
          placeholder={"Өндөр(см)\tЛитр\n1\t4\n2\t12\n3\t22\n…"}
        />
        <p className="text-xs text-gray-500">
          Уншсан: <b>{points.length}</b> мөр
          {points.length > 0 && <> · {points[0].h}–{points[points.length - 1].h} см · дээд тал {points[points.length - 1].l} л</>}
        </p>
        {errors.length > 0 && (
          <ul className="rounded-lg bg-brand-soft px-3 py-2 text-xs text-brand">
            {errors.slice(0, 5).map((e) => <li key={e}>{e}</li>)}
          </ul>
        )}
        <button className="btn-primary text-sm" disabled={pending || errors.length > 0 || points.length < 2}>
          {pending ? "Хадгалж байна…" : "Таблиц хадгалах"}
        </button>
        <FormMessage state={state} />
      </form>

      <section className="h-fit space-y-2 rounded-xl bg-gray-50 p-3">
        <h3 className="text-sm font-semibold">🧮 Шалгах</h3>
        <label className="block text-xs text-gray-500">
          Өндөр (см)
          <input value={h} onChange={(e) => setH(e.target.value)} inputMode="decimal" className="input mt-1 text-right" placeholder="131.8" />
        </label>
        <p className="text-sm">
          Литр: <b className="tabular-nums">{h === "" ? "—" : liters == null ? "таблицаас гадуур" : liters.toLocaleString("en-US")}</b>
        </p>
        <p className="text-xs text-gray-400">Хоёр мөрийн хооронд шугаман интерполяц хийнэ (Excel-ийн томьёотой адил). Хадгалахаас өмнө шалгаж болно.</p>
      </section>
    </div>
  );
}
