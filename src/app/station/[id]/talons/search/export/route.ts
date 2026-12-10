import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";
import { can } from "@/lib/permissions";
import { requireStationPage } from "@/lib/station-access";
import { talonSearchExcel } from "@/lib/talon-search-excel";

/** ШТС апп → Талон шүүх → Excel (зөвхөн энэ станц) */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { emp, station } = await requireStationPage(id);
  if (!can(emp, "station.talon.search")) redirect(`/station/${id}/talons`);
  return talonSearchExcel(emp.organization_id, Object.fromEntries(req.nextUrl.searchParams), station.id, [{ id: station.id, name: station.name }]);
}
