// CS 데일리 리포트 (슬랙 공유용 이미지): 저장된 CS 데일리 숫자 + 그날 접수된 VOC(사진 포함)
// 이미지로 복사해서 슬랙에 바로 붙여넣거나 PNG로 저장

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

// VOC 사진을 이미지로 찍을 수 있게 같은 출처(blob) 주소로 바꿔 둠
function useReportPhotos(paths) {
  const [urls, setUrls] = useState({});
  const key = paths.join('|');
  useEffect(() => {
    if (!paths.length) { setUrls({}); return; }
    let alive = true;
    const made = [];
    db.storage.from(PHOTO_BUCKET).createSignedUrls(paths, 3600).then(async ({ data, error }) => {
      const out = {};
      if (error) out.__failed = true;   // 사진 주소를 못 받음 → 리포트 위에 안내 (이미지 칸이 조용히 '-'로 남지 않게, 2026-12-23)
      for (const d of data || []) {
        if (!d.signedUrl) continue;
        try { const b = await (await fetch(d.signedUrl)).blob(); out[d.path] = URL.createObjectURL(b); made.push(out[d.path]); }
        catch { out[d.path] = d.signedUrl; }
      }
      if (alive) setUrls(out);
    }).catch(() => { if (alive) setUrls({ __failed: true }); });
    return () => { alive = false; made.forEach(u => URL.revokeObjectURL(u)); };
  }, [key]);
  return urls;
}

