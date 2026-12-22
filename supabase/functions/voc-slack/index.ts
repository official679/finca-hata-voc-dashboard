// 과실 VOC → 슬랙 글 (Supabase Edge Function 'voc-slack', 2026-12-22 테스트 채널용)
//   VOC 1건 = 슬랙 글 1개, 사진은 그 글의 댓글 하나에 모아서. 생산팀 답도 댓글로 → 글 번호(ts)를 voc_slack_posts에 저장(2분기 답글 자동 저장 때 씀)
//   부르는 법(로그인한 직원만): POST { date: '2026-12-21' }              그날 접수된 과실 VOC, 글만
//                              POST { items: [{ id: 901, photos: [1] }] } 고른 VOC, 사진은 고른 것만(번호 1부터 또는 저장 경로)
//     둘 다 기본 = 미리보기(안 보냄). 실제로 보낼 때만 send: true
//                              POST { sync: true }  슬랙 댓글 → VOC 처리 기록 (대시보드를 열면 자동으로 부름)
//                              + 올린 지 7일이 지나도 안 끝난 VOC는 그 글에 재알림 댓글 한 번
//   비밀값(Supabase > Edge Functions > Secrets, 코드·채팅에 적지 않기): SLACK_BOT_TOKEN, SLACK_CHANNEL_ID,
//     SLACK_OWNERS(담당표 JSON, 저장소가 공개라 이름은 여기에 안 적음), SLACK_TAG_LIVE('on'일 때만 담당자·생산팀에 진짜 알림)
//   개인정보: 주문자·수령자·주문번호·처리 기록은 안 보냄. 사유 글은 이름·전화·이메일·동호수를 가림.
//     사진은 송장이 찍혔는지 자동으로 모름 → 사람이 보고 고른 번호만 보냄

const SITE = 'https://finca-hata-cx.netlify.app';
const BUCKET = 'voc-photos';
const MAX_POSTS = 20;   // 한 번에 너무 많이 올라가는 사고 막기
// lib.jsx FAULT_TYPES·isFault, dailyreport.jsx HIDE_IN_REPORT와 같은 기준 (바꾸면 같이)
const FAULT_TYPES = ['품질', '세탁·이염', '내구성'];
export const isFault = (t: any) => FAULT_TYPES.includes(t) || String(t || '').includes('브랜드과실');
// 올리는 것 = 과실 + 오매칭(사유 카테고리, 2026-12-22 사용자). 물류 오출고·구성 누락은 안 올림 (voc.jsx canSlack과 같은 기준)
export const isMismatch = (c: any) => c.reason_category === '오매칭';
export const canPost = (c: any) => isFault(c.voc_type) || isMismatch(c);
const HIDE = /럭키\s*플레이트/;

const esc = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function maskPersonal(text: any, names: any[] = []) {
  let s = String(text || '');
  for (const n of names.map(x => String(x || '').trim()).filter(x => x.length >= 2)) s = s.split(n).join('(고객)');
  return s
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '(이메일)')
    .replace(/(?<!\d)(?:\+?82[-.\s]?)?0?1[016789][-.\s]?\d{3,4}[-.\s]?\d{4}(?!\d)/g, '(전화번호)')
    .replace(/(?<!\d)0(?:2|[3-6]\d|50\d|70)[-.\s]\d{3,4}[-.\s]\d{4}(?!\d)/g, '(전화번호)')
    .replace(/\d+\s*동\s*\d+\s*호/g, '(주소)');
}

