-- ШТС тохиргоо (Удирдлага → Тохиргоо → ШТС тохиргоо):
--   * Шатахууны үнийн түүх (үнэ өөрчлөх акт)
--   * Савны таблиц (өндөр см → литр), сав бүрт тусдаа
--   * Сав, хошууны дараалал
-- Supabase SQL Editor дээр ажиллуулна. Дахин ажиллуулахад аюулгүй.

-- ---------- Үнийн түүх ----------
create table if not exists fuel_price_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  fuel_type_id uuid not null references fuel_types(id) on delete cascade,
  old_price numeric(12,2),
  new_price numeric(12,2) not null check (new_price >= 0),
  effective_at timestamptz not null default now(),   -- үнэ хүчинтэй болсон цаг
  changed_by uuid references employees(id) on delete set null,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists fuel_price_history_fuel on fuel_price_history (fuel_type_id, effective_at desc);
-- null = бүх ШТС (үндсэн үнэ), утгатай = зөвхөн тэр ШТС
alter table fuel_price_history add column if not exists branch_id uuid references units(id) on delete cascade;

-- ---------- ШТС тус бүрийн үнэ (байхгүй бол fuel_types.price = үндсэн үнэ) ----------
create table if not exists station_fuel_prices (
  branch_id uuid not null references units(id) on delete cascade,
  fuel_type_id uuid not null references fuel_types(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  price numeric(12,2) not null check (price >= 0),
  updated_at timestamptz not null default now(),
  primary key (branch_id, fuel_type_id)
);

-- Одоо байгаа үнийг түүхийн эхний мөр болгоно
insert into fuel_price_history (organization_id, fuel_type_id, old_price, new_price, effective_at, note)
select f.organization_id, f.id, null, f.price, f.created_at, 'Эхний үнэ'
from fuel_types f
where not exists (select 1 from fuel_price_history h where h.fuel_type_id = f.id);

-- ---------- Савны таблиц ----------
create table if not exists tank_calibration (
  tank_id uuid not null references station_tanks(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  height_cm numeric(8,2) not null check (height_cm >= 0),
  liters numeric(12,2) not null check (liters >= 0),
  primary key (tank_id, height_cm)
);

-- ---------- Дараалал ----------
alter table station_tanks   add column if not exists sort int not null default 0;
alter table station_nozzles add column if not exists sort int not null default 0;

-- ---------- RLS (уншихад; бичих нь серверийн service role-оор) ----------
alter table fuel_price_history enable row level security;
alter table tank_calibration   enable row level security;
alter table station_fuel_prices enable row level security;

drop policy if exists station_fuel_prices_read on station_fuel_prices;
create policy station_fuel_prices_read on station_fuel_prices for select using (organization_id = my_org());

drop policy if exists fuel_price_history_read on fuel_price_history;
create policy fuel_price_history_read on fuel_price_history for select using (organization_id = my_org());
drop policy if exists tank_calibration_read on tank_calibration;
create policy tank_calibration_read on tank_calibration for select using (organization_id = my_org());
