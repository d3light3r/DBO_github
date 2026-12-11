"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import { addReceipt, closeShift, openShift, saveCloseDraft, type CloseDraft, type StationState } from "./shift-actions";
import { fmtLiters, fmtMoney, readingSales, round2, shiftTotals, validateSplit, type PriceSplit } from "@/lib/station-calc";
import { litersAtHeight, type CalPoint } from "@/lib/measure-calc";
import { fmtTime } from "@/lib/time";
import { dailyTotals, payCell, payKey, type DailyProduct, type PayChannel } from "@/lib/daily-calc";
import { autoPayInput, emptySums, MOVE_META, type MoveSums } from "@/lib/fuel-moves";

export type NozzleView = { id: string; name: string; fuelId: string; fuelName: string; price: number; tankId: string };
export type TankView = {
  id: string;
  name: string;
  fuelName: string;
  book: number;
  /** false = өмнөх хэмжилт, хүлээн авалт алга: энэ хэмжилт эхний үлдэгдэл болно */
  based?: boolean;
  calibration?: CalPoint[];
  /** Сүүлийн хэмжилтийн хувийн жин, литр (байвал зохих кг-д) */
  prevSg?: number | null;
  prevL?: number | null;
};

const parse = (v: string) => {
  const n = Number(v.replace(/[\s,]/g, ""));
  return v.trim() === "" || !Number.isFinite(n) ? null : n;
};

function Message({ state }: { state: StationState }) {
  if (!state) return null;
  return (
    <p className={`rounded-lg px-3 py-2 text-sm ${state.ok ? "bg-emerald-50 text-emerald-700" : "bg-brand-soft text-brand"}`}>{state.message}</p>
  );
}

/** «1872500.5» → «1,872,500.5»: бичих явцад мянгатын таслал (серверт таслалыг хасаж уншина) */
export function groupNum(raw: string): string {
  let s = raw.replace(/[^\d.-]/g, "");
  const neg = s.startsWith("-");
  s = s.replace(/-/g, "");
  const dot = s.indexOf(".");
  const int = (dot < 0 ? s : s.slice(0, dot)).replace(/^0+(?=\d)/, "");
  const dec = dot < 0 ? null : s.slice(dot + 1).replace(/\./g, "");
  return (neg ? "-" : "") + int.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (dec != null ? "." + dec : "");
}

function NumInput({ value, defaultValue, onChange, ...props }: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      inputMode="decimal"
      autoComplete="off"
      className="input text-right tabular-nums"
      {...props}
      value={value != null ? groupNum(String(value)) : undefined}
      defaultValue={defaultValue != null ? groupNum(String(defaultValue)) : undefined}
      onChange={(e) => {
        // Таслал нэмэгдэхэд курсор байрандаа үлдэнэ
        const el = e.target;
        const caret = el.selectionStart ?? el.value.length;
        const before = el.value.slice(0, caret).replace(/[^\d.-]/g, "").length;
        const next = groupNum(el.value);
        if (next !== el.value) {
          el.value = next;
          let i = 0;
          for (let n = 0; i < next.length && n < before; i++) if (/[\d.-]/.test(next[i])) n++;
          el.setSelectionRange(i, i);
        }
        onChange?.(e);
      }}
    />
  );
}

/** Шошго + нүд: утсанд хоёр тал, компьютерт ойрхон (хол зайгүй) */
const FIELD = "grid grid-cols-[1fr_9rem] items-center gap-2 text-sm sm:grid-cols-[16rem_11rem]";
/** Хошууны мөр: утсанд [нэр+эхлэх | нүд] + доор үр дүн; компьютерт Хошуу | Эхлэх | Дуусах | Зарсан */
const NOZZLE_ROW =
  "grid grid-cols-[1fr_9rem] items-center gap-x-3 gap-y-0.5 rounded-lg px-2 py-1.5 text-sm odd:bg-gray-50 sm:grid-cols-[8rem_9rem_11rem_1fr]";

const nozzleLabel = (name: string) => (/^\d+$/.test(name.trim()) ? `Хошуу ${name.trim()}` : name);

/** Хошуунуудыг савоор нь бүлэглэнэ (тохиргооны дарааллаар) */
function byTank<T extends { n: NozzleView }>(rows: T[], tanks: TankView[]) {
  const name = new Map(tanks.map((t) => [t.id, t.name]));
  const groups: { tankId: string; title: string; fuel: string; rows: T[] }[] = [];
  for (const r of rows) {
    let g = groups.find((x) => x.tankId === r.n.tankId);
    if (!g) groups.push((g = { tankId: r.n.tankId, title: name.get(r.n.tankId) ?? "Сав", fuel: r.n.fuelName, rows: [] }));
    g.rows.push(r);
  }
  return groups;
}

function TankHeader({ title, fuel }: { title: string; fuel: string }) {
  return (
    <p className="mt-2 flex items-center gap-2 border-b border-gray-200 pb-1 text-sm font-semibold">
      🛢 {title} <span className="text-xs font-normal text-gray-500">· {fuel}</span>
    </p>
  );
}

function NozzleHead({ start, end }: { start: string; end: string }) {
  return (
    <div className="hidden grid-cols-[8rem_9rem_11rem_1fr] gap-x-3 px-2 text-[11px] text-gray-400 sm:grid">
      <span>Хошуу</span>
      <span className="text-right">{start}</span>
      <span className="text-right">{end}</span>
      <span />
    </div>
  );
}

