-- =====================================================================
-- 슬랙 VOC 재알림 — 2026-12-22 (55 다음)
--   올린 지 7일이 지나도 안 끝난 VOC에 재알림 댓글을 한 번만 달기 위해 '언제 재알림했는지' 적는 칸
-- Supabase > SQL Editor 에 전체를 붙여넣고 Run 하세요. 여러 번 실행해도 안전. 기존 VOC는 안 바뀜.
-- =====================================================================
alter table voc_slack_posts add column if not exists reminded_at timestamptz;

-- 확인 (reminded_at 1줄이 나오면 성공)
select column_name from information_schema.columns where table_name = 'voc_slack_posts' and column_name = 'reminded_at';