// 고객이 쓴 말만 짧게 (2026-12-22 사용자): '[교환 불량·파손] 파트너부담 > 상품파손/상품불량 / ' 같은 앞부분은 빼고 80자 안쪽으로
//   전체 내용은 대시보드 링크에서. 접수 사유만 있고 고객 말이 없으면 빈 값(내용 줄이 안 나옴)
const MAX_DETAIL = 80;
export function shortDetail(raw: any) {
  let s = String(raw || '').replace(/\s+/g, ' ').trim();
  const head = s.match(/^\[(반품|교환|리뷰)[^\]]*\]\s*/);
  if (head) {
    s = s.slice(head[0].length);
    const cut = s.indexOf(' / ');
    const first = cut < 0 ? s : s.slice(0, cut);
    const isCode = first.includes(' > ') || /^(서비스 및 상품 불만족|상품 정보 상이|구매 의사 취소)$/.test(first) || /^(상품|제품)?\s*(파손|불량|하자)([\s/·]*(상품|제품)?\s*(파손|불량|하자))*$/.test(first);
    if (head[1] !== '리뷰' && isCode) s = cut < 0 ? '' : s.slice(cut + 3).trim();
  }
  if (s.length <= MAX_DETAIL) return s;
  const part = s.slice(0, MAX_DETAIL), sp = part.lastIndexOf(' ');
  return (sp > MAX_DETAIL / 2 ? part.slice(0, sp) : part).trim() + '…';
}

export const productName = (c: any) => c.products?.product_name || c.product_name || '(상품 미입력)';

// 담당표 모양: { prod: '생산팀 슬랙 팀 ID', sales: '세일즈팀 슬랙 팀 ID', me: '확인용 사람 ID', md: { '핀카 HM': ['사람 ID'], '하타 *': [...] }, names: { '사람 ID': '이름' } }
//   찾는 순서 = '브랜드 대분류' → '브랜드 *' → 없으면 me. 과실은 생산팀도 늘 태그
//   오매칭 = 세일즈팀만 (매칭을 고치는 팀). 콜라보(CO)는 전체 담당이 없음 → 상품 이름으로 키친·웨어·홈 MD를 찾음 (2026-12-22 사용자)
//   live가 아니면 담당자는 이름 글자로만, 진짜 태그는 me 한 명만 (테스트 채널)
export function parseOwners(raw: any) {
  if (!raw) return null;
  let o: any;
  try { o = JSON.parse(raw); } catch { throw new Error('SLACK_OWNERS 모양이 잘못됐어요 (JSON 확인)'); }
  const user = (x: any) => typeof x === 'string' && /^[UW][A-Z0-9]+$/.test(x);
  if (!user(o?.me) || !/^S[A-Z0-9]+$/.test(o?.prod || '') || (o.sales !== undefined && !/^S[A-Z0-9]+$/.test(o.sales)) || !o.md || !Object.values(o.md).every((a: any) => Array.isArray(a) && a.length && a.every(user))) throw new Error('SLACK_OWNERS 모양이 잘못됐어요 (ID 확인)');
  return o;
}
export function collabCategory(name: any) {
  const n = String(name || '');
  if (/머그|컵|접시|그릇|앞치마|키친/.test(n)) return 'KC';
  if (/파자마|티셔츠|셔츠|팬츠|쇼츠|로브|가운/.test(n)) return 'WR';
  if (/베딩|이불|베개|패드|타월|러그/.test(n)) return 'HM';
  return 'CO';
}
export function ownerLine(c: any, owners: any, live: boolean) {
  if (!owners) return '';
  if (isMismatch(c)) {
    if (live) return owners.sales ? `<!subteam^${owners.sales}>` : `<@${owners.me}>`;
    return `<@${owners.me}> (테스트 · 원래 ${owners.sales ? '세일즈팀' : '담당 팀 없음'})`;
  }
  const raw = c.products?.category || c.category || '';
  const category = raw === 'CO' ? collabCategory(productName(c)) : raw;
  const md: string[] | undefined = owners.md[`${c.brand} ${category}`] || owners.md[`${c.brand} *`];
  if (live) return `${(md || [owners.me]).map(id => `<@${id}>`).join(' ')} <!subteam^${owners.prod}>`;
  const who = md ? md.map(id => owners.names?.[id] || '이름 없음').join('·') : '담당 MD 없음';
  return `<@${owners.me}> (테스트 · 원래 ${esc(who)} + 생산팀)`;
}

