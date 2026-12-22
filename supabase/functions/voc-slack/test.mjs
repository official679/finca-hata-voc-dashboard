// 가짜 DB·가짜 슬랙으로 시험: node --test supabase/functions/voc-slack/test.mjs  (진짜 슬랙·DB에 안 감)
import test from 'node:test';
import assert from 'node:assert/strict';
import { run, parseRequest, buildText, buildBlocks, shortName, shortOption, maskPersonal, shortDetail, ownerLine, parseOwners } from './index.ts';

const env = { SUPABASE_URL: 'https://db.test', SUPABASE_ANON_KEY: 'pub', SLACK_BOT_TOKEN: 'fake', SLACK_CHANNEL_ID: 'CTEST' };
const voc = (id, o = {}) => ({ id, received_date: '2026-12-21', brand: '핀카', platform: '29CM', orderer: '홍길동', receiver: null, product_name: '테스트 이불', option_text: '네이비 / Q',
  voc_type: '품질', reason_category: '박음질불량', reason_detail: '홍길동 010-1234-5678 <실밥> 터짐', photos: ['2026-12/a.jpg', '2026-12/b.jpg'], products: null, ...o });

function fake(rows, { slackFail, slackThrow, photoFail } = {}) {
  const posts = new Map(), calls = [];
  const res = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status });
  const f = async (url, init = {}) => {
    calls.push({ url, init });
    const m = init.method || 'GET';
    if (url.includes('/rest/v1/voc_cases')) {
      const ids = url.match(/id=in\.\(([^)]*)\)/)?.[1].split(',').map(Number), date = url.match(/received_date=eq\.([\d-]+)/)?.[1];
      return res(200, rows.filter(r => (ids ? ids.includes(r.id) : r.received_date === date)));
    }
    if (url.includes('/rest/v1/voc_slack_posts')) {
      if (m === 'GET') { const id = Number(url.match(/voc_id=eq\.(\d+)/)[1]); return res(200, posts.has(id) ? [{ voc_id: id }] : []); }
      if (m === 'POST') { const b = JSON.parse(init.body); if (posts.has(b.voc_id)) return res(409, {}); posts.set(b.voc_id, null); return res(201); }
      const id = Number(url.match(/voc_id=eq\.(\d+)/)[1]);
      if (m === 'DELETE') posts.delete(id); else posts.set(id, JSON.parse(init.body).ts);
      return res(204);
    }
    if (url.includes('/storage/')) return photoFail && url.endsWith('a.jpg') ? res(404, {}) : new Response(new Uint8Array(10));
    if (url.endsWith('chat.postMessage')) { if (slackThrow) throw new Error('timeout'); return res(200, slackFail ? { ok: false, error: 'not_in_channel' } : { ok: true, ts: '1.5' }); }
    if (url.endsWith('getUploadURLExternal')) return res(200, { ok: true, upload_url: 'https://up.test', file_id: 'F' + calls.filter(c => c.url.endsWith('getUploadURLExternal')).length });
    if (url === 'https://up.test' || url.endsWith('completeUploadExternal')) return res(200, { ok: true });
    throw new Error('모르는 주소 ' + url);
  };
  return { f, posts, calls, slackCalls: () => calls.filter(c => c.url.includes('slack.com')) };
}
const go = (w, b) => run(parseRequest(b), env, 'user', w.f);

