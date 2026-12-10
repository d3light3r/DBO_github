import "server-only";
import { cookies } from "next/headers";
import { RANGE_COOKIE, stationRange } from "./time";

/**
 * ШТС тайлангийн огноо: URL-д байвал түүгээр, үгүй бол сүүлд сонгосон огноо (cookie) —
 * цэсээр өөр тайлан руу шилжихэд сонгосон огноо хадгалагдана. Хамгийн уртдаа нэг сар.
 */
export async function stationRangeFrom(sp: { from?: string | null; to?: string | null }) {
  let { from, to } = sp;
  if (!from && !to) {
    const [cf, ct] = ((await cookies()).get(RANGE_COOKIE)?.value ?? "").split("_");
    from = cf;
    to = ct;
  }
  return stationRange(from, to);
}