// 상품명 앞 행사·배송 꼬리표 빼기: '[일부 12/11 예약배송] [똑딱이패드]매트리스…' → '[똑딱이패드]매트리스…'
export function shortName(raw: any) {
  const s = String(raw || '');
  return s.replace(/\[[^\]]*(예약배송|단독|블랙위크|결산|한파용|NEW|신규|출시|리뉴얼|무상보증|증정|전용코드)[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim() || s;
}
// 쇼핑몰 옵션에서 값만: '[(사이즈)매트리스 커버+패드]01_SS [(선택1)매트리스 커버]06_(커버)블랙체인' → 'SS / 커버 블랙체인'
//   '상의 사이즈: L|상의 컬러: 블루' → '상의 L 블루'. 모르는 모양이면 있는 그대로 둠
export function shortOption(raw: any) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  const pairs: [string, string][] = s.startsWith('[')
    ? [...s.matchAll(/\[([^\]]*)\]([^\[]*)/g)].map(m => [m[1], m[2]])
    : s.split(/\s*\|\s*|\s+\/\s+(?=[^/|:]+:)/).map(x => { const i = x.indexOf(':'); return i < 0 ? ['', x] : [x.slice(0, i), x.slice(i + 1)]; });
  const out: { label: string, value: string }[] = [];
  for (const [l, v] of pairs) {
    const value = v.trim().replace(/\s*\(\+[\d,]+원\)/g, '').replace(/^\d{2}_/, '').replace(/^\(([^)]+)\)\s*/, '$1 ').replace(/\s*\/\s*\.$/, '').replace(/,$/, '').trim();
    if (!value || value === '.' || /^(선택|추가)\s*안\s*함$/.test(value)) continue;
    let label = l.trim();
    if (/^\(|:/.test(label) || label === value) label = '';   // '(사이즈)…'·'사이즈:디자인'은 값만으로 충분
    label = label.replace(/\([^)]*\)$/, '').replace(/(^|\s)(사이즈|컬러|색상|디자인|추가구성|구성|수량|선택)\s*\d*$/, '').trim();
    const last = out[out.length - 1];
    if (label && last?.label === label) last.value += ' ' + value;
    else out.push({ label, value });
  }
  return out.map(x => [x.label, x.value].filter(Boolean).join(' ')).join(' / ') || s;
}
// 글 모양 (2026-12-22 사용자 '눈에 안 읽힌다', 두 번째): 큰 제목 = 무슨 문제 → 상품·옵션(군더더기 뺌) → 고객 말(인용) → 담당자 → 작은 회색 글씨
export function buildParts(c: any, owners: any = null, live = false) {
  const people = [c.orderer, c.receiver];
  const detail = shortDetail(maskPersonal(c.reason_detail, people));   // 가린 다음에 자름
  const option = shortOption(maskPersonal(c.option_text, people));
  const owner = ownerLine(c, owners, live);
  const [, m, d] = String(c.received_date || '').split('-');
  return {
    title: `🚨 ${c.reason_category || c.voc_type || '사유 미입력'} · ${c.brand}`.slice(0, 150),
    item: `*${esc(shortName(productName(c)))}*${option ? '\n' + esc(option) : ''}`,
    quote: detail ? `> ${esc(detail)}` : '',
    owner: owner ? `담당 ${owner}` : '',
    foot: [m && d ? `${Number(m)}/${Number(d)} 접수` : '', c.platform ? esc(c.platform) : '', `<${SITE}/#/voc-list?id=${c.id}|대시보드 #${c.id}>`, '답은 댓글로'].filter(Boolean).join(' · '),
  };
}
// 알림·대시보드 미리보기용 글 (채널에는 buildBlocks 모양으로 보임)
export function buildText(c: any, owners: any = null, live = false) {
  const p = buildParts(c, owners, live);
  return [`*${esc(p.title)}*`, p.item, p.quote, p.owner, p.foot].filter(Boolean).join('\n');
}
export function buildBlocks(c: any, owners: any = null, live = false) {
  const p = buildParts(c, owners, live);
  const md = (text: string) => ({ type: 'mrkdwn', text });
  return [{ type: 'header', text: { type: 'plain_text', text: p.title, emoji: true } },
    ...[p.item, p.quote, p.owner].filter(Boolean).map(t => ({ type: 'section', text: md(t) })), { type: 'context', elements: [md(p.foot)] }];
}

