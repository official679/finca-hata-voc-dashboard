// VOC 현황

// 브랜드는 한 번에 하나씩 (핀카 먼저). '전체' 보기는 쓰지 않음
const BRAND_FILTER = [{ key: '핀카', label: '핀카' }, { key: '하타', label: '하타' }];

// ---------- 분석 공용 조건으로 거르기 (요약 줄과 각 탭이 같은 함수 → 숫자가 같게) ----------
const afPidName = (r, productById) => (r.product_id && productById.get(r.product_id)?.product_name) || r.product_name || '';
const afDay = (r) => (r.written_at || '').slice(0, 10);
const afVocQ = (c, q, productById) => matchQuery(q, caseProductName(c, productById), c.reason_category, c.reason_detail, c.voc_type);
const afVoc = (cases, af, productById) => cases.filter(c => c.brand === af.brand && c.received_date >= af.from && c.received_date <= af.to && afVocQ(c, af.q, productById));
const afReviews = (rows, af, productById) => rows.filter(r => r.brand === af.brand && r.written_at && afDay(r) >= af.from && afDay(r) <= af.to && matchQuery(af.q, afPidName(r, productById), r.content));
const afBoard = (rows, af, productById) => rows.filter(r => isInquiry(r) && !isStaffAnswer(r.content) && r.brand === af.brand && r.written_at && afDay(r) >= af.from && afDay(r) <= af.to &&
  matchQuery(af.q, afPidName(r, productById), r.product_name, r.title, r.content));
const afHtDay = (r) => toISODate(new Date(r.written_at));
const afHappytalk = (rows, af, productById) => rows.filter(r => r.brand === af.brand && r.written_at && afHtDay(r) >= af.from && afHtDay(r) <= af.to &&
  matchQuery(af.q, afPidName(r, productById), r.product_name, r.order_no, r.content, r.answer, r.hint));
// 고른 기간 그대로 (2026-12-07 사용자): 판매 = 주문일, 반품·교환 = 접수일(CS 데일리와 같음, 없으면 주문일) = 반품·교환 탭과 같은 규칙
//   예전엔 둘 다 주문월 단위라 '지난 7일'을 골라도 두 달치가 나왔음
const afRetDay = (r) => String(r.claim_date || r.order_date || '').slice(0, 10);
const afRetInRange = (r, af) => { const d = afRetDay(r); return !!d && d >= af.from && d <= af.to; };
// 6월까지 판매 요약은 주문일이 없어 달 전체로 셈
const afSoldInRange = (o, af) => (o.day ? o.day >= af.from && o.day <= af.to : o.ym >= af.fromYm && o.ym <= af.toYm);
const afReturnsQ = (r, q) => matchQuery(q, r.product_name, r.option_text, r.reason_raw, r.reason_detail);
const afReturns = (rows, af) => rows.filter(r => afRetInRange(r, af) && afReturnsQ(r, af.q));
const afSoldLines = (net, af) => (net.lines || []).filter(o => afSoldInRange(o, af) && matchQuery(af.q, o.name));
const loadReturnItems = (brand) => cachedLoad(`ret|${brand}`, () => fetchAll(() => db.from('return_items').select('*').eq('brand', brand).order('id')));
const loadNetOrdersCached = (brand, fromYm, toYm) => cachedLoad(`net|${brand}|${fromYm}|${toYm}`, () => loadNetOrders(brand, fromYm, toYm));
// 리뷰 목록(#/review-list)으로 넘길 때 그 화면의 기간 키로 (가장 가까운 것)
const afToReviewPeriod = (af) => {
  if (af.period === '7d' || af.period === 'lastMonth') return af.period === '7d' ? '7d' : '-1';
  const now = new Date(), [y, m] = af.fromYm.split('-').map(Number);
  return String(Math.max(1, (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - m) + 1));
};
const afMonthAligned = (af) => af.from.endsWith('-01') && (af.to === today() || af.to === toISODate(new Date(Number(af.toYm.slice(0, 4)), Number(af.toYm.slice(5)), 0)));
// 6월까지 판매(요약)는 날짜가 없어 달 전체로 셈 → 그 달을 일부만 고르면 알려 줌
const afSoldMonthOnly = (af) => af.fromYm <= ORDER_SUMMARY_UNTIL && !afMonthAligned(af);