test('글: 이름·전화 가림, 슬랙 기호 처리, 링크', () => {
  const t = buildText(voc(9));
  assert.ok(!t.includes('홍길동') && !t.includes('5678'));
  assert.ok(t.includes('&lt;실밥&gt;') && t.includes('#/voc-list?id=9|'));
});
test('가리기: 치수·주문번호는 그대로', () => {
  assert.equal(maskPersonal('가로 150 세로 200, 3cm'), '가로 150 세로 200, 3cm');
  assert.equal(maskPersonal('01012345678 / 101동 1203호 / a@b.com / 02-123-4567'), '(전화번호) / (주소) / (이메일) / (전화번호)');
});
test('기본은 미리보기: 슬랙에 안 감', async () => {
  const w = fake([voc(1)]); const r = await go(w, { items: [{ id: 1 }] });
  assert.equal(r.results[0].result, '미리보기'); assert.equal(w.slackCalls().length, 0); assert.equal(w.posts.size, 0);
});
test('날짜로: 과실만, 리콜 상품 빼고, 사진 없이', async () => {
  const w = fake([voc(1), voc(2, { voc_type: '반품/교환' }), voc(3, { product_name: '럭키 플레이트' }), voc(4, { received_date: '2026-12-20' })]);
  const r = await go(w, { date: '2026-12-21', send: true });
  assert.deepEqual(r.results.map(x => x.id), [1]); assert.equal(w.slackCalls().length, 1); assert.equal(w.posts.get(1), '1.5');
});
test('두 번 보내도 글은 하나', async () => {
  const w = fake([voc(1)]); await go(w, { items: [{ id: 1 }], send: true });
  const r = await go(w, { items: [{ id: 1 }], send: true });
  assert.equal(r.results[0].result, '이미 보냄'); assert.equal(w.slackCalls().length, 1);
});
test('고른 사진만 댓글로', async () => {
  const w = fake([voc(1)]); const r = await go(w, { items: [{ id: 1, photos: [2] }], send: true });
  assert.equal(r.results[0].photos, 1);
  assert.deepEqual(w.calls.filter(c => c.url.includes('/storage/')).map(c => c.url.slice(-5)), ['b.jpg']);
  const d = JSON.parse(w.calls.find(c => c.url.endsWith('completeUploadExternal')).init.body);
  assert.equal(d.thread_ts, '1.5'); assert.equal(d.channel_id, 'CTEST');
});
test('사진 여러 장은 댓글 하나에, 마지막에 실패하면 모두 실패로 알려 줌', async () => {
  const done = (w) => w.calls.filter(c => c.url.endsWith('completeUploadExternal')).map(c => JSON.parse(c.init.body));
  const w = fake([voc(1)]); const r = await go(w, { items: [{ id: 1, photos: [1, 2] }], send: true });
  assert.equal(r.results[0].photos, 2); assert.equal(done(w).length, 1);
  assert.deepEqual(done(w)[0].files.map(x => x.id), ['F1', 'F2']); assert.equal(done(w)[0].thread_ts, '1.5');
  const bad = fake([voc(1)]), f = bad.f;
  bad.f = async (url, init) => (url.endsWith('completeUploadExternal') ? new Response(JSON.stringify({ ok: false, error: 'x' })) : f(url, init));
  const b = (await go(bad, { items: [{ id: 1, photos: [1, 2] }], send: true })).results[0];
  assert.equal(b.result, '보냄'); assert.equal(b.photos, 0); assert.equal(b.photo_errors.length, 2);
});
test('글 모양: 상품·사유 → 고객 말 → 담당 → 작은 글씨, 빈 칸은 빠짐', async () => {
  const b = buildBlocks(voc(1, { category: 'HM' }), owners, true);
  assert.deepEqual(b.map(x => x.type), ['header', 'section', 'section', 'section', 'context']);
  assert.equal(b[0].text.text, '🚨 박음질불량 · 핀카'); assert.equal(b[1].text.text, '*테스트 이불*\n네이비 / Q');
  assert.ok(b[2].text.text.startsWith('> ') && b[3].text.text.includes('<@UA>') && b[4].elements[0].text.startsWith('12/21 접수'));
  assert.ok(!/홍길동|5678/.test(JSON.stringify(b)));
  assert.deepEqual(buildBlocks(voc(1, { reason_detail: null, option_text: null })).map(x => x.type), ['header', 'section', 'context']);
  const w = fake([voc(1)]); await go(w, { items: [{ id: 1 }], send: true });
  assert.equal(JSON.parse(w.slackCalls()[0].init.body).blocks.length, 4);
});
test('상품명·옵션 군더더기 빼기 (실제 쇼핑몰 모양)', () => {
  assert.equal(shortName('[일부 12/11 예약배송] [똑딱이패드]매트리스 커버+패드 세트 SS/Q'), '[똑딱이패드]매트리스 커버+패드 세트 SS/Q');
  assert.equal(shortName('[29CM 단독]'), '[29CM 단독]');
  for (const [a, b] of [
    ['[(사이즈)매트리스 커버+패드]01_SS [(선택1)매트리스 커버]06_(커버)블랙체인 스트라이프 [(선택2)패드]01_(패드)네이비 어글리도트', 'SS / 커버 블랙체인 스트라이프 / 패드 네이비 어글리도트'],
    ['상의 사이즈: L|상의 컬러: 블루 브라운 스트라이프|하의 사이즈: M|하의 컬러: 레드', '상의 L 블루 브라운 스트라이프 / 하의 M 레드'],
    ['[컬러]Vintage Yellow', 'Vintage Yellow'], ['73x100', '73x100'], ['PI / 00F', 'PI / 00F'], ['그레이 / .', '그레이'],
    ['[사이즈:디자인]Q:오리엔탈 오키드 (+13,000원)', 'Q:오리엔탈 오키드'], ['사이즈 : SS / 구성 : 차렵이불 ONLY', 'SS / 차렵이불 ONLY'],
    ['[디자인]밀키웨이 [구성]선택안함', '밀키웨이'], ['수량 : 5P /  패키지 :  선택안함', '5P'], ['선택1(사이즈): 02_Q|선택2(컬러): 01_어글리도트', 'Q / 어글리도트'],
    ['[상의] 핑크소르베 M, [하의] 와인 M', '상의 핑크소르베 M / 하의 와인 M'], ['[탑:브리프]탑1size : 브리프2size', '탑1size : 브리프2size'],
    ['[구성]선택안함', '[구성]선택안함'], ['', ''],
  ]) assert.equal(shortOption(a), b);
});
test('사진 하나 실패해도 글·나머지 사진은 감', async () => {
  const w = fake([voc(1)], { photoFail: true }); const r = await go(w, { items: [{ id: 1, photos: [1, 2] }], send: true });
  assert.equal(r.results[0].result, '보냄'); assert.equal(r.results[0].photos, 1); assert.equal(r.results[0].photo_errors.length, 1);
});
test('슬랙이 거절하면 다시 보낼 수 있음 / 응답이 없으면 막아 둠', async () => {
  const a = fake([voc(1)], { slackFail: true }); assert.equal((await go(a, { items: [{ id: 1 }], send: true })).results[0].result, '실패'); assert.equal(a.posts.size, 0);
  const b = fake([voc(1)], { slackThrow: true }); assert.equal((await go(b, { items: [{ id: 1 }], send: true })).results[0].result, '확인 필요'); assert.equal(b.posts.size, 1);
});
test('잘못된 요청·과실 아님·없는 VOC·21건', async () => {
  for (const b of [{}, { date: '12/21' }, { items: [{ id: '1' }] }, { items: [{ id: 1 }, { id: 1 }] }, { date: '2026-12-21', items: [{ id: 1 }] }]) assert.throws(() => parseRequest(b));
  const w = fake([voc(1, { voc_type: '배송' })]); const r = await go(w, { items: [{ id: 1 }, { id: 7 }], send: true });
  assert.deepEqual(r.results.map(x => x.result), ['없는 VOC', '과실 아님']);
  const many = fake(Array.from({ length: 21 }, (_, i) => voc(i + 1))); await assert.rejects(go(many, { date: '2026-12-21', send: true })); assert.equal(many.slackCalls().length, 0);
});
test('내용은 고객 말만 짧게', () => {
  assert.equal(shortDetail('[교환 불량·파손] 파트너부담 > 상품파손/상품불량 / 바느질 불량 마감불량 맞교환 원합니다'), '바느질 불량 마감불량 맞교환 원합니다');
  assert.equal(shortDetail('[반품 불량·파손] 상품 파손 / 단추가 안들어가요'), '단추가 안들어가요');
  assert.equal(shortDetail('[교환 불량·파손] 파트너부담 > 상품파손/상품불량'), '');
  assert.equal(shortDetail('[교환 불량·파손] 컵이 깨져서 왔어요 / 교환 부탁'), '컵이 깨져서 왔어요 / 교환 부탁');
  assert.equal(shortDetail('[반품 불량·파손] 서비스 및 상품 불만족 / 깊은 흠이 있습니다'), '깊은 흠이 있습니다');
  assert.equal(shortDetail('[리뷰 ★3] 보푸라기 올라와요'), '보푸라기 올라와요');
  assert.equal(shortDetail('직접 쓴 내용'), '직접 쓴 내용');
  const long = shortDetail('하얀 반점이 있어요 '.repeat(20)); assert.ok(long.length <= 81 && long.endsWith('…'));
  assert.ok(!buildText(voc(1, { reason_detail: '[교환 불량·파손] 파트너부담 > 상품파손/상품불량' })).includes('\n> '));
});
const owners = { prod: 'SPROD', me: 'UME', md: { '핀카 HM': ['UA', 'UB'], '하타 *': ['UC'] }, names: { UA: '가', UB: '나', UC: '다' } };
test('담당자: 테스트는 나만 태그, 이름은 글자로', () => {
  const t = ownerLine(voc(1, { category: 'HM' }), owners, false);
  assert.ok(t.includes('<@UME>') && t.includes('가·나') && !/UA|UB|SPROD/.test(t));
});
test('담당자: 진짜로 켜면 MD + 생산팀, 상품 마스터 분류 먼저', () => {
  assert.equal(ownerLine(voc(1, { category: 'KC', products: { category: 'HM' } }), owners, true), '<@UA> <@UB> <!subteam^SPROD>');
  assert.equal(ownerLine(voc(1, { brand: '하타', category: 'SW' }), owners, true), '<@UC> <!subteam^SPROD>');
  assert.equal(ownerLine(voc(1, { category: 'CO', product_name: '키링' }), owners, true), '<@UME> <!subteam^SPROD>');
});
test('담당표가 없으면 태그 없이, 잘못되면 보내기 전에 멈춤', async () => {
  assert.ok(buildText(voc(1)).startsWith('*🚨')); assert.equal(parseOwners(''), null);
  for (const bad of ['{', '{}', JSON.stringify({ ...owners, md: { '핀카 HM': ['조민정'] } })]) assert.throws(() => parseOwners(bad));
  const w = fake([voc(1)]); await assert.rejects(run(parseRequest({ items: [{ id: 1 }], send: true }), { ...env, SLACK_OWNERS: '{' }, 'user', w.f)); assert.equal(w.slackCalls().length, 0);
  const w2 = fake([voc(1, { category: 'HM' })]); await run(parseRequest({ items: [{ id: 1 }], send: true }), { ...env, SLACK_OWNERS: JSON.stringify(owners) }, 'user', w2.f);
  const sent = JSON.parse(w2.slackCalls()[0].init.body).text; assert.ok(sent.includes('<@UME>') && !sent.includes('SPROD'));
});