export type StaffView = { id: string; name: string };

/** Ээлжинд гарсан түгээгчид: товчоор сонгоно (сонгосон нь «attendants» нэрээр илгээгдэнэ) */
function StaffPicker({ staff, value, onChange, title }: { staff: StaffView[]; value: string[]; onChange: (v: string[]) => void; title: string }) {
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-medium">{title}</p>
      <div className="flex flex-wrap gap-2">
        {staff.map((p) => {
          const on = value.includes(p.id);
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => onChange(on ? value.filter((x) => x !== p.id) : [...value, p.id])}
              className={`rounded-full border px-3.5 py-1.5 text-sm ${on ? "border-blue-600 bg-blue-600 text-white" : "border-gray-300 bg-white text-gray-700"}`}
            >
              {on && "✓ "}
              {p.name}
            </button>
          );
        })}
      </div>
      {value.map((id) => <input key={id} type="hidden" name="attendants" value={id} />)}
      {value.length === 0 && <p className="text-xs text-amber-600">Ээлжинд гарч буй түгээгчдээ сонгоно уу (ж: 2 хүн).</p>}
    </div>
  );
}

// ---------------- Ээлж нээх ----------------
export function OpenShiftForm({
  stationId,
  nozzles,
  lastEnd,
  handoverExpected,
  tanks = [],
  staff = [],
  defaultAttendants = [],
}: {
  stationId: string;
  nozzles: NozzleView[];
  tanks?: TankView[];
  lastEnd: Record<string, number>;
  handoverExpected: number;
  staff?: StaffView[];
  defaultAttendants?: string[];
}) {
  const [state, action, pending] = useActionState(openShift, null);
  const [att, setAtt] = useState<string[]>(defaultAttendants);
  const [received, setReceived] = useState("");
  const r = parse(received);
  const handoverDiff = r == null ? null : round2(r - handoverExpected);

  return (
    <form action={action} className="card space-y-4">
      <input type="hidden" name="station_id" value={stationId} />
      <h2 className="font-semibold">Ээлж нээх</h2>

      <StaffPicker staff={staff} value={att} onChange={setAtt} title="👥 Ээлжинд гарах түгээгчид" />

      <div className="space-y-1">
        <p className="text-sm font-medium">1. Тоолуурын эхлэх заалт</p>
        {byTank(nozzles.map((n) => ({ n })), tanks).map((g) => (
          <div key={g.tankId} className="space-y-0.5">
            <TankHeader title={g.title} fuel={g.fuel} />
            <NozzleHead start="Өмнөх ээлж" end="Эхлэх заалт" />
            {g.rows.map(({ n }) => (
              <label key={n.id} className={NOZZLE_ROW}>
                <span>
                  <b className="font-medium">{nozzleLabel(n.name)}</b>
                  {lastEnd[n.id] != null && <span className="block text-[11px] text-gray-400 sm:hidden">Өмнөх ээлж: {lastEnd[n.id]}</span>}
                </span>
                <span className="hidden text-right text-xs tabular-nums text-gray-500 sm:block">{lastEnd[n.id] ?? "—"}</span>
                <NumInput name={`start_${n.id}`} defaultValue={lastEnd[n.id] ?? ""} required />
              </label>
            ))}
          </div>
        ))}
      </div>

      <div className="space-y-2">
        <p className="text-sm font-medium">2. Өмнөх ээлжээс хүлээн авсан бэлэн мөнгө</p>
        <p className="text-xs text-gray-500">Өмнөх ээлж шилжүүлсэн гэж бүртгэсэн: <b>{fmtMoney(handoverExpected)}</b>. Бодитоор тоолоод оруулна уу.</p>
        <NumInput name="handover_received" value={received} onChange={(e) => setReceived(e.target.value)} placeholder="0" required className="input text-right tabular-nums sm:w-[11rem]" />
        {handoverDiff != null && handoverDiff !== 0 && (
          <p className="text-xs text-amber-700">Зөрүү: {fmtMoney(handoverDiff)} — ээлж нээсний дараа менежерт мэдэгдээрэй.</p>
        )}
      </div>

      <Message state={state} />
      <button className="btn-primary w-full py-3" disabled={pending}>{pending ? "Нээж байна..." : "Ээлж нээх"}</button>
    </form>
  );
}

