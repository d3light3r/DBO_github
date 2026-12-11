import { requireStationPage, stationContext } from "@/lib/station-access";
import { parseStationFilter } from "../../control/data";
import { ShiftReport } from "../../control/shift-report";

/** ШТС → Ээлжийн тайлан: энэ станц (олон станцтай бол станц сонгох, «Бүх станц») */
export default async function StationReportPage({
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
  return <ShiftReport emp={emp} stations={stations} f={f} />;
}
