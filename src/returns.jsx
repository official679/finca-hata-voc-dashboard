// 반품·교환 분석 (return_items, 17 SQL) · 상품별·사유별·월별
// 상반기(1~6월)는 판매처 반품·교환 파일을 한 번에 가져옴 (2026-09-30). 하반기 업로드는 데일리 파일 형식을 받으면 추가

// 판매처마다 다른 사유 이름 → 묶은 사유. 위에서부터 먼저 맞는 것 (불량·오배송을 배송보다 먼저)
const RETURN_REASON_GROUPS = [
  // 고객이 직접 쓴 말도 (아임웹 교환 '세탁했는데 이불이 찢어졌어요'가 기타로 빠져 VOC가 안 생겼음, 2026-10-22)
  { group: '불량·파손', fault: true, re: /불량|파손|하자|찢어|찢김|구멍|올나감|올이 나|뜯어|터졌|터짐|이염|물빠짐|물 빠짐|변색|보풀|박음질|실밥|봉제|고장|작동이? ?안/ },
  { group: '오배송·누락', fault: true, re: /오배송|누락|배송오류|잘못 ?배송|상품등록오류|오매핑/ },
  { group: '사이즈·옵션', fault: false, re: /사이즈|옵션|색상 및 사이즈/ },
  { group: '단순변심', fault: false, re: /변심|구매 ?의사|다른 상품 잘못 주문|재주문/ },
  { group: '배송', fault: false, re: /배송 ?지연|분실/ },
  { group: '상품불만족·정보상이', fault: false, re: /불만족|정보 ?상이|상이/ },
];
const RETURN_GROUP_ORDER = [...RETURN_REASON_GROUPS.map(g => g.group), '기타'];

// 판매처 사유로 먼저, 사유가 비어 있으면 고객이 적은 상세 사유로
// 판매처 사유가 '상품 불만족'·'기타'·'판매자 부담'인데 고객이 적은 말이 불량·오배송이면 과실로 (2026-11-23 사용자 요청:
//   아임웹 '서비스 및 상품 불만족 (판매자 부담)' + '이염이 심해요'가 과실 아님으로 빠져 VOC가 안 생겼음)
//   단순변심·사이즈·배송을 고른 건은 그대로 (고객 부담 사유)
const RETURN_DETAIL_OVERRIDE = ['상품불만족·정보상이', '기타'];
function returnReasonGroup(raw, detail) {
  const find = (t) => RETURN_REASON_GROUPS.find(x => x.re.test(t));
  const r = String(raw || '').trim(), d = String(detail || '').trim();
  if (!r) { const g = d && find(d); return g ? { group: g.group, fault: g.fault } : { group: '기타', fault: false }; }
  const g = find(r);
  const res = g ? { group: g.group, fault: g.fault } : { group: '기타', fault: false };
  if (!res.fault && d && (RETURN_DETAIL_OVERRIDE.includes(res.group) || /판매자 ?부담/.test(r))) {
    const dg = find(d);
    if (dg && dg.fault) return { group: dg.group, fault: true };
  }
  return res;
}

