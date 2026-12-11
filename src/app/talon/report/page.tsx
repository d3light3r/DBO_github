import { requirePerm } from "@/lib/auth";
import { orgStations } from "@/lib/talon-stations";
import { parseControlFilter } from "@/app/station/control/data";
import { TalonReport } from "@/app/station/control/talon-report";

/** Талон апп → Талоны тайлан: бүх станц (эсвэл сонгосон станц), бүртгэлд оруулсан ↔ ээлж хаахад мэдүүлсэн */
export default async function TalonAppReportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await requirePerm("talon.search", "/talon");
  const [sp, stations] = await Promise.all([searchParams, orgStations(me.organization_id)]);
  const f = await parseControlFilter(sp, stations);
  return <TalonReport emp={me} stations={stations} f={f} />;
}
