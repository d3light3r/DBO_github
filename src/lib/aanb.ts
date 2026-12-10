import "server-only";
import { createAdminClient } from "./supabase/admin";
import { isAutoDue, ubNow, type AutoCfg } from "./aanb-schedule";
import { density, fmt2, MAX_AGE_MS, tankNo, toReading, type AanbReading, type Extras } from "./measure-calc";

/** ААНБ API (api.petroleum.mrpam.gov.mn) руу савны хэмжилт илгээх. Apps Script-ийн dailySend / run_-ийг хөрвүүлсэн. */

export type AanbSettings = {
  organization_id: string;
  auth_url: string;
  api_host: string;
  client_id: string;
  company_code: string;
  teams_webhook_url: string;
  show_level: boolean;
  show_sg: boolean;
  show_temp: boolean;
  /** 0021: өдөр бүр автоматаар илгээх */
  auto_send?: boolean;
  auto_time?: string;
  last_auto_date?: string | null;
};

const BATCH = 500;

const env = (k: string) => (process.env[k] ?? "").trim();

/** ААНБ API (гарын авлага v1.0). Өөрчлөгдвөл .env.local-д AANB_API_HOST */
export const AANB_API_HOST = "https://api.petroleum.mrpam.gov.mn";
export const apiHost = () => (env("AANB_API_HOST") || AANB_API_HOST).replace(/\/+$/, "");

/**
 * ААНБ-ээс и-мэйлээр ирсэн утгууд .env.local-д байвал түүнийг ашиглана (өгөгдлийн сангийнхаас давуу):
 *   AANB_AUTH_HOST, AANB_REALM → https://<host>/realms/<realm>/protocol/openid-connect/token
 *   AANB_CLIENT_ID (secret_id), AANB_CLIENT_SECRET (secret_key)
 */
export function envAuth() {
  // Бүтэн URL бичсэн ч (https://host/realms/...) зөвхөн хостын нэрийг авна
  const host = env("AANB_AUTH_HOST").replace(/^https?:\/\//, "").split("/")[0];
  const realm = env("AANB_REALM");
  const clientId = env("AANB_CLIENT_ID");
  return {
    authUrl: host && realm ? `https://${host}/realms/${encodeURIComponent(realm)}/protocol/openid-connect/token` : "",
    clientId,
    // ААН-ийн код: AANB_COMPANY_CODE, эсвэл client_id-аас («org-C-0093» → «C-0093»)
    companyCode: env("AANB_COMPANY_CODE") || companyFromClientId(clientId),
  };
}

export function companyFromClientId(clientId: string): string {
  return clientId.match(/^org-(.+)$/i)?.[1]?.slice(0, 30) ?? "";
}

export async function loadAanbSettings(orgId: string): Promise<AanbSettings | null> {
  const { data } = await createAdminClient().from("aanb_settings").select("*").eq("organization_id", orgId).maybeSingle();
  const s = (data as AanbSettings | null) ?? null;
  const e = envAuth();
  if (!s && !e.authUrl && !e.clientId && !e.companyCode) return null;
  const base: AanbSettings = s ?? {
    organization_id: orgId, auth_url: "", api_host: AANB_API_HOST, client_id: "", company_code: "",
    teams_webhook_url: "", show_level: false, show_sg: false, show_temp: false,
  };
  return {
    ...base,
    auth_url: e.authUrl || base.auth_url,
    client_id: e.clientId || base.client_id,
    company_code: e.companyCode || base.company_code || companyFromClientId(base.client_id),
  };
}

export const extrasOf = (s: AanbSettings | null): Extras => ({ level: !!s?.show_level, sg: !!s?.show_sg, temp: !!s?.show_temp });

/** client_secret кодонд/өгөгдлийн санд хадгалагдахгүй: Cloudflare secret эсвэл .env.local-д AANB_CLIENT_SECRET */
const clientSecret = () => process.env["AANB_CLIENT_SECRET"] ?? "";

export async function fetchToken(s: AanbSettings): Promise<string> {
  const secret = clientSecret();
  if (!secret) throw new Error("AANB_CLIENT_SECRET орчны хувьсагч тохируулаагүй байна.");
  if (!/^https:\/\//.test(s.auth_url)) throw new Error("Token авах хаяг (AUTH_URL) тохируулаагүй байна.");
  const r = await fetch(s.auth_url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: s.client_id, client_secret: secret }),
  });
  const text = await r.text();
  if (r.status !== 200) throw new Error(`Token авч чадсангүй: HTTP ${r.status} ${text.slice(0, 300)}`);
  const tok = (JSON.parse(text) as { access_token?: string }).access_token;
  if (!tok) throw new Error("Token хариунд access_token алга.");
  return tok;
}

