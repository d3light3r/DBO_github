-- Ээлж хаах маягтын түр хадгалалт (ноорог): хошууны заалт, төлбөр, савны хэмжилт г.м.
-- Ээлж хаагдах хүртэл refresh / өөр төхөөрөмжөөс орсон ч бичсэн утга алга болохгүй.
-- Supabase SQL Editor дээр ажиллуулна. Дахин ажиллуулахад аюулгүй.
alter table station_shifts add column if not exists close_draft jsonb;
alter table station_shifts add column if not exists close_draft_at timestamptz;
