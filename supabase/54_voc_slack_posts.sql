-- =====================================================================
-- 슬랙에 올린 VOC 기록 — 2026-12-22 (53 다음)
--   과실 VOC 1건 = 슬랙 글 1개. 같은 채널에 두 번 안 올라가게 막고, 글 번호(ts)를 남겨 나중에 댓글을 VOC에 이어 붙임.
--   채널별로 따로 셈 → 테스트 채널에 올린 VOC도 진짜 채널에 올릴 수 있음.
-- Supabase > SQL Editor 에 전체를 붙여넣고 Run 하세요. 여러 번 실행해도 안전. 기존 표는 안 바뀜.
-- =====================================================================
create table if not exists voc_slack_posts (
  voc_id bigint not null references voc_cases(id) on delete cascade,
  channel text not null,                 -- 슬랙 채널 ID
  ts text,                               -- 슬랙 글 번호 (비어 있으면 보냈는지 확인 필요)
  created_at timestamptz not null default now(),
  primary key (voc_id, channel)
);

alter table voc_slack_posts enable row level security;
drop policy if exists "staff all" on voc_slack_posts;
create policy "staff all" on voc_slack_posts for all to authenticated using (true) with check (true);
grant select, insert, update, delete on voc_slack_posts to authenticated;

-- 확인 (0이 나오면 성공)
select count(*) as posts from voc_slack_posts;
