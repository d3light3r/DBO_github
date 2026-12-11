"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseCalibration } from "@/lib/measure-calc";
import { todayUB } from "@/lib/time";

/** ШТС тохиргоо — зөвхөн админ (Удирдлага → Тохиргоо → ШТС тохиргоо) */

export type StationActionState = { ok: boolean; message: string } | null;

const PAGE = "/admin/settings/station";
const s = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const num = (f: FormData, k: string) => {
  const v = s(f, k).replace(/[\s,]/g, "");
  if (v === "") return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};

function done(stationId: string, msg?: string): never {
  revalidatePath(PAGE, "layout");
  revalidatePath("/station", "layout");
  const q = new URLSearchParams();
  if (stationId) q.set("s", stationId);
  if (msg) q.set("msg", msg);
  redirect(`${PAGE}${q.size ? `?${q}` : ""}`);
}

async function ownStation(orgId: string, id: string) {
  const { data } = await createAdminClient().from("units").select("id").eq("id", id).eq("organization_id", orgId).eq("is_station", true).maybeSingle();
  return !!data;
}

// ---------------- Бүтээгдэхүүн (шатахууны төрөл) ----------------
export async function saveFuel(f: FormData) {
  const me = await requireAdmin();
  const db = createAdminClient();
  const id = s(f, "id");
  const name = s(f, "name");
  const back = s(f, "station_id");
  if (!name) done(back, "Нэр хоосон байна");
  if (id) {
    await db.from("fuel_types").update({ name, is_active: f.get("is_active") === "on" }).eq("id", id).eq("organization_id", me.organization_id);
    done(back, `«${name}» хадгалагдлаа`);
  }
  const price = num(f, "price");
  if (price == null || price < 0) done(back, "Үнэ буруу");
  const { data, error } = await db.from("fuel_types").insert({ organization_id: me.organization_id, name, price }).select("id").single();
  if (error || !data) done(back, `Алдаа: ${error?.message ?? ""}`);
  await db.from("fuel_price_history").insert({
    organization_id: me.organization_id,
    fuel_type_id: data.id,
    old_price: null,
    new_price: price,
    changed_by: me.id,
    note: "Шинэ бүтээгдэхүүн",
  });
  done(back, `«${name}» нэмэгдлээ`);
}

/** Үнэ өөрчлөх: одоогийн үнийг шинэчилж, түүхэнд (үнэ өөрчлөх акт) бичнэ */
export async function changePrice(f: FormData) {
  const me = await requireAdmin();
  const back = s(f, "station_id");
  const db = createAdminClient();
  const id = s(f, "fuel_id");
  const price = num(f, "price");
  if (price == null || price < 0) done(back, "⚠️ Шинэ үнэ буруу");
  // Огноо + ЦЦ:ММ (Улаанбаатарын цагаар, 24 цаг). Цаг хоосон бол хадгалах агшин (өнөөдөр) — өмнөх өдөр бол цаг заавал
  const date = s(f, "effective_date");
  const time = s(f, "effective_time");
  let when = new Date();
  if (time) {
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(time);
    if (!m) done(back, "⚠️ Цаг буруу (ж: 15:40)");
    when = new Date(`${date || todayUB()}T${m[1].padStart(2, "0")}:${m[2]}:00+08:00`);
  } else if (date && date !== todayUB()) done(back, "⚠️ Өмнөх өдрийн огноо сонгосон бол цагийг бичнэ үү (ж: 15:40)");
  if (Number.isNaN(when.getTime())) done(back, "⚠️ Огноо буруу");
  if (when.getTime() > Date.now() + 5 * 60_000) done(back, "⚠️ Ирээдүйн огноогоор өөрчлөх боломжгүй");
  const { data: fuel } = await db.from("fuel_types").select("id, name, price").eq("id", id).eq("organization_id", me.organization_id).maybeSingle();
  if (!fuel) done(back, "⚠️ Бүтээгдэхүүн олдсонгүй");

  // scope хоосон = бүх ШТС (үндсэн үнэ, станцын тусгай үнийг арилгана), утгатай = зөвхөн тэр ШТС
  const branchId = s(f, "scope") || null;
  let old = Number(fuel.price);
  let where = "бүх ШТС";
  if (branchId) {
    const { data: st } = await db.from("units").select("name").eq("id", branchId).eq("organization_id", me.organization_id).eq("is_station", true).maybeSingle();
    if (!st) done(back, "⚠️ Станц олдсонгүй");
    const { data: own } = await db.from("station_fuel_prices").select("price").eq("branch_id", branchId).eq("fuel_type_id", id).maybeSingle();
    if (own) old = Number(own.price);
    where = st.name;
  } else {
    const { count } = await db.from("station_fuel_prices").select("branch_id", { count: "exact", head: true }).eq("fuel_type_id", id);
    if (!count && old === price) done(back, "⚠️ Үнэ өөрчлөгдөөгүй байна");
  }
  if (branchId && old === price) done(back, "⚠️ Үнэ өөрчлөгдөөгүй байна");

  const { error } = await db.from("fuel_price_history").insert({
    organization_id: me.organization_id,
    fuel_type_id: id,
    branch_id: branchId,
    old_price: old,
    new_price: price,
    effective_at: when.toISOString(),
    changed_by: me.id,
    note: s(f, "note").slice(0, 200) || null,
  });
  if (error && /branch_id/i.test(error.message)) done(back, "⚠️ Supabase дээр 0027_price_history_branch.sql migration-ийг ажиллуулна уу (станцын үнийн түүхийн багана дутуу)");
  if (error) done(back, `⚠️ Алдаа: ${error.message}`);
  if (branchId) {
    await db
      .from("station_fuel_prices")
      .upsert({ branch_id: branchId, fuel_type_id: id, organization_id: me.organization_id, price, updated_at: new Date().toISOString() });
  } else {
    await db.from("fuel_types").update({ price }).eq("id", id);
    await db.from("station_fuel_prices").delete().eq("fuel_type_id", id);
  }
  done(back, `${fuel.name} · ${where}: ${old} → ${price} ₮`);
}

