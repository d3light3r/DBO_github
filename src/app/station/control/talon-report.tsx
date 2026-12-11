import Link from "next/link";
import { PagedTable } from "@/components/paged-table";
import { Kpi } from "@/app/app/dashboard/kpi";
import { can } from "@/lib/permissions";
import { fmtMoney, round2 } from "@/lib/station-calc";
import { TALON_TYPES } from "@/lib/talon";
import { fmtDate } from "@/lib/time";
import type { Employee } from "@/lib/types";
import { type ControlFilter, faceOf, loadTalonControl } from "./data";
import { ControlFilterBar } from "./filter";

type Cell = { reg: number; dec: number };
const add = (m: Map<string, Cell>, k: string, reg: number, dec: number) => {
  const c = m.get(k) ?? { reg: 0, dec: 0 };
  m.set(k, { reg: c.reg + reg, dec: c.dec + dec });
};
const diffTone = (d: number) => (d === 0 ? "text-gray-400" : "font-semibold text-brand");
const signed = (d: number, fmt: (n: number) => string = String) => (d === 0 ? "—" : `${d > 0 ? "+" : ""}${fmt(d)}`);

/**
 * ШТС → Талоны тайлан (станцын цэс):
 * бүртгэлд оруулсан (ашигласан) талон ↔ ээлж хаахад «талон» сувгаар мэдүүлсэн тоо
 */
