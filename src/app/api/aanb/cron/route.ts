import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPending } from "@/lib/aanb";

/**
 * Өдөр бүр ААНБ руу илгээх (Apps Script-ийн dailySend trigger-ийн оронд).
 * Хуваарьт дуудагч (Supabase pg_cron + pg_net, cron-job.org г.м.):
 *   GET /api/aanb/cron   Header: Authorization: Bearer <AANB_CRON_SECRET>
 */
export async function GET(req: NextRequest) {
  const secret = process.env["AANB_CRON_SECRET"];
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const { data: orgs } = await createAdminClient().from("aanb_settings").select("organization_id").neq("company_code", "");
  const results: Record<string, unknown> = {};
  for (const o of orgs ?? []) {
    try {
      results[o.organization_id] = await sendPending(o.organization_id);
    } catch (e) {
      results[o.organization_id] = { error: (e as Error).message };
    }
  }
  return NextResponse.json({ ok: true, results });
}
