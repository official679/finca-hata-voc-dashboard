-- =====================================================================
-- 지난 '오배송/누락' 사유 VOC 중 고객 글에 누락 말만 있는 건 → '구성 누락' — 2026-12-14 (47 다음)
-- 오배송·잘못·'대신' 말이 같이 있으면 원인을 몰라 그대로 둠. 12/14 실행 = 43건(판매처 사유 '상품/사은품누락'·'배송 누락' 포함)
--   → 그중 '브라운카우 대신 달마시안 커버가 왔어요'(id 697)는 오배송이라 되돌림, 최종 42건.
-- Supabase > SQL Editor 에 전체를 붙여넣고 Run 하세요. 여러 번 실행해도 안전.
-- =====================================================================
with t as (
  select id, regexp_replace(coalesce(reason_detail, '') || ' ' || coalesce(note, ''), '\[[^]]*오배송·누락\]', '', 'g') as txt
  from voc_cases where reason_category = '오배송/누락'
)
update voc_cases v set reason_category = '구성 누락'
from t where v.id = t.id and t.txt ~ '누락|빠졌|빠져|안 ?왔|안 ?와' and t.txt !~ '오배송|잘못|대신';

-- 확인
select reason_category, count(*) from voc_cases where reason_category in ('오매칭', '물류 오출고', '구성 누락', '오배송/누락') group by 1 order by 1;