function useAnalysisData(af) {
  const { brand, from, to, fromYm, toYm } = af;
  const [d, setD] = useState(null);
  useEffect(() => {
    let alive = true;
    setD(null);
    Promise.all([
      loadReturnItems(brand),
      loadNetOrdersCached(brand, fromYm, toYm),
      fetchAll(() => db.from('review_items').select('id,brand,platform,product_name,product_id,rating,content,written_at,check_status').eq('brand', brand).gte('written_at', from).order('id')),
      fetchAll(() => db.from('board_items').select('id,brand,platform,product_name,product_id,option_text,title,content,written_at,inquiry_type').eq('brand', brand).gte('written_at', from).order('id')),
      fetchAll(() => db.from('happytalk_items').select('id,brand,written_at,order_no,ht_type,product_name,product_id,content,answer,hint').eq('brand', brand).gte('written_at', `${from}T00:00:00+09:00`).order('id')),
    ]).then(([returns, net, reviews, board, ht]) => { if (alive) setD({ returns, net, reviews, board, ht }); })
      .catch(e => { if (alive) setD({ error: e.message || String(e) }); });
    return () => { alive = false; };
  }, [brand, from, to]);
  return d;
}

// 조건에 맞는 원본을 한 엑셀로 (고객 이름 칸 없음) · 시트마다 맨 아래 행 수, 요약 시트에 숫자 = 시트 행 수 확인
function downloadAnalysisXlsx(af, s) {
  const wb = XLSX.utils.book_new();
  const counts = {};
  const add = (name, rows, sumCol) => {
    const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{ '(비어 있음)': '' }]);
    const total = sumCol ? rows.reduce((a, r) => a + (Number(r[sumCol]) || 0), 0) : null;
    XLSX.utils.sheet_add_aoa(ws, [[], [`합계 ${rows.length.toLocaleString()}행${sumCol ? ` · ${sumCol} 합계 ${total.toLocaleString()}` : ''}`]], { origin: -1 });
    XLSX.utils.book_append_sheet(wb, ws, name);
    counts[name] = sumCol ? total : rows.length;
  };
  const day = (v) => (v ? String(v).slice(0, 10) : '');
  const sheets = [
    ['판매', s.soldLines.map(o => ({ 월: o.ym, 주문일: o.day || '(달 전체)', 판매처: o.platform, 상품명: o.name, 판매수: o.n })), '판매수'],
    ['반품교환', s.ret.map(r => ({ 주문일: r.order_date || '', 요청일: r.claim_date || '', 판매처: r.platform, 주문번호: r.order_no || '', 상품명: r.product_name || '', 옵션: r.option_text || '', 구분: r.kind, 사유묶음: r.reason_group || '', 판매처사유: r.reason_raw || '', 상세사유: r.reason_detail || '', 과실: r.is_fault ? 'O' : '', 대분류: r.category || '' }))],
    ['VOC', s.voc.map(c => ({ 접수일: c.received_date, 플랫폼: c.platform || '', 주문번호: c.order_no || '', 상품명: caseProductName(c, s.productById), VOC구분: c.voc_type || '', 과실: isFault(c.voc_type) ? 'O' : '', 사유: c.reason_category || '', 상세사유: c.reason_detail || '', 진행: c.status || '', 처리기록: c.note || '' }))],
    ['리뷰', s.reviews.map(r => ({ 작성일: day(r.written_at), 플랫폼: r.platform || '', 상품명: afPidName(r, s.productById), 별점: r.rating ?? '', 부정: s.isNeg(r) ? 'O' : '', 내용: r.content || '' }))],
    ['게시판', s.board.map(r => ({ 작성일: day(r.written_at), 플랫폼: r.platform || '', 유형: r.inquiry_type || '', 상품명: afPidName(r, s.productById), 옵션: r.option_text || '', 제목: r.title || '', 내용: r.content || '' }))],
    ['해피톡', s.ht.map(r => ({ 상담일: afHtDay(r), 주문번호: r.order_no || '', 유형: r.ht_type || '기타', 상품명: afPidName(r, s.productById), 고객: r.content || '', 안내: r.answer || '', 개선힌트: r.hint || '' }))],
  ];
  const expect = { 판매: s.sold, 반품교환: s.ret.length, VOC: s.voc.length, 리뷰: s.reviews.length, 게시판: s.board.length, 해피톡: s.ht.length };
  sheets.forEach(([name, rows, sumCol]) => add(name, rows, sumCol));
  const summary = [
    ['조건', `${af.brand} · ${af.from} ~ ${af.to}${af.q ? ` · 검색 '${af.q}'` : ''}`],
    ['반품·판매 기준', `판매 = 주문일, 반품·교환 = 접수일 (${af.from} ~ ${af.to})${afSoldMonthOnly(af) ? ' · 6월까지 판매는 달 전체' : ''}`],
    [],
    ['항목', '요약 숫자', '시트 행 수(판매는 판매수 합계)', '확인'],
    ...sheets.map(([name]) => [name, expect[name], counts[name], expect[name] === counts[name] ? 'OK' : '⚠️ 안 맞음']),
    ['반품·교환율', s.sold ? `${(s.ret.length / s.sold * 100).toFixed(1)}%` : '-'],
    ['반품 중 과실', s.retFault],
    ['VOC 중 과실', s.vocFault],
    ['부정 리뷰', s.neg],
  ];
  if (sheets.some(([name]) => expect[name] !== counts[name])) summary.push([], ['⚠️ 요약 숫자와 시트 행 수가 안 맞아요. 이 파일 숫자는 쓰기 전에 확인해 주세요.']);
  const ws = XLSX.utils.aoa_to_sheet(summary);
  XLSX.utils.book_append_sheet(wb, ws, '요약');
  wb.SheetNames.unshift(wb.SheetNames.pop());   // 요약 시트를 맨 앞으로
  const safe = (t) => String(t).replace(/[\\/:*?"<>|\s]+/g, '_');
  XLSX.writeFile(wb, `분석_${af.brand}_${af.from}~${af.to}${af.q ? '_' + safe(af.q) : ''}.xlsx`);
}

// 분석 메뉴 맨 위 한 줄: 브랜드·기간·검색 + 요약 숫자(누르면 그 탭) + 엑셀
function AnalysisBar({ route, go }) {
  const af = useAnalysisFilter();
  const { cases, productById } = useApp();
  const d = useAnalysisData(af);
  const [qText, setQText] = useState(af.q);
  useEffect(() => { setQText(af.q); }, [af.q]);
  useEffect(() => { const t = setTimeout(() => { if (qText !== af.q) af.set({ q: qText }); }, 350); return () => clearTimeout(t); }, [qText]);

  const s = useMemo(() => {
    if (!d || d.error) return null;
    const negMax = loadNegMax();
    const isNeg = (r) => isNegReview(r, negMax);
    const voc = afVoc(cases, af, productById);
    const ret = afReturns(d.returns, af);
    const soldLines = afSoldLines(d.net, af);
    const reviews = afReviews(d.reviews, af, productById);
    return {
      productById, isNeg, voc, ret, soldLines, reviews,
      sold: soldLines.reduce((a, o) => a + o.n, 0),
      retFault: ret.filter(r => r.is_fault).length,
      vocFault: voc.filter(c => isFault(c.voc_type)).length,
      neg: reviews.filter(isNeg).length,
      board: afBoard(d.board, af, productById),
      ht: afHappytalk(d.ht, af, productById),
    };
  }, [d, cases, productById, af.brand, af.from, af.to, af.q]);

  const pctTxt = (n, t) => (t ? `${(n / t * 100).toFixed(1)}%` : '-');
  const item = (tab, label, value, sub) => (
    <button key={tab + label} className={`af-item${route === tab ? ' active' : ''}`} onClick={() => go(tab)} title="누르면 이 탭으로">
      <span className="af-label">{label}</span><b>{value}</b>{sub && <small>{sub}</small>}
    </button>
  );
  const n = (x) => x.toLocaleString();

  return (
    <div className="af-bar">
      <div className="af-row">
        <Segmented options={BRAND_ONLY} value={af.brand} onChange={v => af.set({ brand: v })} />
        <Segmented options={AF_PERIODS} value={af.period} onChange={v => af.set(v === 'custom' ? { period: v, from: af.from, to: af.to } : { period: v })} />
        {af.period === 'custom' && <span className="af-dates">
          <input type="date" className="input" value={af.from} max={af.to} onChange={e => e.target.value && af.set({ from: e.target.value })} />~
          <input type="date" className="input" value={af.to} min={af.from} onChange={e => e.target.value && af.set({ to: e.target.value })} />
        </span>}
        <input className="input af-q" value={qText} onChange={e => setQText(e.target.value)} placeholder="🔎 상품·사유 검색 (예: 러그 -매트)" />
        {qText && <button className="btn-link" onClick={() => { setQText(''); af.set({ q: '' }); }}>✕</button>}
        <button className="btn btn-sm" disabled={!s} onClick={() => downloadAnalysisXlsx(af, s)} title="조건에 맞는 판매·반품교환·VOC·리뷰·게시판·해피톡 원본을 한 엑셀로 (고객 이름 없음)">📥 엑셀</button>
      </div>
      <div className="af-row af-sum">
        {d && d.error ? <span className="muted">❌ 요약을 불러오지 못했어요: {d.error}</span> : !s ? <span className="muted">요약 불러오는 중...</span> : <>
          {item('returns', '판매', n(s.sold), '개')}
          {item('returns', '반품·교환', n(s.ret.length), `율 ${pctTxt(s.ret.length, s.sold)} · 과실 ${n(s.retFault)}`)}
          {/* VOC가 어디서 왔는지 (2026-12-07 사용자): 리뷰 = 1~3점 리뷰 자동, 반품 = 반품·교환 파일 과실 자동(사이트접수), 상담 = 그 밖(해피톡·전화 등 직접 등록) */}
          {(() => {
            const fromReview = s.voc.filter(c => c.consult_method === '리뷰').length;
            const fromReturn = s.voc.filter(c => c.consult_method === '사이트접수').length;
            const other = s.voc.length - fromReview - fromReturn;
            return item('report', 'VOC', n(s.voc.length), `리뷰 ${n(fromReview)} · 반품 ${n(fromReturn)}${other ? ` · 상담 ${n(other)}` : ''} · 과실 ${n(s.vocFault)}`);
          })()}
          {item('reviews', '리뷰', n(s.reviews.length), `부정 ${n(s.neg)}`)}
          {item('board', '게시판 문의', n(s.board.length))}
          {item('happytalk', '해피톡', n(s.ht.length))}
        </>}
      </div>
      <div className="af-note">{af.from} ~ {af.to} · 판매 = 주문일, 반품·교환 = 접수일{afSoldMonthOnly(af) && ' · 6월까지 판매는 날짜가 없어 달 전체로 셈'} · 탭 안의 플랫폼·유형 같은 필터는 요약에 안 들어가요</div>
    </div>
  );
}

function ReportPage({ go }) {
  const { cases, productById } = useApp();
  const af = useAnalysisFilter();
  const { brand, from, to } = af;
  const brandCases = useMemo(() => cases.filter(c => c.brand === brand && afVocQ(c, af.q, productById)), [cases, brand, af.q, productById]);
  const inPeriod = useMemo(() => afVoc(cases, af, productById), [cases, brand, from, to, af.q, productById]);
  const faults = inPeriod.filter(c => isFault(c.voc_type));
  const open = inPeriod.filter(c => c.status === '접수' || c.status === '확인중');

  // 최근 5주 추이
  const weeks = useMemo(() => {
    const start = weekStart(new Date());
    return Array.from({ length: 5 }, (_, i) => {
      const ws = addDays(start, -7 * (4 - i));
      const we = addDays(ws, 6);
      const a = toISODate(ws), b = toISODate(we);
      const rows = brandCases.filter(c => c.received_date >= a && c.received_date <= b);
      return { label: `${fmtMD(ws)}~`, total: rows.length, fault: rows.filter(c => isFault(c.voc_type)).length };
    });
  }, [brandCases]);

  const topProducts = useMemo(() => {
    const m = new Map();
    faults.forEach(c => {
      const name = caseProductName(c, productById);
      const e = m.get(name) || { name, brand: c.brand, count: 0, reasons: new Map(), actions: new Set() };
      e.count++;
      if (c.reason_category) e.reasons.set(c.reason_category, (e.reasons.get(c.reason_category) || 0) + 1);
      if (c.action_required) e.actions.add(c.action_required);
      m.set(name, e);
    });
    return [...m.values()].sort((a, b) => b.count - a.count).slice(0, 10);
  }, [faults, productById]);

  return (
    <>
      <PageHeader title="VOC 현황" desc={`${brand} · ${fmtDate(from)} ~ ${fmtDate(to)}${af.q ? ` · '${af.q}'` : ''} · VOC 접수 기준 · 조건은 위 줄에서`} />

      <div className="grid grid-kpi">
        <Kpi label="VOC 접수" value={inPeriod.length} sub="건" />
        <Kpi label="브랜드 과실 (반품·교환)" value={faults.length} sub={inPeriod.length ? `VOC의 ${Math.round(faults.length / inPeriod.length * 100)}%` : ' '} />
        {/* 재입고 문의는 게시판 탭·메인에서 (VOC로 따로 접수한 재입고는 아래 'VOC 구분'에 나옴) */}
        <Kpi label="처리 대기" value={open.length} sub="접수·확인중" alert={open.length > 0} />
      </div>

      <div className="grid grid-2">
        <div className="card">
          <div className="card-title">주간 VOC 추이 <small>최근 5주</small></div>
          <ColumnChart items={weeks.map(w => ({ label: w.label, value: w.total }))} />
        </div>
        <div className="card">
          <div className="card-title">과실 사유</div>
          <Bars items={countBy(faults, c => c.reason_category).slice(0, 8)} />
        </div>
        <div className="card">
          <div className="card-title">대분류별 과실 VOC</div>
          <Bars items={countBy(faults, c => caseCategory(c, productById))} color="var(--danger)" />
        </div>
        <div className="card">
          <div className="card-title">추가분류별 VOC <small>앵커 = 브랜드 대표 상품 · 괄호 = 과실</small></div>
          <Bars items={countBy(inPeriod.filter(c => caseLineType(c, productById)), c => caseLineType(c, productById))
            .map(x => ({ ...x, label: `${x.label} (과실 ${faults.filter(c => caseLineType(c, productById) === x.label).length})` }))}
            empty="상품 마스터와 연결된 VOC가 없어요" />
        </div>
        <div className="card">
          <div className="card-title">플랫폼별 VOC</div>
          <Bars items={countBy(inPeriod, c => c.platform)} />
        </div>
        <div className="card">
          <div className="card-title">VOC 구분</div>
          <Bars items={countBy(inPeriod, c => c.voc_type)} />
        </div>
      </div>

      <div className="card" style={{ marginTop: 16, padding: 0 }}>
        <div className="card-title" style={{ padding: '18px 20px 0' }}>과실 이슈 상품 TOP 10</div>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>#</th><th>상품명</th><th>브랜드</th><th className="num">과실 건수</th><th>주요 사유</th>{SHOW_FOLLOWUP && <th>지정된 후속 조치</th>}</tr></thead>
            <tbody>
              {topProducts.map((p, i) => (
                <tr key={p.name}>
                  <td className="muted">{i + 1}</td>
                  <td>{p.name}</td>
                  <td>{p.brand}</td>
                  <td className="num"><b>{p.count}</b></td>
                  <td>{[...p.reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([r, n]) => <span key={r} className="chip" style={{ marginRight: 4 }}>{r} {n}</span>)}</td>
                  {SHOW_FOLLOWUP && <td>{p.actions.size ? [...p.actions].map(a => <span key={a} className="chip chip-red" style={{ marginRight: 4 }}>{a}</span>) : <span className="muted">-</span>}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          {topProducts.length === 0 && <div className="empty">이 기간에 브랜드 과실 VOC가 없어요</div>}
        </div>
      </div>

      <p className="hint" style={{ marginTop: 12 }}>주문 수·반품교환율·리뷰·상담 지표는 <a href="#/monthly"><b>분석 → 보고서</b></a>에서 볼 수 있어요.</p>
    </>
  );
}