type LineRow = {
  id: string;
  report_id: string;
  branch_id: string;
  tank_no: string;
  product: string;
  measured_at: string;
  sold_l: number;
  volume_l: number;
  mass_kg: number;
  density: number | null;
  level_mm: number | null;
  temp_c: number | null;
};

/** ААНБ-ийн нэг багцын хариу: HTTP код (сүлжээний алдаа бол null) ба хариуны бие (текст) */
export type AanbResponse = { batch: number; rows: number; status: number | null; body: string };

/** Илгээлтийн түүхэнд хадгалах нэг мөр */
export type SentRow = { station: string; tank_no: string; product: string; measured_at: string; volume_l: number; mass_kg: number; density: number | null; status: string };

export type SendResult = { total: number; accepted: number; rejected: number; note: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ubStamp = (d: Date) => new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 16).replace("T", " ");

/** Илгээх дараалалд буй мөр: ААНБ руу явах яг тэр reading, эсвэл илгээх боломжгүй шалтгаан */
export type PendingItem = {
  id: string;
  /** Эх сурвалж: ээлж хаахад бичсэн (tank_measurements) эсвэл «Өдрийн тайлан» (measure_lines) */
  source: "shift" | "daily";
  station: string;
  tank_no: string;
  product: string;
  measured_at: string;
  reading?: AanbReading;
  error?: string;
};

/** Илгээгээгүй мөрүүдийг уншиж, API-ийн хэлбэрт оруулна (илгээхгүй) */
async function collectPending(orgId: string, s: AanbSettings, now: Date) {
  const db = createAdminClient();
  // ААНБ 7 хоногоос хуучныг хүлээж авахгүй тул ээлжийн хэмжилтээс зөвхөн сүүлийн 7 хоногийнхыг авна
  const since = new Date(now.getTime() - MAX_AGE_MS).toISOString();

  const [{ data: lineRows }, { data: units }, tmRes] = await Promise.all([
    db.from("measure_lines").select("id, report_id, branch_id, tank_no, product, measured_at, sold_l, volume_l, mass_kg, density, level_mm, temp_c")
      .eq("organization_id", orgId).is("aanb_status", null).order("measured_at").limit(5000),
    db.from("units").select("id, name, aanb_code").eq("organization_id", orgId).eq("is_station", true),
    db.from("tank_measurements").select("id, branch_id, liters, mass_kg, sg, height_cm, temp_c, measured_at, tank:station_tanks(name, tank_no, fuel:fuel_types(name))")
      .eq("organization_id", orgId).is("aanb_status", null).gte("measured_at", since).order("measured_at").limit(5000),
  ]);
  type TmRow = {
    id: string; branch_id: string; liters: number; mass_kg: number | null; sg: number | null; height_cm: number | null; temp_c: number | null; measured_at: string;
    tank: { name: string; tank_no: string | null; fuel: { name: string } | null } | null;
  };
  const shiftRows: (LineRow & { source: "shift" })[] = ((tmRes.data ?? []) as unknown as TmRow[]).map((m) => {
    const vol = Number(m.liters);
    const sg = m.sg == null ? null : Number(m.sg);
    const kg = m.mass_kg != null ? Number(m.mass_kg) : sg != null && sg > 0 ? Math.round(vol * (sg < 2 ? sg : sg / 1000) * 1000) / 1000 : NaN;
    return {
      source: "shift",
      id: m.id,
      report_id: "",
      branch_id: m.branch_id,
      tank_no: tankNo(m.tank?.name ?? "", m.tank?.tank_no),
      product: m.tank?.fuel?.name ?? "",
      measured_at: m.measured_at,
      sold_l: 0,
      volume_l: vol,
      mass_kg: kg,
      density: Number.isFinite(kg) ? density(vol, kg, sg) : null,
      level_mm: m.height_cm == null ? null : Math.round(Number(m.height_cm) * 100) / 10,
      temp_c: m.temp_c == null ? null : Number(m.temp_c),
    };
  });
  const rows = [...((lineRows ?? []) as LineRow[]).map((l) => ({ ...l, source: "daily" as const })), ...shiftRows]
    .sort((a, b) => a.measured_at.localeCompare(b.measured_at));
  const unitMap = new Map((units ?? []).map((u) => [u.id as string, { name: u.name as string, code: (u.aanb_code as string | null)?.trim() || null }]));

  const status = new Map<string, string>(); // «эх:id» → шинэ төлөв
  const readings: AanbReading[] = [];
  const meta: (LineRow & { source: "shift" | "daily"; station: string; failed?: boolean })[] = [];
  const items: PendingItem[] = [];
  for (const raw of rows) {
    const u = unitMap.get(raw.branch_id);
    const l = { ...raw, sold_l: Number(raw.sold_l), volume_l: Number(raw.volume_l), mass_kg: Number(raw.mass_kg) };
    const r = toReading(
      {
        measured_at: l.measured_at,
        station_code: u?.code ?? null,
        tank_no: l.tank_no,
        volume_l: l.volume_l,
        mass_kg: l.mass_kg,
        density: l.density == null ? null : Number(l.density),
        level_mm: l.level_mm == null ? null : Number(l.level_mm),
        temp_c: l.temp_c == null ? null : Number(l.temp_c),
      },
      s.company_code,
      now,
    );
    const item = { id: l.id, source: l.source, station: u?.name ?? "", tank_no: l.tank_no, product: l.product, measured_at: l.measured_at };
    if ("error" in r) {
      status.set(`${l.source}:${l.id}`, r.error);
      items.push({ ...item, error: r.error });
      continue;
    }
    readings.push(r);
    meta.push({ ...l, station: u?.name ?? "" });
    items.push({ ...item, reading: r });
  }
  return { status, readings, meta, items, tmError: tmRes.error?.message ?? null };
}

