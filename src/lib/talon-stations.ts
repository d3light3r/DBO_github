import "server-only";
import { createAdminClient } from "./supabase/admin";

/** Байгууллагын ШТС станцууд (Талон апп-ын станцаар шүүх) */
export async function orgStations(org: string): Promise<{ id: string; name: string }[]> {
  const { data } = await createAdminClient().from("units").select("id, name").eq("organization_id", org).eq("is_station", true).order("name");
  return (data ?? []) as { id: string; name: string }[];
}
