-- ШТС-ийн гэрээт харилцагч (талоны харилцагчаас тусдаа): Удирдлага → ШТС тохиргоо → Гэрээт харилцагч
-- branch_id = null бол бүх ШТС-д, эсвэл тухайн станцад
create table if not exists station_contract_customers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  branch_id uuid references units(id) on delete cascade,
  name text not null,
  register text,
  phone text,
  note text,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists station_contract_customers_org on station_contract_customers (organization_id, name);
alter table station_contract_customers enable row level security;

-- Гэрээт бүртгэл → ШТС гэрээт харилцагч; дотоод хэрэгцээ → зөвшөөрсөн ажилтан
alter table station_fuel_moves add column if not exists contract_customer_id uuid references station_contract_customers(id) on delete set null;
alter table station_fuel_moves add column if not exists approver_id uuid references employees(id) on delete set null;