export async function TalonReport({ emp, stations, f }: { emp: Employee; stations: { id: string; name: string }[]; f: ControlFilter }) {
  const { talons, declared } = await loadTalonControl(emp.organization_id, f);
  const shown = stations.filter((s) => f.ids.includes(s.id));
  const stName = new Map(stations.map((s) => [s.id, s.name]));
  const faces = [...new Set<number>([...TALON_TYPES.map((t) => t.amount), ...declared.map(faceOf).filter(Boolean)])].sort((a, b) => b - a);

  // Станц × нэрлэсэн үнэ (ширхэг), өдөр × станц (₮)
  const cnt = new Map<string, Cell>();
  const day = new Map<string, Cell>();
  const customers = new Map<string, { n: number; amount: number }>();
  for (const t of talons) {
    add(cnt, `${t.redeemed_branch_id}|${Number(t.denomination)}`, 1, 0);
    add(day, `${t.redeemed_date}|${t.redeemed_branch_id}`, Number(t.denomination), 0);
    const name = t.customer?.name ?? "Тодорхойгүй";
    const c = customers.get(name) ?? { n: 0, amount: 0 };
    customers.set(name, { n: c.n + 1, amount: c.amount + Number(t.denomination) });
  }
  for (const d of declared) {
    add(cnt, `${d.branch_id}|${faceOf(d)}`, 0, Number(d.qty));
    add(day, `${d.date}|${d.branch_id}`, 0, Number(d.amount));
  }
  const regAmount = round2(talons.reduce((a, t) => a + Number(t.denomination), 0));
  const decAmount = round2(declared.reduce((a, d) => a + Number(d.amount), 0));
  const regCount = talons.length;
  const decCount = declared.reduce((a, d) => a + Number(d.qty), 0);
  const days = [...day].sort((a, b) => (a[0] < b[0] ? 1 : -1));
  const topCustomers = [...customers].sort((a, b) => b[1].amount - a[1].amount).slice(0, 20);
  const multi = shown.length > 1;

  const exportHref = `/talon/export?${new URLSearchParams({ status: "redeemed", field: "redeemed", from: f.from, to: f.to, ...(f.station ? { branch: f.station } : {}) })}`;

  return (
    <div className="space-y-6">
      <ControlFilterBar
        title={multi ? "Талоны тайлан · бүх станц" : "Талоны тайлан"}
        f={f}
        stations={stations}
        extra={can(emp, "talon.list") ? <a href={exportHref} className="btn-ghost">⬇ Талоны жагсаалт (Excel)</a> : null}
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-5">
        <Kpi label="Бүртгэлд оруулсан талон" value={fmtMoney(regAmount)} hint={`${regCount.toLocaleString("en-US")} ш`} />
        <Kpi label="Ээлж хаахад мэдүүлсэн" value={fmtMoney(decAmount)} hint={`${decCount.toLocaleString("en-US")} ш`} tone="text-gray-700" />
        <Kpi label="Зөрүү (бүртгэл − мэдүүлэг)" value={signed(round2(regAmount - decAmount), fmtMoney)} tone={regAmount === decAmount ? "text-emerald-600" : "text-brand"} />
        <Kpi label="Харилцагч" value={customers.size} />
        <Kpi label="Станц" value={new Set(talons.map((t) => t.redeemed_branch_id)).size} hint={`${shown.length}-аас талон оруулсан`} />
      </div>

      {/* Станц бүрээр: станц бүрийн дор талоны төрлүүд доош цуварна */}
      <section className="card max-w-3xl overflow-x-auto p-0">
        <h3 className="px-3 pt-3 font-semibold">{multi ? "Станц бүрээр" : "Төрлөөр"}</h3>
        <table className="table">
          <thead>
            <tr><th>Төрөл</th><th className="text-right">Бүртгэл</th><th className="text-right">Мэдүүлэг</th><th className="text-right">Зөрүү</th></tr>
          </thead>
          {shown.map((st) => {
            const rows = faces.map((v) => ({ v, c: cnt.get(`${st.id}|${v}`) ?? { reg: 0, dec: 0 } })).filter(({ c }) => c.reg || c.dec);
            const reg = rows.reduce((a, { v, c }) => a + c.reg * v, 0);
            const dec = rows.reduce((a, { v, c }) => a + c.dec * v, 0);
            return (
              <tbody key={st.id}>
                {multi && (
                  <tr className="bg-gray-50">
                    <td colSpan={4} className="font-semibold">{st.name}</td>
                  </tr>
                )}
                {rows.map(({ v, c }) => (
                  <tr key={v}>
                    <td className={multi ? "pl-6" : ""}>{v.toLocaleString("en-US")}₮ <span className="text-xs text-gray-400">ш</span></td>
                    <Trio reg={c.reg} dec={c.dec} />
                  </tr>
                ))}
                {rows.length === 0 && (
                  <tr><td colSpan={4} className={`text-gray-400 ${multi ? "pl-6" : ""}`}>Талон алга</td></tr>
                )}
                <tr className="font-semibold">
                  <td className={multi ? "pl-6" : ""}>Нийт дүн</td>
                  <Trio reg={reg} dec={dec} fmt={fmtMoney} />
                </tr>
              </tbody>
            );
          })}
        </table>
        <p className="px-3 pb-3 text-[11px] text-gray-400">
          <b>Бүртгэл</b> = «Ашигласан талон бүртгэх»-ээр сериалаар оруулсан (оруулсан огноогоор). <b>Мэдүүлэг</b> = ээлж хаахад «Тоо» төрлийн (талон) төлбөрийн
          сувгаар бичсэн ширхэг (ээлж нээсэн огноогоор). Зөрүүтэй бол сериал дутуу оруулсан, эсвэл ээлжид буруу тоо бичсэн байж болно.
        </p>
      </section>

      <div className="grid gap-6 xl:grid-cols-2">
        <section className="card overflow-x-auto p-0">
          <h3 className="px-3 pt-3 font-semibold">Өдөр бүрээр (₮)</h3>
          {days.length === 0 ? (
            <p className="py-6 text-center text-sm text-gray-400">Энэ хугацаанд талон алга</p>
          ) : (
            <PagedTable
              head={
              <tr>
                <th>Огноо</th>{multi && <th>Станц</th>}<th className="text-right">Бүртгэл</th><th className="text-right">Мэдүүлэг</th><th className="text-right">Зөрүү</th>
              </tr>
              }
              rows={days.map(([k, c]) => {
                const [date, br] = k.split("|");
                const d = round2(c.reg - c.dec);
                return (
                  <tr key={k} className={d !== 0 ? "bg-red-50/60" : ""}>
                    <td className="whitespace-nowrap">{fmtDate(date)}</td>
                    {multi && <td>{stName.get(br)}</td>}
                    <td className="text-right tabular-nums">{fmtMoney(c.reg)}</td>
                    <td className="text-right tabular-nums">{fmtMoney(c.dec)}</td>
                    <td className={`text-right tabular-nums ${diffTone(d)}`}>{signed(d, fmtMoney)}</td>
                  </tr>
                );
              })}
            />
          )}
        </section>

        <section className="card overflow-x-auto p-0">
          <h3 className="px-3 pt-3 font-semibold">Харилцагчаар (эхний 20)</h3>
          <table className="table">
            <thead><tr><th>Харилцагч</th><th className="text-right">Ширхэг</th><th className="text-right">Дүн</th></tr></thead>
            <tbody>
              {topCustomers.map(([name, c]) => (
                <tr key={name}><td>{name}</td><td className="text-right tabular-nums">{c.n.toLocaleString("en-US")}</td><td className="text-right tabular-nums">{fmtMoney(c.amount)}</td></tr>
              ))}
              {topCustomers.length === 0 && <tr><td colSpan={3} className="py-6 text-center text-gray-400">Алга</td></tr>}
            </tbody>
          </table>
          {f.station && (
            <p className="px-3 pb-3 text-xs">
              Сериалаар нь харах: <Link href={`/station/${f.station}/talons/search?from=${f.from}&to=${f.to}`} className="text-brand underline">Талон шүүх</Link>
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

function Trio({ reg, dec, fmt = (n: number) => n.toLocaleString("en-US") }: { reg: number; dec: number; fmt?: (n: number) => string }) {
  const d = reg - dec;
  return (
    <>
      <td className={`text-right tabular-nums ${reg ? "" : "text-gray-300"}`}>{fmt(reg)}</td>
      <td className={`text-right tabular-nums ${dec ? "" : "text-gray-300"}`}>{fmt(dec)}</td>
      <td className={`text-right tabular-nums ${diffTone(d)}`}>{signed(d, fmt)}</td>
    </>
  );
}
