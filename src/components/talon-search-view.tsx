import { RememberRange } from "@/components/remember-range";
import { TalonFilter, ViewSwitch } from "@/components/talon-filter";
import { customerLabel, fmtMoney, serialSortKey } from "@/lib/talon";
import { customerIdsFor, talonQuery, type TalonRow } from "@/lib/talon-query";
import { exportQuery, loadAllTalons, resolveTalonSearch, summarizeTalons } from "@/lib/talon-search";
import { fmtDate, fmtDateTime } from "@/lib/time";

const PAGE = 50;

type LightRow = { serial: string; customer_id: string; customer: { name: string; register: string | null } | null };

/** Хуудаслалт: Эхэнд · Өмнөх · n / N · Дараах · Сүүлд */
function Pager({ page, pages, href }: { page: number; pages: number; href: (n: number) => string }) {
  if (pages <= 1) return null;
  return (
    <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5 text-sm">
      {page > 1 && (
        <>
          <a className="btn-ghost" href={href(1)}>« Эхэнд</a>
          <a className="btn-ghost" href={href(page - 1)}>← Өмнөх</a>
        </>
      )}
      <span className="px-1 text-gray-500">{page} / {pages}</span>
      {page < pages && (
        <>
          <a className="btn-ghost" href={href(page + 1)}>Дараах →</a>
          <a className="btn-ghost" href={href(pages)}>Сүүлд »</a>
        </>
      )}
    </div>
  );
}

/** Тоо ширхэг (том) + дүн (доор нь жижгээр) */
function CntCell({ cnt, amount, bold }: { cnt: number; amount: number; bold?: boolean }) {
  return (
    <td className="text-right tabular-nums">
      <span className={bold ? "font-bold" : cnt ? "font-medium" : "text-gray-300"}>{cnt}</span>
      <span className="block text-[11px] text-gray-500">{fmtMoney(amount)}</span>
    </td>
  );
}

/**
 * Талон шүүх: нийлбэр, харилцагчаар / талоноор, Excel.
 * fixedBranch — ШТС апп (тухайн станц); null бол Талон апп (бүх станц, станцаар шүүнэ).
 */
