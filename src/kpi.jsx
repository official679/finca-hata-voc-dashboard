// 🎯 CX Index (2027 체질개선 PJ 8) — 브랜드별 월 1회 100점. 2026-12-21 사용자: 12/16 대표님 보고안 그대로 확정
//   지표 6개 · 비중 · 2026 기준값 · 2027 목표 = docs/decisions.md 'CX Index 기준안'
//   점수 = 2027 목표 = 만점: 낮을수록 좋은 건 목표÷값, 높을수록 좋은 건 값÷목표 × 100 (지표당 최대 100) × 비중
//   숫자는 기준값과 같은 원본 표에서 셈 (CS 데일리 X): order_items · return_items · review_items · board_items + voc_cases
//   재구매율(핀카만)은 아임웹 통계 값을 월 1회 손으로 입력 → code_items group 'cx_repurchase', label '핀카|2027-01|23.4'
//   주문번호가 있는 주문 원본은 2026-07부터라 그 전 달은 고를 수 없음

const CX_FIRST_MONTH = '2026-07';
// 주문 = 그 달 주문번호 수 (취소·본사출고·B2B·기타 빼기) — 2026 기준값(step7_kpi_1130.py)과 같은 방식
const CX_ORDER_SKIP_PLATFORM = /본사출고|B2B|기타/;
const CX_DETAIL_SUBTYPES = ['사이즈·핏', '색상', '구성·구매 방법', '소재·세탁·기능'];   // 상세페이지 문의 = 상품문의 세부 4개
const CX_MISSHIP_CAUSES = ['오매칭', '물류 오출고', '구성 누락'];

// w = 비중 (핀카 / 하타). 하타는 재구매 빼고 긍정 리뷰 35 (12/16 결정)
const CX_DEFS = [
  { key: 'positive', label: '긍정 리뷰 비율', desc: '리뷰 100개 중 좋은 리뷰 (부정 = 리뷰 목록 체크 우선, 없으면 1~3점)', w: { 핀카: 25, 하타: 35 }, base: { 핀카: 96.6, 하타: 95.4 }, target: 97, lowerBetter: false, digits: 1 },
  { key: 'defect', label: '불량·파손 반품·교환율', desc: '반품·교환 사유 \'불량·파손\' 줄 수 ÷ 주문 (접수일 기준)', w: { 핀카: 20, 하타: 20 }, base: { 핀카: 0.73, 하타: 1.25 }, target: 0.68, lowerBetter: true, digits: 2 },
  { key: 'misship', label: '출고 오류율', desc: '반품·교환 사유 \'오배송·누락\' 주문 ÷ 주문 (VOC에서 \'반품/교환\'으로 바꾼 주문은 뺌)', w: { 핀카: 20, 하타: 20 }, base: { 핀카: 0.24, 하타: 0.31 }, target: 0.2, lowerBetter: true, digits: 2, note: '연간 0.2% 이하 · 하반기 도전 0.15%' },
  { key: 'detail', label: '상세페이지 문의율', desc: '게시판 상품문의 중 사이즈·색상·구성·소재 문의 ÷ 주문', w: { 핀카: 15, 하타: 15 }, base: { 핀카: 0.98, 하타: 0.92 }, target: 0.85, lowerBetter: true, digits: 2 },
  { key: 'restock', label: '재입고 문의 비중', desc: '게시판 문의 100건 중 재입고', w: { 핀카: 10, 하타: 10 }, base: { 핀카: 31.1, 하타: 22.9 }, target: 25, lowerBetter: true, digits: 1 },
  { key: 'repurchase', label: '자사몰 재구매율', desc: '아임웹 통계 → 재구매, 그 달 값을 손으로 입력', w: { 핀카: 10 }, base: { 핀카: 22.0 }, target: 25, lowerBetter: false, digits: 1, note: '월평균 25% (기준 = 2026년 6~12월 월평균)' },
];

const cxNextYm = (ym) => { const d = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)), 1); return toISODate(d).slice(0, 7); };
const cxLastDay = (ym) => toISODate(new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0));
const cxMonths = () => { const out = []; const now = toISODate(new Date()).slice(0, 7); for (let m = CX_FIRST_MONTH; m <= now; m = cxNextYm(m)) out.push(m); return out; };
// 지표 점수 (0~100), 값이 없으면 null
const cxScore = (d, v) => (v === null || v === undefined || !Number.isFinite(v) ? null
  : d.lowerBetter ? (v <= 0 ? 100 : Math.min(100, d.target / v * 100)) : Math.min(100, v / d.target * 100));

