import { requirePerm } from "@/lib/auth";
import { orgStations } from "@/lib/talon-stations";
import { TalonSearchView } from "@/components/talon-search-view";

/** Талон апп → Талон шүүх: бүх станцын ашигласан талон, харилцагчаар / талоноор, Excel */
export default async function TalonSearchPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const me = await requirePerm("talon.search", "/talon");
  const [sp, stations] = await Promise.all([searchParams, orgStations(me.organization_id)]);
  return (
    <div className="space-y-4">
      <h1 className="text-lg font-bold">Талон шүүх</h1>
      <TalonSearchView org={me.organization_id} sp={sp} fixedBranch={null} stations={stations} exportPath="/talon/search/export" />
    </div>
  );
}
