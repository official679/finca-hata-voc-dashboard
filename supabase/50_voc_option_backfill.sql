-- =====================================================================
-- 예전 VOC 옵션(색상 / 사이즈) 일괄 채우기 — 2026-12-16 사용자 요청 (49 다음)
--   옵션이 빈 VOC 중 주문번호가 있는 것만. 찾는 순서 (먼저 찾은 것 사용):
--   ① 반품·교환 파일: 같은 주문번호 + 같은 상품명, 옵션이 하나뿐일 때
--   ② 반품·교환 파일: 같은 주문번호, 그 주문 반품 상품이 하나뿐이고 옵션도 하나일 때
--   ③ 주문 파일(오클릭·사방넷): 같은 브랜드 + 같은 주문번호, 그 주문 상품이 하나뿐이고 옵션도 하나일 때
--   (②③에 '상품 하나뿐' 조건 = 미리보기에서 룸슈즈 VOC에 같은 주문의 다른 상품 옵션이 붙어서, 12/16)
--   옵션이 여러 개라 못 고르는 건 비워 둠(VOC 창을 열면 후보가 보임).
-- Supabase > SQL Editor 에 전체를 붙여넣고 Run 하세요. 여러 번 실행해도 안전(빈 것만 채움).
-- =====================================================================
with v as (
  select id, brand, trim(order_no) as ono, product_name
  from voc_cases
  where coalesce(option_text, '') = '' and coalesce(trim(order_no), '') <> ''
),
-- 옵션 값 정리: '0 / 0'·'.'처럼 0·기호뿐인 값은 빈 값으로 (오클릭 색상·사이즈 칸이 0인 줄)
ret as (
  select trim(order_no) as ono, product_name,
    case when regexp_replace(coalesce(option_text, ''), '[0\s/.:|-]', '', 'g') = '' then null else option_text end as opt
  from return_items where coalesce(trim(order_no), '') <> ''
),
ord as (
  select trim(order_no) as ono, brand, product_name,
    case when regexp_replace(coalesce(option_text, ''), '[0\s/.:|-]', '', 'g') = '' then null else option_text end as opt
  from order_items where coalesce(trim(order_no), '') <> ''
),
r1 as (
  select v.id, min(r.opt) as opt from v
  join ret r on r.ono = v.ono and r.product_name = v.product_name and r.opt is not null
  group by v.id having count(distinct r.opt) = 1
),
r2 as (
  select v.id, min(r.opt) as opt from v
  join ret r on r.ono = v.ono
  group by v.id having count(distinct r.product_name) = 1 and count(distinct r.opt) = 1
),
o3 as (
  select v.id, min(o.opt) as opt from v
  join ord o on o.ono = v.ono and o.brand = v.brand
  group by v.id having count(distinct o.product_name) = 1 and count(distinct o.opt) = 1
),
pick as (
  select v.id, coalesce(r1.opt, r2.opt, o3.opt) as opt
  from v left join r1 using (id) left join r2 using (id) left join o3 using (id)
)
update voc_cases c set option_text = p.opt
from pick p where c.id = p.id and p.opt is not null;

-- 확인: 옵션 있는 VOC / 주문번호는 있는데 옵션 못 찾은 VOC / 전체
select count(*) filter (where coalesce(option_text, '') <> '') as 옵션있음,
       count(*) filter (where coalesce(option_text, '') = '' and coalesce(trim(order_no), '') <> '') as 주문번호있는데_빈칸,
       count(*) filter (where coalesce(trim(order_no), '') = '') as 주문번호없음,
       count(*) as 전체
from voc_cases;