test('담당자: 오매칭은 세일즈팀만, 콜라보는 상품 이름으로 MD', () => {
  const o = parseOwners(JSON.stringify({ me: 'UME', prod: 'SPROD', sales: 'SSALES', md: { '핀카 KC': ['UK'], '핀카 WR': ['UW'], '핀카 HM': ['UH'] }, names: { UW: '웨어담당' } }));
  assert.equal(ownerLine(voc(1, { voc_type: '오배송/누락', reason_category: '오매칭', category: 'HM' }), o, true), '<!subteam^SSALES>');
  const t = ownerLine(voc(1, { reason_category: '오매칭' }), o, false); assert.ok(t.includes('세일즈팀') && !t.includes('SSALES'));
  const co = (n) => ownerLine(voc(1, { products: { category: 'CO', product_name: '산리오캐릭터즈♥핀카 ' + n } }), o, true).split(' ')[0];
  assert.deepEqual(['머그컵_초코캣', '클래식 파자마_챠미키티', '미니어처 베딩 세트', '키링'].map(co), ['<@UK>', '<@UW>', '<@UH>', '<@UME>']);
  assert.throws(() => parseOwners(JSON.stringify({ ...o, sales: '세일즈팀' })));
});
test('오매칭은 올라가고 물류 오출고·구성 누락은 안 올라감', async () => {
  const m = (id, r) => voc(id, { voc_type: '오배송/누락', reason_category: r });
  const w = fake([m(1, '오매칭'), m(2, '물류 오출고'), m(3, '구성 누락')]);
  assert.deepEqual((await go(w, { items: [{ id: 1 }, { id: 2 }, { id: 3 }] })).results.map(x => [x.id, x.result]).sort(), [[1, '미리보기'], [2, '과실 아님'], [3, '과실 아님']]);
  assert.deepEqual((await go(w, { date: '2026-12-21' })).results.map(x => x.id), [1]);
});
test('사진을 경로로 고르면 그 사진만, 없어진 사진이면 안 보냄, 올린 글은 미리보기에서 알려 줌', async () => {
  const w = fake([voc(1), voc(2)]);
  assert.equal((await go(w, { items: [{ id: 1, photos: ['2026-12/b.jpg'] }], send: true })).results[0].photos, 1);
  assert.deepEqual(w.calls.filter(c => c.url.includes('/storage/')).map(c => c.url.slice(-5)), ['b.jpg']);
  assert.equal((await go(w, { items: [{ id: 1 }] })).results[0].result, '이미 보냄');
  assert.equal((await go(w, { items: [{ id: 2, photos: ['2026-12/x.jpg'] }], send: true })).results[0].result, '없는 사진 번호'); assert.ok(!w.posts.has(2));
});