// ---------------- Түлш хүлээн авах ----------------
export function ReceiptForm({ stationId, tanks }: { stationId: string; tanks: TankView[] }) {
  const [liters, setLiters] = useState("");
  const [sgIn, setSgIn] = useState("");
  const [kgIn, setKgIn] = useState("");
  const [src, setSrc] = useState<"sg" | "kg">("sg");
  const [state, action, pending] = useActionState(async (prev: StationState, fd: FormData) => {
    const r = await addReceipt(prev, fd);
    if (r?.ok) {
      setLiters("");
      setSgIn("");
      setKgIn("");
      setSrc("sg");
    }
    return r;
  }, null);
  // Хувийн жин ↔ кг: сүүлд бичсэнийг нь эх болгож нөгөөг бодно
  const L = parse(liters);
  const sg = src === "sg" ? parse(sgIn) : L && parse(kgIn) != null ? Math.round((parse(kgIn)! / L) * 10000) / 10000 : null;
  const kg = src === "kg" ? parse(kgIn) : L != null && sg != null ? Math.round(L * sg) : null;
  const badSg = sg != null && (sg < 0.6 || sg > 1.1);
  const cls = "input py-1.5 text-right tabular-nums";
  return (
    <form action={action} className="space-y-2 sm:max-w-[40rem]">
      <input type="hidden" name="station_id" value={stationId} />
      <input type="hidden" name="src" value={src} />
      <label className="block space-y-0.5 text-[11px] text-gray-500">
        <span>Сав</span>
        <select name="tank_id" className="input py-1.5 text-sm" required defaultValue="">
          <option value="" disabled>Сав сонгох</option>
          {tanks.map((t) => (
            <option key={t.id} value={t.id}>{t.name} · {t.fuelName}</option>
          ))}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2 text-[11px] text-gray-500 sm:grid-cols-4">
        <label className="space-y-0.5">
          <span>Литр</span>
          <NumInput name="liters" value={liters} onChange={(e) => setLiters(e.target.value)} placeholder="3,000" required className={cls} />
        </label>
        <label className="space-y-0.5">
          <span>Хувийн жин {src === "kg" && sg != null && <i className="text-gray-400">(бодсон)</i>}</span>
          <NumInput
            name="sg"
            value={src === "sg" ? sgIn : sg != null ? String(sg) : ""}
            onChange={(e) => {
              setSgIn(e.target.value);
              setSrc("sg");
            }}
            placeholder="0.845"
            className={`${cls} ${badSg ? "border-brand" : ""} ${src === "kg" ? "bg-gray-50" : ""}`}
          />
        </label>
        <label className="space-y-0.5">
          <span>Кг {src === "sg" && kg != null && <i className="text-gray-400">(бодсон)</i>}</span>
          <NumInput
            name="mass_kg"
            value={src === "kg" ? kgIn : kg != null ? String(kg) : ""}
            onChange={(e) => {
              setKgIn(e.target.value);
              setSrc("kg");
            }}
            placeholder="2,535"
            className={`${cls} ${src === "sg" ? "bg-gray-50" : ""}`}
          />
        </label>
        <label className="space-y-0.5">
          <span>Темп (°C)</span>
          <NumInput name="temp_c" placeholder="10" className={cls} />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2 text-[11px] text-gray-500">
        <label className="space-y-0.5">
          <span>Падааны №</span>
          <input name="doc_no" className="input py-1.5 text-sm" placeholder="№" />
        </label>
        <label className="space-y-0.5">
          <span>Нийлүүлэгч</span>
          <input name="supplier" className="input py-1.5 text-sm" placeholder="Нийлүүлэгч" />
        </label>
      </div>
      {badSg && <p className="text-xs text-brand">Хувийн жин 0.6–1.1 хооронд байх ёстой</p>}
      <Message state={state} />
      <button className="btn-primary px-4 py-2 text-sm" disabled={pending}>{pending ? "Хадгалж байна..." : "Хүлээн авснаа бүртгэх"}</button>
    </form>
  );
}

// ---------------- Ээлж хаах ----------------
/** Бүртгэлээс бөглөгдсөн нүд (гараар өөрчлөхгүй) */
function AutoCell({ v, liters }: { v?: number; liters: boolean }) {
  return (
    <span className="inline-block w-28 rounded-lg border border-dashed border-sky-200 bg-sky-50/60 px-2 py-1 text-right tabular-nums text-sky-900">
      {v ? (liters ? fmtLiters(v) : fmtMoney(v)) : <span className="text-gray-400">0</span>}
    </span>
  );
}

