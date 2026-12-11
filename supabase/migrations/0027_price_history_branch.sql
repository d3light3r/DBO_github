-- Засвар: 0013-ийн хуучин хувилбарыг ажиллуулсан бааз дээр fuel_price_history.branch_id багана байхгүй
-- («Could not find the 'branch_id' column of 'fuel_price_history'» алдаа — станцын үнэ өөрчлөхөд).
-- null = бүх ШТС (үндсэн үнэ), утгатай = зөвхөн тэр ШТС. Дахин ажиллуулахад аюулгүй.
alter table fuel_price_history add column if not exists branch_id uuid references units(id) on delete cascade;
create index if not exists fuel_price_history_branch on fuel_price_history (branch_id, effective_at desc);

-- Supabase API (PostgREST)-ийн бүтцийн кэшийг шинэчилнэ
notify pgrst, 'reload schema';