// ---------- 슬랙 댓글 → VOC 처리 기록 ----------
// 슬랙 이름 '박혜진_생산/과장' → 이름·부서. 부서는 대시보드 담당 부서 목록에 있는 것만 (MD·디자인 = 상품), 없으면 빈 값
export function whoIs(profileName: any, options: string[]) {
  const m = String(profileName || '').match(/^([^_/]+)_([^/]+)/);
  const name = (m ? m[1] : String(profileName || '').split('/')[0]).trim() || '이름 없음';
  const team = m ? m[2].trim() : '';
  const base = (x: string) => x.replace(/팀$/, '');
  const pick = (t: string) => options.find(o => base(o) === t) || options.find(o => t && base(o) && t.startsWith(base(o))) || '';
  return { name, dept: pick(base(team)) || (/MD|디자인|디자이너/.test(team) ? pick('상품') : '') };
}
// 슬랙 글 기호를 사람이 읽는 글로
export function plainText(raw: any, nameOf: (id: string) => string) {
  return String(raw || '')
    .replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, (_, id) => '@' + nameOf(id))
    .replace(/<!subteam\^[A-Z0-9]+(?:\|([^>]*))?>/g, (_, n) => n || '@팀')
    .replace(/<!(here|channel|everyone)[^>]*>/g, '@$1')
    .replace(/<#[A-Z0-9]+\|?([^>]*)>/g, (_, n) => '#' + (n || '채널'))
    .replace(/<([^>|]+)\|([^>]+)>/g, '$2').replace(/<([^>]+)>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
}
export const kstDay = (ts: any) => new Date(Number(ts) * 1000 + 9 * 3600e3).toISOString().slice(0, 10);
// voc.jsx initialLog·logNote·logDepts와 같은 규칙 (바꾸면 같이)
const fmtDate = (d: any) => (d ? String(d).slice(2).replace(/-/g, '.') : '');   // lib.jsx fmtDate
const initialLog = (c: any) => (Array.isArray(c.process_log) && c.process_log.length ? c.process_log
  : String(c.note || '').trim() ? [{ d: c.received_date, dept: String(c.department || '').split(',')[0].trim() || 'CX', text: String(c.note).trim() }] : []);
const logNote = (log: any[]) => log.map(l => `${fmtDate(l.d)} ${l.dept ? l.dept + ': ' : ''}${l.text}`).join('\n');
const logDepts = (log: any[]) => [...new Set(log.map(l => l.dept).filter(Boolean))].join(', ');

export function parseRequest(b: any): any {
  if (b?.sync !== undefined) {
    if (b.sync !== true || Object.keys(b).length > 1) throw new Error('sync는 { sync: true } 만 보내 주세요');
    return { sync: true };
  }
  if (b?.date !== undefined && b?.items !== undefined) throw new Error('date와 items 중 하나만 보내 주세요');
  if (b?.date !== undefined) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date)) throw new Error('date는 2026-12-21 모양이어야 해요');
    return { date: b.date as string, items: null, send: b.send === true };
  }
  if (!Array.isArray(b?.items) || !b.items.length) throw new Error('date 또는 items가 필요해요');
  const items = b.items.map((x: any) => ({ id: x?.id, photos: x?.photos ?? [] }));
  const posInt = (n: any) => Number.isInteger(n) && n > 0;
  if (items.some((x: any) => !posInt(x.id) || !Array.isArray(x.photos) || !x.photos.every((n: any) => posInt(n) || (typeof n === 'string' && n)))) throw new Error('items 모양: [{ id: 901, photos: [1] }]');
  if (new Set(items.map((x: any) => x.id)).size !== items.length) throw new Error('같은 VOC가 두 번 들어 있어요');
  return { date: null, items, send: b.send === true };
}

