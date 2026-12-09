# Цаг бүртгэлийн систем (1-р үе шат)

Ажилтны ирцийг утсаар (PWA) бүртгэж, удирдлага вебээс тохируулж тайлан гаргана. Цаашид ERP болж өргөжнө.

- **Ажилтан** (`/app`): Ирлээ/Явлаа (GPS радиус эсвэл салбарын Wi-Fi IP), томилолтын үед сельфи + байршил, ирцийн түүх, чөлөө/илүү цагийн хүсэлт, нууц үг солих.
- **Удирдлага** (`/admin`): өнөөдрийн ирц, ирцийн бүртгэл ба томилолт батлах, хүсэлт батлах, тайлан + Excel, ажилтан, салбар, хуваарь (тогтмол ба 24/48 ээлж), баярын өдрүүд.
- **Талон** (`/station/[id]/talons`, `/admin/talons`, `/admin/customers`): шатахууны талон (AA=20 000₮, AB=50 000₮, AC=10 000₮ + 7 оронтой тоо). Удирдлага харилцагчид зарна, ШТС-ийн ажилтан сериалаар (олноор нь эхний–сүүлийн дугаараар) оруулна. Зараагүй/давхар оруулалтыг хориглоно, нөхөж оруулах хоногийг админ тохируулна, нээлттэй ээлжийн «Талон» орлогод автоматаар бөглөгдөнө.
- Цаг, байршлын шалгалт, хоцролт, илүү цагийг **сервер** тооцно. Утасны цагийг өөрчилж залилах боломжгүй.

Технологи: Next.js 16 + Tailwind, Supabase (PostgreSQL, Auth, Storage), Cloudflare Workers (OpenNext).

## Суулгах

1. Supabase төсөл дээр **SQL Editor** нээж `supabase/migrations/` доторх файлуудыг дугаарын дарааллаар (0001 → 0007) бүхэлд нь ажиллуулна.
2. `.env.example`-ийг `.env.local` нэрээр хуулж, Supabase **Project Settings → API**-аас утгуудыг бөглөнө. `SUPABASE_SERVICE_ROLE_KEY` нууц тул хэнд ч бүү өг.
3. ```bash
   npm install
   npm run setup     # байгууллага, анхны админ, үндсэн хуваарь үүсгэнэ
   npm run dev       # http://localhost:3000
   ```
4. Админаар нэвтэрч: Салбар → Хуваарь → Ажилтан гэсэн дарааллаар тохируулна.

## Утсандаа суулгах
- **iPhone:** Safari → Share → Add to Home Screen
- **Android:** Chrome → ⋮ → Install app

Байршил ажиллахын тулд сайт **HTTPS** дээр байх шаардлагатай (байршуулсны дараа автоматаар).

## Шалгах
```bash
npm test          # хуваарь, хоцролт, илүү цаг, цагийн бүсийн тест
npx tsc --noEmit && npx eslint src
```

## Анхаарах
- Нэвтрэх нэр нь утасны дугаар. SMS зардлаас зайлсхийх үүднээс дотооддоо `<утас>@staff.example.com` хэлбэрийн имэйлээр Supabase Auth-д хадгална.
- Веб апп GPS хуурамч байршлын аппыг бүрэн илрүүлж чадахгүй. Нарийвчлал муу (150м+) байршлыг хүлээн авахгүй, зайг хадгалж, газрын зургийн холбоосоор шалгах боломжтой.
- Supabase үнэгүй багц 7 хоног ашиглаагүй бол түр зогсдог.

## Cloudflare дээр байршуулах
Cloudflare dashboard → **Workers & Pages → Create → Import a repository** → энэ repo.
- Build command: `npx opennextjs-cloudflare build`
- Deploy command: `npx opennextjs-cloudflare deploy`
- **Settings → Variables and Secrets** (Build болон Runtime хоёуланд): `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (Secret).

Локалаар Workers орчинд турших: `.dev.vars` файлд дээрх 3 утгыг бичээд `npm run preview`.

## ААНБ — савны хэмжилт, ээлжийн тайлан

Google Sheets / Apps Script «shts-tailan» v6-ийг ШТС апп руу шилжүүлсэн.

| Sheet / Apps Script | ERP |
|---|---|
| Вэб маягт (Index.html, `?k=` холбоос) | ШТС апп → станц → **Хэмжилт · ээлжийн тайлан** (`/station/<id>/measure`), эрх `station.measure` |
| «Станц»: station_code, Агуулах | **Удирдлага → Тохиргоо → ААНБ илгээлт** |
| «Сав»: дугаар, бүтээгдэхүүн, үнэ | Савны дугаар (`tank_no`, зөвхөн цифр) мөн тэнд; үнэ нь шатахууны төрлөөс |
| «Станц»: түгээгчид | Тухайн ШТС салбарт оноосон ажилтнууд |
| «Төлбөр», «Нэмэлт талбар», «Тохиргоо», «Лог» | **Удирдлага → Тохиргоо → ААНБ илгээлт** (`/admin/settings/aanb`, зөвхөн админ) |
| client_secret (Script Properties) | `AANB_CLIENT_SECRET` орчны хувьсагч |
| Өдөр бүрийн trigger (`dailySend`) | `GET /api/aanb/cron` + `Authorization: Bearer <AANB_CRON_SECRET>` |

Суулгах:
1. Supabase SQL Editor дээр `0011_station_measure.sql`, `0012_measure_report_date.sql`, `0013_station_config.sql`, `0014_daily_report.sql`, `0015_shift_tank_measure.sql`, `0016_shift_pays.sql`, `0017_shift_close_draft.sql`, `0018_receipt_density_shift_staff.sql`, `0019_first_measure_opening.sql`-ийг дарааллаар нь ажиллуулна.
   ШТС-ийн бүтээгдэхүүн, үнэ (ШТС тус бүрээр, түүхтэй), сав, хошуу, савны таблиц (өндөр см → литр): **Удирдлага → Тохиргоо → ШТС тохиргоо**.
2. `AANB_CLIENT_SECRET`, `AANB_CRON_SECRET`-ийг `.env.local` болон Cloudflare secret-д нэмнэ.
3. Удирдлага → Тохиргоо → ААНБ илгээлт хуудсанд AUTH_URL, CLIENT_ID, компанийн код, төлбөрийн мөрүүдийг оруулна → «Холболт шалгах».
4. Мөн тэнд станц бүрийн station_code, савны дугаарыг оруулна. Тайлангийн огноо: өчигдрийн өглөө → өнөөдрийн өглөөний ээлж = өчигдөр.
5. Өдөр бүр илгээх: Supabase `pg_cron` + `pg_net` (эсвэл cron-job.org)-оор `/api/aanb/cron`-ийг дуудна. Жишээ (09:00 УБ = 01:00 UTC):
   ```sql
   select cron.schedule('aanb-daily', '0 1 * * *', $$
     select net.http_get('https://<домэйн>/api/aanb/cron',
       headers := jsonb_build_object('Authorization', 'Bearer <AANB_CRON_SECRET>'));
   $$);
   ```