function DailyReportPanel({ date: startDate, onClose }) {
  const { daily, cases, setCases, productById } = useApp();
  const toast = useToast();
  const ref = useRef(null);
  const [busy, setBusy] = useState('');
  const [editText, setEditText] = useState(false);   // ✏️ 글자 고치기 (2026-10-15): 리포트 글자를 바로 고침, 이번 이미지에만 (저장 안 됨)
  // ◀ ▶ 로 지난 리포트 넘겨 보기 (보고일은 평일만: 토·일 건너뜀). 저장된 숫자로 다시 만들어서 보여줌
  const [date, setDate] = useState(startDate);
  const shiftDay = (n) => {
    let x = addDays(parseDate(date), n);
    while (x.getDay() === 0 || x.getDay() === 6) x = addDays(x, n);
    setDate(toISODate(x));
  };
  const [from, to] = dataRangeOf(date);
  const d = parseDate(date);
  // 전체 / 핀카만 / 하타만 (고른 브랜드만 이미지에 들어감)
  const [only, setOnly] = useState('');
  const brands = only ? [only] : ['핀카', '하타'];
  const titleBrand = only === '핀카' ? 'FINCA' : only === '하타' ? 'HaTA' : 'FINCA / HaTA';
  // 숫자 = 리포트를 열 때 DB에서 새로 읽은 그 보고일 줄(extra.fresh) · 못 읽었으면 이 창이 갖고 있던 값 + 위에 안내
  const rowsOf = (brand) => ((extra && extra.fresh) || (daily || []).filter(r => r.report_date === date)).filter(r => r.brand === brand);
  // 처리 구분 '해당 없음'으로 이미 끝낸 VOC(VOC로 볼 일이 아니라고 판단한 건)만 리포트에서 뺌 (2026-10-28 사용자 요청)
  //   '해당 없음'이어도 접수·확인중이면 보여 줌 (반품·교환 없이 재고 검수하는 건 등, 2026-10-29: 4건 중 2건만 보였음)
  const dayVoc = (brand) => cases.filter(c => c.brand === brand && c.received_date >= from && c.received_date <= to &&
    !(c.handling === '해당 없음' && !['접수', '확인중'].includes(c.status || '접수')));
  const hiddenOf = (brand) => dayVoc(brand).filter(c => isHiddenInReport(c, productById)).length;
  const vocOf = (brand) => dayVoc(brand).filter(c => !isHiddenInReport(c, productById))
    .sort((a, b) => (a.received_date || '').localeCompare(b.received_date || ''));
  const photoPaths = brands.flatMap(b => vocOf(b).map(c => (c.photos || [])[0]).filter(Boolean));
  const photos = useReportPhotos(photoPaths);
  // 게시판(재입고는 최근 7일 누적도)·리뷰: 액션(리오더·상품 개선)으로 이어지게 리포트에 같이 보여줌
  const week0 = toISODate(addDays(parseDate(to), -6));
  // 리포트를 열 때·날짜를 넘길 때마다 DB에서 새로 읽음 (2026-12-23): 게시판·리뷰·해피톡 + 그 보고일 CS 데일리 숫자 + 그 기간 VOC
  //   · 이 창을 연 뒤 다른 창·다른 사람이 저장한 숫자·VOC(사진·처리 내용)가 빠진 옛 리포트가 나가지 않게
  //   · 못 읽은 것은 failed에 이름을 담아 위쪽 빨간 안내 + 그 상자에 ⚠️ (예전엔 '문의 0건·리뷰가 없어요'로 그대로 찍혔음)
  const [extra, setExtra] = useState(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let alive = true;
    setExtra(null);   // 다 읽기 전에는 '불러오는 중' (이전 날짜 내용이 남은 채로 복사되지 않게)
    const s = (d) => `${d}T00:00:00+09:00`, e = (d) => `${d}T23:59:59+09:00`;
    const failed = [];
    const safe = (name, p) => p.catch(() => { failed.push(name); return null; });
    Promise.all([
      safe('게시판', fetchAll(() => db.from('board_items').select('id,brand,platform,product_name,title,content,inquiry_type,written_at').gte('written_at', s(week0 < from ? week0 : from)).lte('written_at', e(to)).order('id'))),
      safe('리뷰', fetchAll(() => db.from('review_items').select('brand,platform,product_name,rating,content,written_at,check_status').gte('written_at', s(from)).lte('written_at', e(to)).order('id'))),
      // 해피톡 상담 (🎧 해피톡에 넣은 것, 2026-10-28)
      safe('해피톡', fetchAll(() => db.from('happytalk_items').select('brand,written_at,ht_type,product_name,content,answer,hint').gte('written_at', s(from)).lte('written_at', e(to)).order('id'))),
      safe('CS 데일리 숫자', fetchAll(() => db.from('cs_daily').select('*').eq('report_date', date).order('id'))),
      safe('VOC', fetchAll(() => db.from('voc_cases').select('*').gte('received_date', from).lte('received_date', to).order('id'))),
    ]).then(([boards, reviews, happytalk, fresh, vocs]) => {
      if (!alive) return;
      // 그 기간 VOC를 방금 읽은 것으로 바꿔 끼움 (다른 창에서 지운 건은 빠지고, 순서는 처음 불러올 때와 같게 접수일·번호 최신순)
      if (vocs) setCases(prev => [...prev.filter(c => !(c.received_date >= from && c.received_date <= to)), ...vocs]
        .sort((a, b) => String(b.received_date || '').localeCompare(String(a.received_date || '')) || b.id - a.id));
      setExtra({ boards: boards || [], reviews: reviews || [], happytalk: happytalk || [], fresh, failed });
    });
    return () => { alive = false; };
  }, [date, from, to, week0, again]);
  const failed = [...((extra && extra.failed) || []), ...(photos.__failed ? ['VOC 사진'] : [])];
  // 못 읽은 것이 있으면 이미지를 만들기 전에 한 번 물어봄
  const okToCapture = () => !failed.length || confirm(`불러오지 못한 것이 있어요: ${failed.join(' · ')}\n이대로 이미지를 만들면 그 부분이 비거나 옛 값으로 나가요. 그래도 만들까요?\n(취소 → '🔄 다시 불러오기'를 눌러 주세요)`);

  // 오늘 보고일 리포트를 복사·저장하면 메인 '오늘 할 일' ③에 ✓ (이 PC 기준)
  const markReportDone = () => { if (date === today()) try { localStorage.setItem('dailyReportDone', date); } catch {} };
  const capture = async () => {
    if (document.activeElement) document.activeElement.blur();
    const canvas = await html2canvas(ref.current, { scale: 2, backgroundColor: '#ffffff', useCORS: true, onclone: (doc) => doc.querySelectorAll('.dr-editing').forEach(el => el.classList.remove('dr-editing')) });
    return new Promise(res => canvas.toBlob(res, 'image/png'));
  };
  const copy = async () => {
    if (!okToCapture()) return;
    setBusy('이미지 만드는 중...');
    try {
      const blob = await capture();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      markReportDone();
      toast('📋 복사했어요 · 슬랙 입력창에 Ctrl+V 로 붙여넣으세요');
    } catch (e) { toast('❌ 복사하지 못했어요. PNG 저장을 써주세요 (' + (e.message || e) + ')', 'err'); }
    finally { setBusy(''); }
  };
  const save = async () => {
    if (!okToCapture()) return;
    setBusy('이미지 만드는 중...');
    try {
      const blob = await capture();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = `CS데일리리포트_${only ? only + '_' : ''}${date}.png`; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      markReportDone();
    } catch (e) { toast('❌ PNG로 저장하지 못했어요 (' + (e.message || e) + ')', 'err'); }
    finally { setBusy(''); }
  };
  const slackText = `[${titleBrand} CS 데일리 리포트]\n${date.replace(/-/g, '.')} ${WEEKDAY[d.getDay()]}요일 (전일 접수 기준 · ${dataLabel(date)})`;

  return (
    <div className="overlay" {...overlayClose(onClose)}>
      <div className="panel panel-wide" onClick={e => e.stopPropagation()}>
        <div className="panel-head">
          <h2>데일리 리포트 · 슬랙 공유</h2>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <button className="btn btn-sm" onClick={() => shiftDay(-1)} title="전 보고일">◀</button>
              <b style={{ minWidth: 92, textAlign: 'center' }}>{fmtDate(date)} ({WEEKDAY[parseDate(date).getDay()]})</b>
              <button className="btn btn-sm" onClick={() => shiftDay(1)} disabled={date >= today()} title="다음 보고일">▶</button>
            </span>
            <Segmented options={[{ key: '', label: '전체' }, { key: '핀카', label: '핀카' }, { key: '하타', label: '하타' }]} value={only} onChange={setOnly} />
            <button className="btn btn-primary" onClick={copy} disabled={!!busy || !extra}>📋 이미지 복사</button>
            <button className="btn" onClick={save} disabled={!!busy || !extra}>⬇ PNG 저장</button>
            <button className="btn" onClick={async () => { await navigator.clipboard.writeText(slackText); toast('📋 제목 글을 복사했어요'); }}>📝 제목 글 복사</button>
            <button className={`btn btn-sm${editText ? ' btn-primary' : ''}`} onClick={() => setEditText(v => !v)} title="리포트 글자를 눌러 바로 고쳐요 (이번 이미지에만, 저장 안 됨)">{editText ? '✅ 고치기 끝' : '✏️ 글자 고치기'}</button>
            <button className="btn btn-sm" onClick={onClose}>닫기</button>
          </div>
        </div>
        {failed.length > 0 && (
          <div className="card" style={{ marginBottom: 10, padding: '10px 14px', color: 'var(--danger)', borderColor: 'var(--danger)' }}>
            ⚠️ <b>불러오지 못한 것: {failed.join(' · ')}</b> — 0건이라는 뜻이 아니에요. 이대로 보내면 그 부분이 비거나 옛 값으로 나가요.
            <button className="btn btn-sm" style={{ marginLeft: 10 }} onClick={() => setAgain(n => n + 1)}>🔄 다시 불러오기</button>
          </div>
        )}
        <div className="hint" style={{ marginBottom: 10 }}>{busy || (!extra ? '⏳ 최신 숫자·VOC·게시판·리뷰를 불러오는 중이에요...' : editText
          ? '✏️ 리포트 글자를 눌러 바로 고치세요. 고친 내용은 이번 이미지에만 들어가고 저장되지 않아요 (날짜·브랜드를 바꾸면 원래대로). 상품 미지정은 게시판에서 상품을 넣으면 다음부터 자동으로 나와요.'
          : '저장된 CS 데일리 숫자와 그날 접수된 VOC로 만들어요. 숫자를 고쳤다면 먼저 저장해 주세요. 슬랙: 제목 글 붙여넣기 → 이미지 붙여넣기(Ctrl+V) · 재입고 상품 줄을 누르면 그 글을 봐요')}</div>
        <div style={{ overflowX: 'auto' }}>
          <div ref={ref} key={`${date}|${only}`} className={`dr${editText ? ' dr-editing' : ''}`} contentEditable={editText} suppressContentEditableWarning>
            <div className="dr-head">
              <div><div className="dr-title">{titleBrand} CS 데일리 리포트</div>
                <div className="dr-sub">{date.replace(/-/g, '.')} ({WEEKDAY[d.getDay()]}) · 전일 접수 기준 · 데이터 {dataLabel(date)}</div></div>
            </div>
            {brands.map(b => <DailyReportBrand key={b} brand={b} rows={rowsOf(b)} vocs={vocOf(b)} hidden={hiddenOf(b)} photos={photos} productById={productById}
              extra={extra} from={from} to={to} week0={week0} />)}
          </div>
        </div>
      </div>
    </div>
  );
}

