// CX 대시보드 자동 백업 (2026-12-07) — 작업 스케줄러가 auto-backup.ps1을 거쳐 실행
//   node backup.mjs <폴더>   → 폴더에 복구용_원본/표.csv + VOC사진원본/(저장소 경로 그대로) + 매뉴얼첨부원본/ + 읽어주세요.txt
//   node backup.mjs mark     → 대시보드 '마지막 백업' 날짜(code_items backup_log)를 오늘로
// 로그인 = 환경 변수 SB_EMAIL·SB_PASSWORD (auto-backup.ps1이 이 PC에 암호화해 둔 로그인 정보를 풀어서 넣음, 저장소엔 비밀번호 없음)
// 표 목록은 src/orders.jsx BACKUP_TABLES와 같게 유지. 사람이 보는 보관용 엑셀은 대시보드 '🗂 백업 받기' 버튼으로(리포트 때만)
import fs from 'node:fs';
import path from 'node:path';

const URL_ = 'https://hbudvjnqzejqbvkqfklz.supabase.co';
const KEY = 'sb_publishable_oT83_czOzbwphv05dPVAiQ_5_Vby312';
const TABLES = [
  ['voc_cases', 'VOC'], ['cs_daily', 'CS데일리'], ['report_notes', '월간메모'], ['review_items', '리뷰'], ['board_items', '게시판'],
  ['order_items', '주문'], ['order_monthly', '주문요약'], ['return_items', '반품교환'], ['preorder_products', '예약상품'], ['preorder_lines', '예약주문'], ['preorder_uploads', '예약업로드기록'],
  ['meetings', '회의록'], ['meeting_items', '논의사항'], ['tasks', '업무'], ['task_comments', '업무댓글'],
  ['manuals', '업무매뉴얼'], ['cx_guides', '응대주의사항'], ['code_items', '기준목록'], ['products', '상품마스터'],
  // 2026-12-22 추가 (그동안 빠져 있던 표 5개). 세 번째 값 = 줄 세우는 칸: id 칸이 없는 표만 적음 (안 적으면 id)
  ['team_events', '팀일정'], ['voc_issues', '개선이슈'], ['happytalk_items', '해피톡'],
  ['preorder_memos', '예약메모', ['order_key']], ['voc_slack_posts', '슬랙기록', ['voc_id', 'channel']],
];
const README = `CX 대시보드 자동 백업 (매주 자동)

1) 복구용_원본/  ← 대시보드를 다시 살릴 때 쓰는 DB 원본. 표마다 CSV 하나 (파일 이름 = 시트이름_DB표이름.csv)
   열어 보려면 구글시트로 여세요(엑셀은 한글이 깨질 수 있어요).
   다시 넣을 때 = Supabase → Table Editor → 같은 이름의 표 → Insert → Import data from CSV.
2) VOC사진원본/ · 매뉴얼첨부원본/  ← 저장소(voc-photos · manual-files)의 파일을 경로 그대로.
   다시 넣을 때 = Supabase → Storage → 같은 버킷에 폴더째 올리기 (VOC 표의 photos 칸 경로와 같아요).
3) 표별_줄수.txt  ← 표마다 받은 줄 수 · 사진 수 (다음 백업과 비교용)

사람이 보는 한글 엑셀(보관용 자료)은 대시보드 → 데이터 업로드 → 📦 '🗂 백업 받기' 버튼으로 받아요(리포트 만들 때만).
복구용 원본에는 고객 이름이 들어 있어요. 내 드라이브(비공개)에만 두고 공유하지 마세요.`;

const log = (s) => {
  const line = `[${new Date().toLocaleString('sv-SE')}] ${s}`;
  console.log(line);
  if (process.env.CX_LOG) fs.appendFileSync(process.env.CX_LOG, line + '\r\n', 'utf8');
};
const todayKST = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });

async function login() {
  const email = process.env.SB_EMAIL, password = process.env.SB_PASSWORD;
  if (!email || !password) throw new Error('로그인 정보가 없어요 (save-login.ps1을 먼저 실행)');
  const r = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
    method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }),
  });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error(`로그인 실패 (${r.status}) ${j.error_description || j.msg || ''}`);
  return { apikey: KEY, Authorization: `Bearer ${j.access_token}` };
}