// ---------- 댓글 가져오기 ----------
const day = 86400, now = Math.floor(Date.now() / 1000), T = (n) => `${now - day + n}.000100`;
function fakeSync({ replies, c = {}, last = null, stale = false, scope = true }) {
  const row = { id: 1, received_date: '2026-12-21', process_log: [], note: null, department: null, ...c }, post = { voc_id: 1, ts: T(0), last_reply_ts: last }; const rpc = [], methods = [];
  const names = { UP: '박테스_생산/과장', UM: '최테스_키친MD/대리', UX: '대표님' };
  const f = async (url, init = {}) => {
    const res = (b) => new Response(JSON.stringify(b), { status: 200 });
    if (url.includes('voc_slack_posts?')) return res([{ ...post }]);
    if (url.includes('code_items')) return res(['CX', '상품', '물류', '마케팅', '생산팀'].map(label => ({ label })));
    if (url.includes('voc_cases')) return res([{ ...row }]);
    if (url.includes('rpc/')) { const b = JSON.parse(init.body); rpc.push(b); if (stale) return res(false); if (b.p_new_log) Object.assign(row, { process_log: b.p_new_log, note: b.p_note, department: b.p_department }); post.last_reply_ts = b.p_last; return res(true); }
    const m = url.split('/api/')[1], q = new URLSearchParams(init.body); methods.push(m);
    if (!scope) return res({ ok: false, error: 'missing_scope', needed: 'groups:history' });
    if (m === 'conversations.history') return res({ ok: true, messages: [{ ts: T(0), latest_reply: replies.at(-1)?.ts }, { ts: T(5), latest_reply: T(9) }] });
    if (m === 'conversations.replies') return res({ ok: true, messages: [{ ts: T(0), text: '원글', bot_id: 'B' }, ...replies] });
    if (m === 'users.info') return res({ ok: true, user: { profile: { display_name: names[q.get('user')] } } });
    throw new Error(m);
  };
  return { f, row, post, rpc, methods };
}
const sync = (w) => run(parseRequest({ sync: true }), env, 'user', w.f);