// 재입고 문의 글에서 고객이 찾는 색상·사이즈 뽑기 (2026-10-13 사용자 요청: 상품명만으론 어떤 색을 리오더할지 모름)
//   게시판 파일엔 옵션 칸이 비어 있고 본문에 "버건디 q/k 재입고되나요?"처럼 적혀 있음 → 색 단어 사전으로 찾음
//   붙어 있는 색·무늬는 한 덩어리로 (네이비도트, 차콜브라운, 딥와인) · 사전에 없는 색은 못 찾음 → 필요하면 여기에 추가
const RESTOCK_COLORS = ['딥퍼플', '딥와인', '딥버건디', '딥네이비', '딥그린', '버건디', '와인', '퍼플', '라일락', '라벤더', '플럼', '핑크', '로즈', '마젠타', '체리', '스트로베리', '레드', '코랄', '오렌지', '옐로우', '레몬', '버터', '머스타드', '베이지', '크림', '아이보리', '화이트', '그레이', '차콜', '블랙', '네이비', '블루', '스카이', '틸', '민트', '그린', '올리브', '카키', '브라운', '초콜릿', '초코', '모카', '카멜', '골드', '실버'];
const RESTOCK_PATTERNS = ['도트', '스트라이프', '체크', '깅엄', '플라워', '솔리드', '레오파드'];
const COLOR_RE = new RegExp(`(?:${RESTOCK_COLORS.join('|')})+(?:${RESTOCK_PATTERNS.join('|')})?`, 'g');
const SIZE_RES = [[/(?:^|[^a-z])ss(?![a-z])|슈퍼\s*싱글/i, 'SS'], [/q\s*\/?\s*k|퀸\s*\/?\s*킹/i, 'Q/K'], [/(?:^|[^a-z])q(?![a-z/])|퀸/i, 'Q'], [/킹/i, 'K'],
  [/엑스\s*라지|(?:^|[^a-z])xl(?![a-z])/i, 'XL'], [/(?<!엑스\s?)라지|(?:^|[^a-z])l(?![a-z])/i, 'L'], [/미디움|(?:^|[^a-z])m(?![a-z])/i, 'M'], [/스몰|(?:^|[^a-z])s(?![a-z])/i, 'S'], [/라이트/, '라이트'], [/스탠다드/, '스탠다드'], [/전\s*사이즈/, '전 사이즈']];
