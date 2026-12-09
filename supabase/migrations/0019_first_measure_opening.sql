-- Савны анхны хэмжилт: өмнө нь хэмжилт, хүлээн авалт байгаагүй саванд дансны үлдэгдэл 0-ээс хасаж
-- (ж: −583.4л) хадгалагдсан тул зөрүү буруу (3,883л) гарч байсан. Ийм анхны хэмжилтийг «эхний үлдэгдэл»
-- болгож book_liters-ийг null болгоно (тайланд «анхны хэмжилт» гэж харагдана, зөрүүнд тооцохгүй).
-- Supabase SQL Editor дээр ажиллуулна. Дахин ажиллуулахад аюулгүй.

update tank_measurements m
set book_liters = null
where m.book_liters is not null
  and not exists (
    select 1 from tank_measurements p
    where p.tank_id = m.tank_id and p.measured_at < m.measured_at
  )
  and not exists (
    select 1 from fuel_receipts r
    where r.tank_id = m.tank_id and r.received_at < m.measured_at
  );
