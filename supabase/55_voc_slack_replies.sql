-- =====================================================================
-- 슬랙 댓글 → VOC 처리 기록 — 2026-12-22 (54 다음)
--   ① 어디까지 가져왔는지 기록하는 칸: 같은 댓글이 두 번 붙거나, 지운 기록이 다시 생기지 않게
--   ② 처리 기록과 '어디까지'를 한 번에 저장하는 함수: 그사이 누가 VOC를 고쳤으면 아무것도 안 바꾸고 false
-- Supabase > SQL Editor 에 전체를 붙여넣고 Run 하세요. 여러 번 실행해도 안전. 기존 VOC는 안 바뀜.
-- =====================================================================
alter table voc_slack_posts add column if not exists last_reply_ts text;

create or replace function apply_voc_slack_replies(
  p_voc_id bigint, p_channel text, p_since text, p_last text,
  p_old_log jsonb, p_new_log jsonb, p_note text, p_department text
) returns boolean
language plpgsql security invoker set search_path = public as $$
begin
  -- 두 사람이 동시에 열어도 한 번만: 먼저 온 쪽이 이 줄을 잡음
  perform 1 from voc_slack_posts
    where voc_id = p_voc_id and channel = p_channel and last_reply_ts is not distinct from p_since for update;
  if not found then return false; end if;

  if p_new_log is not null then   -- null = 붙일 댓글 없음(봇 사진 등), '어디까지'만 옮김
    update voc_cases set process_log = p_new_log, note = p_note, department = p_department
      where id = p_voc_id and process_log = p_old_log;
    if not found then return false; end if;
  end if;

  update voc_slack_posts set last_reply_ts = p_last where voc_id = p_voc_id and channel = p_channel;
  return true;
end $$;

revoke all on function apply_voc_slack_replies(bigint, text, text, text, jsonb, jsonb, text, text) from public, anon;
grant execute on function apply_voc_slack_replies(bigint, text, text, text, jsonb, jsonb, text, text) to authenticated;

-- 확인 (last_reply_ts 1줄 + 함수 1줄이 나오면 성공)
select 'column' as kind, column_name as name from information_schema.columns where table_name = 'voc_slack_posts' and column_name = 'last_reply_ts'
union all select 'function', proname from pg_proc where proname = 'apply_voc_slack_replies';
