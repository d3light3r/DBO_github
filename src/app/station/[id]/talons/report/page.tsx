import { requireStationPage, stationContext } from "@/lib/station-access";
import { parseStationFilter } from "../../../control/data";
import { TalonReport } from "../../../control/talon-report";

/** ШТС → Талоны тайлан: бүртгэлд оруулсан талон ↔ ээлж хаахад мэдүүлсэн (энэ станц эсвэл «Бүх станц») */
export default async function StationTalonReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { id } = await params;
  const { emp } = await requireStationPage(id);
  const { stations } = await stationContext();
  const f = await parseStationFilter(await searchParams, stations, id);
  return <TalonReport emp={emp} stations={stations} f={f} />;
}
