import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { ConfirmButton } from "@/components/confirm-button";
import { fmtDateTime, todayUB } from "@/lib/time";
import type { FuelType, Nozzle, Tank } from "@/lib/types";
import { changePrice, removeNozzle, removeTank, saveContractCustomer, saveFuel, saveNozzle, savePayType, saveTank } from "./actions";
import { PAY_CALC_LABELS, PAY_KIND_LABELS } from "@/lib/measure-calc";

type PayRow = { id: string; branch_id: string | null; name: string; kind: string; face_value: number; calc: string; per_product: boolean; sort: number; is_active: boolean; source?: string | null };
type ContractRow = { id: string; branch_id: string | null; name: string; register: string | null; phone: string | null; note: string | null; is_active: boolean };
type Hist = { id: string; fuel_type_id: string; branch_id: string | null; old_price: number | null; new_price: number; effective_at: string; note: string | null; employee: { full_name: string } | null };


/** Удирдлага → Тохиргоо → ШТС тохиргоо: бүтээгдэхүүн, үнэ, сав, хошуу, савны таблиц */
export default async function StationConfigPage({ searchParams }: { searchParams: Promise<{ s?: string; msg?: string }> }) {
  const me = await requireAdmin();
  const { s, msg } = await searchParams;
  const db = createAdminClient();
  const org = me.organization_id;

  const [{ data: st }, { data: fu }, { data: sp }, { data: at }, { data: hi }] = await Promise.all([
    db.from("units").select("id, name, is_active").eq("organization_id", org).eq("is_station", true).order("name"),
    db.from("fuel_types").select("*").eq("organization_id", org).order("name"),
    db.from("station_fuel_prices").select("branch_id, fuel_type_id, price").eq("organization_id", org),
    db.from("station_tanks").select("branch_id, fuel_type_id").eq("organization_id", org).eq("is_active", true),
    db.from("fuel_price_history")
      // «*» — branch_id багана байхгүй (0027-оос өмнөх) бааз дээр ч түүх харагдана
      .select("*, employee:employees(full_name)")
      .eq("organization_id", org)
      .order("effective_at", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(500),
  ]);
  const stations = (st ?? []) as { id: string; name: string; is_active: boolean }[];
  const fuels = (fu ?? []) as FuelType[];
  const hist = (hi ?? []) as unknown as Hist[];
  // Бүтээгдэхүүн бүрийн сүүлийн 5 үнийн өөрчлөлт
  const histBy = new Map<string, Hist[]>();
  for (const h of hist) {
    const list = histBy.get(h.fuel_type_id) ?? [];
    if (list.length < 5) histBy.set(h.fuel_type_id, [...list, h]);
  }
  const fuelName = (id: string) => fuels.find((f) => f.id === id)?.name ?? "";
  const station = stations.find((x) => x.id === s) ?? stations[0];
  const ownPrice = new Map((sp ?? []).map((p) => [`${p.branch_id}|${p.fuel_type_id}`, Number(p.price)]));
  const stationName = (id: string | null) => (id ? stations.find((x) => x.id === id)?.name ?? "?" : "Бүх ШТС");
  /** Бүтээгдэхүүний үнэ: "" = үндсэн, станц бүрт өөрийн үнэ эсвэл үндсэн */
  /** Энэ бүтээгдэхүүний идэвхтэй сав бүхий ШТС-ууд (үнэ зөвхөн тэдэнд хамаарна) */
  const stationsOf = (fuelId: string) => stations.filter((x) => (at ?? []).some((t) => t.branch_id === x.id && t.fuel_type_id === fuelId));
  const pricesOf = (f: FuelType) =>
    Object.fromEntries([["", Number(f.price)], ...stations.map((x) => [x.id, ownPrice.get(`${x.id}|${f.id}`) ?? Number(f.price)])]) as Record<string, number>;

  const [{ data: tk }, { data: nz }, { data: pt }, cc] = station
    ? await Promise.all([
        db.from("station_tanks").select("*").eq("branch_id", station.id),
        db.from("station_nozzles").select("*").eq("branch_id", station.id).order("name"),
        db.from("station_pay_types").select("*").eq("organization_id", org).or(`branch_id.is.null,branch_id.eq.${station.id}`).order("sort").order("created_at"),
        db.from("station_contract_customers").select("*").eq("organization_id", org).or(`branch_id.is.null,branch_id.eq.${station.id}`).order("name"),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }, { data: [], error: null }];
  const pays = (pt ?? []) as PayRow[];
  const contracts = (cc.data ?? []) as ContractRow[];
  const contractMissing = !!cc.error;
  // Савыг дугаараар (1, 2, … 10) эрэмбэлнэ
  const tanks = ((tk ?? []) as Tank[]).sort((a, b) => Number(a.tank_no || 1e9) - Number(b.tank_no || 1e9) || a.name.localeCompare(b.name));
  const nozzles = (nz ?? []) as Nozzle[];
  const tankLabel = (t: Tank) => `${t.tank_no ? `${t.tank_no}-р сав` : t.name} · ${fuelName(t.fuel_type_id)}`;
  // Сав тус бүрээр тоолно: нэг асуулга 1000 мөрөөр тасардаг тул бүх савны мөрийг нийлүүлж татвал сүүлийн савнууд 0 гарна
  const calCount = new Map<string, number>(
    await Promise.all(
      tanks.map(async (t) => {
        const { count } = await db.from("tank_calibration").select("tank_id", { count: "exact", head: true }).eq("tank_id", t.id);
        return [t.id, count ?? 0] as [string, number];
      }),
    ),
  );
  const today = todayUB();

  return (
    <div className="space-y-4">
      {msg && <p className={`rounded-lg px-3 py-2 text-sm ${msg.startsWith("⚠️") ? "bg-brand-soft text-brand" : "bg-emerald-50 text-emerald-700"}`}>{msg}</p>}

      {/* ---------- Бүтээгдэхүүн, үнэ ---------- */}
      <section className="card space-y-2">
        <h2 className="font-semibold">🛢 Бүтээгдэхүүн ба үнэ</h2>
        <p className="text-xs text-gray-500">
          Бүтээгдэхүүн бүх ШТС-д нийтлэг, <b>үнэ нь ШТС тус бүрт өөр</b> байж болно. Тусгай үнэ тогтоогоогүй ШТС үндсэн үнээр явна.
          Үнэ өөрчлөхөд түүхэнд (үнэ өөрчлөх акт) бичигдэнэ.
        </p>
        <ul className="divide-y divide-gray-100">
          {fuels.map((f) => {
            const prices = pricesOf(f);
            const where = stationsOf(f.id);
            return (
              <li key={f.id} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <form action={saveFuel} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="id" value={f.id} />
                    <input type="hidden" name="station_id" value={station?.id ?? ""} />
                    <input name="name" defaultValue={f.name} className="input w-44 py-1 font-semibold" required />
                    <label className="flex items-center gap-1 text-xs"><input type="checkbox" name="is_active" defaultChecked={f.is_active} className="accent-brand" />Идэвхтэй</label>
                    <button className="btn-ghost px-2 py-1 text-xs">Хадгалах</button>
                  </form>
                  <span className="flex flex-wrap gap-1.5">
                    {where.map((x) => {
                      const own = ownPrice.has(`${x.id}|${f.id}`);
                      return (
                        <span
                          key={x.id}
                          title={own ? "ШТС-ийн тусгай үнэ" : "Үндсэн үнэ"}
                          className={`rounded-full px-2 py-0.5 text-xs tabular-nums ${
                            prices[x.id] === 0 ? "bg-gray-100 text-gray-400 line-through" : own ? "bg-brand-soft font-semibold text-brand" : "bg-gray-100 text-gray-600"
                          }`}
                        >
                          {x.name}: {prices[x.id] === 0 ? "хаалттай (0 ₮)" : `${prices[x.id].toLocaleString("en-US")} ₮`}
                        </span>
                      );
                    })}
                    {where.length === 0 && (
                      <span className="rounded-full px-2 py-0.5 text-xs text-gray-400 ring-1 ring-gray-200">
                        {prices[""].toLocaleString("en-US")} ₮ · сав алга
                      </span>
                    )}
                  </span>
                </div>

                <div className="flex flex-wrap items-start gap-2">
                  {/* Үнэ өөрчлөх: дарахад задарна (салбар → шинэ үнэ → огноо, тайлбар) */}
                  <details className="group">
                    <summary className="btn-ghost cursor-pointer list-none px-2 py-1 text-xs group-open:bg-gray-100">✏️ Үнэ өөрчлөх</summary>
                    <form action={changePrice} className="mt-1.5 flex flex-wrap items-center gap-1.5 rounded-lg bg-gray-50 p-2">
                      <input type="hidden" name="fuel_id" value={f.id} />
                      <input type="hidden" name="station_id" value={station?.id ?? ""} />
                      <select name="scope" defaultValue={where.some((x) => x.id === station?.id) ? station?.id : (where[0]?.id ?? "")} className="input w-auto py-1 text-xs">
                        {where.map((x) => <option key={x.id} value={x.id}>{x.name} ({prices[x.id]} ₮)</option>)}
                        <option value="">Бүх ШТС</option>
                      </select>
                      <input name="price" inputMode="decimal" className="input w-28 py-1 text-right" placeholder="Шинэ үнэ" required />
                      {/* 24 цагийн формат (AM/PM-гүй). Цаг хоосон = хадгалах агшин */}
                      <input name="effective_date" type="date" defaultValue={today} max={today} className="input w-auto py-1 text-xs" title="Үнэ өөрчлөгдсөн огноо" />
                      <input
                        name="effective_time"
                        inputMode="numeric"
                        pattern="([01]?[0-9]|2[0-3]):[0-5][0-9]"
                        placeholder="ЦЦ:ММ (одоо)"
                        title="Улаанбаатарын цагаар, 24 цагийн формат (ж: 15:40). Хоосон бол хадгалах агшин."
                        className="input w-28 py-1 text-xs tabular-nums"
                      />
                      <input name="note" className="input w-40 py-1 text-xs" placeholder="Тайлбар (акт №)" />
                      <ConfirmButton message={`${f.name}: үнийг өөрчлөх үү? «Бүх ШТС» сонгосон бол станц тус бүрийн тусгай үнэ арилна. 0 ₮ бол тухайн салбарт хаагдана.`} className="btn-primary px-3 py-1 text-xs">
                        Хадгалах
                      </ConfirmButton>
                      <p className="w-full text-xs text-gray-400">0 ₮ болговол энэ бүтээгдэхүүн тухайн салбарт хаагдана (сав нэмэхэд сонгогдохгүй, ШТС апп-д харагдахгүй).</p>
                    </form>
                  </details>

                  {/* Үнийн түүх (сүүлийн 5) */}
                  <details className="group">
                    <summary className="btn-ghost cursor-pointer list-none px-2 py-1 text-xs group-open:bg-gray-100">🕘 Үнийн түүх ({(histBy.get(f.id) ?? []).length})</summary>
                    <ul className="mt-1.5 space-y-0.5 rounded-lg bg-gray-50 p-2 text-xs text-gray-500">
                      {(histBy.get(f.id) ?? []).map((h) => (
                        <li key={h.id}>
                          {fmtDateTime(h.effective_at)} · {stationName(h.branch_id)} ·{" "}
                          {h.old_price != null ? `${Number(h.old_price).toLocaleString("en-US")} → ` : ""}
                          <b className="text-gray-700">{Number(h.new_price).toLocaleString("en-US")} ₮</b>
                          {h.note ? ` · ${h.note}` : ""}
                          {h.employee?.full_name ? <span className="text-gray-400"> · {h.employee.full_name}</span> : null}
                        </li>
                      ))}
                      {(histBy.get(f.id) ?? []).length === 0 && <li>Түүх алга.</li>}
                    </ul>
                  </details>
                </div>
              </li>
            );
          })}
        </ul>
        <form action={saveFuel} className="flex flex-wrap items-center gap-2 border-t border-gray-100 pt-3">
          <input type="hidden" name="station_id" value={station?.id ?? ""} />
          <input name="name" className="input w-44 py-1" placeholder="АИ-92 евро-5" required />
          <input name="price" inputMode="decimal" className="input w-28 py-1 text-right" placeholder="₮/литр" required />
          <button className="btn-primary px-3 py-1 text-xs">Бүтээгдэхүүн нэмэх</button>
        </form>
      </section>

      {/* ---------- Станц сонгох ---------- */}
      {stations.length === 0 ? (
        <p className="card text-sm text-gray-500">
          ШТС салбар алга. <Link href="/admin/structure" className="text-brand underline">Алба хэлтэс</Link>-ээс салбар нэмж «⛽ ШТС» гэж тэмдэглэнэ.
        </p>
      ) : (
        <nav className="flex flex-wrap gap-2">
          {stations.map((x) => (
            <Link
              key={x.id}
              href={`?s=${x.id}`}
              className={`rounded-full px-3 py-1 text-sm ${x.id === station?.id ? "bg-brand text-white" : "bg-white text-gray-700 ring-1 ring-gray-200 hover:ring-brand"} ${x.is_active ? "" : "opacity-50"}`}
            >
              ⛽ {x.name}
            </Link>
          ))}
        </nav>
      )}

      {station && (
        <>
          {/* ---------- Сав ---------- */}
          <section className="card space-y-2">
            <h2 className="font-semibold">🛢 {station.name} · Сав</h2>
            <div className="overflow-x-auto">
              <table className="text-sm">
                <thead className="text-left text-xs text-gray-400">
                  <tr>
                    <th className="pb-1 pr-2 font-normal">№</th>
                    <th className="pb-1 pr-2 font-normal">Бүтээгдэхүүн</th>
                    <th className="pb-1 pr-2 font-normal">Багтаамж (л)</th>
                    <th colSpan={4} />
                  </tr>
                </thead>
                <tbody>
                  {tanks.map((t) => (
                    <tr key={t.id} className={`border-t border-gray-100 ${t.is_active ? "" : "opacity-60"}`}>
                      <td className="py-1.5 pr-2">
                        <form id={`tank-${t.id}`} action={saveTank}>
                          <input type="hidden" name="station_id" value={station.id} />
                          <input type="hidden" name="id" value={t.id} />
                        </form>
                        <input form={`tank-${t.id}`} name="tank_no" defaultValue={t.tank_no ?? ""} inputMode="numeric" required className="input w-16 py-1 text-center" title="Савны дугаар (зөвхөн цифр, ААНБ)" />
                      </td>
                      <td className="pr-2">
                        <select form={`tank-${t.id}`} name="fuel_type_id" defaultValue={t.fuel_type_id} className="input w-48 py-1">
                          {fuels.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                        </select>
                      </td>
                      <td className="pr-2">
                        <input form={`tank-${t.id}`} name="capacity_liters" defaultValue={t.capacity_liters ?? ""} inputMode="decimal" className="input w-28 py-1 text-right" placeholder="25000" />
                      </td>
                      <td className="pr-2">
                        <label className="flex items-center gap-1 text-xs"><input form={`tank-${t.id}`} type="checkbox" name="is_active" defaultChecked={t.is_active} className="accent-brand" />Идэвхтэй</label>
                      </td>
                      <td className="pr-3"><button form={`tank-${t.id}`} className="btn-ghost px-2 py-1 text-xs">Хадгалах</button></td>
                      <td className="pr-3">
                        <Link href={`/admin/settings/station/tank/${t.id}`} className={`whitespace-nowrap text-xs underline ${calCount.get(t.id) ? "text-brand" : "text-amber-600"}`}>
                          📏 Таблиц ({calCount.get(t.id) ?? 0})
                        </Link>
                      </td>
                      <td>
                        <form action={removeTank}>
                          <input type="hidden" name="station_id" value={station.id} />
                          <input type="hidden" name="id" value={t.id} />
                          <ConfirmButton message={`«${tankLabel(t)}» савыг хасах уу? Түүхтэй бол идэвхгүй болгоно.`}>Хасах</ConfirmButton>
                        </form>
                      </td>
                    </tr>
                  ))}
                  {fuels.length > 0 && (
                    <tr className="border-t border-gray-200">
                      <td className="py-2 pr-2">
                        <form id="tank-new" action={saveTank}><input type="hidden" name="station_id" value={station.id} /></form>
                        <input form="tank-new" name="tank_no" inputMode="numeric" required className="input w-16 py-1 text-center" placeholder="№" />
                      </td>
                      <td className="pr-2">
                        <select form="tank-new" name="fuel_type_id" className="input w-48 py-1" required defaultValue="">
                          <option value="" disabled>Бүтээгдэхүүн</option>
                          {fuels.filter((f) => f.is_active).map((f) => {
                            const closed = pricesOf(f)[station.id] === 0;
                            return <option key={f.id} value={f.id} disabled={closed}>{f.name}{closed ? " (хаалттай · 0 ₮)" : ""}</option>;
                          })}
                        </select>
                      </td>
                      <td className="pr-2">
                        <input form="tank-new" name="capacity_liters" inputMode="decimal" className="input w-28 py-1 text-right" placeholder="25000" />
                      </td>
                      <td colSpan={4}><button form="tank-new" className="btn-primary px-3 py-1 text-xs">Сав нэмэх</button></td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {tanks.length === 0 && <p className="text-sm text-gray-400">Сав алга.</p>}
            {fuels.length === 0 && <p className="text-xs text-gray-400">Эхлээд дээрээс бүтээгдэхүүн нэмнэ үү.</p>}
            <p className="text-xs text-gray-400">Савны нэр дугаараас автоматаар үүснэ (ж: «1-р сав»). Дугаар нь ААНБ-д илгээгдэнэ.</p>
          </section>

          {/* ---------- Хошуу ---------- */}
          <section className="card space-y-2">
            <h2 className="font-semibold">⛽ {station.name} · Хошуу (тоолуур)</h2>
            <p className="text-xs text-gray-500">Хошуу бүрийг аль савнаас татдагтай нь холбоно. Хошууны зарлага тэр савны үлдэгдлээс хасагдана.</p>
            <div className="overflow-x-auto">
              <table className="text-sm">
                <thead className="text-left text-xs text-gray-400">
                  <tr>
                    <th className="pb-1 pr-2 font-normal">Хошуу</th>
                    <th className="pb-1 pr-2 font-normal">Аль савнаас</th>
                    <th colSpan={3} />
                  </tr>
                </thead>
                <tbody>
                  {nozzles.map((n) => (
                    <tr key={n.id} className={`border-t border-gray-100 ${n.is_active ? "" : "opacity-60"}`}>
                      <td className="py-1.5 pr-2">
                        <form id={`nz-${n.id}`} action={saveNozzle}>
                          <input type="hidden" name="station_id" value={station.id} />
                          <input type="hidden" name="id" value={n.id} />
                        </form>
                        <input form={`nz-${n.id}`} name="name" defaultValue={n.name} required className="input w-24 py-1 text-center" />
                      </td>
                      <td className="pr-2">
                        <select form={`nz-${n.id}`} name="tank_id" defaultValue={n.tank_id} className="input w-56 py-1">
                          {tanks.map((t) => <option key={t.id} value={t.id}>{tankLabel(t)}</option>)}
                        </select>
                      </td>
                      <td className="pr-3">
                        <label className="flex items-center gap-1 text-xs"><input form={`nz-${n.id}`} type="checkbox" name="is_active" defaultChecked={n.is_active} className="accent-brand" />Идэвхтэй</label>
                      </td>
                      <td className="pr-3"><button form={`nz-${n.id}`} className="btn-ghost px-2 py-1 text-xs">Хадгалах</button></td>
                      <td>
                        <form action={removeNozzle}>
                          <input type="hidden" name="station_id" value={station.id} />
                          <input type="hidden" name="id" value={n.id} />
                          <ConfirmButton message={`«${n.name}» хошууг хасах уу? Түүхтэй бол идэвхгүй болгоно.`}>Хасах</ConfirmButton>
                        </form>
                      </td>
                    </tr>
                  ))}
                  {tanks.length > 0 && (
                    <tr className="border-t border-gray-200">
                      <td className="py-2 pr-2">
                        <form id="nz-new" action={saveNozzle}><input type="hidden" name="station_id" value={station.id} /></form>
                        <input form="nz-new" name="name" required className="input w-24 py-1 text-center" placeholder={String(nozzles.length + 1)} />
                      </td>
                      <td className="pr-2">
                        <select form="nz-new" name="tank_id" required defaultValue="" className="input w-56 py-1">
                          <option value="" disabled>Аль савнаас</option>
                          {tanks.filter((t) => t.is_active).map((t) => <option key={t.id} value={t.id}>{tankLabel(t)}</option>)}
                        </select>
                      </td>
                      <td colSpan={3}><button form="nz-new" className="btn-primary px-3 py-1 text-xs">Хошуу нэмэх</button></td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {nozzles.length === 0 && <p className="text-sm text-gray-400">Хошуу алга.</p>}
            <p className="text-xs text-gray-400">
              Түүхгүй сав, хошууг «Хасах» дарахад бүр устгана. Тайлан, ээлжид бүртгэгдсэн бол хуучин тайланг эвдэхгүйн тулд идэвхгүй болгоно.
            </p>
          </section>

          {/* ---------- Төлбөрийн суваг ---------- */}
          <section className="card space-y-2">
            <h2 className="font-semibold">💳 {station.name} · Төлбөрийн суваг</h2>
            <p className="text-xs text-gray-500">
              Ээлж хаахад бүтээгдэхүүн тус бүрээр бөглөнө. <b>Дүн</b> = ₮ (Qpay, карт, мобайл), <b>Тоо</b> = ширхэг × нэрлэсэн үнэ (талон),
              <b> Литр</b> = литр × үнэ (гэрээт, дотоод). Бэлэн = борлуулалт − «Хасах» + «Нэмэх». «Бүтээгдэхүүнээр» тэмдэглээгүй бол нэг нүд (ж: тосны борлуулалт).
              <b> Бүртгэлээс</b> сонгосон суваг ээлж хаахад «Гэрээт борлуулалт» / «Дотоод хэрэгцээ» цэсний бүртгэлээс автоматаар бөглөгдөнө.
            </p>
            <div className="overflow-x-auto">
              <table className="text-sm">
                <thead className="text-left text-xs text-gray-400">
                  <tr>
                    <th className="pb-1 pr-2 font-normal">№</th>
                    <th className="pb-1 pr-2 font-normal">Нэр</th>
                    <th className="pb-1 pr-2 font-normal">Хамрах</th>
                    <th className="pb-1 pr-2 font-normal">Төрөл</th>
                    <th className="pb-1 pr-2 font-normal">Нэг ширхэг ₮</th>
                    <th className="pb-1 pr-2 font-normal">Тооцоо</th>
                    <th className="pb-1 pr-2 font-normal">Бүтээгдэхүүнээр</th>
                    <th className="pb-1 pr-2 font-normal">Бүртгэлээс</th>
                    <th colSpan={2} />
                  </tr>
                </thead>
                <tbody>
                  {[...pays, null].map((p) => {
                    const fid = p ? `pay-${p.id}` : "pay-new";
                    return (
                      <tr key={fid} className={`border-t ${p ? "border-gray-100" : "border-gray-200"} ${p && !p.is_active ? "opacity-60" : ""}`}>
                        <td className="py-1.5 pr-2">
                          <form id={fid} action={savePayType}>
                            <input type="hidden" name="station_id" value={station.id} />
                            {p && <input type="hidden" name="id" value={p.id} />}
                          </form>
                          <input form={fid} name="sort" defaultValue={p ? p.sort : pays.length + 1} inputMode="numeric" className="input w-12 py-1 text-center" />
                        </td>
                        <td className="pr-2"><input form={fid} name="name" defaultValue={p?.name ?? ""} placeholder="Qpay-1 / Талон 50000 / Гэрээт" required className="input w-48 py-1" /></td>
                        <td className="pr-2">
                          <select form={fid} name="branch_id" defaultValue={p ? (p.branch_id ?? "") : station.id} className="input w-32 py-1">
                            <option value={station.id}>{station.name}</option>
                            <option value="">Бүх ШТС</option>
                          </select>
                        </td>
                        <td className="pr-2">
                          <select form={fid} name="kind" defaultValue={p?.kind ?? "amount"} className="input w-32 py-1">
                            {Object.entries(PAY_KIND_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                          </select>
                        </td>
                        <td className="pr-2"><input form={fid} name="face_value" defaultValue={p?.kind === "count" ? Number(p.face_value) : ""} inputMode="decimal" placeholder="50000" className="input w-24 py-1 text-right" /></td>
                        <td className="pr-2">
                          <select form={fid} name="calc" defaultValue={p?.calc ?? "minus"} className="input w-28 py-1">
                            {Object.entries(PAY_CALC_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                          </select>
                        </td>
                        <td className="pr-2 text-center"><input form={fid} type="checkbox" name="per_product" defaultChecked={p ? p.per_product : true} className="accent-brand" /></td>
                        <td className="pr-2">
                          <select form={fid} name="source" defaultValue={p?.source ?? ""} className="input w-36 py-1">
                            <option value="">— гараар —</option>
                            <option value="contract">Гэрээт борлуулалт</option>
                            <option value="internal">Дотоод хэрэгцээ</option>
                          </select>
                        </td>
                        <td className="pr-2">
                          {p && <label className="flex items-center gap-1 text-xs"><input form={fid} type="checkbox" name="is_active" defaultChecked={p.is_active} className="accent-brand" />Идэвхтэй</label>}
                        </td>
                        <td>
                          <button form={fid} className={p ? "btn-ghost px-2 py-1 text-xs" : "btn-primary px-3 py-1 text-xs"}>{p ? "Хадгалах" : "Нэмэх"}</button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* ---------- Гэрээт харилцагч ---------- */}
          <section className="card space-y-2">
            <h2 className="font-semibold">🤝 {station.name} · Гэрээт харилцагч</h2>
            <p className="text-xs text-gray-500">ШТС апп → «Гэрээт борлуулалт» цэсэнд бүртгэхэд энэ жагсаалтаас сонгоно (талоны харилцагчаас тусдаа).</p>
            {contractMissing ? (
              <p className="text-sm text-amber-700">Supabase дээр <b>0025_station_contract_customers.sql</b> migration-ийг ажиллуулсны дараа энд нэмнэ.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="text-sm">
                  <thead className="text-left text-xs text-gray-400">
                    <tr>
                      <th className="pb-1 pr-2 font-normal">Нэр</th>
                      <th className="pb-1 pr-2 font-normal">Регистр</th>
                      <th className="pb-1 pr-2 font-normal">Утас</th>
                      <th className="pb-1 pr-2 font-normal">Хамрах</th>
                      <th className="pb-1 pr-2 font-normal">Тайлбар</th>
                      <th colSpan={2} />
                    </tr>
                  </thead>
                  <tbody>
                    {[...contracts, null].map((c) => {
                      const fid = c ? `cc-${c.id}` : "cc-new";
                      return (
                        <tr key={fid} className={`border-t ${c ? "border-gray-100" : "border-gray-200"} ${c && !c.is_active ? "opacity-60" : ""}`}>
                          <td className="py-1.5 pr-2">
                            <form id={fid} action={saveContractCustomer}>
                              <input type="hidden" name="station_id" value={station.id} />
                              {c && <input type="hidden" name="id" value={c.id} />}
                            </form>
                            <input form={fid} name="name" defaultValue={c?.name ?? ""} placeholder="Компанийн нэр" required className="input w-52 py-1" />
                          </td>
                          <td className="pr-2"><input form={fid} name="register" defaultValue={c?.register ?? ""} className="input w-28 py-1" /></td>
                          <td className="pr-2"><input form={fid} name="phone" defaultValue={c?.phone ?? ""} className="input w-28 py-1" /></td>
                          <td className="pr-2">
                            <select form={fid} name="branch_id" defaultValue={c ? (c.branch_id ?? "") : ""} className="input w-32 py-1">
                              <option value="">Бүх ШТС</option>
                              <option value={station.id}>{station.name}</option>
                            </select>
                          </td>
                          <td className="pr-2"><input form={fid} name="note" defaultValue={c?.note ?? ""} className="input w-40 py-1" /></td>
                          <td className="pr-2">
                            {c && <label className="flex items-center gap-1 text-xs"><input form={fid} type="checkbox" name="is_active" defaultChecked={c.is_active} className="accent-brand" />Идэвхтэй</label>}
                          </td>
                          <td>
                            <button form={fid} className={c ? "btn-ghost px-2 py-1 text-xs" : "btn-primary px-3 py-1 text-xs"}>{c ? "Хадгалах" : "Нэмэх"}</button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