// 한 달 원본 불러오기 (브랜드별)
async function loadCxMonth(brand, ym) {
  const from = `${ym}-01`, to = cxLastDay(ym);
  const tsFrom = `${ym}-01T00:00:00+09:00`, tsTo = `${cxNextYm(ym)}-01T00:00:00+09:00`;   // 리뷰·게시판 = 한국 시간
  const [orders, returns, reviews, board] = await Promise.all([
    fetchAll(() => db.from('order_items').select('platform,order_no,status').eq('brand', brand).gte('order_date', from).lte('order_date', to).order('id')),
    fetchAll(() => db.from('return_items').select('order_no,reason_group').eq('brand', brand).in('reason_group', ['불량·파손', '오배송·누락']).gte('claim_date', from).lte('claim_date', to).order('id')),
    fetchAll(() => db.from('review_items').select('rating,check_status').eq('brand', brand).gte('written_at', tsFrom).lt('written_at', tsTo).order('id')),
    fetchAll(() => db.from('board_items').select('inquiry_type,title,content').eq('brand', brand).gte('written_at', tsFrom).lt('written_at', tsTo).order('id')),
  ]);
  const orderNos = new Set(orders.filter(r => r.order_no && !/취소/.test(r.status || '') && !CX_ORDER_SKIP_PLATFORM.test(r.platform || '')).map(r => r.order_no));
  const inquiries = board.filter(r => r.inquiry_type !== ANSWER_TYPE && !isStaffAnswer(r.content));
  return {
    orders: orderNos.size,
    defect: returns.filter(r => r.reason_group === '불량·파손').length,
    misshipOrders: [...new Set(returns.filter(r => r.reason_group === '오배송·누락').map(r => r.order_no || '(주문번호 없음)'))],
    reviews: reviews.length, negative: reviews.filter(r => isNegReview(r)).length,
    board: inquiries.length,
    restock: inquiries.filter(r => r.inquiry_type === '재입고').length,
    detail: inquiries.filter(r => r.inquiry_type === '상품문의' && CX_DETAIL_SUBTYPES.includes(productQSubtype(`${r.title || ''} ${r.content || ''}`))).length,
  };
}