// ---------- 반품·교환 파일 업로드 (데이터 업로드 화면) ----------
// 상반기 가져오기와 같은 키 → 같은 건을 다시 올려도 두 번 저장되지 않음
const retStr = (v) => (v === undefined || v === null ? '' : String(v).trim());
const retDateFromNo = (no) => { const m = retStr(no).match(/(20\d{2})(\d{2})(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; };
const retDate = (v) => { const w = parseWhen(v); return w ? w.key.slice(0, 10) : null; };
const retClean = (t) => { t = retStr(t); return /<|font-|sans-serif|href=/.test(t) ? '' : t.slice(0, 300); };
// 29CM 파일에 '상품명'(·'옵션') 칸을 넣으면 그 상품으로 저장 (주문번호로 찾으면 여러 상품 주문은 어느 상품인지 몰라서, 2026-10-07)
const given29 = (r) => { const n = retStr(r['상품명']); return n ? { given_product: n, given_option: retStr(r['옵션'] || r['옵션명'] || r['옵션정보']) } : {}; };
const RETURN_FORMATS = [
  // 직접 정리한 반품·교환 (공통 양식): 파일로 안 받아지는 건(아임웹 교환 등)을 화면 보고 옮겨 적을 때
  { kind: 'return', label: '직접 정리한 반품·교환 (공통 양식)', headers: ['판매처', '구분', '주문번호', '상품명', '사유'],
    template: ['판매처', '브랜드', '구분', '주문번호', '상품명', '옵션', '수량', '사유', '상세사유', '접수일', '처리상태'],
    map: (r) => {
      const kind = /교환/.test(retStr(r['구분'])) ? '교환' : '반품';
      const no = retStr(r['주문번호']);
      return { key: no ? `${kind}|${no}|${retStr(r['상품명'])}|${retStr(r['옵션'])}` : '',
        brand: normBrand(r['브랜드']), platform: normPlatform(r['판매처']), ret_kind: kind, order_no: no,
        product_name: retStr(r['상품명']), option_text: retStr(r['옵션']), qty: parseInt(r['수량'], 10) || 1,
        reason_raw: retStr(r['사유']), reason_detail: retClean(r['상세사유']), claim_status: retStr(r['처리상태']) || null,
        order_date: retDateFromNo(no), claim_date: retDate(r['접수일']), when: {} };
    } },
  // (29CM에서 그대로 받은 'CS 처리상태' 반품/교환 목록 형식은 2026-10-12 삭제: 사용자가 데일리 정리 파일만 씀)
  // 29CM 데일리 반품·교환 정리 파일 (처리상태·주문번호·반품사유/교환사유·주문자·반품접수일/교환접수일·브랜드, 불량이면 '상세사유' 칸 추가)
  // 같은 반품이 접수→수거중→완료로 여러 날 올라와도 주문번호로 묶여서 한 번만 저장 · 주문자 이름은 읽지 않음
  ...[['반품', '반품사유', '반품접수일'], ['교환', '교환사유', '교환접수일']].map(([kind, col, dateCol]) => ({
    kind: 'return', label: `29CM ${kind} (데일리 정리)`, headers: ['처리상태', '주문번호', col],
    // '상품순번' 칸 = 29CM 정리 버튼(claims29.js)이 한 접수에 상품이 여러 개일 때 붙임 → 2번째 상품부터 따로 저장 (1번째는 예전 키 그대로)
    map: (r) => ({ key: /철회/.test(retStr(r['처리상태'])) || !retStr(r['주문번호']) ? '' : `${kind}|${retStr(r['주문번호'])}${parseInt(r['상품순번'], 10) > 1 ? `|${parseInt(r['상품순번'], 10)}` : ''}`,
      brand: normBrand(r['브랜드']), platform: '29CM', ret_kind: kind, order_no: retStr(r['주문번호']), ...(parseInt(r['수량'], 10) > 0 ? { qty: parseInt(r['수량'], 10) } : {}),
      reason_raw: retStr(r[col]), reason_detail: retClean(r['상세사유'] || r['상세 사유'] || r[`${kind} 상세사유`]), claim_status: retStr(r['처리상태']),
      claim_date: retDate(r[dateCol] || r['접수일']), ...given29(r), needs_product: true, when: {} }),
  })),
  // 아임웹: 주문 내역 중 반품사유가 있는 줄 = 반품 (주문 파일과 칸이 같아서 반품사유 없는 줄은 건너뜀)
  { kind: 'return', label: '아임웹 반품', headers: ['판매채널', '주문번호', '구매수량', '상품명', '반품사유'],
    map: (r) => ({ key: !retStr(r['반품사유']) ? '' : '반품|' + (retStr(r['주문섹션품목번호']) || `${retStr(r['주문번호'])}|${retStr(r['상품명'])}|${retStr(r['옵션명'])}`),
      brand: normBrand(r['판매채널']), platform: '아임웹', ret_kind: '반품', order_no: retStr(r['주문번호']),
      product_name: retStr(r['상품명']), option_text: retStr(r['옵션명']), qty: parseInt(r['구매수량'], 10) || 1,
      reason_raw: retStr(r['반품사유']), reason_detail: retClean(r['반품 상세사유']), claim_status: retStr(r['주문상태']) || null,
      order_date: retDate(r['주문일']) || retDateFromNo(r['주문번호']), when: {} }) },
  // W컨셉 반품 (관리자 반품 목록 다운로드, 2026-10-19): 주문자·수취인·연락처 칸은 읽지 않음 · 옵션은 옵션1~3을 이어 붙임
  { kind: 'return', label: 'W컨셉 반품', headers: ['접수일시', '주문번호', '주문상태', '클레임사유', '상품명'],
    map: (r) => {
      const st = retStr(r['주문상태']); const kind = /교환/.test(st) ? '교환' : '반품';
      const opt = ['옵션1', '옵션2', '옵션3'].map((k) => retStr(r[k])).filter(Boolean).join(' / ');
      return { key: !retStr(r['주문번호']) || /철회|취소/.test(st) ? '' : `${kind}|${retStr(r['주문번호'])}|${retStr(r['상품코드']) || retStr(r['상품명'])}`,
        brand: normBrand(r['브랜드명']), platform: 'W컨셉', ret_kind: kind, order_no: retStr(r['주문번호']),
        product_name: retStr(r['상품명']), option_text: opt, qty: parseInt(r['수량'], 10) || 1,
        reason_raw: retStr(r['클레임사유']), reason_detail: '', claim_status: st || null,
        order_date: retDate(r['결제일시']), claim_date: retDate(r['접수일시']), when: {} };
    } },
  // EQL 클레임 (관리자 다운로드): 클레임구분 = 반품/교환, 철회·취소 상태는 제외 · 주문자·수취인 칸은 읽지 않음 (2026-10-06)
  { kind: 'return', label: 'EQL 반품·교환', headers: ['클레임번호', '주문번호', '클레임구분', '클레임상태', '상품명', '클레임사유'],
    map: (r) => {
      const kind = /교환/.test(retStr(r['클레임구분'])) ? '교환' : '반품';
      const st = retStr(r['클레임상태']);
      return { key: !retStr(r['클레임번호']) || /철회|취소/.test(st) ? '' : `${kind}|${retStr(r['클레임번호'])}`,
        brand: normBrand(r['브랜드']), platform: 'EQL', ret_kind: kind, order_no: retStr(r['주문번호']),
        product_name: retStr(r['상품명']), option_text: retStr(r['옵션']), qty: parseInt(r['클레임수량'], 10) || 1,
        reason_raw: retStr(r['클레임사유']), reason_detail: retClean(r['클레임상세사유']), claim_status: st || null,
        order_date: retDate(r['주문일시']) || retDateFromNo(r['주문번호']), claim_date: retDate(r['신청일시']), when: {} };
    } },
  // 무신사: 환불완료 = 반품, 교환완료 = 교환 (핀카·하타 파일 칸 이름이 조금 다름)
  ...[['사유', '상세 사유'], ['반품사유', '상세사유']].map(([rc, dc], i) => ({
    kind: 'return', label: i ? '무신사 반품·교환 (하타)' : '무신사 반품·교환', headers: ['주문번호', '클레임상태', rc, '상품명', '수량'],
    map: (r) => {
      const st = retStr(r['클레임상태']); const kind = /교환/.test(st) ? '교환' : '반품';
      return { key: retStr(r['주문번호']) ? `${kind}|${retStr(r['주문번호'])}|${retStr(r['상품명'])}` : '', platform: '무신사', ret_kind: kind,
        order_no: retStr(r['주문번호']), product_name: retStr(r['상품명']), qty: parseInt(r['수량'], 10) || 1,
        reason_raw: retStr(r[rc]), reason_detail: retClean(r[dc] || r[dc + ' ']), claim_status: st,
        order_date: retDateFromNo(r['주문번호']), claim_date: retDate(r['요청일시']), when: {} };
    },
  })),
];
// 판매처 주문 파일(아임웹 등)과 칸이 겹치므로 주문 형식보다 먼저 확인
FILE_FORMATS.unshift(...RETURN_FORMATS);

// 29CM 반품·교환: 올려 둔 주문에서 같은 주문번호의 상품 줄을 찾아 채움
//   하타(사방넷) = 상태가 반품…/교환…인 줄, 핀카(오클릭) = 교환은 '교환' 재발송 줄, 그 외 상품이 하나뿐일 때만. 못 찾으면 (상품 확인 불가)
// 아임웹 반품: 같은 반품이 다른 키로 이미 저장돼 있으면 건너뜀 (2026-11-25)
//   키 = 파일에 '주문섹션품목번호' 칸이 있으면 '반품|품목번호', 없으면 '반품|주문번호|상품|옵션' → 두 형식 파일을 섞어 올려
//   10월 반품 40줄이 두 번 저장됐음(옵션 띄어쓰기만 다른 것도). 주문번호·상품·옵션(띄어쓰기 무시)이 같은 줄을 같은 반품으로 봄
async function skipSameImwebReturns(rows) {
  const im = rows.filter(r => r.platform === '아임웹' && r.key && r.order_no);
  if (!im.length) return rows;
  const sp = (s) => String(s || '').replace(/\s/g, '');
  const sig = (kind, no, p, o) => `${kind}|${no}|${sp(p)}|${sp(o)}`;
  const nos = [...new Set(im.map(r => r.order_no))];
  const ex = [];
  for (let i = 0; i < nos.length; i += 200) {
    const { data, error } = await db.from('return_items').select('source_key,kind,order_no,product_name,option_text').eq('platform', '아임웹').in('order_no', nos.slice(i, i + 200));
    if (error) throw error;
    ex.push(...data);
  }
  const fileKeys = new Set(im.map(r => r.key));
  const exKeys = new Set(ex.map(e => e.source_key));
  // 이 파일과 다른 키로 저장된 줄 = 다른 형식 파일로 먼저 올린 같은 반품
  const pool = new Map();
  ex.filter(e => !fileKeys.has(e.source_key)).forEach(e => {
    const k = sig(e.kind, e.order_no, e.product_name, e.option_text);
    pool.set(k, (pool.get(k) || 0) + 1);
  });
  return rows.filter(r => {
    if (r.platform !== '아임웹' || !r.key || !r.order_no || exKeys.has(r.key)) return true;
    const k = sig(r.ret_kind, r.order_no, r.product_name, r.option_text);
    if (!pool.get(k)) return true;
    pool.set(k, pool.get(k) - 1);
    return false;
  });
}

async function prepareReturns(rows) {
  rows = await skipSameImwebReturns(rows);
  const nos = [...new Set(rows.filter(r => r.needs_product).map(r => r.order_no))];
  const lines = [];
  for (let i = 0; i < nos.length; i += 200) {
    const { data, error } = await db.from('order_items').select('brand,order_no,item_no,status,claim_status,product_name,option_text,qty,order_date').in('order_no', nos.slice(i, i + 200));
    if (error) throw error;
    lines.push(...data);
  }
  const byNo = new Map();
  lines.forEach(l => { if (!byNo.has(l.order_no)) byNo.set(l.order_no, []); byNo.get(l.order_no).push(l); });
  const out = [];
  const seen = new Set();
  // 파일에 상품명이 있는 줄: 예전에 '(상품 확인 불가)'로 저장된 같은 접수 건이 있으면 그 줄에 상품만 채우고, 상품이 이미 있으면 건너뜀 (중복 방지)
  const givenRows = rows.filter(r => r.needs_product && r.given_product);
  const existing = new Map();
  for (const r of givenRows) {
    if (existing.has(r.key)) continue;
    const { data } = await db.from('return_items').select('id,product_name,option_text,source_key').eq('platform', '29CM').like('source_key', `${r.key}|%`);
    existing.set(r.key, data || []);
  }
  const fillIds = [], usedIds = new Set();
  rows.forEach(r => {
    if (r.needs_product && r.given_product) {
      const ex = existing.get(r.key) || [];
      const same = ex.find(e => !usedIds.has(e.id) && e.product_name === r.given_product && (e.option_text || '') === (r.given_option || ''));
      if (same) { usedIds.add(same.id); return; }   // 이미 이 상품으로 저장됨
      const blank = ex.find(e => !e.product_name && !fillIds.some(f => f.id === e.id));
      if (blank) { fillIds.push({ id: blank.id, product_name: r.given_product, option_text: r.given_option || null }); return; }
      // 예전에 주문번호로 상품을 찾아 저장한 줄(오클릭 이름이라 글자가 다름)이 남아 있으면 그 줄로 봄
      const matched = ex.find(e => e.product_name && !usedIds.has(e.id));
      if (matched) { usedIds.add(matched.id); return; }
      const key = `${r.key}|p|${r.given_product}|${r.given_option || ''}`;
      if (seen.has(key)) return;
      seen.add(key);
      const l = (byNo.get(r.order_no) || [])[0];
      out.push({ ...r, key, brand: r.brand || (l && l.brand), product_name: r.given_product, option_text: r.given_option || null,
        qty: 1, order_date: (l && l.order_date) || retDateFromNo(r.order_no) });
      return;
    }
    if (!r.needs_product) { out.push(r); return; }
    const all = (byNo.get(r.order_no) || []).filter(l => !r.brand || l.brand === r.brand);
    const kindRe = new RegExp(r.ret_kind);
    let hit = all.filter(l => kindRe.test(l.status || '') && !/회수/.test(l.status || ''));   // 사방넷
    if (!hit.length && r.ret_kind === '교환') hit = all.filter(l => /교환/.test(l.claim_status || '') && l.status === '주문');   // 오클릭 교환 재발송
    if (!hit.length) {
      const items = all.filter(l => !/취소/.test(l.status || '') && !/교환|회수/.test(l.claim_status || ''));
      if (new Set(items.map(l => l.item_no)).size === 1) hit = [items[0]];
    }
    const uniq = [...new Map(hit.map(l => [`${l.item_no}|${l.product_name}|${l.option_text}`, l])).values()];
    (uniq.length ? uniq : [null]).forEach((l, i) => {
      const key = `${r.key}|${l ? l.item_no || l.product_name : 'x'}|${i}`;
      if (seen.has(key)) return;   // 한 주문에 반품 줄이 여러 개인 파일
      seen.add(key);
      out.push({ ...r, key, brand: r.brand || (l && l.brand), product_name: l ? l.product_name : null, option_text: l ? l.option_text : null,
        qty: l ? l.qty || 1 : 1, order_date: (l && l.order_date) || retDateFromNo(r.order_no) });
    });
  });
  for (const f of fillIds) {
    const { error } = await db.from('return_items').update({ product_name: f.product_name, option_text: f.option_text, category: classifyItem(f.product_name, f.option_text).category }).eq('id', f.id);
    if (error) throw error;
  }
  return out;
}

const RETURN_UPLOAD = {
  table: 'return_items',
  linkProducts: false,
  prepare: prepareReturns,
  toRow: (r) => {
    const { group, fault } = returnReasonGroup(r.reason_raw, r.reason_detail);
    return {
      kind: r.ret_kind, order_no: r.order_no || null, product_name: r.product_name || null, option_text: r.option_text || null, qty: r.qty || 1,
      reason_raw: r.reason_raw || null, reason_detail: r.reason_detail || null, reason_group: group, is_fault: fault,
      // 접수일 칸이 없는 파일(아임웹 등)은 데일리 파일 = 전일 접수 건 → 올린 날의 전날로 (2026-10-01 사용자 확인)
      claim_status: r.claim_status || null, order_date: r.order_date || null, claim_date: r.claim_date || toISODate(addDays(new Date(), -1)),
      category: classifyItem(r.product_name, r.option_text).category,
    };
  },
  // 새로 저장된 과실 반품·교환(불량·파손·오배송·누락) → VOC 접수 (2026-10-02 사용자 요청, 리뷰와 같은 방식)
  afterInsert: async (newRows, app) => {
    const created = await faultReturnsToVoc(newRows, app.products);
    if (!created) return null;
    app.setCases(prev => [...created, ...prev]);
    return <>📝 과실 반품·교환(불량·파손·오배송·누락) <b>{created.length}건</b>을 VOC 접수로 등록했어요{pastVocNote(created)}. <a href="#/voc-list">VOC 목록</a>에서 사진과 처리 내용을 채워주세요.</>;
  },
};

const RETURN_VOC_NOTE = '반품·교환 자동 등록';
const RETURN_PLATFORM_TO_VOC = { '아임웹': '자사몰', '카페24': '자사몰' };
// 과실 반품·교환 한 건 → VOC 접수. 같은 주문번호 VOC가 이미 있으면(해피톡·게시판으로 먼저 접수 등) 건너뜀
async function faultReturnsToVoc(rows, products) {
  const src = rows.filter(r => r.is_fault);
  if (!src.length) return null;
  const orderNos = [...new Set(src.map(r => r.order_no).filter(Boolean))];
  const known = new Set();
  for (let i = 0; i < orderNos.length; i += 200) {
    const { data } = await db.from('voc_cases').select('order_no').in('order_no', orderNos.slice(i, i + 200));
    (data || []).forEach(v => known.add(v.order_no));
  }
  // 같은 파일 안 같은 주문 여러 줄(세트 구성품 등) = VOC 1건 (2026-12-18 사용자: 미니어처 베딩 세트 7줄 → VOC 7건이었음)
  const groups = new Map();
  src.filter(r => !r.order_no || !known.has(r.order_no)).forEach((r, i) => {
    const k = r.order_no || `#${i}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(r);
  });
  const vocRows = [...groups.values()].map(g => {
    if (g.length === 1) return g[0];
    const uniq = a => [...new Set(a.filter(Boolean))];
    const opts = uniq(g.map(r => cleanOption(r.option_text)));
    const names = uniq(g.map(r => r.product_name));
    const mis = g.find(r => r.reason_group === '오배송·누락');
    return { ...(mis || g[0]),
      product_name: names.length > 1 ? `${names[0]} 외 ${names.length - 1}개` : names[0],
      option_text: opts.length ? `${g.length}줄: ${opts.join(' · ')}` : null };
  }).map(r => {
    const misship = r.reason_group === '오배송·누락';
    const text = `${r.reason_raw || ''} ${r.reason_detail || ''}`;
    return {
      received_date: r.claim_date || today(),
      brand: r.brand,
      platform: RETURN_PLATFORM_TO_VOC[r.platform] || r.platform,
      order_no: r.order_no || null,
      product_id: findReviewProductId(r.product_name, r.brand, products),
      product_name: r.product_name || '(상품 확인 불가)',
      option_text: cleanOption(r.option_text) || null,   // 반품 파일의 옵션, 없으면 아래 fillVocOptions가 주문 파일에서 찾음
      voc_type: misship ? '오배송/누락' : '품질',
      // 출고 오류 원인 (2026-12-14 사용자): 누락 말이면 '구성 누락', 아니면 '물류 오출고'로 두고 오매칭으로 확인되면 VOC에서 '오매칭'으로 바꾸기
      reason_category: misship ? (/누락|빠졌|빠져|안 ?왔|안 ?와/.test(text) && !/오배송|잘못/.test(text) ? '구성 누락' : '물류 오출고') :/얼룩|이염|오염|물빠짐/.test(text) ? '이염/오염/물빠짐' : /박음질|봉제|실밥/.test(text) ? '박음질불량'
        : /지퍼|단추|스냅/.test(text) ? '부자재 불량(지퍼·단추·스냅)' : /프린팅|인쇄/.test(text) ? '프린팅불량' : /구멍|찢|올나감|뜯어짐/.test(text) ? '파손/구멍/올나감' : null,
      consult_method: '사이트접수',   // 판매처 사이트에서 접수한 반품·교환 (사용자가 만든 채널)
      status: '접수',
      reason_detail: `[${r.kind} ${r.reason_group}] ${[r.reason_raw, r.reason_detail].filter(Boolean).join(' / ')}`,
      note: RETURN_VOC_NOTE,
    };
  }).map(withPastVocDone);
  if (!vocRows.length) return null;
  const { data, error } = await db.from('voc_cases').insert(await fillVocOptions(vocRows)).select();
  if (error) throw new Error('과실 반품·교환 VOC 등록 실패: ' + error.message);
  return data;
}

const ORDER_SUMMARY_UNTIL = '2026-06';   // 이 달까지 주문은 order_monthly(요약)에만 있음

// 반품 한 줄 → 같은 주문의 오클릭 상품명 중 실제 반품된 상품 고르기 (2026-12-07 사용자 A안: 판매 상품(색상·사이즈)으로 묶기)
//   주문에 상품이 하나면 그것, 여러 개면 반품 상품명·옵션과 겹치는 단어가 가장 많은 것(동점·0점이면 못 고름 → null)
const SOLD_STOP = new Set(['단품', 'set', '세트', 'colors', 'sizes', 'size', '코튼', '선물패키지포함', '예약배송', '블랙위크', '홀리데이', '29cm', '단독']);
function soldTokens(s) {
  return String(s || '').toLowerCase().replace(/\d+\s*colors?|\d+\s*sizes?/g, ' ').split(/[^0-9a-z가-힣]+/)
    .filter(t => t.length >= 2 && !SOLD_STOP.has(t) && !/^\d+$/.test(t));
}
function pickSoldName(r, names) {
  if (!names || !names.length) return null;
  const uniq = [...new Map(names.filter(Boolean).map(n => [normProductName(n), n])).values()];
  if (uniq.length === 1) return uniq[0];
  // 옵션에 구성품 이름이 그대로 있으면 그것 (예: 아임웹 '미니어처 베딩' 옵션 '베개커버: [솔리드]104883  미니어처 딥퍼플 베개')
  const optNS = String(r.option_text || '').replace(/\s+/g, '').toLowerCase();
  const inOpt = optNS ? uniq.filter(n => { const c = cleanSoldName(n).replace(/\s+/g, '').toLowerCase(); return c.length >= 4 && optNS.includes(c); }) : [];
  if (inOpt.length) return inOpt.sort((a, b) => cleanSoldName(b).length - cleanSoldName(a).length)[0];
  const want = new Set(soldTokens(`${r.product_name} ${r.option_text || ''}`));
  // 점수 = 겹치는 단어 수, 같으면 주문 상품명 단어 중 겹친 비율이 높은 것 (예: '미니어처 딥퍼플 베개' 3/3 > '미니어처 블랙 솔리드 베개' 3/4)
  // 사이즈(주문 'size M' · 끝의 ' L')가 옵션에 따로 있으면 +1 (예: 옵션 '[디자인]브라운 [사이즈]M' → '… 브라운 size M')
  const opt = String(r.option_text || '');
  const sizeOf = (n) => { const m = /size\s*([a-z0-9]+)/i.exec(n) || /\s(XS|S|M|L|XL|XXL)\s*$/i.exec(cleanSoldName(n)); return m ? m[1] : ''; };
  //   단, 옵션의 색상·디자인 단어도 하나는 맞아야 함 (옵션 '민트크림 L'인데 주문엔 '라이트핑크 size L'만 있으면 잘못 붙지 않게)
  const optToks = soldTokens(opt);
  const sizeHit = (n) => { const z = sizeOf(n); const nt = soldTokens(n); return z && optToks.some(t => nt.some(x => x.includes(t) || t.includes(x))) && new RegExp(`(^|[^a-z0-9])${z}([^a-z0-9]|$)`, 'i').test(opt) ? 1 : 0; };
  const scored = uniq.map(n => { const ts = soldTokens(n); const s = ts.filter(t => want.has(t) || [...want].some(w => w.length >= 3 && (t.includes(w) || w.includes(t)))).length + sizeHit(n); return { n, s, f: ts.length ? s / ts.length : 0 }; })
    .sort((a, b) => b.s - a.s || b.f - a.f);
  if (scored[0].s > 0 && (scored[0].s > scored[1].s || scored[0].f > scored[1].f)) return scored[0].n;
  // 세트 상품(매트리스커버+패드, 파자마 셔츠+팬츠 등)은 구성품이 똑같이 맞음 → 구성품이 다 (SET) 줄이면 이름순 첫 구성품으로 (세트 1개 = 구성품 1개씩이라 판매 수가 같음)
  const tied = scored.filter(x => x.s === scored[0].s).map(x => x.n);
  if (scored[0].s > 0 && tied.every(n => /^\s*\(SET\)/i.test(n))) return tied.sort()[0];
  return null;
}
const cleanSoldName = (n) => { let s = String(n || ''), prev; do { prev = s; s = s.replace(/^\s*(\(SET\)|단품\))\s*/i, ''); } while (s !== prev); return s; };

// 판매된 상품 수 (반품·교환율 분모): 취소 뺀 주문
//   상반기 = order_monthly (월·상품별 요약), 7월부터 = order_items (오클릭·사방넷, 품목 번호로 묶음)
async function loadNetOrders(brand, fromYm, toYm) {
  const [monthly, items] = await Promise.all([
    fetchAll(() => db.from('order_monthly').select('ym,platform,product_name,lines,cancels').eq('brand', brand).gte('ym', fromYm).lte('ym', toYm).order('id')),
    fetchAll(() => db.from('order_items').select('platform,order_date,status,claim_status,order_no,item_no,product_name').eq('brand', brand)
      .gte('order_date', `${fromYm}-01`).lte('order_date', toISODate(new Date(Number(toYm.slice(0, 4)), Number(toYm.slice(5)), 0))).order('id')),
  ]);
  // lines = 고른 기간·검색·판매처로 판매 수를 다시 셀 원본 (월·주문일·판매처·상품명·수). 6월까지 요약은 주문일이 없음(day = null → 달 전체)
  const byMonth = {}, byProduct = {}, lines = [];
  const add = (ym, name, n, platform, day = null) => {
    byMonth[ym] = (byMonth[ym] || 0) + n; const k = normProductName(name); if (k) byProduct[k] = (byProduct[k] || 0) + n;
    if (n) lines.push({ ym, day, platform, name: name || '', n });
  };
  // 6월까지 = 요약(판매처 파일), 7월부터 = 오클릭·사방넷. 오클릭에 섞인 6월 예약주문은 요약에 이미 들어 있어 제외
  monthly.forEach(r => { if (r.ym <= ORDER_SUMMARY_UNTIL) add(r.ym, r.product_name, Math.max(0, r.lines - r.cancels), r.platform); });
  const seen = new Set(), cancelled = new Set();
  items.forEach(r => { if (r.status === '취소') cancelled.add(`${r.platform}|${r.order_no}|${r.item_no}`); });
  items.forEach(r => {
    if (r.order_date.slice(0, 7) <= ORDER_SUMMARY_UNTIL) return;
    if (/취소|분실/.test(r.status || '') || (r.claim_status && /교환|회수/.test(r.claim_status))) return;
    const k = r.item_no ? `${r.platform}|${r.order_no}|${r.item_no}` : null;
    if (k && (seen.has(k) || cancelled.has(k))) return;
    if (k) seen.add(k);
    add(r.order_date.slice(0, 7), r.product_name, 1, r.platform, r.order_date.slice(0, 10));
  });
  return { byMonth, byProduct, lines };
}

function ReturnsPage() {
  // 브랜드·기간·검색 = 분석 메뉴 위 공용 조건 줄 (2026-12-07). 고른 기간 그대로: 판매 = 주문일, 반품·교환 = 접수일. 반품·교환은 2026년 1월부터 다 들어 있음
  const af = useAnalysisFilter();
  const { brand, fromYm: from, toYm: to, q } = af;   // from·to = 불러올 달 (YYYY-MM), 실제 거르기는 af.from·af.to (날짜)
  const [rows, setRows] = useState(null);
  const [orders, setOrders] = useState(null);
  const [listPage, setListPage] = useState(1);
  const [listSize, setListSize] = usePageSize('returns-list');
  const [openId, setOpenId] = useState(null);
  const [prodSort, setProdSort] = useState({ key: 'n', asc: false });
  const [prodQ, setProdQ] = useState('');
  const [platform, setPlatform] = useState('');
  const [faultOnly, setFaultOnly] = useState(false);

  // 못 읽으면 '데이터가 없어요'·'판매 수가 없어요'가 아니라 실패 안내 + 다시 불러오기 (2026-12-23)
  const [loadErr, setLoadErr] = useState('');
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let alive = true;
    setRows(null); setOrders(null); setLoadErr('');
    const fail = (e) => { if (alive) setLoadErr(e.message || String(e) || '알 수 없는 오류'); };
    loadReturnItems(brand).then(r => { if (alive) setRows(r); }).catch(fail);
    loadNetOrdersCached(brand, from, to).then(o => { if (alive) setOrders(o); }).catch(fail);
    return () => { alive = false; };
  }, [brand, from, to, again]);

  useEffect(() => { setListPage(1); setOpenId(null); }, [brand, af.from, af.to, platform, faultOnly, q]);
  const monthOf = (r) => (r.order_date || r.claim_date || '').slice(0, 7);   // 주문월 = 판매 상품 맞추기용 (6월까지는 요약이라 못 맞춤)
  const claimMonthOf = (r) => afRetDay(r).slice(0, 7);   // 월별 표 = 접수월

  // 7월부터 반품 = 판매처 상품명, 주문 = 오클릭 이름(색상·사이즈별) → 같은 판매처·주문번호의 주문 상품명을 받아 실제 판매 상품으로 묶음
  const [orderNames, setOrderNames] = useState(null);   // { '판매처|주문번호': [오클릭 상품명...] }
  useEffect(() => {
    if (!rows) return;
    let alive = true;
    setOrderNames(null);
    const nos = [...new Set(rows.filter(r => r.order_no && monthOf(r) > ORDER_SUMMARY_UNTIL && afRetInRange(r, af)).map(r => r.order_no))];
    (async () => {
      const map = {};
      for (let i = 0; i < nos.length; i += 200) {
        const part = await fetchAll(() => db.from('order_items').select('platform,order_no,product_name').eq('brand', brand).in('order_no', nos.slice(i, i + 200)).order('id'));
        part.forEach(o => { const k = `${o.platform}|${o.order_no}`; (map[k] = map[k] || []).push(o.product_name); });
      }
      if (alive) setOrderNames(map);
    })().catch(e => { if (alive) { setOrderNames({}); setLoadErr(e.message || String(e) || '알 수 없는 오류'); } });
    return () => { alive = false; };
  }, [rows, af.from, af.to]);
  const months = [];
  for (let d = parseDate(`${from}-01`); toISODate(d).slice(0, 7) <= to; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) months.push(toISODate(d).slice(0, 7));

  const inPeriod = (rows || []).filter(r => afRetInRange(r, af));
  const platforms = [...new Set(inPeriod.map(r => r.platform))].sort();
  const view = inPeriod.filter(r => (!platform || r.platform === platform) && (!faultOnly || r.is_fault) && afReturnsQ(r, q));
  const ret = view.filter(r => r.kind === '반품').length, exc = view.filter(r => r.kind === '교환').length;
  const fault = view.filter(r => r.is_fault).length;
  // 판매 수(분모): 검색어·판매처를 고르면 그 조건에 맞는 판매 상품만 다시 셈 (과실만 보기는 분모 그대로 = 과실률)
  const narrowed = !!(platform || q.trim());
  const soldByMonth = {}, soldByProduct = {};   // 상품별 판매 수 = 고른 기간만 (판매처·검색은 안 거름)
  if (orders) (orders.lines || []).forEach(o => {
    if (!afSoldInRange(o, af)) return;
    const pk = normProductName(o.name); if (pk) soldByProduct[pk] = (soldByProduct[pk] || 0) + o.n;
    if (platform && o.platform !== platform) return;
    if (q.trim() && !matchQuery(q, o.name)) return;
    soldByMonth[o.ym] = (soldByMonth[o.ym] || 0) + o.n;
  });
  const totalOrders = orders ? months.reduce((a, m) => a + (soldByMonth[m] || 0), 0) : null;
  const listRows = [...view].sort((a, b) => String(b.claim_date || b.order_date || '').localeCompare(String(a.claim_date || a.order_date || '')) || b.id - a.id);
  const listPages = Math.max(1, Math.ceil(listRows.length / listSize));
  const listCur = Math.min(listPage, listPages);
  const ratio = (n, d) => (d ? `${(n / d * 100).toFixed(1)}%` : '-');

  // 상품별
  const prodMap = new Map();
  let unmatched = 0;
  view.forEach(r => {
    // 6월까지 = 판매처 상품명 그대로(주문 요약도 판매처 이름) · 7월부터 = 같은 주문의 실제 판매 상품(오클릭 이름)
    const sold = monthOf(r) > ORDER_SUMMARY_UNTIL ? pickSoldName(r, orderNames && orderNames[`${r.platform}|${r.order_no}`]) : null;
    if (monthOf(r) > ORDER_SUMMARY_UNTIL && orderNames && !sold) unmatched++;
    // 세트의 '패키지박스' 구성품으로 맞으면 = 세트 전체 판매 수 → 이름은 판매처 상품명 + (세트 전체)
    const name = sold ? (/패키지박스/.test(sold) ? `${r.product_name} (세트 전체)` : cleanSoldName(sold)) : r.product_name || '(상품 확인 불가)';
    const k = normProductName(sold || r.product_name) || '(상품 확인 불가)';
    if (!prodMap.has(k)) prodMap.set(k, { name, listing: sold ? r.product_name : '', category: r.category, ret: 0, exc: 0, fault: 0, reasons: {}, matched: !!sold || monthOf(r) <= ORDER_SUMMARY_UNTIL });
    const p = prodMap.get(k);
    if (r.kind === '반품') p.ret++; else p.exc++;
    if (r.is_fault) p.fault++;
    p.reasons[r.reason_group] = (p.reasons[r.reason_group] || 0) + 1;
    p.raw = (p.raw || '') + ' ' + (r.reason_raw || '') + ' ' + (r.reason_detail || '');
    p.key = k;
  });
  const allProducts = [...prodMap.values()].map(p => {
    const sold = orders && p.key ? soldByProduct[p.key] || 0 : 0;
    return { ...p, n: p.ret + p.exc, sold, rate: sold ? (p.ret + p.exc) / sold : -1 };
  });
  // 표 정렬 (칸 머리 클릭, 같은 칸 다시 누르면 오름·내림 바뀜) · 표 검색 = 상품명·사유
  const SORT_VAL = { n: p => p.n, sold: p => p.sold, ret: p => p.ret, exc: p => p.exc, rate: p => p.rate, fault: p => p.fault };
  const prodFound = allProducts.filter(p => matchQuery(prodQ, p.name, p.listing, p.category, Object.keys(p.reasons), p.raw));
  const products = prodFound.sort((a, b) => ((SORT_VAL[prodSort.key](b) - SORT_VAL[prodSort.key](a)) * (prodSort.asc ? -1 : 1)) || b.n - a.n).slice(0, 30);
  const sortTh = (key, label) => (
    <th className="num" style={{ cursor: 'pointer', whiteSpace: 'nowrap' }} title="눌러서 정렬"
      onClick={() => setProdSort(s => ({ key, asc: s.key === key ? !s.asc : false }))}>
      {label}{prodSort.key === key ? (prodSort.asc ? ' ▲' : ' ▼') : <span className="muted"> ↕</span>}
    </th>
  );

  return (
    <>
      <PageHeader title="반품·교환 분석" desc={`${brand} · ${af.from} ~ ${af.to}${q ? ` · '${q}'` : ''} · 반품·교환율 = 그 기간 접수된 반품·교환 ÷ 그 기간 주문된 판매 상품 수(취소 제외) · 조건은 위 줄에서`} />
      <div className="filters">
        <select className="input" style={{ width: 'auto' }} value={platform} onChange={e => setPlatform(e.target.value)}>
          <option value="">판매처 전체</option>{platforms.map(p => <option key={p}>{p}</option>)}
        </select>
        <label className={`chip ${faultOnly ? 'chip-red' : ''}`} style={{ cursor: 'pointer', display: 'inline-flex', gap: 4, alignItems: 'center' }}>
          <input type="checkbox" checked={faultOnly} onChange={e => setFaultOnly(e.target.checked)} style={{ width: 'auto' }} /> 과실만
        </label>
      </div>

      {loadErr ? <LoadError what="반품·교환·주문 데이터" error={loadErr} onRetry={() => setAgain(n => n + 1)} /> : !rows ? <div className="empty">불러오는 중...</div> : !inPeriod.length ? (
        <div className="empty">이 기간에 반품·교환 데이터가 없어요. (2026년 1월부터 들어 있어요)</div>
      ) : (
        <>
          <div className="grid grid-kpi">
            <div className="kpi"><div className="kpi-label">반품</div><div className="kpi-value">{ret.toLocaleString()}</div><div className="kpi-sub">건 (상품 기준)</div></div>
            <div className="kpi"><div className="kpi-label">교환</div><div className="kpi-value">{exc.toLocaleString()}</div><div className="kpi-sub">건</div></div>
            <div className="kpi"><div className="kpi-label">과실 (불량·파손·오배송·누락)</div><div className="kpi-value">{fault.toLocaleString()}</div><div className="kpi-sub">반품·교환 중 {ratio(fault, ret + exc)}</div></div>
            <div className="kpi"><div className="kpi-label">{faultOnly ? '과실률' : '반품·교환율'}</div><div className="kpi-value">{ratio(ret + exc, totalOrders)}</div>
              <div className="kpi-sub">{totalOrders === null ? '판매 수 불러오는 중...'
                : !totalOrders ? (q.trim() ? '판매 상품명에 없는 검색어(사유 등)라 계산 못 해요' : '이 조건의 판매 수가 없어요')
                : `판매 ${totalOrders.toLocaleString()}개 기준${narrowed ? ' (검색·판매처에 맞는 상품만)' : ''}`}</div></div>
          </div>

          <div className="grid grid-2w" style={{ marginTop: 16 }}>
            <div className="card">
              <div className="card-title">사유별 <small>빨강 = 과실</small></div>
              {RETURN_GROUP_ORDER.map(g => ({ g, n: view.filter(r => r.reason_group === g).length, fault: RETURN_REASON_GROUPS.some(x => x.group === g && x.fault) }))
                .filter(x => x.n).sort((a, b) => b.n - a.n).map(x => (
                  <div className="bar-row" key={x.g}>
                    <span className="bar-label">{x.g}</span>
                    <div className="bar-track"><div className="bar-fill" style={{ width: `${x.n / view.length * 100}%`, background: x.fault ? 'var(--danger)' : 'var(--accent)' }} /></div>
                    <span className="bar-value">{x.n} <small className="muted">{ratio(x.n, view.length)}</small></span>
                  </div>
                ))}
            </div>
            <div className="card">
              <div className="card-title">판매처별</div>
              <Bars items={countBy(view, r => r.platform)} />
            </div>
          </div>

          <div className="card" style={{ marginTop: 16, padding: 0 }}>
            <div className="card-title" style={{ padding: '18px 20px 4px' }}>월별 <small>판매 = 주문월, 반품·교환 = 접수월 · 고른 기간 안의 날짜만</small></div>
            <div className="table-wrap">
              <table className="table report-table">
                <thead><tr><th>월</th><th className="num">판매 상품 수</th><th className="num">반품</th><th className="num">교환</th><th className="num">반품·교환율</th><th className="num">과실</th><th className="num">과실률</th></tr></thead>
                <tbody>
                  {months.map(m => {
                    const rs = view.filter(r => claimMonthOf(r) === m);
                    const o = orders ? soldByMonth[m] || 0 : null;
                    const f = rs.filter(r => r.is_fault).length;
                    return (
                      <tr key={m}>
                        <td>{m.replace('-', '.')}</td>
                        <td className="num">{o === null ? '...' : o ? o.toLocaleString() : '-'}</td>
                        <td className="num">{rs.filter(r => r.kind === '반품').length.toLocaleString()}</td>
                        <td className="num">{rs.filter(r => r.kind === '교환').length.toLocaleString()}</td>
                        <td className="num">{faultOnly ? '-' : ratio(rs.length, o)}</td>
                        <td className="num">{f.toLocaleString()}</td>
                        <td className="num">{ratio(f, o)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card" style={{ marginTop: 16, padding: 0 }}>
            <div className="card-title" style={{ padding: '18px 20px 4px', display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
              <span>반품·교환 많은 상품 <small>{prodQ.trim() ? `찾은 ${prodFound.length}개 중 ` : ''}상위 30개 · 실제 판매 상품(색상·사이즈)별 · 율 = 이 상품 반품·교환 ÷ 판매 수 · 칸 머리를 누르면 정렬
                {!orderNames ? ' · 상품 맞추는 중...' : unmatched ? ` · 주문에서 상품을 못 고른 ${unmatched}건은 판매처 상품명으로 따로 (판매 '-')` : ''}</small></span>
              <input className="input" style={{ maxWidth: 220, marginLeft: 'auto' }} value={prodQ} onChange={e => setProdQ(e.target.value)} placeholder="표에서 상품명·사유 찾기" />
            </div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>상품</th><th>대분류</th>{sortTh('sold', '판매')}{sortTh('ret', '반품')}{sortTh('exc', '교환')}{sortTh('rate', '율')}{sortTh('fault', '과실')}<th>주요 사유</th></tr></thead>
                <tbody>
                  {!products.length && <tr><td colSpan={8} className="muted">찾는 상품이 없어요.</td></tr>}
                  {products.map(p => {
                    const sold = p.sold;
                    const top = Object.entries(p.reasons).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([g, n]) => `${g} ${n}`).join(' · ');
                    return (
                      <tr key={p.key || p.name}>
                        <td><div className="clamp-2" title={p.listing ? `판매처 상품명: ${p.listing}` : p.name}>{p.name}</div>
                          {p.listing ? <div className="muted" style={{ fontSize: 12, maxWidth: 360, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.listing}</div> : null}</td>
                        <td>{p.category || '-'}</td>
                        <td className="num">{sold ? sold.toLocaleString() : '-'}</td>
                        <td className="num">{p.ret}</td>
                        <td className="num">{p.exc}</td>
                        <td className="num">{sold ? ratio(p.ret + p.exc, sold) : '-'}</td>
                        <td className="num">{p.fault ? <b style={{ color: 'var(--danger)' }}>{p.fault}</b> : 0}</td>
                        <td className="muted">{top}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card" style={{ marginTop: 16, padding: 0 }}>
            <div className="card-title" style={{ padding: '18px 20px 4px' }}>반품·교환 목록 <small>{listRows.length.toLocaleString()}건 · 최근 접수 순 · 줄을 누르면 고객이 쓴 사유 전체</small></div>
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>접수일</th><th>판매처</th><th>구분</th><th>상품</th><th>사유</th><th>고객 상세 사유</th><th>상태</th></tr></thead>
                <tbody>
                  {listRows.slice((listCur - 1) * listSize, listCur * listSize).map(r => {
                    const open = openId === r.id;
                    return (
                      <tr key={r.id} onClick={() => setOpenId(open ? null : r.id)} style={{ cursor: 'pointer' }}>
                        <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(r.claim_date || r.order_date)}</td>
                        <td>{r.platform}</td>
                        <td>{r.kind}</td>
                        <td><div className={open ? '' : 'clamp-2'} title={r.product_name}>{r.product_name || '(상품 확인 불가)'}{r.option_text ? <small className="muted"> · {r.option_text}</small> : null}</div></td>
                        <td style={{ whiteSpace: 'nowrap' }}>{r.is_fault ? <b style={{ color: 'var(--danger)' }}>{r.reason_group}</b> : r.reason_group}<div className="muted" style={{ fontSize: 12 }}>{r.reason_raw}</div></td>
                        <td><div className={open ? '' : 'clamp-2'}>{r.reason_detail || <span className="muted">-</span>}</div></td>
                        <td className="muted" style={{ whiteSpace: 'nowrap' }}>{r.claim_status || '-'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div style={{ padding: '0 16px 16px' }}><Pager page={listCur} pages={listPages} onChange={setListPage} size={listSize} onSize={setListSize} /></div>
          </div>
        </>
      )}
    </>
  );
}
