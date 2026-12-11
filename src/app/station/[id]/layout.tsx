import { can } from "@/lib/permissions";
import { requireStationPage, stationContext } from "@/lib/station-access";
import { AppShell } from "@/components/app-shell";
import type { NavItem } from "@/components/side-nav";

/** Нэг станцын цэс: Ээлж, ээлжийн тайлан, залин, дотоод хэрэгцээ, гэрээт борлуулалт, талон бүртгэх / шүүх, талоны тайлан (сав, хошуу, ажилтны тохиргоо → Удирдлага). Савны хэмжилтийг ээлж хаахад бичиж ААНБ руу илгээнэ */
export default async function StationLayout({ children, params }: { children: React.ReactNode; params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { emp, station } = await requireStationPage(id);
  const { stations } = await stationContext();
  const base = `/station/${id}`;
  const entry = can(emp, "station.talon.redeem") || can(emp, "station.talon.import");
  const all: [boolean, NavItem][] = [
    [true, { href: base, label: "Ээлж", icon: "clock", exact: true }],
    [true, { href: `${base}/report`, label: "Ээлжийн тайлан", icon: "report", also: [`${base}/shift`] }],
    [true, { href: `${base}/zalin`, label: "Залин", icon: "check" }],
    [true, { href: `${base}/internal`, label: "Дотоод хэрэгцээ", icon: "fuel" }],
    [true, { href: `${base}/contract`, label: "Гэрээт борлуулалт", icon: "users" }],
    [true, { href: `${base}/transfer`, label: "Шилжүүлэг", icon: "send" }],
    [true, { href: `${base}/act`, label: "Акт", icon: "report" }],
    [true, { href: `${base}/price`, label: "Үнэ өөрчлөлт", icon: "cash" }],
    [entry, { href: `${base}/talons`, label: "Ашигласан талон бүртгэх", icon: "ticket", exact: true }],
    [can(emp, "station.talon.search"), { href: `${base}/talons/search`, label: "Талон шүүх", icon: "search" }],
    [can(emp, "station.talon.search"), { href: `${base}/talons/report`, label: "Талоны тайлан", icon: "ticket" }],
    [true, { href: `${base}/aanb`, label: "ААНБ илгээлт", icon: "send" }],
    [can(emp, "station.import"), { href: `${base}/import`, label: "Тайлан импорт", icon: "report" }],
    [stations.length > 1, { href: "/station", label: "Бусад станц", icon: "fuel", exact: true }],
  ];

  return (
    <AppShell
      me={emp}
      app="station"
      title={`⛽ ${station.name}`}
      items={all.filter(([ok]) => ok).map(([, i]) => i)}
      widget={
        <div className="rounded-xl bg-white/5 p-3 text-xs text-gray-400">
          <p>⛽ ШТС апп</p>
          <p className="mt-1 text-gray-300">🏢 {station.company_name} · {station.department_name}</p>
          {!station.is_active && <p className="mt-1 text-brand">(идэвхгүй)</p>}
        </div>
      }
    >
      {children}
    </AppShell>
  );
}