// 세트 상품에서 고객이 찾는 단품 (차렵이불 세트인데 "딥퍼플 배게"를 찾는 경우 등, 2026-10-14) · 상품명에 이미 있는 품목은 안 붙임
const RESTOCK_ITEMS = [[/베개\s*커버|배게\s*커버|베개|배게/, '베개', /베개|배게/], [/매트리스\s*커버|매트\s*커버|매트리그\s*커버/, '매트리스커버', /매트리스\s*커버/], [/패드/, '패드', /패드/],
  [/차렵\s*이불|이불/, '이불', /이불/], [/베개\s*솜|베개솜/, '베개솜', /베개\s*솜/], [/러그/, '러그', /러그/], [/쿠션/, '쿠션', /쿠션/]];
function restockWants(text, productName) {
  const t = String(text || '');
  const colors = [...new Set((t.replace(/\s+/g, '').match(COLOR_RE) || []))];
  const sizes = []; SIZE_RES.forEach(([re, label]) => { if (re.test(t) && !(label === 'Q' && sizes.includes('Q/K')) && !(label === 'K' && sizes.includes('Q/K'))) sizes.push(label); });
  const pn = String(productName || '');
  const items = RESTOCK_ITEMS.filter(([re, , own]) => re.test(t) && !own.test(pn)).map(([, label]) => label).filter((l, i, a) => !(l === '베개' && a.includes('베개솜')));
  return { colors, sizes, items };
}