test('댓글: 부서·이름·날짜로 붙고, 다시 불러도 한 번만', async () => {
  const w = fakeSync({ replies: [{ ts: T(1), bot_id: 'B', user: 'UB', files: [1] }, { ts: T(2), user: 'UP', text: '업체에 <https://a.b|확인> 중 &amp; 010-1234-5678' }, { ts: T(3), user: 'UM', text: '<@UP> 감사합니다', files: [1, 2] }] });
  assert.deepEqual(await sync(w), { added: 2, voc_ids: [1] });
  assert.equal(w.row.process_log[0].dept, '생산팀'); assert.equal(w.row.process_log[0].text, '업체에 확인 중 & (전화번호) — 박테스 (슬랙)');
  assert.equal(w.row.process_log[1].dept, '상품'); assert.equal(w.row.process_log[1].text, '@박테스 감사합니다 (슬랙에 파일 2개) — 최테스 (슬랙)');
  assert.equal(w.row.department, '생산팀, 상품'); assert.match(w.row.note, /^\d\d\.\d\d\.\d\d 생산팀: 업체에/);
  assert.equal((await sync(w)).added, 0); assert.equal(w.row.process_log.length, 2);
});
test('댓글: 있던 기록·예전 메모는 그대로 두고 뒤에 붙음', async () => {
  const a = fakeSync({ replies: [{ ts: T(2), user: 'UP', text: '확인' }], c: { process_log: [{ d: '2026-12-21', dept: '물류', text: '재발송' }] } }); await sync(a);
  assert.deepEqual(a.row.process_log.map(x => x.dept), ['물류', '생산팀']);
  const b = fakeSync({ replies: [{ ts: T(2), user: 'UX', text: '확인' }], c: { note: '예전 메모' } }); await sync(b);
  assert.deepEqual(b.row.process_log.map(x => [x.dept, x.text]), [['CX', '예전 메모'], ['', '확인 — 대표님 (슬랙)']]);
});
test('댓글: 봇 사진만 있으면 VOC는 안 바꾸고 위치만 옮김', async () => {
  const w = fakeSync({ replies: [{ ts: T(1), bot_id: 'B', user: 'UB', files: [1] }] });
  assert.equal((await sync(w)).added, 0); assert.equal(w.rpc[0].p_new_log, null); assert.equal(w.post.last_reply_ts, T(1));
});
test('댓글: 그사이 누가 고쳤으면 안 붙이고, 권한 없으면 오류로 알려 줌', async () => {
  const w = fakeSync({ replies: [{ ts: T(2), user: 'UP', text: '확인' }], stale: true });
  assert.deepEqual(await sync(w), { added: 0, voc_ids: [] }); assert.equal(w.post.last_reply_ts, null);
  await assert.rejects(sync(fakeSync({ replies: [{ ts: T(2) }], scope: false })), /groups:history/);
  assert.throws(() => parseRequest({ sync: true, send: true }));
});

