-- ШТС өдрийн тайлан (Excel-ийн «N-р сав» хуудас бүрийн өдрийн мөртэй адил):
--   * сав бүрт: эхний үлдэгдэл, орлого, тоолуурын гүйлт, залин, эцсийн хэмжилт, байвал зохих, илүү/дутуу
--   * хошуу бүрийн тоолуурын заалт
--   * төлбөрийн задаргаа бүтээгдэхүүн тус бүрээр (₮ / ширхэг / литр)
-- Supabase SQL Editor дээр ажиллуулна. Дахин ажиллуулахад аюулгүй.

-- ---------- Төлбөрийн суваг: «литр» төрөл (гэрээт, дотоод), бүтээгдэхүүнээр задлах эсэх ----------
alter table station_pay_types drop constraint if exists station_pay_types_kind_check;
alter table station_pay_types add constraint station_pay_types_kind_check check (kind in ('amount','count','liters'));
alter table station_pay_types add column if not exists per_product boolean not null default true;

-- ---------- Савны мөрийн дэлгэрэнгүй ----------
alter table measure_lines add column if not exists opening_l   numeric(14,3);
alter table measure_lines add column if not exists opening_kg  numeric(14,3);
alter table measure_lines add column if not exists receipt_l   numeric(14,3);
alter table measure_lines add column if not exists receipt_kg  numeric(14,3);
alter table measure_lines add column if not exists receipt_doc text;            -- падааны дугаар
alter table measure_lines add column if not exists run_l       numeric(14,3);   -- тоолуурын нийт гүйлт
alter table measure_lines add column if not exists test_l      numeric(14,3);   -- залин (буцааж хийсэн)
alter table measure_lines add column if not exists sold_kg     numeric(14,3);
alter table measure_lines add column if not exists avg_sg      numeric(10,4);   -- дундаж хувийн жин
alter table measure_lines add column if not exists expected_l  numeric(14,3);   -- байвал зохих
alter table measure_lines add column if not exists expected_kg numeric(14,3);
alter table measure_lines add column if not exists diff_l      numeric(14,3);   -- + илүү / − дутуу
alter table measure_lines add column if not exists diff_kg     numeric(14,3);
alter table measure_lines add column if not exists height_cm   numeric(8,2);
alter table measure_lines add column if not exists fuel_type_id uuid references fuel_types(id) on delete set null;

-- ---------- Тоолуурын заалт ----------
create table if not exists measure_readings (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references measure_reports(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  branch_id uuid not null references units(id) on delete restrict,
  nozzle_id uuid references station_nozzles(id) on delete set null,
  tank_id uuid references station_tanks(id) on delete set null,
  nozzle_name text not null,
  start_reading numeric(14,3) not null,
  end_reading numeric(14,3) not null,
  run_l numeric(14,3) not null
);
create index if not exists measure_readings_report on measure_readings (report_id);
create index if not exists measure_readings_nozzle on measure_readings (nozzle_id);

-- ---------- Төлбөрийн задаргаа ----------
create table if not exists measure_pays (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references measure_reports(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  branch_id uuid not null references units(id) on delete restrict,
  pay_type_id uuid references station_pay_types(id) on delete set null,
  pay_name text not null,
  kind text not null,
  calc text not null,
  fuel_type_id uuid references fuel_types(id) on delete set null,   -- null = бүтээгдэхүүнгүй (ж: тос)
  product text,
  qty numeric(14,3) not null,      -- оруулсан утга: ₮ / ширхэг / литр
  amount numeric(14,2) not null,   -- ₮
  liters numeric(14,3)             -- ₮ ÷ үнэ эсвэл шууд литр
);
create index if not exists measure_pays_report on measure_pays (report_id);

-- ---------- RLS (уншихад; бичих нь сервер service role-оор) ----------
alter table measure_readings enable row level security;
alter table measure_pays     enable row level security;
drop policy if exists measure_readings_read on measure_readings;
create policy measure_readings_read on measure_readings for select
  using (organization_id = my_org() and (is_staff_admin() or branch_id = (my_employee()).unit_id));
drop policy if exists measure_pays_read on measure_pays;
create policy measure_pays_read on measure_pays for select
  using (organization_id = my_org() and (is_staff_admin() or branch_id = (my_employee()).unit_id));
