import { redirect } from "next/navigation";
import { can } from "@/lib/permissions";
import { requireStationPage } from "@/lib/station-access";
import { TalonSearchView } from "@/components/talon-search-view";

/** ШТС апп → Талон шүүх: энэ станцад оруулсан талон, харилцагчаар / талоноор, Excel */
export default async function StationTalonSearch({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  const { emp, station } = await requireStationPage(id);
  if (!can(emp, "station.talon.search")) redirect(`/station/${id}/talons`);
  return <TalonSearchView org={emp.organization_id} sp={sp} fixedBranch={station.id} exportPath={`/station/${id}/talons/search/export`} />;
}
