-- Талон зарахад өмнөх өдрийн огноогоор нөхөж бүртгэх хязгаар (хоног).
-- null / 0 = зөвхөн тухайн өдөр. Зөвхөн «Зарсныг нөхөж бүртгэх» эрхтэй ажилтанд үйлчилнэ.
-- Supabase SQL Editor дээр ажиллуулна. Дахин ажиллуулахад аюулгүй.

alter table talon_settings
  add column if not exists sell_backdate_days int check (sell_backdate_days between 0 and 365);
