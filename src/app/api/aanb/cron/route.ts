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
  // company_code нь .env.local / client_id-аас гарч болох тул бүх байгууллагыг шалгана (тохиргоогүйг sendPending алгасна)
  const { data: orgs } = await createAdminClient().from("organizations").select("id");
  const results: Record<string, unknown> = {};
  for (const { id } of orgs ?? []) {
    try {
      results[id] = await sendPending(id);
    } catch (e) {
      results[id] = { error: (e as Error).message };
    }
  }
  return NextResponse.json({ ok: true, results });
}