// ---------------- Сав ----------------
export async function saveTank(f: FormData) {
  const me = await requireAdmin();
  const db = createAdminClient();
  const stationId = s(f, "station_id");
  if (!(await ownStation(me.organization_id, stationId))) done("", "Станц олдсонгүй");
  const id = s(f, "id");
  const fuelId = s(f, "fuel_type_id");
  const tankNo = s(f, "tank_no");
  if (!/^\d{1,10}$/.test(tankNo)) done(stationId, "Савны дугаар заавал, зөвхөн цифр (ААНБ)");
  if (!fuelId) done(stationId, "Бүтээгдэхүүн сонгоно уу");
  const { data: fuel } = await db.from("fuel_types").select("id").eq("id", fuelId).eq("organization_id", me.organization_id).maybeSingle();
  if (!fuel) done(stationId, "Бүтээгдэхүүн олдсонгүй");
  const { data: closed } = await db.from("station_fuel_prices").select("price").eq("branch_id", stationId).eq("fuel_type_id", fuelId).eq("price", 0).maybeSingle();
  if (closed) done(stationId, "⚠️ Энэ бүтээгдэхүүн энэ салбарт хаалттай (0 ₮). Эхлээд үнэ тогтооно уу.");
  const { data: dup } = await db.from("station_tanks").select("id").eq("branch_id", stationId).eq("tank_no", tankNo).eq("is_active", true).neq("id", id || "00000000-0000-0000-0000-000000000000");
  if (dup?.length) done(stationId, `${tankNo}-р сав аль хэдийн байна`);
  const name = `${tankNo}-р сав`; // нэрийг дугаараас үүсгэнэ
  const row = {
    name,
    fuel_type_id: fuelId,
    tank_no: tankNo,
    capacity_liters: num(f, "capacity_liters"),
    is_active: id ? f.get("is_active") === "on" : true,
  };
  const { error } = id
    ? await db.from("station_tanks").update(row).eq("id", id).eq("branch_id", stationId)
    : await db.from("station_tanks").insert({ ...row, organization_id: me.organization_id, branch_id: stationId });
  done(stationId, error ? `Алдаа: ${error.message}` : `«${name}» хадгалагдлаа`);
}

