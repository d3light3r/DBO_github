-- ШТС: шилжүүлэг, акт, Excel тайлангаас импорт
--   kind = 'transfer' — савнаас өөр салбар руу (ШТС / агуулах) шилжүүлсэн түлш. Тоолуураар гардаггүй:
--                       борлуулалтад орохгүй, савны дансны үлдэгдлээс хасагдана.
--                       Хүлээн авагч нь ШТС бол тэр станцын савны орлого (fuel_receipts) болж бичигдэнэ.
--   kind = 'act'      — актаар хассан түлш (савны дансны үлдэгдлээс хасагдана, борлуулалт биш)

alter table station_fuel_moves drop constraint if exists station_fuel_moves_kind_check;
alter table station_fuel_moves add constraint station_fuel_moves_kind_check
  check (kind in ('test','internal','contract','transfer','act'));

alter table station_fuel_moves add column if not exists target_branch_id uuid references units(id) on delete set null;
alter table station_fuel_moves add column if not exists target_tank_id uuid references station_tanks(id) on delete set null;
alter table station_fuel_moves add column if not exists target_name text;          -- хүлээн авагч салбарын нэр (тайланд)
alter table station_fuel_moves add column if not exists receipt_id uuid references fuel_receipts(id) on delete set null;
create index if not exists station_fuel_moves_tank on station_fuel_moves (tank_id, kind, created_at);

-- Шилжүүлгээр үүссэн орлого (хүлээн авагч станц дээр) — давхар импортлохоос сэргийлнэ
alter table fuel_receipts add column if not exists source_move_id uuid references station_fuel_moves(id) on delete set null;

-- Excel тайлангаас импортолсон багц: буцаахад (устгахад) ашиглана
alter table station_shifts add column if not exists import_batch uuid;
alter table fuel_receipts add column if not exists import_batch uuid;
create index if not exists station_shifts_import_batch on station_shifts (import_batch) where import_batch is not null;

create table if not exists station_imports (
  id uuid primary key,
  organization_id uuid not null references organizations(id) on delete cascade,
  branch_id uuid not null references units(id) on delete cascade,
  file_name text,
  date_from date not null,
  date_to date not null,
  shifts int not null default 0,
  created_by uuid not null references employees(id),
  created_at timestamptz not null default now()
);
alter table station_imports enable row level security;

notify pgrst, 'reload schema';
