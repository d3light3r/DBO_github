-- Үнэ өөрчилсөн акт: ээлжийн дундуур үнэ өөрчлөгдөхөд хошуу бүрийн шинэ үнэ эхэлсэн милл заалт.
-- Шинэ үнийг Удирдлага → ШТС тохиргоо → «Бүтээгдэхүүн ба үнэ»-ээс өөрчилнө; станц ШТС апп → «Үнэ өөрчлөлт»-өөс заалтаа бичнэ.
-- Ээлж хаахад: эхлэх → reading хуучин үнээр, reading → дуусах шинэ үнээр.
create table if not exists station_price_changes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  branch_id uuid not null references units(id) on delete restrict,
  shift_id uuid not null references station_shifts(id) on delete cascade,
  nozzle_id uuid not null references station_nozzles(id) on delete restrict,
  fuel_type_id uuid references fuel_types(id) on delete set null,
  history_id uuid references fuel_price_history(id) on delete set null,   -- аль үнэ өөрчлөлтөд хамаарах
  nozzle_name text,
  product text,
  reading numeric(14,3) not null,           -- шинэ үнэ эхэлсэн милл заалт
  old_price numeric(12,2) not null,
  new_price numeric(12,2) not null,
  note text,
  created_by uuid not null references employees(id),
  created_at timestamptz not null default now(),
  unique (shift_id, nozzle_id)
);
create index if not exists station_price_changes_branch on station_price_changes (branch_id, created_at);
alter table station_price_changes enable row level security;

-- Ээлж хаахад хуучин үнээр бодсон хэсэг (тайланд): liters/amount нь нийт дүн хэвээр
alter table shift_readings add column if not exists old_price numeric(12,2);
alter table shift_readings add column if not exists old_liters numeric(14,3);
