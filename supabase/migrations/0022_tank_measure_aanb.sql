-- Ээлж хаахад бичсэн савны хэмжилтийг (tank_measurements) ч ААНБ руу илгээнэ — илгээсэн төлөвийг хадгалах багана.
-- (Өмнө нь зөвхөн «Өдрийн тайлан»-гийн measure_lines илгээгддэг байв.)
-- Supabase SQL Editor дээр ажиллуулна. Дахин ажиллуулахад аюулгүй.

alter table tank_measurements add column if not exists aanb_status text;
alter table tank_measurements add column if not exists aanb_sent_at timestamptz;
create index if not exists tank_measurements_aanb_pending on tank_measurements (organization_id, measured_at) where aanb_status is null;
