-- =====================================================================
-- 11-р шат: ШТС — Савны хэмжилт + ээлжийн тайлан → ААНБ API
--   (Google Sheets / Apps Script «shts-tailan» v6-ийг ERP руу шилжүүлсэн)
-- Supabase SQL Editor дээр бүхэлд нь нэг удаа ажиллуулна.
--
--   Sheet «Станц»         → units.aanb_code, units.is_depot, түгээгч = тухайн салбарын ажилтан
--   Sheet «Сав»           → station_tanks.tank_no (+ үнэ нь fuel_types-аас)
--   Sheet «Төлбөр»        → station_pay_types
--   Sheet «Тохиргоо»,
--   «Нэмэлт талбар»       → aanb_settings (client_secret нь AANB_CLIENT_SECRET орчны хувьсагчид)
--   Sheet «Хэмжилт»       → measure_lines
--   Sheet «Ээлжийн тайлан»→ measure_reports
--   Sheet «Лог»           → aanb_send_log
-- =====================================================================

-- ---------- Станц ----------
alter table units add column if not exists aanb_code text;                              -- station_code (ААНБ-аас)
alter table units add column if not exists is_depot boolean not null default false;     -- Агуулах: зөвхөн хэмжилт, борлуулалтгүй

-- ---------- Сав: ААНБ-д илгээх дугаар (хоосон бол нэрээс тоо авна: «Сав-3» → 3) ----------
alter table station_tanks add column if not exists tank_no text;

-- ---------- Байгууллагын ААНБ тохиргоо ----------
create table if not exists aanb_settings (
  organization_id uuid primary key references organizations(id) on delete cascade,
  auth_url text not null default '',
  api_host text not null default 'https://api.petroleum.mrpam.gov.mn',
  client_id text not null default '',
  company_code text not null default '',
  teams_webhook_url text not null default '',
  show_level boolean not null default false,
  show_sg boolean not null default false,
  show_temp boolean not null default false,
  updated_at timestamptz not null default now()
);

-- ---------- Төлбөрийн төрөл (терминал, Qpay, талон…) ----------
create table if not exists station_pay_types (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  branch_id uuid references units(id) on delete cascade,     -- null = бүх ШТС
  name text not null,
  kind text not null default 'amount' check (kind in ('amount','count')),   -- Дүн / Тоо (ширхэг)
  face_value numeric(14,2) not null default 0,                -- «Тоо» бол нэг ширхэгийн үнэ
  calc text not null default 'minus' check (calc in ('minus','plus','none')), -- бэлэн мөнгөнөөс хасах / нэмэх
  sort int not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists station_pay_types_org on station_pay_types (organization_id, sort);

-- ---------- Ээлжийн тайлан (нэг илгээлт) ----------
create table if not exists measure_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  branch_id uuid not null references units(id) on delete restrict,
  submitted_by uuid not null references employees(id),
  submitted_at timestamptz not null default now(),
  is_depot boolean not null default false,
  total_sales numeric(14,2),
  cash_due numeric(14,2),                 -- тушаах бэлэн мөнгө
  deposit numeric(14,2),                  -- банканд тушаасан
  difference numeric(14,2),               -- тушаах − тушаасан
  pays jsonb not null default '[]',       -- [{ id, name, count, amount, calc }]
  attendant_ids uuid[] not null default '{}',
  attendant_names text[] not null default '{}',
  warning text
);
create index if not exists measure_reports_branch on measure_reports (branch_id, submitted_at desc);
create index if not exists measure_reports_org on measure_reports (organization_id, submitted_at desc);

-- ---------- Сав бүрийн хэмжилт (ААНБ руу эндээс илгээнэ) ----------
create table if not exists measure_lines (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references measure_reports(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  branch_id uuid not null references units(id) on delete restrict,
  tank_id uuid references station_tanks(id),
  tank_no text not null,
  product text not null,
  measured_at timestamptz not null default now(),
  sold_l numeric(14,3) not null,
  volume_l numeric(14,3) not null,
  mass_kg numeric(14,3) not null,
  density numeric(10,1),                  -- кг/м³
  level_mm numeric(10,1),
  sg numeric(10,4),
  temp_c numeric(5,1),
  price numeric(12,2),
  sales numeric(14,2),
  aanb_status text,                       -- null = илгээгээгүй; «ИЛГЭЭСЭН …», «ТАТГАЛЗСАН …», «АЛДАА …»
  aanb_sent_at timestamptz
);
create index if not exists measure_lines_pending on measure_lines (organization_id, measured_at) where aanb_status is null;
create index if not exists measure_lines_report on measure_lines (report_id);

-- ---------- Илгээсэн лог ----------
create table if not exists aanb_send_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  ran_at timestamptz not null default now(),
  total int not null default 0,
  accepted int not null default 0,
  rejected int not null default 0,
  note text
);
create index if not exists aanb_send_log_org on aanb_send_log (organization_id, ran_at desc);

-- ---------- Эрх (бүх бичилтийг сервер service role-оор хийнэ) ----------
alter table aanb_settings     enable row level security;
alter table station_pay_types enable row level security;
alter table measure_reports   enable row level security;
alter table measure_lines     enable row level security;
alter table aanb_send_log     enable row level security;

drop policy if exists aanb_settings_read on aanb_settings;
create policy aanb_settings_read on aanb_settings for select using (organization_id = my_org() and is_staff_admin());
drop policy if exists pay_types_read on station_pay_types;
create policy pay_types_read on station_pay_types for select using (organization_id = my_org());
drop policy if exists measure_reports_read on measure_reports;
create policy measure_reports_read on measure_reports for select
  using (organization_id = my_org() and (is_staff_admin() or branch_id = (my_employee()).unit_id));
drop policy if exists measure_lines_read on measure_lines;
create policy measure_lines_read on measure_lines for select
  using (organization_id = my_org() and (is_staff_admin() or branch_id = (my_employee()).unit_id));
drop policy if exists aanb_log_read on aanb_send_log;
create policy aanb_log_read on aanb_send_log for select using (organization_id = my_org() and is_staff_admin());
