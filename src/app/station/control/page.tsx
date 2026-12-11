import { redirect } from "next/navigation";
import { stationContext } from "@/lib/station-access";

/** Хуучин «ШТС хяналт → Ээлжийн тайлан» холбоос: станцын цэсийн «Ээлжийн тайлан» (бүх станц) руу */
export default async function ShiftControlRedirect({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const { stations } = await stationContext();
  if (!stations.length) redirect("/station");
  const sp = await searchParams;
  const q = new URLSearchParams({ ...(sp.from ? { from: sp.from } : {}), ...(sp.to ? { to: sp.to } : {}), station: sp.station || "all" });
  redirect(`/station/${sp.station && stations.some((s) => s.id === sp.station) ? sp.station : stations[0].id}/report?${q}`);
}