async function fetchTable(h, table, keys = ['id']) {
  const rows = [];
  const order = keys.map(k => `${k}.asc`).join(',');
  for (let offset = 0; ; offset += 1000) {
    const r = await fetch(`${URL_}/rest/v1/${table}?select=*&order=${order}&limit=1000&offset=${offset}`, { headers: h });
    if (r.status === 404) return null;   // 없는 표는 건너뜀
    if (!r.ok) throw new Error(`${table} 받기 실패 (${r.status}) ${await r.text()}`);
    const page = await r.json();
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

// orders.jsx rowsToCsv와 같은 방식
function rowsToCsv(rows) {
  const cols = [], seen = new Set();
  rows.forEach(r => Object.keys(r).forEach(k => { if (!seen.has(k)) { seen.add(k); cols.push(k); } }));
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.map(cell).join(','), ...rows.map(r => cols.map(k => cell(r[k])).join(','))].join('\r\n');
}

const safeSeg = (s) => String(s).replace(/[\\:*?"<>|\r\n\t]+/g, '_');
async function downloadFiles(h, bucket, paths, dir) {
  const failed = [];
  for (let i = 0; i < paths.length; i += 4) {
    await Promise.all(paths.slice(i, i + 4).map(async (p) => {
      try {
        const r = await fetch(`${URL_}/storage/v1/object/authenticated/${bucket}/${p.split('/').map(encodeURIComponent).join('/')}`, { headers: h });
        if (!r.ok) throw new Error(r.status);
        const out = path.join(dir, ...p.split('/').map(safeSeg));
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, Buffer.from(await r.arrayBuffer()));
      } catch { failed.push(`${bucket}/${p}`); }
    }));
  }
  return failed;
}

async function backup(outDir) {
  const h = await login();
  const raw = path.join(outDir, '복구용_원본');
  fs.mkdirSync(raw, { recursive: true });
  const data = {}, summary = [];
  for (const [table, sheet, keys] of TABLES) {
    const rows = await fetchTable(h, table, keys);
    if (!rows) { summary.push(`${sheet}(${table}) 없음`); continue; }
    data[table] = rows;
    if (rows.length) fs.writeFileSync(path.join(raw, `${sheet}_${table}.csv`), rowsToCsv(rows), 'utf8');
    summary.push(`${sheet}(${table}) ${rows.length}줄`);
  }
  const photos = [...new Set((data.voc_cases || []).flatMap(c => c.photos || []).filter(Boolean))];
  const files = [...new Set((data.manuals || []).flatMap(m => (m.attachments || []).map(a => a && a.path)).filter(Boolean))];
  const failed = [
    ...await downloadFiles(h, 'voc-photos', photos, path.join(outDir, 'VOC사진원본')),
    ...await downloadFiles(h, 'manual-files', files, path.join(outDir, '매뉴얼첨부원본')),
  ];
  summary.push(`VOC 사진 ${photos.length - failed.filter(f => f.startsWith('voc-photos/')).length}/${photos.length}장`, `매뉴얼 첨부 ${files.length}개`);
  if (failed.length) fs.writeFileSync(path.join(outDir, '받지_못한_파일.txt'), failed.join('\r\n'), 'utf8');
  fs.writeFileSync(path.join(outDir, '읽어주세요.txt'), README.replace(/\n/g, '\r\n'), 'utf8');
  fs.writeFileSync(path.join(outDir, '표별_줄수.txt'), [`백업일 ${todayKST()}`, ...summary, failed.length ? `못 받은 파일 ${failed.length}개` : ''].join('\r\n'), 'utf8');
  log(`받기 완료: ${summary.join(' · ')}${failed.length ? ` · 못 받은 파일 ${failed.length}개` : ''}`);
  if (!data.voc_cases || !data.voc_cases.length) throw new Error('VOC 표가 비어 있어요 — 로그인·권한 확인 필요');
}

async function mark() {
  const h = { ...(await login()), 'Content-Type': 'application/json' };
  const r = await fetch(`${URL_}/rest/v1/code_items?group_key=eq.backup_log&select=id`, { headers: h });
  const rows = await r.json();
  const label = todayKST();
  const res = rows.length
    ? await fetch(`${URL_}/rest/v1/code_items?id=eq.${rows[0].id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ label }) })
    : await fetch(`${URL_}/rest/v1/code_items`, { method: 'POST', headers: h, body: JSON.stringify({ group_key: 'backup_log', label, sort_order: 1 }) });
  if (!res.ok) throw new Error(`마지막 백업 날짜 기록 실패 (${res.status})`);
  log(`대시보드 마지막 백업 = ${label}`);
}

const arg = process.argv[2];
(arg === 'mark' ? mark() : backup(arg)).catch(e => { log(`❌ ${e.message || e}`); process.exit(1); });
