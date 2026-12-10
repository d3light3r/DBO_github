import type { NextRequest } from "next/server";
import { requirePerm } from "@/lib/auth";
import { orgStations } from "@/lib/talon-stations";
import { talonSearchExcel } from "@/lib/talon-search-excel";

/** Талон апп → Талон шүүх → Excel (дэлгэцийн шүүлттэй ижил) */
export async function GET(req: NextRequest) {
  const me = await requirePerm("talon.search", "/talon");
  const stations = await orgStations(me.organization_id);
  return talonSearchExcel(me.organization_id, Object.fromEntries(req.nextUrl.searchParams), null, stations);
}
