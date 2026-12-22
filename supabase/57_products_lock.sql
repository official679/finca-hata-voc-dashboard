-- =====================================================================
-- 상품 마스터(products) 잠그기 — 2026-12-22 (56 다음)
--   12/22 점검: products 표만 로그인 없이 읽혔음 (다른 표는 모두 '로그인한 직원만').
--   이 표는 저장소 SQL이 아니라 처음에 표 화면에서 만들어서, 잠금(RLS)이 꺼져 있거나 '누구나 읽기' 정책이 남아 있던 것으로 보임.
--   → 잠금 켜기 + 예전 정책 모두 지우기 + 다른 표와 같은 "staff all" 정책 + 로그인 안 한 사람(anon) 권한 회수
-- Supabase > SQL Editor 에 전체를 붙여넣고 Run 하세요. 여러 번 실행해도 안전. 데이터(줄)는 안 바뀜.
-- =====================================================================
alter table products enable row level security;

-- 예전에 붙어 있던 정책은 이름과 상관없이 모두 지움 ('누구나 읽기' 같은 정책이 남지 않게)
do $$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname = 'public' and tablename = 'products' loop
    execute format('drop policy %I on public.products', p.policyname);
  end loop;
end $$;

create policy "staff all" on products for all to authenticated using (true) with check (true);
revoke all on products from anon;
grant select, insert, update, delete on products to authenticated;

-- 확인: rls_on = true · policies = 1 · anon_can_read = false 이면 성공 (product_rows = 상품 수, 그대로여야 함)
select
  (select relrowsecurity from pg_class where oid = 'public.products'::regclass) as rls_on,
  (select count(*) from pg_policies where schemaname = 'public' and tablename = 'products') as policies,
  has_table_privilege('anon', 'public.products', 'select') as anon_can_read,
  (select count(*) from products) as product_rows;