export async function TalonSearchView({
  org,
  sp,
  fixedBranch,
  stations = [],
  exportPath,
}: {
  org: string;
  sp: Record<string, string | undefined>;
  fixedBranch: string | null;
  stations?: { id: string; name: string }[];
  /** Excel татах хаяг (шүүлтийг query-гээр нэмнэ). Хоосон бол товч харагдахгүй */
  exportPath?: string;
}) {
  const r = await resolveTalonSearch(sp, fixedBranch, stations.map((s) => s.id));
  const { f, from, to, period, types, today } = r;
  const view = sp.view === "talon" ? "talon" : "customer";
  const page = Math.max(1, Math.trunc(Number(sp.page)) || 1);

  const ids = await customerIdsFor(org, f.cq);
  const [list, all] = await Promise.all([
    talonQuery(org, f, true, ids).range((page - 1) * PAGE, page * PAGE - 1),
    loadAllTalons<LightRow>(org, f, ids, "serial, customer_id, customer:customers(name, register)"),
  ]);
  const rows = ((list.data ?? []) as unknown as TalonRow[]).sort(
    (a, b) => (b.redeemed_recorded_at ?? "").localeCompare(a.redeemed_recorded_at ?? "") || serialSortKey(a.serial).localeCompare(serialSortKey(b.serial)),
  );
  const total = list.count ?? 0;
  const { amt, byType, custRows, sumCnt, sumAmt } = summarizeTalons(all, types);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  // Харилцагчийн жагсаалт: 50-аар хуудаслана
  const cpages = Math.max(1, Math.ceil(custRows.length / PAGE));
  const cpage = Math.min(cpages, Math.max(1, Math.trunc(Number(sp.cpage)) || 1));
  const custPage = custRows.slice((cpage - 1) * PAGE, cpage * PAGE);
  const qs = (patch: Record<string, string | number>) => {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...sp, ...patch })) if (v !== undefined && v !== "") p.set(k, String(v));
    return `?${p.toString()}`;
  };
  const stationName = fixedBranch ? "" : stations.find((s) => s.id === f.branch)?.name;
  const excel = exportPath ? `${exportPath}?${exportQuery(r, fixedBranch)}` : "";

  return (
    <>
      <section className="card space-y-3">
        {!r.bySerial && <RememberRange from={from} to={to} />}
        <TalonFilter
          key={`${from}|${to}|${f.customer}|${f.branch}`}
          type={f.type}
          cq={f.cq}
          serial={f.serial}
          from={from}
          to={to}
          today={today}
          stations={fixedBranch ? undefined : stations}
          branch={f.branch}
        />
        <p className="text-xs text-gray-500">
          Оруулсан огноогоор, хамгийн уртдаа нэг сараар (жнь 11.01–11.30 эсвэл 10.05–11.05) шүүнэ. Сериалаар хайвал бүх огноогоос хайна. Дуусах огноо сонгоогүй бол
          эхлэх огнооны сарын сүүлийн өдөр хүртэл.
        </p>
        {r.notice && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">⚠️ {r.notice}</p>}
      </section>

      <section className="card max-w-2xl overflow-x-auto">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Нийлбэр · {period}{stationName ? ` · ${stationName}` : ""}</h2>
          {excel && sumCnt > 0 && <a href={excel} className="btn-ghost text-sm">⬇ Excel татах</a>}
        </div>
        <table className="table text-sm">
          <thead><tr><th>Төрөл</th><th className="text-right">Ширхэг</th><th className="text-right">Дүн</th></tr></thead>
          <tbody>
            {byType.map((t) => (
              <tr key={t.prefix}>
                <td>{t.prefix} · {fmtMoney(t.amount)}</td>
                <td className="text-right tabular-nums">{t.cnt}</td>
                <td className="text-right tabular-nums">{fmtMoney(t.cnt * t.amount)}</td>
              </tr>
            ))}
            <tr className="font-bold">
              <td>Нийт</td>
              <td className="text-right tabular-nums">{sumCnt}</td>
              <td className="text-right tabular-nums">{fmtMoney(sumAmt)}</td>
            </tr>
          </tbody>
        </table>
      </section>

      <ViewSwitch
        key={`${view}|${f.customer}`}
        initial={view}
        customers={
          <section className="card overflow-x-auto">
            <h2 className="mb-2 text-sm font-semibold">Харилцагчаар · {period}</h2>
            <p className="mb-1 text-xs text-gray-500">Харилцагч дээр дарвал энэ хугацааны талоны жагсаалт гарна.</p>
            {custRows.length === 0 ? (
              <p className="py-4 text-center text-sm text-gray-400">Энэ хугацаанд оруулсан талон алга</p>
            ) : (
              <table className="table text-sm">
                <thead>
                  <tr>
                    <th className="w-8">№</th>
                    <th>Харилцагч</th>
                    {types.map((x) => <th key={x} className="text-right">{x}<span className="block text-[10px] font-normal normal-case">{fmtMoney(amt(x))}</span></th>)}
                    <th className="text-right">Нийт</th>
                  </tr>
                </thead>
                <tbody>
                  {custPage.map((c, i) => (
                    <tr key={c.id}>
                      <td className="text-xs text-gray-400 tabular-nums">{(cpage - 1) * PAGE + i + 1}</td>
                      <td className="font-medium">
                        <a className="text-brand hover:underline" href={qs({ view: "talon", customer: c.id, page: "", cpage: "" })}>{c.label}</a>
                      </td>
                      {types.map((x) => <CntCell key={x} cnt={c.cnt.get(x) ?? 0} amount={(c.cnt.get(x) ?? 0) * amt(x)} />)}
                      <CntCell cnt={c.n} amount={c.sum} bold />
                    </tr>
                  ))}
                  <tr className="border-t-2 border-gray-200">
                    <td></td>
                    <td className="font-bold">Нийт</td>
                    {byType.map((x) => <CntCell key={x.prefix} cnt={x.cnt} amount={x.cnt * x.amount} bold />)}
                    <CntCell cnt={sumCnt} amount={sumAmt} bold />
                  </tr>
                </tbody>
              </table>
            )}
            <Pager page={cpage} pages={cpages} href={(n) => qs({ cpage: n, view: "customer" })} />
          </section>
        }
        talons={
          <section className="card max-w-3xl">
            <h2 className="mb-2 text-sm font-semibold">Оруулсан талон ({total}) · {period}</h2>
            {f.customer && (
              <p className="mb-2 text-xs">
                Харилцагч: <b>{customerLabel(all[0]?.customer ?? null)}</b> ·{" "}
                <a className="text-brand underline" href={qs({ view: "talon", customer: "", page: "" })}>бүх харилцагч</a>
              </p>
            )}
            {rows.length === 0 ? (
              <p className="py-4 text-center text-sm text-gray-400">Энэ хугацаанд оруулсан талон алга</p>
            ) : (
              <ul className="divide-y divide-gray-100 text-sm">
                {rows.map((t, i) => (
                  <li key={t.id} className="py-2">
                    <div className="flex justify-between gap-2">
                      <span className="font-mono text-xs"><span className="mr-2 inline-block min-w-6 font-sans text-gray-400 tabular-nums">{(page - 1) * PAGE + i + 1}.</span>{t.serial}</span>
                      <b className="tabular-nums">{fmtMoney(t.denomination)}</b>
                    </div>
                    <p className="text-xs text-gray-500">
                      {customerLabel(t.customer)} · огноо {t.redeemed_date && fmtDate(t.redeemed_date)}
                      {!fixedBranch && t.branch?.name ? ` · ${t.branch.name}` : ""}
                    </p>
                    <p className="text-[11px] text-gray-400">{t.redeemer?.full_name} · {t.redeemed_recorded_at && fmtDateTime(t.redeemed_recorded_at)}</p>
                  </li>
                ))}
              </ul>
            )}
            <Pager page={page} pages={pages} href={(n) => qs({ page: n, view: "talon" })} />
          </section>
        }
      />
    </>
  );
}
