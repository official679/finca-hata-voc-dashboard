-- =====================================================================
-- VOC 사유 카테고리: 출고 오류 원인을 3개로 나누기 — 2026-12-14 (2027 체질개선 PJ 8번 CX Index '출고 오류율')
--   오매칭      = 오클릭·사방넷 매칭이 잘못돼 다른 상품 출고 (예전 '바코드/매칭 오류')
--   물류 오출고 = 매칭은 맞는데 창고에서 잘못 보냄
--   구성 누락   = 일부 상품·사은품이 빠짐
-- 예전 '오배송/누락' 사유는 고를 수 없게만 하고(지난 VOC는 그대로 = 원인 모름) 지우지 않음.
-- Supabase > SQL Editor 에 전체를 붙여넣고 Run 하세요. 여러 번 실행해도 안전.
-- =====================================================================

-- 1. 새 사유 3개
insert into code_items (group_key, label, sort_order) values
  ('reason', '오매칭', 6), ('reason', '물류 오출고', 9), ('reason', '구성 누락', 10)
on conflict (group_key, label) do update set active = true;

-- 2. 예전 '바코드/매칭 오류' = 오매칭 → 이름 바꾸기
update voc_cases set reason_category = '오매칭' where reason_category = '바코드/매칭 오류';

-- 3. 12월 산리오 파자마 오배송(오클릭 매칭 검색어 오류, 초코캣↔챠미키티) → 오매칭
update voc_cases set reason_category = '오매칭'
where received_date >= '2026-12-01' and product_name ~ '산리오.*파자마'
  and (voc_type ~ '오배송' or reason_category ~ '오배송');

-- 4. 예전 사유는 목록에서만 숨김
update code_items set active = false where group_key = 'reason' and label in ('바코드/매칭 오류', '오배송/누락');

-- 5. 매뉴얼 'VOC 구분 고르는 법'에 원인 칸 설명 붙이기 (노션 같은 글도)
update manuals set body = body || $txt$

## 오배송/누락이면 '사유 카테고리'도 꼭 (2026-12-14~)

출고 오류는 **원인**을 3개로 나눠요. 2027년 CX Index의 **출고 오류율**에 들어가요.

| 사유 카테고리 | 언제 | 예 |
| --- | --- | --- |
| **오매칭** | 오클릭·사방넷 **매칭이 잘못**돼서 다른 상품이 나감 | 산리오 파자마 초코캣↔챠미키티 (12/9) |
| **물류 오출고** | 매칭은 맞는데 **창고에서 잘못** 보냄 | 베개커버 색이 다르게 옴 |
| **구성 누락** | 일부 상품·**사은품이 빠짐** | 2개 샀는데 1개만 옴 |

- 반품·교환 파일로 자동 등록된 VOC는 **누락 말이 있으면 '구성 누락', 아니면 '물류 오출고'**로 들어가요.
- 확인해 보니 **매칭이 틀렸으면 → '오매칭'으로 바꾸기!** (매칭 화면에서 그 상품 매칭 검색어를 보면 알 수 있어요)$txt$
where title = '🏷 VOC 구분 고르는 법 (원인 vs 처리)' and body not like '%물류 오출고%';

-- 확인
select label, active, sort_order from code_items where group_key = 'reason' order by sort_order;
select reason_category, count(*) from voc_cases where reason_category in ('오매칭', '물류 오출고', '구성 누락', '오배송/누락', '바코드/매칭 오류') group by 1;
