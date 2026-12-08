import "server-only";
import { createAdminClient } from "./supabase/admin";
import { fmt2, toReading, type AanbReading, type Extras } from "./measure-calc";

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

export type SendResult = { total: number; accepted: number; rejected: number; note: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ubStamp = (d: Date) => new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 16).replace("T", " ");

/** Илгээгээгүй бүх мөрийг ААНБ руу илгээж, төлөвийг бичнэ. Лог, Teams мэдэгдэл. */
export async function sendPending(orgId: string): Promise<SendResult> {
  const db = createAdminClient();
  const s = await loadAanbSettings(orgId);
  if (!s) throw new Error("ААНБ тохиргоо хийгээгүй байна.");
  if (!s.company_code) throw new Error("Компанийн код (COMPANY_CODE) тохируулаагүй байна.");
  const host = apiHost();

  const [{ data: rows }, { data: units }] = await Promise.all([
    db.from("measure_lines").select("id, report_id, branch_id, tank_no, product, measured_at, sold_l, volume_l, mass_kg, density, level_mm, temp_c")
      .eq("organization_id", orgId).is("aanb_status", null).order("measured_at").limit(5000),
    db.from("units").select("id, name, aanb_code").eq("organization_id", orgId).eq("is_station", true),
  ]);
  const unitMap = new Map((units ?? []).map((u) => [u.id as string, { name: u.name as string, code: (u.aanb_code as string | null)?.trim() || null }]));
  const now = new Date();

  const status = new Map<string, string>(); // line id → шинэ төлөв
  const readings: AanbReading[] = [];
  const meta: (LineRow & { station: string; failed?: boolean })[] = [];
  for (const raw of (rows ?? []) as LineRow[]) {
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
    if ("error" in r) {
      status.set(l.id, r.error);
      continue;
    }
    readings.push(r);
    meta.push({ ...l, station: u?.name ?? "" });
  }

  let accepted = 0;
  let rejected = 0;
  let note = "";
  let tok: string | null = null;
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
      break;
    }
    const code = res!.status;
    const text = await res!.text();
    if (code >= 200 && code < 300) {
      const body = JSON.parse(text || "{}") as { rejected?: { index: number; reason_code?: string; field?: string; message?: string }[] };
      const rej = new Map((body.rejected ?? []).map((x) => [x.index, x]));
      bm.forEach((m, k) => {
        const x = rej.get(k);
        if (x) {
          status.set(m.id, ["ТАТГАЛЗСАН:", x.reason_code, x.field, x.message].filter(Boolean).join(" "));
          m.failed = true;
          rejected++;
        } else {
          status.set(m.id, `ИЛГЭЭСЭН ${stamp}`);
          accepted++;
        }
      });
    } else {
      bm.forEach((m) => { m.failed = true; });
      note += `HTTP ${code}: ${text.slice(0, 200)} `;
    }
  }

  // Төлөв бичих (ижил төлөвтэйг бөөнөөр)
  const groups = new Map<string, string[]>();
  for (const [id, st] of status) groups.set(st, [...(groups.get(st) ?? []), id]);
  const sentAt = now.toISOString();
  for (const [st, ids] of groups) {
    for (let i = 0; i < ids.length; i += 200) {
      await db.from("measure_lines").update({ aanb_status: st, aanb_sent_at: st.startsWith("ИЛГЭЭСЭН") ? sentAt : null }).in("id", ids.slice(i, i + 200));
    }
  }
  note = note.trim();
  await db.from("aanb_send_log").insert({
    organization_id: orgId,
    total: readings.length,
    accepted,
    rejected,
    note: note || (readings.length ? "OK" : "Илгээх шинэ мөр алга"),
  });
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
  const ids = [...new Set(meta.map((m) => m.report_id))];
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
    for (const rid of ids) {
      const list = meta.filter((m) => m.report_id === rid);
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
