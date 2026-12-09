-- Ээлж хаах үеийн савны хэмжилт: Excel-ийн «Эцсийн үлдэгдэл» (h, p, t, литр, кг)-тэй адил.
-- Өндөр (см) → савны таблицаар литр; кг = литр × хувийн жин. Хуучин мөрүүдэд хоосон үлдэнэ.
alter table tank_measurements add column if not exists height_cm numeric(8,2);
alter table tank_measurements add column if not exists sg numeric(6,4);
alter table tank_measurements add column if not exists temp_c numeric(5,2);
alter table tank_measurements add column if not exists mass_kg numeric(14,2);