export async function run(req: any, env: any, userToken: string, f: typeof fetch = fetch) {
  // DB·사진은 부른 직원의 로그인으로 읽음(관리자 키 안 씀, RLS 그대로)
  const auth = { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${userToken}` };
  const rest = async (path: string, init: any = {}) => {
    const r = await f(`${env.SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { ...auth, 'Content-Type': 'application/json', ...(init.headers || {}) } });
    return { status: r.status, ok: r.ok, text: await r.text() };
  };
  const must = (r: any, what: string) => { if (!r.ok) throw new Error(`${what} 실패 (${r.status}): ${r.text.slice(0, 200)}`); return r.text ? JSON.parse(r.text) : null; };
  const slack = async (method: string, body: any, form = false) => {
    const r = await f(`https://slack.com/api/${method}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.SLACK_BOT_TOKEN}`, 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json; charset=utf-8' },
      body: form ? new URLSearchParams(body).toString() : JSON.stringify(body),
    });
    return await r.json();
  };

  const channel = env.SLACK_CHANNEL_ID || '';
  if (req.sync) return await syncReplies({ env, channel, rest, must, slack });
  const owners = parseOwners(env.SLACK_OWNERS), live = env.SLACK_TAG_LIVE === 'on';
  if (req.send && (!channel || !env.SLACK_BOT_TOKEN)) throw new Error('SLACK_BOT_TOKEN·SLACK_CHANNEL_ID가 아직 없어요 (Secrets 확인)');

  const cols = 'id,received_date,brand,platform,orderer,receiver,product_name,option_text,voc_type,reason_category,reason_detail,photos,category,products(product_name,category)';
  const where = req.date ? `received_date=eq.${req.date}` : `id=in.(${req.items.map((x: any) => x.id).join(',')})`;
  const rows: any[] = must(await rest(`voc_cases?select=${cols}&${where}&order=id`), 'VOC 읽기');

  const results: any[] = [];
  let targets = rows;
  if (req.date) targets = rows.filter(c => canPost(c) && !HIDE.test(productName(c)));
  else {
    for (const x of req.items) if (!rows.some(c => c.id === x.id)) results.push({ id: x.id, result: '없는 VOC' });
    targets = rows.filter(c => { if (canPost(c)) return true; results.push({ id: c.id, result: '과실 아님' }); return false; });
  }
  if (targets.length > MAX_POSTS) throw new Error(`한 번에 ${MAX_POSTS}건까지만 보내요 (지금 ${targets.length}건)`);

  for (const c of targets) {
    const text = buildText(c, owners, live), blocks = buildBlocks(c, owners, live);
    const all: string[] = c.photos || [];
    // 화면은 경로로 보냄: 고르는 사이 사진 순서가 바뀌어도 다른 사진(송장)이 올라가지 않게
    const pick: number[] = (req.items?.find((x: any) => x.id === c.id)?.photos || []).map((x: any) => (typeof x === 'string' ? all.indexOf(x) + 1 : x));
    if (pick.some(n => n < 1 || n > all.length)) { results.push({ id: c.id, result: '없는 사진 번호', photo_count: all.length }); continue; }
    if (!req.send) {
      const old = channel ? must(await rest(`voc_slack_posts?select=voc_id&voc_id=eq.${c.id}&channel=eq.${encodeURIComponent(channel)}`), '보낸 기록 읽기') : [];
      results.push({ id: c.id, result: old.length ? '이미 보냄' : '미리보기', text, photos: pick, photo_count: all.length }); continue;
    }

    // 보내기 전에 자리부터 잡기: 두 번 눌러도 같은 채널에 글이 2개 생기지 않음
    const claim = await rest('voc_slack_posts', { method: 'POST', body: JSON.stringify({ voc_id: c.id, channel }) });
    if (claim.status === 409) { results.push({ id: c.id, result: '이미 보냄' }); continue; }
    must(claim, '보낸 기록 저장');
    const mine = `voc_slack_posts?voc_id=eq.${c.id}&channel=eq.${encodeURIComponent(channel)}`;

    let sent: any;
    try { sent = await slack('chat.postMessage', { channel, text, blocks, unfurl_links: false, unfurl_media: false }); }
    catch (e: any) {   // 갔는지 모름 → 기록을 남겨 두 번 가는 것부터 막음
      results.push({ id: c.id, result: '확인 필요', error: `슬랙 응답 없음, 채널에서 글이 있는지 확인: ${e.message}` }); continue;
    }
    if (!sent.ok) {
      await rest(mine, { method: 'DELETE' });
      results.push({ id: c.id, result: '실패', error: sent.error }); continue;
    }
    const out: any = { id: c.id, result: '보냄', ts: sent.ts, photos: 0 };
    results.push(out);
    const saved = await rest(mine, { method: 'PATCH', body: JSON.stringify({ ts: sent.ts }) });
    if (!saved.ok) out.warning = '글은 갔지만 글 번호를 저장하지 못했어요';

    // 사진은 댓글 하나에 모아서(나란히 보이게, 2026-12-22 사용자). 하나 실패해도 글과 나머지 사진은 그대로
    const files: any[] = [];
    const failed = (n: number, e: any) => (out.photo_errors ||= []).push(`${n}번: ${e.message}`);
    for (const n of pick) {
      try {
        const path = all[n - 1];
        const img = await f(`${env.SUPABASE_URL}/storage/v1/object/authenticated/${BUCKET}/${path.split('/').map(encodeURIComponent).join('/')}`, { headers: auth });
        if (!img.ok) throw new Error(`사진 읽기 ${img.status}`);
        const bytes = await img.arrayBuffer();
        const ext = (path.split('.').pop() || 'jpg').toLowerCase();
        const up = await slack('files.getUploadURLExternal', { filename: `VOC${c.id}_${n}.${ext}`, length: String(bytes.byteLength) }, true);
        if (!up.ok) throw new Error(up.error);
        const put = await f(up.upload_url, { method: 'POST', body: bytes });
        if (!put.ok) throw new Error(`사진 올리기 ${put.status}`);
        files.push({ n, id: up.file_id });
      } catch (e: any) { failed(n, e); }
    }
    if (files.length) {
      try {
        const done = await slack('files.completeUploadExternal', { files: files.map(x => ({ id: x.id, title: `VOC #${c.id} 사진 ${x.n}` })), channel_id: channel, thread_ts: sent.ts });
        if (!done.ok) throw new Error(done.error);
        out.photos = files.length;
      } catch (e: any) { for (const x of files) failed(x.n, e); }
    }
  }
  return { sent: results.filter(r => r.result === '보냄').length, total: results.length, results };
}

