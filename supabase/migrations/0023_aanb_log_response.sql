-- ААНБ илгээлт бүрт: сервэрээс ирсэн хариу (HTTP код + бие), илгээсэн мөрүүд (станц, сав, литр, кг…) —
-- «Илгээсэн түүх»-д харуулна. Supabase SQL Editor дээр ажиллуулна. Дахин ажиллуулахад аюулгүй.

alter table aanb_send_log add column if not exists response jsonb;
alter table aanb_send_log add column if not exists readings jsonb;