export function CloseShiftForm({
  stationId,
  shiftId,
  nozzles,
  starts,
  tanks,
  channels,
  talonAmount = 0,
  draft,
  draftAt,
  staff = [],
  attendants = [],
  moveSums = emptySums(),
  priceChanges = {},
  pendingPrice = [],
  editStarts = false,
}: {
  /** Админ засварт дахин нээсэн ээлжийн эхлэх заалтыг засна */
  editStarts?: boolean;
  /** Ээлжийн дундуур үнэ өөрчлөгдсөн хошуу: шинэ үнэ эхэлсэн заалт, хуучин үнэ */
  priceChanges?: Record<string, PriceSplit>;
  /** Үнэ өөрчлөгдсөн ч заалт бичээгүй хошуунууд («Үнэ өөрчлөлт» цэснээс бичнэ) */
  pendingPrice?: string[];
  stationId: string;
  /** Залин (хошуугаар), дотоод хэрэгцээ, гэрээт (бүтээгдэхүүнээр) бүртгэлийн литр */
  moveSums?: MoveSums;
  /** Нээлттэй ээлжийн id (төхөөрөмж дээрх нөөц хуулбарын түлхүүр) */
  shiftId: string;
  nozzles: NozzleView[];
  starts: Record<string, number>;
  tanks: TankView[];
  /** ШТС тохиргооны төлбөрийн сувгууд */
  channels: PayChannel[];
  /** Энэ ээлжинд "Талон" хэсгээс оруулсан талоны нийт дүн */
  talonAmount?: number;
  /** Түр хадгалсан ноорог */
  draft?: CloseDraft | null;
  draftAt?: string | null;
  staff?: StaffView[];
  /** Ээлж нээхдээ сонгосон түгээгчид */
  attendants?: string[];
}) {
  const [state, action, pending] = useActionState(closeShift, null);
  const obj = (k: string) => (draft && typeof draft[k] === "object" ? (draft[k] as Record<string, string>) : {});
  const str = (k: string) => (draft && typeof draft[k] === "string" ? (draft[k] as string) : "");
  const [ends, setEnds] = useState<Record<string, string>>(obj("ends"));
  const [startsIn, setStartsIn] = useState<Record<string, string>>(obj("starts"));
  const [dip, setDip] = useState<Record<string, string>>(obj("dip"));
  const [pay, setPay] = useState<Record<string, string>>(obj("pay"));
  const [counted, setCounted] = useState(str("counted"));
  const [handover, setHandover] = useState(str("handover"));
  const [note, setNote] = useState(str("note"));
  const [att, setAtt] = useState<string[]>(str("att") ? str("att").split(",") : attendants);

  // ---- Түр хадгалах ----
  const [saving, startSave] = useTransition();
  const [savedAt, setSavedAt] = useState<string | null>(draftAt ?? null);
  const [saveMsg, setSaveMsg] = useState<{ section: number; ok: boolean; text: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const touch = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setDirty(true);
  };
  const snapshot = () => ({ ends, starts: startsIn, dip, pay, counted, handover, note, att: att.join(","), book: obj("book") });
  const saveDraft = (section: number) =>
    startSave(async () => {
      const fd = new FormData();
      fd.set("station_id", stationId);
      fd.set("draft", JSON.stringify(snapshot()));
      // Сүлжээ гацвал товч «Хадгалж байна...» дээр үүрд үлдэхгүй: 20 секундэд хариу ирэхгүй бол алдаа
      const timeout = new Promise<null>((res) => setTimeout(() => res(null), 20_000));
      const r = await Promise.race([saveCloseDraft(fd).catch(() => null), timeout]);
      if (r?.ok) {
        setSavedAt(r.message);
        setDirty(false);
        setSaveMsg({ section, ok: true, text: "Хадгаллаа" });
      } else
        setSaveMsg({
          section,
          ok: false,
          text: r?.message ?? "Сервертэй холбогдож чадсангүй — дахин дарна уу (бичсэн тоо энэ төхөөрөмж дээр хадгалагдсан)",
        });
    });

  // ---- Төхөөрөмж дээрх нөөц хуулбар (localStorage): refresh хийсэн ч бичсэн тоо алга болохгүй ----
  const localKey = `shts-close:${shiftId}`;
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    try {
      const raw = localStorage.getItem(localKey);
      if (!raw) return;
      const local = JSON.parse(raw) as { at: string; d: CloseDraft };
      // Серверийн ноорогоос шинэ бол л сэргээнэ
      if (draftAt && local.at <= draftAt) return;
      const o = (k: string) => (local.d[k] && typeof local.d[k] === "object" ? (local.d[k] as Record<string, string>) : {});
      const s = (k: string) => (typeof local.d[k] === "string" ? (local.d[k] as string) : "");
      /* eslint-disable react-hooks/set-state-in-effect -- нэг удаагийн сэргээлт (SSR-д localStorage байхгүй) */
      setEnds(o("ends"));
      setStartsIn(o("starts"));
      setDip(o("dip"));
      setPay(o("pay"));
      setCounted(s("counted"));
      setHandover(s("handover"));
      setNote(s("note"));
      if (s("att")) setAtt(s("att").split(","));
      setDirty(true);
      /* eslint-enable react-hooks/set-state-in-effect */
    } catch {
      // эвдэрсэн нөөц — үл тооно
    }
  }, [localKey, draftAt]);
  useEffect(() => {
    if (!dirty) return;
    try {
      localStorage.setItem(localKey, JSON.stringify({ at: new Date().toISOString(), d: { ends, starts: startsIn, dip, pay, counted, handover, note, att: att.join(","), book: obj("book") } }));
    } catch {
      // хадгалах зай дүүрсэн г.м.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- obj("book") нь серверийн ноорогоос (өөрчлөгдөхгүй)
  }, [dirty, localKey, ends, startsIn, dip, pay, counted, handover, note, att]);
  // Ээлж амжилттай хаагдвал нөөцийг устгана
  useEffect(() => {
    if (state?.ok) localStorage.removeItem(localKey);
  }, [state, localKey]);
  // Хадгалаагүй өөрчлөлттэй үед хуудсаа хаах/refresh хийхэд анхааруулна
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  // Сервер, хөтөч хоёр ижил гаргана (toLocaleTimeString орчноос хамаарч «15:34» / «03:34 PM» болж hydration алдаа гаргадаг)
  const hhmm = fmtTime;
  const draftBar = (section: number) => (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t border-dashed border-gray-200 pt-2 text-xs">
      {saveMsg?.section === section && <span className={saveMsg.ok ? "text-emerald-600" : "text-brand"}>{saveMsg.text}</span>}
      {savedAt && !(saveMsg?.section === section) && <span className="text-gray-400">Сүүлд хадгалсан {hhmm(savedAt)}</span>}
      {dirty && <span className="text-amber-600" title="Энэ төхөөрөмж дээр нөөцлөгдсөн. Бусад төхөөрөмжөөс харахын тулд «Түр хадгалах» дарна.">● серверт хадгалаагүй (энэ төхөөрөмжид нөөцтэй)</span>}
      <button type="button" onClick={() => saveDraft(section)} disabled={saving} className="btn-ghost px-3 py-1 text-xs">
        {saving ? "Хадгалж байна..." : "💾 Түр хадгалах"}
      </button>
    </div>
  );

  const rows = nozzles
    .filter((n) => starts[n.id] != null)
    .map((n) => {
      const end = parse(ends[n.id] ?? "");
      const start = editStarts ? (parse(startsIn[n.id] ?? "") ?? starts[n.id]) : starts[n.id];
      const test = moveSums.test[n.id] ?? 0;
      const bad = end != null && end < start;
      const overTest = end != null && !bad && test > round2(end - start);
      const change = priceChanges[n.id] ?? null;
      const badSplit = change && end != null && !bad ? validateSplit(start, end, change.reading) : null;
      return {
        n,
        start,
        end,
        bad,
        overTest,
        test,
        change,
        badSplit,
        sales: end != null && !bad && !overTest && !badSplit ? readingSales({ start, end, price: n.price, test, change }) : null,
      };
    });
  const totals = shiftTotals(
    rows.filter((r) => r.sales).map((r) => ({ start: r.start, end: r.end!, price: r.n.price, test: r.test, change: r.change })),
    { cash: 0, card: 0, coupon: 0, credit: 0 },
  );
  const allEntered = rows.every((r) => r.sales);
  // Бүтээгдэхүүн (шатахууны төрөл) бүрийн зарсан литр — төлбөрийг бүтээгдэхүүнээр задлахад
  const prodMap = new Map<string, DailyProduct>();
  for (const r of rows) {
    const cur = prodMap.get(r.n.fuelId);
    const l = r.sales ? r.sales.liters : 0;
    const a = r.sales ? r.sales.amount : 0;
    prodMap.set(r.n.fuelId, { id: r.n.fuelId, name: r.n.fuelName, price: r.n.price, soldL: (cur?.soldL ?? 0) + l, sales: round2((cur?.sales ?? 0) + a) });
  }
  const products = [...prodMap.values()];
  // Гэрээт / Дотоод хэрэгцээ: бүртгэлээс автоматаар (гараар бичихгүй)
  const auto = autoPayInput(channels, products, moveSums);
  const sourceIds = new Set(channels.filter((c) => c.source).map((c) => c.id));
  const payIn = {
    ...Object.fromEntries(Object.entries(pay).filter(([k]) => !sourceIds.has(k.split("|")[0])).map(([k, x]) => [k, parse(x) ?? NaN])),
    ...auto,
  };
  const pt = dailyTotals(channels, products, payIn, parse(counted));
  const cashDiff = pt.diff == null ? null : round2(-pt.diff); // + илүүдэл / − дутагдал
  const talonEntered = round2(pt.rows.filter((r) => channels.find((c) => c.id === r.payId)?.kind === "count").reduce((a, r) => a + r.amount, 0));
  const payInput = (key: string, wide = false) => (
    <NumInput
      name={`pay:${key}`}
      value={pay[key] ?? ""}
      onChange={(e) => touch(setPay)({ ...pay, [key]: e.target.value })}
      placeholder="0"
      className={`input py-1 text-right tabular-nums ${wide ? "w-36" : "w-28"}`}
    />
  );
  // Энэ ээлжийн борлуулалтыг хассан дансны үлдэгдэл
  const soldByTank = new Map<string, number>();
  for (const r of rows) if (r.sales) soldByTank.set(r.n.tankId, (soldByTank.get(r.n.tankId) ?? 0) + r.sales.liters);

  return (
    <form action={action} className="card space-y-5">
      <input type="hidden" name="station_id" value={stationId} />
      <h2 className="font-semibold">Ээлж хаах</h2>

      <div className="space-y-1">
        <p className="text-sm font-medium">1. Тоолуурын дуусах заалт</p>
        {pendingPrice.length > 0 && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
            ⚠️ Ээлжийн дундуур үнэ өөрчлөгдсөн. Ээлж хаахаас өмнө{" "}
            <Link href={`/station/${stationId}/price`} className="font-medium underline">«Үнэ өөрчлөлт»</Link> цэснээс шинэ үнэ эхэлсэн заалтыг бичнэ үү: {pendingPrice.join(", ")}
          </p>
        )}
        {byTank(rows, tanks).map((g) => (
          <div key={g.tankId} className="space-y-0.5">
            <TankHeader title={g.title} fuel={`${g.fuel} · ${fmtMoney(g.rows[0].n.price)}/л`} />
            <NozzleHead start="Эхлэх" end="Дуусах заалт" />
            {g.rows.map(({ n, start, bad, overTest, test, change, badSplit, sales }) => (
              <label key={n.id} className={NOZZLE_ROW}>
                <span>
                  <b className="font-medium">{nozzleLabel(n.name)}</b>
                  <span className="block text-[11px] text-gray-400 sm:hidden">Эхлэх: {start}</span>
                </span>
                {editStarts ? (
                  <NumInput
                    name={`start_${n.id}`}
                    value={startsIn[n.id] ?? String(starts[n.id])}
                    onChange={(ev) => touch(setStartsIn)({ ...startsIn, [n.id]: ev.target.value })}
                    required
                    title="Эхлэх заалт (админ засна)"
                    className="input py-1.5 text-right tabular-nums"
                  />
                ) : (
                  <span className="hidden text-right text-xs tabular-nums text-gray-500 sm:block">{start}</span>
                )}
                <NumInput
                  name={`end_${n.id}`}
                  value={ends[n.id] ?? ""}
                  onChange={(e) => touch(setEnds)({ ...ends, [n.id]: e.target.value })}
                  required
                  className={`input py-1.5 text-right tabular-nums ${bad ? "border-brand" : ""}`}
                />
                <span className={`col-span-2 text-right text-xs tabular-nums sm:col-span-1 sm:text-left ${bad || overTest ? "text-brand" : "text-gray-500"}`}>
                  {bad ? "Эхлэхээс бага байна" : overTest ? `Залин (${fmtLiters(test)}) гүйлтээс их` : sales ? `${fmtLiters(sales.liters)} · ${fmtMoney(sales.amount)}` : ""}
                  {test > 0 && !bad && !overTest && <span className="block text-[11px] text-sky-700">🧪 залин −{fmtLiters(test)}</span>}
                  {change && (
                    <span className={`block text-[11px] ${badSplit ? "text-brand" : "text-violet-700"}`}>
                      💲 {change.reading}-аас {fmtMoney(n.price)} (өмнө {fmtMoney(change.oldPrice)}){badSplit ? ` · ${badSplit}` : ""}
                    </span>
                  )}
                </span>
              </label>
            ))}
          </div>
        ))}
      </div>

      {draftBar(1)}

      <div className="space-y-2">
        <p className="text-sm font-medium">2. Төлбөрийн хэлбэр</p>
        <p className="text-xs text-gray-500">Борлуулалтын мөнгө юугаар төлөгдсөнийг бичнэ. Бэлэн мөнгө үлдэгдлээр автоматаар бодогдоно.</p>
        {channels.length === 0 ? (
          <p className="text-xs text-amber-600">Төлбөрийн суваг тохируулаагүй байна (ШТС тохиргоо → Төлбөрийн суваг). Бүх борлуулалтыг бэлэн гэж тооцно.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-500">
                  <th className="pb-1 pr-3 font-normal" />
                  {products.map((p) => (
                    <th key={p.id} className="pb-1 pr-2 text-right font-medium">
                      {p.name}
                      <span className="block text-[11px] font-normal tabular-nums text-gray-400">{fmtMoney(pt.byProduct[p.id]?.sales ?? 0)}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {channels.map((ch) => (
                  <tr key={ch.id} className="odd:bg-gray-50">
                    <td className="py-1 pl-1 pr-3">
                      {ch.name}
                      {ch.source && (
                        <Link href={`/station/${stationId}/${MOVE_META[ch.source].path}`} className="ml-1 rounded bg-sky-50 px-1 text-[11px] text-sky-700" title="Бүртгэлээс автоматаар бодогдоно">
                          бүртгэлээс
                        </Link>
                      )}
                      <span className="text-[11px] text-gray-400"> · {ch.kind === "count" ? `ширхэг × ${fmtMoney(ch.face_value)}` : ch.kind === "liters" ? "литр" : "₮"}{ch.calc === "plus" ? " · нэмэх" : ch.calc === "none" ? " · тооцохгүй" : ""}</span>
                    </td>
                    {ch.source ? (
                      ch.per_product ? (
                        products.map((p) => <td key={p.id} className="py-1 pr-2 text-right"><AutoCell v={auto[payKey(ch.id, p.id)]} liters={ch.kind === "liters"} /></td>)
                      ) : (
                        <td colSpan={Math.max(products.length, 1)} className="py-1 pr-2 text-right"><AutoCell v={auto[payKey(ch.id, null)]} liters={ch.kind === "liters"} /></td>
                      )
                    ) : ch.per_product ? (
                      products.map((p) => {
                        const key = payKey(ch.id, p.id);
                        const q = parse(pay[key] ?? "");
                        const sub = q != null && q > 0 && ch.kind !== "amount" ? payCell(ch, q, p.price) : null;
                        return (
                          <td key={p.id} className="py-1 pr-2 text-right">
                            {payInput(key)}
                            {sub && <span className="block text-[11px] tabular-nums text-gray-400">{fmtMoney(sub.amount)}</span>}
                          </td>
                        );
                      })
                    ) : (
                      <td colSpan={Math.max(products.length, 1)} className="py-1 pr-2 text-right">{payInput(payKey(ch.id, null), true)}</td>
                    )}
                  </tr>
                ))}
                <tr className="border-t border-gray-200 font-semibold">
                  <td className="py-1.5 pl-1 pr-3">Бэлэн</td>
                  {products.map((p) => {
                    const c = pt.byProduct[p.id]?.cash ?? 0;
                    return <td key={p.id} className={`pr-2 text-right tabular-nums ${c < 0 ? "text-brand" : ""}`}>{fmtMoney(c)}</td>;
                  })}
                </tr>
              </tbody>
            </table>
          </div>
        )}
        {talonAmount > 0 && (
          <p className={`text-xs ${talonEntered === talonAmount ? "text-gray-400" : "text-amber-600"}`}>
            «Талон» хэсэгт бүртгэсэн талон: {fmtMoney(talonAmount)} · энд оруулсан: {fmtMoney(talonEntered)}
          </p>
        )}
      </div>

      <div className="space-y-1 rounded-xl bg-gray-50 p-3 text-sm sm:max-w-[27.5rem]">
        <div className="flex justify-between"><span className="text-gray-500">Борлуулалтын нийт дүн</span><b className="tabular-nums">{fmtMoney(totals.amount)}</b></div>
        <div className="flex justify-between"><span className="text-gray-500">Нийт литр</span><span className="tabular-nums">{fmtLiters(totals.liters)}</span></div>
        <div className="flex justify-between"><span className="text-gray-500">Бэлэн бус төлбөр</span><span className="tabular-nums">− {fmtMoney(pt.nonCash)}</span></div>
        {pt.plus > 0 && <div className="flex justify-between"><span className="text-gray-500">Нэмэх (тос г.м.)</span><span className="tabular-nums">+ {fmtMoney(pt.plus)}</span></div>}
        <div className="flex justify-between border-t border-gray-200 pt-1 font-semibold"><span>Байх ёстой бэлэн мөнгө</span><span className="tabular-nums">{fmtMoney(pt.cash)}</span></div>
        <label className="flex items-center justify-between gap-2 pt-1">
          <span>Тушаасан бэлэн мөнгө</span>
          <NumInput name="pay_cash" value={counted} onChange={(e) => touch(setCounted)(e.target.value)} placeholder="0" required className="input w-40 py-1 text-right tabular-nums" />
        </label>
        {cashDiff != null && (
          <div className="flex justify-between border-t border-gray-200 pt-1">
            <span>{cashDiff < 0 ? "Дутагдал" : cashDiff > 0 ? "Илүүдэл" : "Зөрүү"}</span>
            <b className={`tabular-nums ${cashDiff < 0 ? "text-brand" : cashDiff > 0 ? "text-amber-600" : "text-emerald-600"}`}>{fmtMoney(Math.abs(cashDiff))}</b>
          </div>
        )}
        {!allEntered && <p className="text-xs text-gray-400">Бүх заалтыг оруулсны дараа зөрүү зөв харагдана.</p>}
      </div>

      {draftBar(2)}

      {tanks.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium">3. Савны хэмжилт (эцсийн үлдэгдэл)</p>
          <p className="text-xs text-gray-500">
            Савыг хэмжээд литр (таблицтай бол өндөр), <b>хувийн жин эсвэл кг-ын аль нэгийг</b> бичнэ — нөгөө нь автоматаар бодогдоно.
          </p>
          {tanks.map((t) => {
            const hasCal = (t.calibration?.length ?? 0) > 0;
            const k = (x: string) => dip[`${x}:${t.id}`] ?? "";
            const set = (patch: Record<string, string>) =>
              touch(setDip)({ ...dip, ...Object.fromEntries(Object.entries(patch).map(([x, v]) => [`${x}:${t.id}`, v])) });
            const h = parse(k("h"));
            const liters = hasCal ? (h != null ? litersAtHeight(t.calibration!, h) : null) : parse(k("l"));
            const src = k("src") === "kg" ? "kg" : "sg";
            // Хувийн жин ↔ кг: сүүлд бичсэнийг нь эх болгож нөгөөг бодно
            const sg = src === "sg" ? parse(k("sg")) : liters && parse(k("kg")) != null ? Math.round((parse(k("kg"))! / liters) * 10000) / 10000 : null;
            const kg = src === "kg" ? parse(k("kg")) : liters != null && sg != null ? Math.round(liters * sg) : null;
            const sold = soldByTank.get(t.id) ?? 0;
            const expL = round2(t.book - sold);
            const refSg = sg ?? t.prevSg ?? null;
            const expKg = refSg != null ? Math.round(expL * refSg) : null;
            const first = t.based === false;
            const diffL = liters != null && !first ? round2(liters - expL) : null;
            const diffKg = kg != null && expKg != null ? kg - expKg : null;
            const outOfTable = hasCal && h != null && liters == null;
            const badSg = sg != null && (sg < 0.6 || sg > 1.1);
            const cls = "input py-1.5 text-right tabular-nums";
            return (
              <div key={t.id} className="space-y-1.5 rounded-lg border border-gray-200 p-2 sm:max-w-[40rem]">
                <p className="text-sm font-semibold">🛢 {t.name} <span className="text-xs font-normal text-gray-500">· {t.fuelName}</span></p>
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 rounded-md bg-blue-50 px-2 py-1 text-xs text-blue-900">
                  {first ? (
                    <span>Анхны хэмжилт: энэ саванд өмнөх хэмжилт, хүлээн авалт алга тул бичсэн утга <b>эхний үлдэгдэл</b> болно</span>
                  ) : (
                    <span>
                      Байвал зохих: <b className="tabular-nums">{fmtLiters(expL)}</b>
                      {expKg != null && <> · <b className="tabular-nums">{expKg.toLocaleString("en-US")} кг</b></>}
                    </span>
                  )}
                  <span className={`text-[11px] text-blue-700/80 tabular-nums ${first ? "hidden" : ""}`}>
                    {t.prevL != null ? `өмнөх хэмжилт ${fmtLiters(t.prevL)}` : "өмнөх хэмжилт алга"}
                    {Math.abs(round2(t.book - (t.prevL ?? 0))) > 0 && ` · ирсэн/зарлага ${fmtLiters(round2(t.book - (t.prevL ?? 0)))}`}
                    {` · энэ ээлж −${fmtLiters(sold)}`}
                  </span>
                </div>
                <input type="hidden" name={`tank_src_${t.id}`} value={src} />
                <div className="grid grid-cols-2 gap-2 text-[11px] text-gray-500 sm:grid-cols-4">
                  {hasCal ? (
                    <label className="space-y-0.5">
                      <span>Өндөр (см)</span>
                      <NumInput name={`tank_h_${t.id}`} value={k("h")} onChange={(e) => set({ h: e.target.value })} placeholder="110.9" required className={`${cls} ${outOfTable ? "border-brand" : ""}`} />
                    </label>
                  ) : (
                    <label className="space-y-0.5">
                      <span>Литр</span>
                      <NumInput name={`tank_${t.id}`} value={k("l")} onChange={(e) => set({ l: e.target.value })} placeholder={String(Math.max(0, Math.round(expL)))} required className={cls} />
                    </label>
                  )}
                  <label className="space-y-0.5">
                    <span>Хувийн жин {src === "kg" && sg != null && <i className="text-gray-400">(бодсон)</i>}</span>
                    <NumInput
                      name={`tank_sg_${t.id}`}
                      value={src === "sg" ? k("sg") : sg != null ? String(sg) : ""}
                      onChange={(e) => set({ sg: e.target.value, src: "sg" })}
                      placeholder={t.prevSg != null ? String(t.prevSg) : "0.842"}
                      className={`${cls} ${badSg ? "border-brand" : ""} ${src === "kg" ? "bg-gray-50" : ""}`}
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span>Кг {src === "sg" && kg != null && <i className="text-gray-400">(бодсон)</i>}</span>
                    <NumInput
                      name={`tank_kg_${t.id}`}
                      value={src === "kg" ? k("kg") : kg != null ? String(kg) : ""}
                      onChange={(e) => set({ kg: e.target.value, src: "kg" })}
                      placeholder={expKg != null ? String(Math.max(0, expKg)) : "кг"}
                      className={`${cls} ${src === "sg" ? "bg-gray-50" : ""}`}
                    />
                  </label>
                  <label className="space-y-0.5">
                    <span>Темп (°C)</span>
                    <NumInput name={`tank_t_${t.id}`} value={k("t")} onChange={(e) => set({ t: e.target.value })} placeholder="10" className={cls} />
                  </label>
                </div>
                <p className="flex flex-wrap justify-between gap-x-3 text-xs tabular-nums">
                  {outOfTable ? (
                    <span className="text-brand">Таблицаас хэтэрсэн өндөр</span>
                  ) : badSg ? (
                    <span className="text-brand">Хувийн жин 0.6–1.1 хооронд байх ёстой</span>
                  ) : (
                    <span className="text-gray-700">
                      Хэмжсэн: {liters != null ? <b>{fmtLiters(liters)}</b> : "— л"} · {kg != null ? <b>{kg.toLocaleString("en-US")} кг</b> : "— кг"}
                    </span>
                  )}
                  {diffL != null && (diffL !== 0 || (diffKg ?? 0) !== 0) && (
                    <span className={diffL < 0 ? "text-brand" : "text-emerald-700"}>
                      {diffL < 0 ? "Дутуу" : "Илүү"} {fmtLiters(Math.abs(diffL))}
                      {diffKg != null && ` · ${Math.abs(diffKg).toLocaleString("en-US")} кг`}
                    </span>
                  )}
                </p>
                {!hasCal && <p className="text-[11px] text-amber-600">Таблиц оруулаагүй тул литрийг шууд бичнэ. (ШТС тохиргоо → Сав → 📏 Таблиц)</p>}
              </div>
            );
          })}
        </div>
      )}

      {tanks.length > 0 && draftBar(3)}

      <div className="space-y-2">
        <p className="text-sm font-medium">{tanks.length > 0 ? "4" : "3"}. Ээлж хүлээлцэх</p>
        <StaffPicker staff={staff} value={att} onChange={touch(setAtt)} title="👥 Ээлжинд гарсан түгээгчид" />
        <label className={FIELD}>
          <span>Дараагийн ээлжид үлдээх бэлэн мөнгө</span>
          <NumInput name="handover_cash" value={handover} onChange={(e) => touch(setHandover)(e.target.value)} placeholder="0" required />
        </label>
        <textarea name="note" value={note} onChange={(e) => touch(setNote)(e.target.value)} className="input sm:max-w-[27.5rem]" rows={2} placeholder="Тэмдэглэл (зөрүүний шалтгаан г.м.)" maxLength={1000} />
        {draftBar(4)}
      </div>

      <Message state={state} />
      <button
        className="btn-primary w-full py-3"
        disabled={pending}
        onClick={(e) => {
          if (!confirm("Ээлжийг хаах уу? Хаасны дараа засах боломжгүй.")) e.preventDefault();
        }}
      >
        {pending ? "Хааж байна..." : "Ээлж хаах"}
      </button>
    </form>
  );
}
