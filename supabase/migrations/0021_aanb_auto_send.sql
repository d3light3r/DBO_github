-- ААНБ автомат илгээлт: өдөр бүр тогтсон цагт (УБ цаг) илгээгээгүй хэмжилтийг илгээнэ.
-- Програм (сервер) асаалттай үед минут тутам шалгана; тухайн өдөр илгээгээгүй, цаг нь болсон бол илгээнэ.
-- Supabase SQL Editor дээр ажиллуулна. Дахин ажиллуулахад аюулгүй.

alter table aanb_settings add column if not exists auto_send boolean not null default false;
alter table aanb_settings add column if not exists auto_time text not null default '09:00'
  check (auto_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
alter table aanb_settings add column if not exists last_auto_date date; -- сүүлд автоматаар илгээсэн өдөр (УБ)
alter table aanb_send_log add column if not exists auto boolean not null default false;
