import { NextResponse, type NextRequest } from "next/server";
import { runDueAuto } from "@/lib/aanb";

/**
 * Автомат илгээлтийн «цагийн тэмдэг»: src/instrumentation.ts минут тутам дуудна (сервер асаалттай үед).
 * Гаднаас (cron-job.org, pg_cron г.м.) дуудаж болно: Authorization: Bearer <AANB_CRON_SECRET>.
 * Тохируулсан цаг болоогүй, эсвэл өнөөдөр илгээсэн бол юу ч хийхгүй.
 */
export async function GET(req: NextRequest) {
  const auth = req.headers.get("authorization") ?? "";
  const ok = [process.env["AANB_INTERNAL_TOKEN"], process.env["AANB_CRON_SECRET"]].some((t) => t && auth === `Bearer ${t}`);
  if (!ok) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json({ ok: true, results: await runDueAuto() });
}