// ---------- 7일 재알림 ----------
function fakeRemind({ days = 8, status = '접수', marked = null, users = ['UBOT'], gone = false, slackFail, slackThrow, c = {} } = {}) {
  const ts = `${now - days * day}.000100`, post = { voc_id: 1, ts, last_reply_ts: `${now}.0`, reminded_at: marked }, sent = [];
  const f = async (url, init = {}) => {
    const res = (b) => new Response(JSON.stringify(b), { status: 200 });
    if (url.includes('voc_slack_posts?') && init.method === 'PATCH') {
      if (url.includes('reminded_at=is.null') && post.reminded_at) return res([]);
      post.reminded_at = JSON.parse(init.body).reminded_at; return res([{ voc_id: 1 }]);
    }
    if (url.includes('voc_slack_posts?')) return res([{ ...post }]);
    if (url.includes('voc_cases')) return res([voc(1, { status, category: 'HM', ...c })]);
    if (url.endsWith('conversations.history')) return res({ ok: true, messages: gone ? [] : [{ ts, user: 'UBOT', reply_users: users, latest_reply: `${now - 60}.0` }] });
    if (url.endsWith('chat.postMessage')) { if (slackThrow) throw new Error('timeout'); if (slackFail) return res({ ok: false, error: 'ratelimited' }); sent.push(JSON.parse(init.body)); return res({ ok: true, ts: '9.9' }); }
    throw new Error('모르는 주소 ' + url);
  };
  return { f, post, sent, ts };
}
const remindGo = (w, e = {}) => run(parseRequest({ sync: true }), { ...env, SLACK_OWNERS: JSON.stringify({ ...owners, sales: 'SSALES' }), ...e }, 'user', w.f);

test('재알림: 7일 지난 미완료만, 원래 글 댓글로 딱 한 번, 테스트는 나만 태그', async () => {
  const w = fakeRemind(); assert.equal((await remindGo(w)).reminded, 1);
  assert.equal(w.sent[0].thread_ts, w.ts); assert.match(w.sent[0].text, /아직 답이 없어요/); assert.ok(w.sent[0].text.includes('<@UME>') && !w.sent[0].text.includes('SPROD'));
  await remindGo(w); assert.equal(w.sent.length, 1);
  const two = fakeRemind(); await Promise.all([remindGo(two), remindGo(two)]); assert.equal(two.sent.length, 1);
});
test('재알림: 사람 답이 있으면 문구가 다르고, 켜면 진짜 담당 태그', async () => {
  const w = fakeRemind({ status: '확인중', users: ['UBOT', 'UP'] }); await remindGo(w, { SLACK_TAG_LIVE: 'on' });
  assert.match(w.sent[0].text, /처리가 끝났는지/); assert.ok(w.sent[0].text.startsWith('<@UA> <@UB> <!subteam^SPROD>'));
  const m = fakeRemind({ c: { voc_type: '오배송/누락', reason_category: '오매칭' } }); await remindGo(m, { SLACK_TAG_LIVE: 'on' }); assert.ok(m.sent[0].text.startsWith('<!subteam^SSALES>'));
});
test('재알림 안 함: 7일 전, 끝난 VOC, 이미 보냄, 지운 글, 과실 아님으로 바뀜', async () => {
  for (const o of [{ days: 6 }, { status: '처리완료' }, { status: '보상완료' }, { marked: '2026-12-01' }, { gone: true }, { c: { voc_type: '반품/교환' } }]) {
    const w = fakeRemind(o); assert.equal((await remindGo(w)).reminded, undefined, JSON.stringify(o)); assert.equal(w.sent.length, 0);
  }
});
test('재알림: 슬랙이 거절하면 다음에 다시, 응답이 없으면 두 번 안 가게 막음', async () => {
  const a = fakeRemind({ slackFail: true }); assert.match((await remindGo(a)).problems[0], /ratelimited/); assert.equal(a.post.reminded_at, null);
  const b = fakeRemind({ slackThrow: true }); assert.match((await remindGo(b)).problems[0], /timeout/); assert.ok(b.post.reminded_at);
});