const SYNC_DAYS = 45;   // 이보다 오래된 글의 댓글은 안 봄
// 재알림 (2026-12-22 사용자): 올린 지 7일 + 진행상황이 아직 '접수·확인중'(home.jsx 처리할 것과 같은 기준) → 원래 글의 댓글로 한 번만
const REMIND_DAYS = 7, MAX_REMIND = 20;
const OPEN_STATUS = ['접수', '확인중'];
export function remindText(c: any, answered: boolean, owners: any, live: boolean) {
  return [ownerLine(c, owners, live), `⏰ *올린 지 ${REMIND_DAYS}일이 지났어요.* ${answered ? '처리가 끝났는지 확인해 주세요.' : '아직 답이 없어요. 확인한 내용을 댓글로 남겨 주세요.'}`,
    `_끝난 건이면 <${SITE}/#/voc-list?id=${c.id}|대시보드>에서 진행상황을 '처리완료'로 바꿔 주세요._`].filter(Boolean).join('\n');
}
async function remind({ env, channel, rest, must, slack, posts, messages, problems }: any) {
  const before = Date.now() / 1000 - REMIND_DAYS * 86400;
  const byTs = new Map(messages.map((m: any) => [m.ts, m]));   // 슬랙에서 지운 글은 여기 없음 → 재알림 안 함
  const due = posts.filter((p: any) => !p.reminded_at && Number(p.ts) <= before && byTs.has(p.ts));
  if (!due.length) return 0;
  const owners = parseOwners(env.SLACK_OWNERS), live = env.SLACK_TAG_LIVE === 'on';
  const rows: any[] = must(await rest(`voc_cases?select=id,brand,product_name,voc_type,reason_category,status,category,products(product_name,category)&id=in.(${due.map((p: any) => p.voc_id).join(',')})`), '재알림 VOC 읽기');
  let sent = 0;
  for (const p of due) {
    const c = rows.find(x => x.id === p.voc_id);
    if (!c || !OPEN_STATUS.includes(c.status) || !canPost(c)) continue;
    if (sent >= MAX_REMIND) break;
    try {
      const mine = `voc_slack_posts?voc_id=eq.${c.id}&channel=eq.${encodeURIComponent(channel)}`;
      // 먼저 표시부터: 여러 명이 동시에 열어도 표시에 성공한 한 명만 보냄
      const won: any[] = must(await rest(`${mine}&reminded_at=is.null&select=voc_id`, { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ reminded_at: new Date().toISOString() }) }), '재알림 표시');
      if (!won.length) continue;
      const m: any = byTs.get(p.ts), answered = (m.reply_users || []).some((u: string) => u !== m.user);
      const res = await slack('chat.postMessage', { channel, thread_ts: p.ts, text: remindText(c, answered, owners, live), unfurl_links: false, unfurl_media: false });
      if (res.ok) { sent++; continue; }
      await rest(mine, { method: 'PATCH', body: JSON.stringify({ reminded_at: null }) });   // 슬랙이 거절 = 확실히 안 감 → 다음에 다시
      problems.push(`VOC ${c.id} 재알림: ${res.error}`);
    } catch (e: any) { problems.push(`VOC ${p.voc_id} 재알림: ${e.message}`); }   // 갔는지 모르면 표시를 남겨 두 번 안 가게
  }
  return sent;
}
async function syncReplies({ env, channel, rest, must, slack }: any) {
  if (!channel || !env.SLACK_BOT_TOKEN) throw new Error('SLACK_BOT_TOKEN·SLACK_CHANNEL_ID가 아직 없어요 (Secrets 확인)');
  const get = async (method: string, params: any) => {
    const r = await slack(method, params, true);
    if (!r.ok) throw new Error(`슬랙 ${method}: ${r.error}${r.needed ? ` (필요한 권한 ${r.needed})` : ''}`);
    return r;
  };
  const pages = async (method: string, params: any) => {
    const out: any[] = []; let cursor = '';
    do { const r = await get(method, { ...params, limit: '200', ...(cursor ? { cursor } : {}) }); out.push(...(r.messages || [])); cursor = r.has_more ? r.response_metadata?.next_cursor || '' : ''; } while (cursor);
    return out;
  };
  const oldest = String(Math.floor(Date.now() / 1000) - SYNC_DAYS * 86400);
  const posts: any[] = must(await rest(`voc_slack_posts?select=voc_id,ts,last_reply_ts,reminded_at&channel=eq.${encodeURIComponent(channel)}&ts=gte.${oldest}`), '보낸 기록 읽기');
  const byTs = new Map(posts.map(p => [p.ts, p]));
  // 채널 글 목록 한 번으로 새 댓글이 달린 글만 고름
  const messages = byTs.size ? await pages('conversations.history', { channel, oldest }) : [];
  const threads = messages.filter((m: any) => byTs.has(m.ts) && m.latest_reply && m.latest_reply > (byTs.get(m.ts).last_reply_ts || ''));

  let added = 0; const voc_ids: number[] = [], problems: string[] = [];
  const options: string[] = !threads.length ? [] : must(await rest('code_items?select=label&group_key=eq.department&order=sort_order,id'), '담당 부서 읽기').map((x: any) => x.label);
  const people = new Map<string, any>();
  const person = async (id: string) => {
    if (!people.has(id)) { const u = (await get('users.info', { user: id })).user; people.set(id, whoIs(u.profile?.display_name || u.profile?.real_name || u.name, options)); }
    return people.get(id);
  };

  for (const t of threads) {
    const post = byTs.get(t.ts), since = post.last_reply_ts || '';
    try {
      const replies = (await pages('conversations.replies', { channel, ts: t.ts, ...(since ? { oldest: since } : {}) })).filter((m: any) => m.ts !== t.ts && m.ts > since).sort((a: any, b: any) => (a.ts < b.ts ? -1 : 1));
      if (!replies.length) continue;
      const entries: any[] = [];
      for (const m of replies) {
        if (m.bot_id || !m.user || (m.subtype && !['file_share', 'thread_broadcast'].includes(m.subtype))) continue;
        const who = await person(m.user);
        for (const x of String(m.text || '').matchAll(/<@([A-Z0-9]+)/g)) await person(x[1]);
        const files = (m.files || []).length;
        const text = [maskPersonal(plainText(m.text, id => people.get(id)?.name || '?')).slice(0, 1000), files ? `(슬랙에 파일 ${files}개)` : ''].filter(Boolean).join(' ');
        if (text) entries.push({ d: kstDay(m.ts), dept: who.dept, text: `${text} — ${who.name} (슬랙)` });
      }
      const [c] = must(await rest(`voc_cases?select=id,received_date,process_log,note,department&id=eq.${post.voc_id}`), 'VOC 읽기');
      if (!c) continue;
      const log = [...initialLog(c), ...entries];
      // 읽은 뒤 누가 VOC를 고쳤으면 false → 이번엔 건너뛰고 다음에 다시 (덮어쓰지 않음)
      const ok = must(await rest('rpc/apply_voc_slack_replies', { method: 'POST', body: JSON.stringify({
        p_voc_id: c.id, p_channel: channel, p_since: post.last_reply_ts, p_last: replies[replies.length - 1].ts,
        p_old_log: c.process_log || [], p_new_log: entries.length ? log : null, p_note: logNote(log) || null, p_department: logDepts(log) || null }) }), '처리 기록 저장');
      if (ok === true && entries.length) { added += entries.length; voc_ids.push(c.id); }
    } catch (e: any) { problems.push(`VOC ${post.voc_id}: ${e.message}`); }   // 한 건이 안 돼도 나머지는 계속
  }
  let reminded = 0;
  try { reminded = await remind({ env, channel, rest, must, slack, posts, messages, problems }); }
  catch (e: any) { problems.push(`재알림: ${e.message}`); }   // 재알림이 안 돼도 가져온 댓글은 그대로 알려 줌
  return { added, voc_ids, ...(reminded ? { reminded } : {}), ...(problems.length ? { problems } : {}) };
}

const D = (globalThis as any).Deno;
if (D) {
  const cors = { 'Access-Control-Allow-Origin': SITE, 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
  const reply = (status: number, body: any) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
  D.serve(async (r: Request) => {
    if (r.method === 'OPTIONS') return new Response('ok', { headers: cors });
    if (r.method !== 'POST') return reply(405, { error: 'POST만 돼요' });
    const env = Object.fromEntries(['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SLACK_BOT_TOKEN', 'SLACK_CHANNEL_ID', 'SLACK_OWNERS', 'SLACK_TAG_LIVE'].map(k => [k, D.env.get(k)]));
    const token = (r.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const me = token && await fetch(`${env.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: env.SUPABASE_ANON_KEY!, Authorization: `Bearer ${token}` } });
    if (!me || !me.ok) return reply(401, { error: '로그인이 필요해요' });
    try { return reply(200, await run(parseRequest(await r.json()), env, token)); }
    catch (e: any) { return reply(400, { error: e.message }); }
  });
}
