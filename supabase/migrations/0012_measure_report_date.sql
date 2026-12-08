-- =====================================================================
-- 12-р шат: Ээлжийн тайлангийн огноо
--   Өчигдрийн өглөөнөөс өнөөдрийн өглөө хүртэлх ээлжийг өчигдрийн огноогоор (жишээ: 12.07-нд бөглөсөн → 12.06).
--   ААНБ руу явах measured_at нь бөглөсөн (хэмжсэн) бодит цаг хэвээр.
-- Supabase SQL Editor дээр бүхэлд нь нэг удаа ажиллуулна (0011-ийн дараа).
-- =====================================================================

alter table measure_reports add column if not exists report_date date;

-- Өмнө оруулсан тайланд: бөглөсөн өдрөөс (УБ цаг) нэг өдрийн өмнөх
update measure_reports
   set report_date = ((submitted_at at time zone 'Asia/Ulaanbaatar')::date - 1)
 where report_date is null;

alter table measure_reports alter column report_date set not null;
create index if not exists measure_reports_date on measure_reports (branch_id, report_date desc);
