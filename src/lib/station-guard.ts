import "server-only";
import { DEVICE_MESSAGES, deviceState } from "@/lib/device";
import { stationContext } from "@/lib/station-access";
import type { Employee } from "@/lib/types";

/** Формын тоон утга: хоосон бол null, мянгатын таслал, зайг хасна */
export const formNum = (f: FormData, k: string): number | null => {
  const v = String(f.get(k) ?? "").replace(/[\s,]/g, "");
  if (v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Станцад хандах эрхтэй (өөрийн станц эсвэл админ/менежер), бүртгэлтэй утаснаас орсон ажилтан */
export async function requireStation(f: FormData): Promise<{ emp: Employee; branchId: string } | { error: string }> {
  const { emp, stations } = await stationContext();
  const branchId = String(f.get("station_id") ?? "");
  if (!stations.some((x) => x.id === branchId)) return { error: "Энэ ШТС-д хандах эрхгүй байна." };
  const dev = await deviceState(emp);
  if (dev.kind !== "approved" && dev.kind !== "not_required") return { error: DEVICE_MESSAGES[dev.kind] };
  return { emp, branchId };
}