function KpiPage() {
  const { cases, codes, loadCodes } = useApp();
  const toast = useToast();
  const months = cxMonths();
  const [brand, setBrand] = useState('핀카');
  // 기본 = 지난달 (매달 초에 지난달 점수 공유)
  const [ym, setYm] = useState(() => months[Math.max(0, months.length - 2)]);
  const [store, setStore] = useState({});   // `${brand}|${ym}` → 원본 집계 (이 화면을 여는 동안만 기억)
  const [err, setErr] = useState('');
  const [repDraft, setRepDraft] = useState('');

  const idx = months.indexOf(ym);
  const trendMonths = months.slice(Math.max(0, idx - 5), idx + 1);
  const ytdMonths = months.filter(m => m.slice(0, 4) === ym.slice(0, 4) && m <= ym);   // 누적 = 그 해 첫 달 ~ 고른 달
  useEffect(() => {
    let alive = true;
    const need = [...new Set([...ytdMonths, ...trendMonths])].filter(m => !store[`${brand}|${m}`]);
    need.forEach(m => loadCxMonth(brand, m)
      .then(s => { if (alive) setStore(p => ({ ...p, [`${brand}|${m}`]: s })); })
      .catch(e => { if (alive) setErr(e.message || String(e)); }));
    return () => { alive = false; };
  }, [brand, ym]);

  // 출고 오류에서 빼는 주문: VOC가 있는데 '오배송/누락'은 없고 '반품/교환'으로 바꾼 주문 (품절 취소·사은품 불만을 '누락'으로 고른 것 등)
  const vocByOrder = {};
  (cases || []).filter(c => c.brand === brand && c.order_no).forEach(c => { (vocByOrder[c.order_no] = vocByOrder[c.order_no] || []).push(c); });
  const notMisship = (no) => { const vs = vocByOrder[no] || []; return vs.length > 0 && !vs.some(v => v.voc_type === '오배송/누락') && vs.some(v => v.voc_type === '반품/교환'); };
  const causeOf = (no) => { const v = (vocByOrder[no] || []).find(x => x.voc_type === '오배송/누락'); return v && CX_MISSHIP_CAUSES.includes(v.reason_category) ? v.reason_category : '원인 미입력'; };

  const repItems = (codes || []).filter(c => c.group_key === 'cx_repurchase');
  const repItem = (m) => repItems.find(c => c.label.startsWith(`${brand}|${m}|`));
  const repOf = (m) => { const it = repItem(m); const v = it ? Number(it.label.split('|')[2]) : NaN; return Number.isFinite(v) ? v : null; };

  const defs = CX_DEFS.filter(d => d.w[brand]);
  // 한 달 값 + 분자·분모 (원본 수 표시용)
  const calcOf = (s, rep) => {
    const mis = s.misshipOrders.filter(no => !notMisship(no));
    const pct = (n, d) => (d ? n / d * 100 : null);
    const causes = Object.fromEntries([...CX_MISSHIP_CAUSES, '원인 미입력'].map(k => [k, mis.filter(no => causeOf(no) === k).length]));
    return {
      s, causes, excluded: s.misshipOrders.length - mis.length,
      v: { positive: pct(s.reviews - s.negative, s.reviews), defect: pct(s.defect, s.orders), misship: pct(mis.length, s.orders), detail: pct(s.detail, s.orders), restock: pct(s.restock, s.board), repurchase: rep },
      nd: { positive: [s.reviews - s.negative, s.reviews, '리뷰'], defect: [s.defect, s.orders, '주문'], misship: [mis.length, s.orders, '주문'], detail: [s.detail, s.orders, '주문'], restock: [s.restock, s.board, '문의'] },
    };
  };
  const calc = (m) => { const s = store[`${brand}|${m}`]; return s ? calcOf(s, repOf(m)) : null; };
  const indexOf = (r) => {
    if (!r) return null;
    let sum = 0, max = 0;
    defs.forEach(d => { const sc = cxScore(d, r.v[d.key]); if (sc !== null) { sum += sc * d.w[brand] / 100; max += d.w[brand]; } });
    return max ? { sum, max } : null;
  };

  const cur = calc(ym);
  const idxCur = indexOf(cur);
  // 올해 누적 (2026-12-23 사용자: 연간 목표 95·90은 1년치 자료로 한 번 계산) — 달 점수 평균 X, 원본 건수를 합쳐서 계산
  //   주문 파일이 없는 달은 분모가 없어서 통째로 뺌 · 재구매율은 건수가 없어 입력한 달 평균
  const ytdReady = ytdMonths.every(m => store[`${brand}|${m}`]);
  const ytdUsed = ytdReady ? ytdMonths.filter(m => store[`${brand}|${m}`].orders) : [];
  const ytdReps = ytdUsed.map(repOf).filter(v => v !== null);
  const ytdSum = (k) => ytdUsed.reduce((a, m) => a + store[`${brand}|${m}`][k], 0);
  const ytd = !ytdUsed.length ? null : indexOf(calcOf({
    ...Object.fromEntries(['orders', 'defect', 'reviews', 'negative', 'board', 'restock', 'detail'].map(k => [k, ytdSum(k)])),
    misshipOrders: [...new Set(ytdUsed.flatMap(m => store[`${brand}|${m}`].misshipOrders))],
  }, ytdReps.length ? ytdReps.reduce((a, v) => a + v, 0) / ytdReps.length : null));
  const mNo = (m) => Number(m.slice(5));
  const ytdSkipped = ytdReady ? ytdMonths.filter(m => !ytdUsed.includes(m)) : [];
  const ytdRange = ytdUsed.length > 1 ? `${mNo(ytdUsed[0])}~${mNo(ytdUsed[ytdUsed.length - 1])}월` : ytdUsed.length ? `${mNo(ytdUsed[0])}월` : '';
  const ytdNote = [
    ytdSkipped.length ? `${ytdSkipped.map(mNo).join('·')}월은 주문 파일이 없어 뺌` : '',
    brand === '핀카' && ytdReps.length && ytdReps.length < ytdUsed.length ? `재구매율은 입력한 ${ytdReps.length}달 평균` : '',
  ].filter(Boolean).join(' · ');
  const prevYm = idx > 0 ? months[idx - 1] : null;
  const prev = prevYm ? calc(prevYm) : null;
  const fmt = (v, d) => (v === null || v === undefined || !Number.isFinite(v) ? '-' : `${v.toFixed(d.digits)}%`);
  const isThisMonth = ym === toISODate(new Date()).slice(0, 7);

  const saveRep = async () => {
    const v = Number(String(repDraft).replace('%', '').trim());
    if (!Number.isFinite(v) || v < 0 || v > 100) { toast('❌ 0~100 사이 숫자로 넣어 주세요 (예: 23.4)', 'err'); return; }
    const label = `${brand}|${ym}|${v}`, it = repItem(ym);
    const { error } = it ? await db.from('code_items').update({ label }).eq('id', it.id) : await db.from('code_items').insert({ group_key: 'cx_repurchase', label, sort_order: 1 });
    if (error) { toast('❌ 저장 실패: ' + error.message, 'err'); return; }
    await loadCodes(); setRepDraft('');
    toast(`✅ ${Number(ym.slice(5))}월 재구매율 ${v}% 저장`);
  };

  const missingRep = brand === '핀카' && cur && cur.v.repurchase === null;
  return (
    <>
      <PageHeader title={`🎯 ${brand} CX Index · ${ym.slice(0, 4)}년 ${Number(ym.slice(5))}월`}
        desc={`2027 목표 = 만점 · 지표당 최대 100점 × 비중 · 한 달 = 1일~말일${isThisMonth ? ' · ⚠️ 이번 달은 아직 진행 중' : ''}`}>
        <Segmented options={BRAND_ONLY} value={brand} onChange={setBrand} />
        <Select value={ym} onChange={setYm} options={[...months].reverse().map(v => ({ value: v, label: `${v.slice(0, 4)}년 ${Number(v.slice(5))}월` }))} />
        <button className="btn no-print" onClick={() => window.print()}>🖨 인쇄 / PDF</button>
      </PageHeader>
      {err && <div className="card" style={{ color: 'var(--danger)' }}>❌ 불러오기 실패: {err}</div>}

      <div className="card cx-score">
        {!cur ? <div className="muted">불러오는 중...</div> : <>
          <div className="cx-score-num">{idxCur ? idxCur.sum.toFixed(1) : '-'}<small> / {idxCur ? idxCur.max : 100}점</small></div>
          <div className="cx-ytd" title="달 점수 평균이 아니라, 그 해 자료를 모두 합쳐서 한 번 계산한 점수예요">
            <div className="muted">{ym.slice(0, 4) === toISODate(new Date()).slice(0, 4) ? '올해' : `${ym.slice(0, 4)}년`} 누적{ytdRange && ` (${ytdRange})`}</div>
            <div className="cx-ytd-num">{!ytdReady ? '…' : ytd ? ytd.sum.toFixed(1) : '-'}<small> / {ytd ? ytd.max : 100}점</small></div>
            {ytdNote && <div className="hint">{ytdNote}</div>}
          </div>
          <div className="cx-score-side">
            {missingRep && <div className="chip chip-red">재구매율 미입력 → 10점 빼고 계산</div>}
            {prev && indexOf(prev) && idxCur && <div className="muted">지난달 {indexOf(prev).sum.toFixed(1)}점 {idxCur.sum >= indexOf(prev).sum ? <span style={{ color: 'var(--success)' }}>▲</span> : <span style={{ color: 'var(--danger)' }}>▼</span>}</div>}
            <div className="muted">2026 기준 {brand === '핀카' ? '90' : '82'}점 · 2027 목표 {brand === '핀카' ? '95' : '90'}점</div>
          </div>
          <CxTrend months={trendMonths} valueOf={(m) => { const x = indexOf(calc(m)); return x ? x.sum / x.max * 100 : null; }} />
        </>}
      </div>

      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table className="table kpi-table">
            <thead><tr><th>지표</th><th className="num">비중</th><th className="num">2026 기준</th><th className="num">2027 목표</th><th className="num">{Number(ym.slice(5))}월</th><th className="num">점수</th><th>최근 6개월</th></tr></thead>
            <tbody>
              {defs.map(d => {
                const v = cur ? cur.v[d.key] : null, sc = cxScore(d, v), nd = cur && cur.nd[d.key];
                return (
                  <tr key={d.key}>
                    <td><b>{d.label}</b><div className="hint">{d.desc}</div>
                      {d.note && <div className="hint">{d.note}</div>}
                      {d.key === 'misship' && cur && <div className="hint">원인: {[...CX_MISSHIP_CAUSES, '원인 미입력'].map(k => `${k} ${cur.causes[k]}`).join(' · ')}{cur.excluded ? ` · 뺀 주문 ${cur.excluded}` : ''}{cur.causes['원인 미입력'] ? ' → VOC에서 원인을 골라 주세요' : ''}</div>}
                    </td>
                    <td className="num">{d.w[brand]}</td>
                    <td className="num">{d.base[brand]}%</td>
                    <td className="num">{d.lowerBetter ? '≤ ' : '≥ '}{d.target}%</td>
                    <td className="num kpi-cur">
                      {d.key === 'repurchase'
                        ? <div>{fmt(v, d)}
                            <div style={{ display: 'flex', gap: 4, marginTop: 4, justifyContent: 'flex-end' }} className="no-print">
                              <input className="input" style={{ width: 64, textAlign: 'right' }} placeholder={v === null ? '입력' : '수정'} value={repDraft} onChange={e => setRepDraft(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') saveRep(); }} />
                              <button className="btn btn-sm" onClick={saveRep} disabled={!repDraft}>저장</button>
                            </div></div>
                        : <>{fmt(v, d)}{nd && <div className="hint">{nd[0].toLocaleString()} / {nd[1].toLocaleString()}{nd[2]}</div>}</>}
                    </td>
                    <td className="num" style={{ whiteSpace: 'nowrap' }}>{sc === null ? <span className="muted">-</span> : <><b>{(sc * d.w[brand] / 100).toFixed(1)}</b><div className="hint">{sc.toFixed(0)}점</div></>}</td>
                    <td><KpiTrend trend={trendMonths.map(m => { const r = calc(m); return { m, v: r ? r.v[d.key] : null }; })} d={d} t={d.target} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {cur && <div className="hint" style={{ marginTop: 10 }}>
        원본({Number(ym.slice(5))}월): 주문 {cur.s.orders.toLocaleString()}건(주문번호, 취소·본사출고·B2B 뺌) · 리뷰 {cur.s.reviews.toLocaleString()}개(부정 {cur.s.negative.toLocaleString()}) · 게시판 문의 {cur.s.board.toLocaleString()}건 · 불량·파손 반품·교환 {cur.s.defect.toLocaleString()}줄 · 출고 오류 {cur.s.misshipOrders.length - cur.excluded}주문
        {!cur.s.orders && <b style={{ color: 'var(--danger)' }}> · ⚠️ 이 달 주문 파일이 아직 없어서 주문 대비 지표가 비어 있어요</b>}
        <br />점수 = 목표에 닿으면 만점(낮을수록 좋은 건 목표÷값, 높을수록 좋은 건 값÷목표 × 100) × 비중. 재구매율은 아임웹 관리자 → 통계 → 재구매에서 그 달 값을 넣어 주세요(핀카만, 하타는 비수기 구매자가 적어 뺌).
      </div>}
    </>
  );
}

// CX Index 최근 6개월 (100점 만점으로 환산)
function CxTrend({ months, valueOf }) {
  return (
    <div className="kpi-trend cx-trend">
      {months.map(m => {
        const v = valueOf(m), has = v !== null && Number.isFinite(v);
        return (
          <div key={m} className="kpi-trend-col" title={`${Number(m.slice(5))}월 ${has ? v.toFixed(1) + '점' : '-'}`}>
            <div className="kpi-trend-bar" style={{ height: `${has ? Math.max(4, v) : 0}%`, background: 'var(--accent)' }} />
            <div className="kpi-trend-label">{Number(m.slice(5))}</div>
          </div>
        );
      })}
    </div>
  );
}

// 최근 6개월 작은 막대 (목표에 못 미친 달은 빨강)
function KpiTrend({ trend, d, t }) {
  const vals = trend.map(x => x.v).filter(v => v !== null && Number.isFinite(v));
  const max = Math.max(t, ...vals, 0.0001);
  return (
    <div className="kpi-trend">
      {trend.map(({ m, v }) => {
        const has = v !== null && Number.isFinite(v);
        const bad = has && (d.lowerBetter ? v > t : v < t);
        return (
          <div key={m} className="kpi-trend-col" title={`${Number(m.slice(5))}월 ${has ? v.toFixed(d.digits ?? 1) + '%' : '-'}`}>
            <div className="kpi-trend-bar" style={{ height: `${has ? Math.max(4, (v / max) * 100) : 0}%`, background: bad ? 'var(--danger)' : 'var(--accent)' }} />
            <div className="kpi-trend-label">{Number(m.slice(5))}</div>
          </div>
        );
      })}
    </div>
  );
}