/** Сав хасах: түүхгүй бол бүр устгана, түүхтэй бол идэвхгүй болгоно (хуучин тайлан эвдэхгүй) */
export async function removeTank(f: FormData) {
  const me = await requireAdmin();
  const db = createAdminClient();
  const stationId = s(f, "station_id");
  const id = s(f, "id");
  const { data: tank } = await db.from("station_tanks").select("id, name").eq("id", id).eq("branch_id", stationId).eq("organization_id", me.organization_id).maybeSingle();
  if (!tank) done(stationId, "Сав олдсонгүй");
  const { data: nz } = await db.from("station_nozzles").select("id").eq("tank_id", id);
  for (const n of nz ?? []) await db.from("station_nozzles").delete().eq("id", n.id); // уншилттай хошуу FK-аар үлдэнэ
  const { error } = await db.from("station_tanks").delete().eq("id", id);
  if (!error) done(stationId, `«${tank.name}» устгагдлаа`);
  await db.from("station_tanks").update({ is_active: false }).eq("id", id);
  await db.from("station_nozzles").update({ is_active: false }).eq("tank_id", id);
  done(stationId, `«${tank.name}» түүхтэй тул идэвхгүй болголоо`);
}

// ---------------- Хошуу ----------------
export async function saveNozzle(f: FormData) {
  const me = await requireAdmin();
  const db = createAdminClient();
  const stationId = s(f, "station_id");
  if (!(await ownStation(me.organization_id, stationId))) done("", "Станц олдсонгүй");
  const id = s(f, "id");
  const name = s(f, "name");
  const tankId = s(f, "tank_id");
  if (!name || !tankId) done(stationId, "Хошууны нэр, сав заавал");
  const { data: tank } = await db.from("station_tanks").select("id").eq("id", tankId).eq("branch_id", stationId).maybeSingle();
  if (!tank) done(stationId, "Сав олдсонгүй");
  const row = { name, tank_id: tankId, is_active: id ? f.get("is_active") === "on" : true };
  const { error } = id
    ? await db.from("station_nozzles").update(row).eq("id", id).eq("branch_id", stationId)
    : await db.from("station_nozzles").insert({ ...row, organization_id: me.organization_id, branch_id: stationId });
  done(stationId, error ? `Алдаа: ${error.message}` : `«${name}» хадгалагдлаа`);
}

export async function removeNozzle(f: FormData) {
  const me = await requireAdmin();
  const db = createAdminClient();
  const stationId = s(f, "station_id");
  const id = s(f, "id");
  const { data: n } = await db.from("station_nozzles").select("id, name").eq("id", id).eq("branch_id", stationId).eq("organization_id", me.organization_id).maybeSingle();
  if (!n) done(stationId, "Хошуу олдсонгүй");
  const { error } = await db.from("station_nozzles").delete().eq("id", id);
  if (!error) done(stationId, `«${n.name}» устгагдлаа`);
  await db.from("station_nozzles").update({ is_active: false }).eq("id", id);
  done(stationId, `«${n.name}» түүхтэй тул идэвхгүй болголоо`);
}

// ---------------- Савны таблиц ----------------
export async function saveCalibration(_: StationActionState, f: FormData): Promise<StationActionState> {
  const me = await requireAdmin();
  const db = createAdminClient();
  const tankId = s(f, "tank_id");
  const { data: tank } = await db.from("station_tanks").select("id, branch_id").eq("id", tankId).eq("organization_id", me.organization_id).maybeSingle();
  if (!tank) return { ok: false, message: "Сав олдсонгүй" };
  const { points, errors } = parseCalibration(String(f.get("table") ?? ""));
  if (errors.length) return { ok: false, message: errors.slice(0, 5).join("; ") };
  if (points.length < 2) return { ok: false, message: "Хамгийн багадаа 2 мөр (өндөр, литр) оруулна уу" };
  const { error: delErr } = await db.from("tank_calibration").delete().eq("tank_id", tankId);
  if (delErr) return { ok: false, message: `Алдаа: ${delErr.message}` };
  for (let i = 0; i < points.length; i += 500) {
    const { error } = await db
      .from("tank_calibration")
      .insert(points.slice(i, i + 500).map((p) => ({ tank_id: tankId, organization_id: me.organization_id, height_cm: p.h, liters: p.l })));
    if (error) return { ok: false, message: `Алдаа: ${error.message}` };
  }
  revalidatePath(PAGE, "layout");
  return { ok: true, message: `${points.length} мөр хадгалагдлаа (${points[0].h}–${points[points.length - 1].h} см, дээд тал ${points[points.length - 1].l} л)` };
}