/** «Одоо илгээх» дарвал юу явахыг урьдчилан харах (ААНБ руу юу ч илгээхгүй) */
export async function previewPending(orgId: string): Promise<{ items: PendingItem[]; error?: string }> {
  const s = await loadAanbSettings(orgId);
  if (!s) return { items: [], error: "ААНБ тохиргоо хийгээгүй байна." };
  if (!s.company_code) return { items: [], error: "Компанийн код (COMPANY_CODE) тохируулаагүй байна." };
  const c = await collectPending(orgId, s, new Date());
  return {
    items: c.items,
    ...(c.tmError ? { error: /aanb_status/.test(c.tmError) ? "Ээлж хаасан хэмжилтийг илгээхэд supabase/migrations/0022_tank_measure_aanb.sql-ийг ажиллуулна уу." : c.tmError } : {}),
  };
}

/** Илгээгээгүй бүх мөрийг ААНБ руу илгээж, төлөвийг бичнэ. Лог, Teams мэдэгдэл. */
export async function sendPending(orgId: string, opts: { auto?: boolean } = {}): Promise<SendResult> {
  const db = createAdminClient();
  const s = await loadAanbSettings(orgId);
  if (!s) throw new Error("ААНБ тохиргоо хийгээгүй байна.");
  if (!s.company_code) throw new Error("Компанийн код (COMPANY_CODE) тохируулаагүй байна.");
  const host = apiHost();
  const now = new Date();
  const { status, readings, meta } = await collectPending(orgId, s, now);

  let accepted = 0;
  let rejected = 0;
  let note = "";
  let tok: string | null = null;
  // ААНБ-ээс ирсэн хариу (багц бүрээр) — «Илгээсэн түүх»-д яг байгаагаар нь харуулна
  const responses: AanbResponse[] = [];
  const stamp = ubStamp(now);
  for (let b = 0; b < readings.length; b += BATCH) {
    const batch = readings.slice(b, b + BATCH);
    const bm = meta.slice(b, b + BATCH);
    let res: Response | null = null;
    try {
      for (let attempt = 0; ; ) {
        if (!tok) tok = await fetchToken(s);
        res = await fetch(`${host}/v1/ingestion/device/readings`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${tok}` },
          body: JSON.stringify({ readings: batch }),
        });
        if (res.status === 401 && attempt < 1) { tok = null; attempt++; continue; }
        if ((res.status === 429 || res.status === 503) && attempt < 3) {
          const wait = parseInt(res.headers.get("retry-after") ?? "", 10) || 10;
          await sleep(Math.min(wait, 20) * 1000);
          attempt++;
          continue;
        }
        break;
      }
    } catch (e) {
      // Төлөв хоосон үлдэнэ → дараагийн удаа дахин илгээнэ
      meta.slice(b).forEach((m) => { m.failed = true; });
      note += `${(e as Error).message} `;
      responses.push({ batch: b / BATCH + 1, rows: batch.length, status: null, body: `Сүлжээний алдаа: ${(e as Error).message}` });
      break;
    }
    const code = res!.status;
    const text = await res!.text();
    responses.push({ batch: b / BATCH + 1, rows: batch.length, status: code, body: text.slice(0, 50_000) });
    if (code >= 200 && code < 300) {
      const body = JSON.parse(text || "{}") as { rejected?: { index: number; reason_code?: string; field?: string; message?: string }[] };
      const rej = new Map((body.rejected ?? []).map((x) => [x.index, x]));
      bm.forEach((m, k) => {
        const x = rej.get(k);
        if (x) {
          status.set(`${m.source}:${m.id}`, ["ТАТГАЛЗСАН:", x.reason_code, x.field, x.message].filter(Boolean).join(" "));
          m.failed = true;
          rejected++;
        } else {
          status.set(`${m.source}:${m.id}`, `ИЛГЭЭСЭН ${stamp}`);
          accepted++;
        }
      });
    } else {
      bm.forEach((m) => { m.failed = true; });
      note += `HTTP ${code}: ${text.slice(0, 200)} `;
    }
  }

  // Төлөв бичих (ижил төлөвтэйг бөөнөөр)
  // Ээлжийн хэмжилт → tank_measurements, «Өдрийн тайлан» → measure_lines
  const groups = new Map<string, string[]>(); // «хүснэгт|төлөв» → id-ууд
  for (const [key, st] of status) {
    const [src, id] = key.split(":");
    const g = `${src === "shift" ? "tank_measurements" : "measure_lines"}|${st}`;
    groups.set(g, [...(groups.get(g) ?? []), id]);
  }
  const sentAt = now.toISOString();
  for (const [g, ids] of groups) {
    const [table, st] = [g.slice(0, g.indexOf("|")), g.slice(g.indexOf("|") + 1)];
    for (let i = 0; i < ids.length; i += 200) {
      await db.from(table).update({ aanb_status: st, aanb_sent_at: st.startsWith("ИЛГЭЭСЭН") ? sentAt : null }).in("id", ids.slice(i, i + 200));
    }
  }
  note = note.trim();
  const logRow = {
    organization_id: orgId,
    total: readings.length,
    accepted,
    rejected,
    note: note || (readings.length ? "OK" : "Илгээх шинэ мөр алга"),
    ...(opts.auto ? { auto: true } : {}),
  };
  // Энэ удаад илгээсэн мөрүүд (хүн уншихаар) — «Илгээсэн түүх»-д
  const sentRows: SentRow[] = meta.map((m, i) => ({
    station: m.station,
    tank_no: m.tank_no,
    product: m.product,
    measured_at: m.measured_at,
    volume_l: readings[i]?.fuel_volume_l ?? m.volume_l,
    mass_kg: readings[i]?.mass_kg ?? m.mass_kg,
    density: readings[i]?.density_kg_m3 ?? null,
    status: status.get(`${m.source}:${m.id}`) ?? "ИЛГЭЭГДЭЭГҮЙ (дараа дахин илгээнэ)",
  }));
  const { error: logErr } = await db.from("aanb_send_log").insert({ ...logRow, response: responses, readings: sentRows });
  if (logErr) await db.from("aanb_send_log").insert(logRow); // 0023-аас өмнөх бааз (response багана алга)
  await postTeams(s, meta, accepted, rejected, note, now).catch(() => {});
  return { total: readings.length, accepted, rejected, note };
}

/** Teams-ийн Workflows webhook руу тайлан (заавал биш) */
async function postTeams(
  s: AanbSettings,
  meta: (LineRow & { station: string; failed?: boolean })[],
  accepted: number,
  rejected: number,
  note: string,
  now: Date,
) {
  if (!/^https:\/\//.test(s.teams_webhook_url)) return;
  const db = createAdminClient();
  const ids = [...new Set(meta.map((m) => m.report_id).filter(Boolean))];
  const { data: reps } = ids.length
    ? await db.from("measure_reports").select("id, report_date, total_sales, cash_due, deposit, difference, attendant_names, warning").in("id", ids)
    : { data: [] };
  const repMap = new Map((reps ?? []).map((r) => [r.id as string, r]));

  type Block = Record<string, unknown>;
  const blocks: Block[] = [
    { type: "TextBlock", size: "Medium", weight: "Bolder", wrap: true, text: `⛽ Савны хэмжилт — ${ubStamp(now).slice(0, 10)}` },
  ];
  if (!meta.length) {
    blocks.push({ type: "TextBlock", wrap: true, color: "Warning", text: "⚠️ Шинэ хэмжилт бүртгэгдээгүй байна." });
  } else {
    // «Өдрийн тайлан» тайлангаар, ээлжийн хэмжилт станцаар бүлэглэнэ
    const keyOf = (m: LineRow) => m.report_id || `br:${m.branch_id}`;
    for (const rid of [...new Set(meta.map(keyOf))]) {
      const list = meta.filter((m) => keyOf(m) === rid);
      const rd = repMap.get(rid)?.report_date as string | undefined;
      blocks.push({ type: "TextBlock", weight: "Bolder", wrap: true, spacing: "Medium", text: `${list[0].station}${rd ? ` · ${rd.replace(/-/g, ".")}` : ""}` });
      for (const m of list) {
        blocks.push({
          type: "TextBlock", wrap: true, spacing: "None",
          text: `${m.failed ? "❌" : "✅"} Сав ${m.tank_no} ${m.product}: зарлага ${m.sold_l} л, үлдэгдэл ${m.volume_l} л / ${m.mass_kg} кг`,
        });
      }
      const r = repMap.get(rid);
      if (r && r.cash_due != null) {
        const names = (r.attendant_names as string[] | null) ?? [];
        blocks.push({
          type: "TextBlock", wrap: true, spacing: "Small",
          text:
            `Борлуулалт: ${fmt2(Number(r.total_sales ?? 0))} · Тушаах бэлэн мөнгө: ${fmt2(Number(r.cash_due))}` +
            (r.deposit != null ? `\n\nБанканд тушаасан: ${fmt2(Number(r.deposit))} · Зөрүү: ${fmt2(Number(r.difference ?? 0))}` : "") +
            (names.length ? `\n\nТүгээгч: ${names.join(", ")}` : "") +
            (r.warning ? `\n\n⚠️ ${r.warning}` : ""),
        });
      }
    }
    blocks.push({
      type: "TextBlock", wrap: true, spacing: "Medium",
      text: `API: хүлээн авсан ${accepted}, татгалзсан ${rejected}${note ? `\n\nАлдаа: ${note}` : ""}`,
    });
  }
  await fetch(s.teams_webhook_url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      type: "message",
      attachments: [{
        contentType: "application/vnd.microsoft.card.adaptive",
        content: { $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.4", body: blocks },
      }],
    }),
  });
}

/**
 * Автомат илгээлт: цаг нь болсон, өнөөдөр илгээгээгүй байгууллага бүрт нэг удаа илгээнэ.
 * last_auto_date-ийг эхлээд «эзэлж» бичдэг тул давхар дуудагдсан ч нэг л удаа илгээнэ.
 */
export async function runDueAuto(now = new Date()): Promise<Record<string, unknown>> {
  const db = createAdminClient();
  const { data, error } = await db.from("aanb_settings").select("organization_id, auto_send, auto_time, last_auto_date").eq("auto_send", true);
  if (error) return { error: error.message }; // 0021 migration хийгээгүй
  const out: Record<string, unknown> = {};
  const today = ubNow(now).date;
  for (const c of (data ?? []) as (AutoCfg & { organization_id: string })[]) {
    if (!isAutoDue(c, now)) continue;
    let claim = db.from("aanb_settings").update({ last_auto_date: today }).eq("organization_id", c.organization_id);
    claim = c.last_auto_date ? claim.eq("last_auto_date", c.last_auto_date) : claim.is("last_auto_date", null);
    const { data: got } = await claim.select("organization_id");
    if (!got?.length) continue; // өөр дуудлага аль хэдийн эхэлсэн
    try {
      out[c.organization_id] = await sendPending(c.organization_id, { auto: true });
    } catch (e) {
      const message = (e as Error).message;
      out[c.organization_id] = { error: message };
      await db.from("aanb_send_log").insert({ organization_id: c.organization_id, total: 0, accepted: 0, rejected: 0, note: message, auto: true });
    }
  }
  return out;
}
