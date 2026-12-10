import "server-only";
import { can } from "./permissions";
import { createAdminClient } from "./supabase/admin";
import { addDays } from "./time";
import type { Employee } from "./types";

/** Зарсныг нөхөж бүртгэх хоног (тохируулаагүй, эсвэл 0020 migration хийгээгүй бол 0) */
export async function sellBackdateDays(orgId: string): Promise<number> {
  // «*» — sell_backdate_days багана байхгүй бааз дээр ч алдаа гарахгүй
  const { data } = await createAdminClient().from("talon_settings").select("*").eq("organization_id", orgId).maybeSingle();
  return Number((data as { sell_backdate_days?: number | null } | null)?.sell_backdate_days ?? 0) || 0;
}

/** Энэ ажилтны сонгож болох хамгийн эртний зарсан огноо (эрхгүй бол өнөөдөр) */
export async function sellMinDate(emp: Employee, today: string): Promise<string> {
  if (!can(emp, "talon.sell_backdate")) return today;
  return addDays(today, -(await sellBackdateDays(emp.organization_id)));
}