// ---------------- Төлбөрийн суваг (Qpay, карт, талон, гэрээт, дотоод, тос…) ----------------
export async function savePayType(f: FormData) {
  const me = await requireAdmin();
  const db = createAdminClient();
  const back = s(f, "station_id");
  const name = s(f, "name").slice(0, 100);
  if (!name) done(back, "⚠️ Сувгийн нэр хоосон байна");
  const branchId = s(f, "branch_id") || null; // null = бүх ШТС
  if (branchId && !(await ownStation(me.organization_id, branchId))) done(back, "⚠️ Станц олдсонгүй");
  const kind = ["amount", "count", "liters"].includes(s(f, "kind")) ? s(f, "kind") : "amount";
  const calc = ["minus", "plus", "none"].includes(s(f, "calc")) ? s(f, "calc") : "minus";
  const face = num(f, "face_value") ?? 0;
  if (kind === "count" && !(face > 0)) done(back, "⚠️ «Тоо» төрөлд нэг ширхэгийн үнэ (ж: 50000) бичнэ үү");
  const perProduct = f.get("per_product") === "on";
  if (kind !== "amount" && !perProduct) done(back, "⚠️ Ширхэг, литр төрөл бүтээгдэхүүнээр задрах ёстой (үнээр бодно)");
  const source = ["contract", "internal"].includes(s(f, "source")) ? s(f, "source") : null;
  if (source && kind === "count") done(back, "⚠️ «Бүртгэлээс» суваг «Дүн» эсвэл «Литр» төрөлтэй байна");
  const id = s(f, "id");
  const row = {
    name,
    branch_id: branchId,
    kind,
    face_value: kind === "count" ? face : 0,
    calc,
    per_product: perProduct,
    sort: Math.trunc(num(f, "sort") ?? 0),
    is_active: id ? f.get("is_active") === "on" : true,
  };
  const write = (r: Record<string, unknown>) =>
    id
      ? db.from("station_pay_types").update(r).eq("id", id).eq("organization_id", me.organization_id)
      : db.from("station_pay_types").insert({ ...r, organization_id: me.organization_id });
  let { error } = await write({ ...row, source });
  // 0024 migration ажиллаагүй (source багана байхгүй) бол «Бүртгэлээс»-гүйгээр хадгална
  if (error && /source|schema cache/i.test(error.message)) {
    ({ error } = await write(row));
    if (!error && source) done(back, `⚠️ «${name}» хадгалагдлаа, гэхдээ «Бүртгэлээс»-ийг хадгалахын тулд 0024_fuel_moves.sql migration ажиллуулна уу`);
  }
  done(back, error ? `⚠️ Алдаа: ${error.message}` : `«${name}» хадгалагдлаа`);
}

// ---------------- ШТС гэрээт харилцагч (талоны харилцагчаас тусдаа) ----------------
export async function saveContractCustomer(f: FormData) {
  const me = await requireAdmin();
  const db = createAdminClient();
  const back = s(f, "station_id");
  const name = s(f, "name").slice(0, 200);
  if (!name) done(back, "⚠️ Харилцагчийн нэр хоосон байна");
  const branchId = s(f, "branch_id") || null; // null = бүх ШТС
  if (branchId && !(await ownStation(me.organization_id, branchId))) done(back, "⚠️ Станц олдсонгүй");
  const id = s(f, "id");
  const row = {
    name,
    branch_id: branchId,
    register: s(f, "register").slice(0, 30) || null,
    phone: s(f, "phone").slice(0, 50) || null,
    note: s(f, "note").slice(0, 300) || null,
    is_active: id ? f.get("is_active") === "on" : true,
  };
  const { error } = id
    ? await db.from("station_contract_customers").update(row).eq("id", id).eq("organization_id", me.organization_id)
    : await db.from("station_contract_customers").insert({ ...row, organization_id: me.organization_id });
  if (error && /relation|schema cache|does not exist/i.test(error.message)) done(back, "⚠️ Supabase дээр 0025_station_contract_customers.sql migration-ийг ажиллуулна уу");
  done(back, error ? `⚠️ Алдаа: ${error.message}` : `«${name}» хадгалагдлаа`);
}
