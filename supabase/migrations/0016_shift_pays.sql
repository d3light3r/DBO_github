-- Ээлж хаах: төлбөрийн задаргаа ШТС тохиргооны төлбөрийн сувгаар (өдрийн тайлангийн measure_pays-тэй адил).
-- station_shifts.pay_* баганууд нэгтгэлээр хэвээр бөглөгдөнө (тайлан эвдэхгүй):
--   pay_cash = тоолсон бэлэн, pay_card = «Дүн» сувгууд, pay_coupon = «Тоо» (талон), pay_credit = «Литр» (гэрээт, дотоод)
-- Supabase SQL Editor дээр ажиллуулна. Дахин ажиллуулахад аюулгүй.

alter table station_shifts add column if not exists cash_due numeric(14,2);   -- тушаах ёстой бэлэн

create table if not exists shift_pays (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null references station_shifts(id) on delete cascade,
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
  liters numeric(14,3)
);
create index if not exists shift_pays_shift on shift_pays (shift_id);

alter table shift_pays enable row level security;
drop policy if exists shift_pays_read on shift_pays;
create policy shift_pays_read on shift_pays for select
  using (organization_id = my_org() and (is_staff_admin() or branch_id = (my_employee()).unit_id));
