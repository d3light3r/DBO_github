-- ШТС: залин, дотоод хэрэгцээ, гэрээт борлуулалтын бүртгэл (ээлжийн дотор бүртгэж, ээлж хаахад татна)
--   kind = 'test'     — залин: мерникээр түгээгүүр шалгаж, түлшийг саванд буцааж хийсэн (борлуулалтаас хасна, мөнгө авахгүй)
--   kind = 'internal' — дотоод хэрэгцээ: албаны машин, генератор г.м. (төлбөрийн «Дотоод хэрэгцээ» сувагт орно)
--   kind = 'contract' — гэрээт борлуулалт: харилцагч, жолооч, машины дугаараар (төлбөрийн «Гэрээт» сувагт орно)

create table if not exists station_fuel_moves (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  branch_id uuid not null references units(id) on delete restrict,
  shift_id uuid not null references station_shifts(id) on delete cascade,
  kind text not null check (kind in ('test','internal','contract')),
  nozzle_id uuid references station_nozzles(id) on delete set null,
  tank_id uuid references station_tanks(id) on delete set null,
  fuel_type_id uuid references fuel_types(id) on delete set null,
  nozzle_name text,
  product text,
  liters numeric(14,3) not null check (liters > 0),
  price numeric(12,2),                      -- бүртгэх үеийн үнэ (тайланд)
  amount numeric(14,2),                     -- литр × үнэ
  meter_liters numeric(14,3),               -- залин: тоолуурын заасан литр (мерникийн литртэй харьцуулна)
  measure_no text,                          -- залин: мерникийн дугаар
  customer_id uuid references customers(id) on delete set null,   -- гэрээт: харилцагч
  company text,                             -- гэрээт: харилцагчийн нэр (customers-д байхгүй бол)
  driver text,
  plate text,                               -- машины дугаар
  purpose text,                             -- дотоод: зориулалт
  approver text,                            -- дотоод: зөвшөөрсөн хүн
  doc_no text,                              -- баримт / хуудасны дугаар
  note text,
  created_by uuid not null references employees(id),
  created_at timestamptz not null default now()
);
create index if not exists station_fuel_moves_shift on station_fuel_moves (shift_id);
create index if not exists station_fuel_moves_branch on station_fuel_moves (branch_id, kind, created_at);
alter table station_fuel_moves enable row level security;

-- Ээлж хаахад хошуу бүрээс хассан залин (литр). liters = дуусах − эхлэх − залин
alter table shift_readings add column if not exists test_liters numeric(14,3);

-- Төлбөрийн суваг бүртгэлээс автоматаар бөглөгдөх эсэх: null = гараар, 'contract' / 'internal' = бүртгэлээс
alter table station_pay_types add column if not exists source text check (source in ('contract','internal'));
update station_pay_types set source = 'contract' where source is null and name ilike 'гэрээ%';
update station_pay_types set source = 'internal' where source is null and name ilike 'дотоод%';