// 리포트용 요약: 게시판 유형·재입고 상품(오늘 + 7일 누적)·리뷰 긍정/부정 비중과 많이 나온 말·액션 포인트
function reportInsights(brand, extra, vocs, from, to, week0, productById) {
  if (!extra) return null;
  const day = (w) => toISODate(new Date(w));
  const inDay = (w) => { const d = day(w); return d >= from && d <= to; };
  const boards = extra.boards.filter(r => r.brand === brand && r.inquiry_type !== ANSWER_TYPE && !isStaffAnswer(r.content));
  const today = boards.filter(r => inDay(r.written_at));
  const types = BOARD_TYPE_NAMES.map(t => ({ t, n: today.filter(r => r.inquiry_type === t).length })).filter(x => x.n).sort((a, b) => b.n - a.n);
  // 재입고: 상품별 (이름 앞 말머리 빼고 묶음)
  const restock = new Map();
  boards.filter(r => r.inquiry_type === '재입고' && day(r.written_at) >= week0).forEach(r => {
    const k = normProductName(r.product_name) || '(상품 미지정)';
    if (!restock.has(k)) restock.set(k, { name: r.product_name || '(상품 미지정)', week: 0, today: 0, wants: new Map(), ids: [] });
    const x = restock.get(k); x.week++; if (inDay(r.written_at)) x.today++;
    x.ids.push(r.id);
    // 고객이 찾는 색·사이즈 (색이 있으면 '버건디 Q/K', 사이즈만 있으면 'SS')
    const w = restockWants(`${r.title || ''} ${r.content || ''}`, r.product_name);
    const rest = [...w.items, ...w.sizes];
    const labels = w.colors.length ? w.colors.map(c => [c, ...rest].join(' ')) : rest.length ? [rest.join(' ')] : [];
    labels.forEach(l => x.wants.set(l, (x.wants.get(l) || 0) + 1));
  });
  const restockTop = [...restock.values()].sort((a, b) => b.today - a.today || b.week - a.week).slice(0, 5)
    .map(x => ({ ...x, wantText: [...x.wants.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([l, n]) => (n > 1 ? `${l} ${n}` : l)).join(' · ') }));
  // 리뷰
  const reviews = extra.reviews.filter(r => r.brand === brand);
  // filter(isNegReview)로 줄여 쓰면 안 됨: 줄 순번이 '부정 기준 점수' 자리로 들어가 체크가 빈 5점도 부정이 됨 (2026-12-23)
  const neg = reviews.filter(r => isNegReview(r)), pos = reviews.filter(r => !isNegReview(r) && (r.rating !== null || r.check_status));
  const themes = (rows, negative) => {
    const m = new Map(); rows.forEach(r => reviewThemes(r.content, negative).forEach(t => m.set(t, (m.get(t) || 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);
  };
  // 액션: 재입고 7일 3건 이상 → 리오더 검토 · 부정 리뷰·과실 VOC 상품 → 검수·개선
  const reorder = restockTop.filter(x => x.week >= 3 && x.name !== '(상품 미지정)').slice(0, 3);
  const fixMap = new Map();
  neg.forEach(r => { const k = normProductName(r.product_name); if (k) fixMap.set(k, { name: r.product_name, n: (fixMap.get(k)?.n || 0) + 1, why: '부정 리뷰' }); });
  vocs.filter(c => isFault(c.voc_type)).forEach(c => { const nm = caseProductName(c, productById) || ''; const k = normProductName(nm); if (k) fixMap.set(k, { name: nm, n: (fixMap.get(k)?.n || 0) + 1, why: '과실 VOC' }); });
  // 해피톡 (2026-10-28): 봇만 응대한 상담은 건수·유형에서 뺌 (CS 데일리 해피톡 칸과 같은 기준) · 불량·오배송 상품은 검수·개선 액션에
  const htAll = (extra.happytalk || []).filter(r => r.brand === brand && inDay(r.written_at));
  const htRows = htAll.filter(r => !isHtBot(r));
  const htTypes = HT_TYPES.map(t => ({ t, n: htRows.filter(r => (r.ht_type || '기타') === t).length })).filter(x => x.n).sort((a, b) => b.n - a.n);
  htRows.filter(r => r.ht_type === '불량·오배송' && r.product_name).forEach(r => { const k = normProductName(r.product_name); if (k) fixMap.set(k, { name: r.product_name, n: (fixMap.get(k)?.n || 0) + 1, why: fixMap.get(k)?.why || '해피톡 불량·오배송' }); });
  // 특이건 = 접수 내용 3개 (2026-10-28 사용자: 개선 힌트 말고 상품명·내용) · 불량·오배송 → 교환·반품 → 취소·변경 → 그 밖, 메시지 없는 접수·기타는 뺌
  const HT_PICK = ['불량·오배송', '교환·반품', '취소·변경', '재입고', '상품문의', '배송'];
  const htPicks = htRows.filter(r => !isHtOnly(r) && HT_PICK.includes(r.ht_type))
    .sort((a, b) => HT_PICK.indexOf(a.ht_type) - HT_PICK.indexOf(b.ht_type) || !!b.product_name - !!a.product_name).slice(0, 3);
  const fix = [...fixMap.values()].sort((a, b) => b.n - a.n).slice(0, 3);
  return { boardCount: today.length, types, restockTop, reviews, neg, pos, posThemes: themes(pos, false), negThemes: themes(neg, true), reorder, fix,
    ht: { count: htRows.length, bots: htAll.length - htRows.length, types: htTypes, picks: htPicks } };
}

// 리포트 VOC 표·액션에서 잠시 빼는 상품 (숫자는 그대로). 끝나면 이 줄을 비우기 [] (2026-12-02 사용자: 럭키 플레이트 리콜 회수 VOC가 쏟아져서)
const HIDE_IN_REPORT = [{ match: /럭키\s*플레이트/, label: '럭키 플레이트 리콜' }];
function isHiddenInReport(c, productById) {
  const nm = `${caseProductName(c, productById) || ''} ${c.product_name || ''}`;
  return HIDE_IN_REPORT.some(h => h.match.test(nm));
}
// 리포트 VOC 표에서 한 줄로 묶는 건 (건수는 그대로). 끝나면 비우기 [] (2026-12-14 사용자: 산리오 파자마 오배송 30여 건이 표를 덮음)
const GROUP_IN_REPORT = [{ match: /산리오.*파자마/, type: /오배송/, label: '산리오 파자마 오배송 (초코캣↔챠미키티)', note: '오클릭 매칭 검색어 오류 → 맞교환 처리' }];
function groupVocRows(vocs, productById) {
  const out = [], seen = new Map();
  for (const c of vocs) {
    const nm = `${caseProductName(c, productById) || ''} ${c.product_name || ''}`;
    const g = GROUP_IN_REPORT.find(x => x.match.test(nm) && x.type.test(`${c.voc_type || ''} ${c.reason_category || ''} ${c.reason_detail || ''}`));
    if (!g) { out.push({ c }); continue; }
    if (!seen.has(g)) { const row = { g, items: [] }; seen.set(g, row); out.push(row); }
    seen.get(g).items.push(c);
  }
  return out;
}

function DailyReportBrand({ brand, rows, vocs, hidden, photos, productById, extra, from, to, week0 }) {
  const color = BRAND_COLOR[brand];
  const plat = rows.filter(r => r.platform !== BRAND_TOTAL);
  const s = sumRows(rows);
  const re = returnsExchanges(s), fa = faults(s);
  const ratio = (a, n) => (n ? `${(a / n * 100).toFixed(1)}%` : '-');
  const noCall = NO_CALL_BRANDS.includes(brand);
  const tiles = [
    { label: '총 주문', value: s.orders },
    { label: '출고전 취소', value: s.cancels, sub: ratio(s.cancels, s.orders) },
    { label: '반품·교환', value: re, sub: ratio(re, s.orders), warn: s.orders && re / s.orders > 0.05 },
    { label: '과실', value: fa, sub: ratio(fa, s.orders), warn: fa > 0 },
    { label: '작성 리뷰', value: s.reviews_total, sub: `부정 ${s.reviews_negative}`, subWarn: s.reviews_negative > 0 },
    { label: '게시판', value: s.board_total },
    { label: '해피톡', value: s.ht_total, sub: s.ht_voc ? `VOC ${s.ht_voc}` : '' },
    ...(noCall ? [] : [{ label: '전화', value: s.call_in, sub: `발신 ${s.call_out || 0}` }]),
  ];
  // 수치가 0인 판매처도 모두 보여줌 (저장된 줄 = 기준 관리의 데일리 플랫폼)
  const shown = plat;
  const ins = reportInsights(brand, extra, vocs, from, to, week0, productById);
  const pctOf = (a, b) => (b ? Math.round(a / b * 100) : 0);
  // 못 읽은 상자는 '0건·없어요' 대신 ⚠️ (이미지에도 그대로 찍힘, 2026-12-23)
  const failed = (extra && extra.failed) || [];
  const failNote = (name) => <div className="dr-note" style={{ color: '#C0392B', fontWeight: 600 }}>⚠️ {name} 불러오지 못했어요 (0건이 아니에요)</div>;
  return (
    <div className="dr-brand" style={{ '--c': color }}>
      <div className="dr-brand-bar">{brand}</div>
      {!rows.length ? <div className="dr-empty">이 날짜에 저장된 CS 데일리가 없어요</div> : <>
        <div className="dr-tiles">
          {tiles.map(t => (
            <div key={t.label} className={`dr-tile${t.warn ? ' warn' : ''}`}>
              <div className="dr-tile-label">{t.label}</div>
              <div className="dr-tile-value">{(t.value || 0).toLocaleString()}</div>
              {t.sub ? <div className="dr-tile-sub" style={t.subWarn ? { color: '#C0392B' } : null}>{t.sub}</div> : null}
            </div>
          ))}
        </div>
        {shown.length > 0 && (
          <table className="dr-table">
            <thead><tr><th>플랫폼</th><th>주문</th><th>출고전 취소</th><th>단순 반품</th><th>단순 교환</th><th>과실 반품·교환</th><th>반품·교환율</th><th>리뷰 (부정)</th><th>게시판</th></tr></thead>
            <tbody>{shown.map(r => (
              <tr key={r.platform}>
                <td>{r.platform}</td><td>{r.orders || 0}</td><td>{r.cancels || 0}</td><td>{r.return_simple || 0}</td><td>{r.exchange_simple || 0}</td>
                <td className={faults(r) ? 'bad' : ''}>{faults(r)}</td><td>{ratio(returnsExchanges(r), r.orders)}</td>
                <td>{r.reviews_total || 0}{r.reviews_negative ? <span className="bad"> ({r.reviews_negative})</span> : ''}</td><td>{r.board_total || 0}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </>}

      {ins && (
        <>
          {(ins.reorder.length > 0 || ins.fix.length > 0) && (
            <div className="dr-action">
              <div className="dr-action-title">📌 액션 포인트</div>
              {ins.reorder.length > 0 && <div><b>🔁 리오더 검토</b> · 재입고 문의 (최근 7일) {ins.reorder.map(x => `${x.name} ${x.week}건${x.wantText ? ` (${x.wantText})` : ''}`).join(' / ')}</div>}
              {ins.fix.length > 0 && <div><b>🛠 상품 검수·개선</b> · {ins.fix.map(x => `${x.name} (${x.why} ${x.n})`).join(' / ')}</div>}
            </div>
          )}
          <div className="dr-grid">
            <div className="dr-box">
              <div className="dr-box-title">💬 게시판 문의 {failed.includes('게시판') ? '?' : ins.boardCount}건 <span>유형별</span></div>
              {failed.includes('게시판') ? failNote('게시판 문의를') : ins.types.length ? <div className="dr-chips">{ins.types.map(x => <span key={x.t} className={x.t === '재입고' ? 'hot' : ''}>{x.t} {x.n}</span>)}</div> : <div className="dr-note">업로드된 게시판 문의가 없어요</div>}
              <div className="dr-box-sub">🔁 재입고 문의 상품 <span>오늘 · 최근 7일</span></div>
              {failed.includes('게시판') ? <div className="dr-note">-</div> : ins.restockTop.length ? (
                <table className="dr-mini"><tbody>{ins.restockTop.map(x => (
                  <tr key={x.name} className="clickable" title="누르면 이 문의 글을 게시판 화면에서 바로 봐요" onClick={e => { if (e.currentTarget.closest('[contenteditable="true"]')) return; location.hash = `/board?brand=${encodeURIComponent(brand)}&ids=${x.ids.join(',')}`; }}><td>{x.name}{x.wantText && <div className="dr-want">👉 {x.wantText}</div>}</td><td className="n">{x.today}</td><td className="n muted">{x.week}</td></tr>
                ))}</tbody></table>
              ) : <div className="dr-note">최근 7일 재입고 문의 없음</div>}
            </div>
            <div className="dr-box">
              <div className="dr-box-title">⭐ 리뷰 {failed.includes('리뷰') ? '?' : ins.reviews.length}건 <span>업로드 기준</span></div>
              {failed.includes('리뷰') ? failNote('리뷰를') : ins.reviews.length ? (
                <>
                  <div className="dr-ratio">
                    <div className="pos" style={{ width: `${pctOf(ins.pos.length, ins.reviews.length)}%` }}>긍정 {pctOf(ins.pos.length, ins.reviews.length)}%</div>
                    <div className="neg" style={{ width: `${100 - pctOf(ins.pos.length, ins.reviews.length)}%` }}>{ins.neg.length ? `부정 ${100 - pctOf(ins.pos.length, ins.reviews.length)}%` : ''}</div>
                  </div>
                  <div className="dr-box-sub">👍 좋았던 점</div>
                  <div className="dr-chips">{ins.posThemes.length ? ins.posThemes.map(([t, n]) => <span key={t}>{t} {n}</span>) : <span className="none">-</span>}</div>
                  <div className="dr-box-sub">👎 아쉬운 점 <span>부정 {ins.neg.length}건</span></div>
                  <div className="dr-chips">{ins.negThemes.length ? ins.negThemes.map(([t, n]) => <span key={t} className="hot">{t} {n}</span>) : <span className="none">-</span>}</div>
                  {ins.neg.slice(0, 3).map((r, i) => (
                    <div key={i} className="dr-quote"><b>{'★'.repeat(r.rating || 0)}</b> {r.product_name}<div>“{String(r.content || '').replace(/\s+/g, ' ').slice(0, 90)}{String(r.content || '').length > 90 ? '…' : ''}”</div></div>
                  ))}
                </>
              ) : <div className="dr-note">이 날짜에 업로드된 리뷰가 없어요</div>}
            </div>
          </div>
          {failed.includes('해피톡') && <div className="dr-box" style={{ marginTop: 12 }}><div className="dr-box-title">🎧 해피톡 상담 ?건</div>{failNote('해피톡 상담을')}</div>}
          {/* 해피톡 넣은 날만 보임 (2026-10-28) */}
          {ins.ht.count + ins.ht.bots > 0 && (
            <div className="dr-box" style={{ marginTop: 12 }}>
              <div className="dr-box-title">🎧 해피톡 상담 {ins.ht.count}건 <span>{ins.ht.bots ? `봇만 응대한 ${ins.ht.bots}건 제외 · ` : ''}유형별</span></div>
              <div className="dr-chips">{ins.ht.types.length ? ins.ht.types.map(x => <span key={x.t} className={x.t === '불량·오배송' ? 'hot' : ''}>{x.t} {x.n}</span>) : <span className="none">-</span>}</div>
              {ins.ht.picks.length > 0 && <>
                <div className="dr-box-sub">📝 주요 접수 내용</div>
                {ins.ht.picks.map((r, i) => (
                  <div key={i} className="dr-quote" style={{ borderLeftColor: r.ht_type === '불량·오배송' ? '#D64545' : '#4C7BE0' }}>
                    <b>{r.ht_type}</b>{r.product_name ? ` · ${r.product_name}` : ''}<div>{String(r.content || '').replace(/\s+/g, ' ').slice(0, 90)}{String(r.content || '').length > 90 ? '…' : ''}</div>
                  </div>
                ))}
              </>}
            </div>
          )}
        </>
      )}

      <div className="dr-voc-title">{brand} VOC <span>{vocs.length}건</span>
        {hidden > 0 && <span style={{ fontWeight: 400, fontSize: 12, marginLeft: 8 }}>(+ {HIDE_IN_REPORT.map(h => h.label).join('·')} {hidden}건은 따로 관리)</span>}</div>
      {!vocs.length ? <div className="dr-empty">접수된 VOC 없음</div> : (
        <table className="dr-table dr-voc">
          <thead><tr><th>NO.</th><th>상품명</th><th>고객 인입 / VOC 내용</th><th>처리 방법</th><th>이미지</th></tr></thead>
          <tbody>{groupVocRows(vocs, productById).map(({ c, g, items }, i) => g ? (
            <tr key={'g' + i}>
              <td>{i + 1}</td>
              <td className="dr-prod">{g.label}{(o => o.length ? <div className="dr-opt">{o.join(', ')}</div> : null)([...new Set(items.map(x => x.option_text).filter(Boolean))].slice(0, 4))}<div className="dr-meta">{[...new Set(items.map(x => x.platform).filter(Boolean))].join('·')} · {items.length}건</div></td>
              <td className="dr-text">{`${items.length}건 묶음\n` + items.slice(0, 2).map(x => x.reason_detail || '').filter(Boolean).join('\n')}</td>
              <td className="dr-text">{g.note}</td>
              <td>{(() => { const p = items.map(x => (x.photos || [])[0]).find(p => p && photos[p]); return p ? <img src={photos[p]} alt="" /> : <span className="dr-meta">-</span>; })()}</td>
            </tr>
          ) : (
            <tr key={c.id}>
              <td>{i + 1}</td>
              <td className="dr-prod">{caseProductName(c, productById)}{c.option_text && <div className="dr-opt">{c.option_text}</div>}<div className="dr-meta">{[c.platform, c.reason_category].filter(Boolean).join(' · ')}</div></td>
              <td className="dr-text">{c.reason_detail || '-'}</td>
              <td className="dr-text">{[c.handling, c.note].filter(Boolean).join('\n') || c.status}</td>
              <td>{(c.photos || [])[0] && photos[c.photos[0]] ? <img src={photos[c.photos[0]]} alt="" /> : <span className="dr-meta">-</span>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}
