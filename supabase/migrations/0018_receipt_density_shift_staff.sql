-- 1) Түлш хүлээн авах: литр + хувийн жин / кг + температур (Excel-ийн «Орлого: литр, кг, Ж/д хувийн жин»)
alter table fuel_receipts add column if not exists sg numeric(6,4);
alter table fuel_receipts add column if not exists mass_kg numeric(14,2);
alter table fuel_receipts add column if not exists temp_c numeric(5,2);
-- 2) Ээлжинд гарсан түгээгчид (Excel-ийн «Ажил хүлээлцсэн»); өдрийн тайлангийн measure_reports-тэй адил
alter table station_shifts add column if not exists attendant_ids uuid[];
alter table station_shifts add column if not exists attendant_names text[];
-- Supabase SQL Editor дээр ажиллуулна. Дахин ажиллуулахад аюулгүй.
