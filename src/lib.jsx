// 공통: Supabase 연결, 데이터 로딩, 공통 UI 부품
const { useState, useEffect, useMemo, useCallback, useContext, createContext, useRef } = React;

const SUPABASE_URL = 'https://hbudvjnqzejqbvkqfklz.supabase.co';
const SUPABASE_KEY = 'sb_publishable_oT83_czOzbwphv05dPVAiQ_5_Vby312';
const db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const PHOTO_BUCKET = 'voc-photos';

// VOC 사진은 긴 변 2500px · JPEG로 줄여서 올림 (저장 공간 절약, 불량 부위 확대해도 보일 만큼 선명)
// 이미 작거나, 줄여도 더 커지거나, 브라우저가 못 여는 형식(HEIC 등)이면 원본 그대로
const PHOTO_MAX_PX = 2500;
async function shrinkImage(file) {
  if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) return file;
  try {
    const url = URL.createObjectURL(file);
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    URL.revokeObjectURL(url);
    const scale = Math.min(1, PHOTO_MAX_PX / Math.max(img.naturalWidth, img.naturalHeight));
    if (scale === 1 && file.size < 1024 * 1024) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);   // 투명 PNG 배경
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.85));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch (e) {
    return file;
  }
}

// 담당 부서·후속 조치(상품개선·리오더 등) 칸 · 2026-10-14 다시 켬 (VOC 목록은 '진행' 칸 아래 작은 글씨 + 필터 더보기, 상세는 '처리' 구역)
const SHOW_FOLLOWUP = true;

// 기준 코드 그룹 → voc_cases 컬럼 (기준 이름을 바꾸면 기존 VOC도 같이 바꿈)
const CODE_GROUPS = [
  { key: 'voc_type', label: 'VOC 구분', column: 'voc_type' },
  { key: 'reason', label: '사유 카테고리', column: 'reason_category' },
  ...(SHOW_FOLLOWUP ? [{ key: 'action', label: '후속 조치', column: 'action_required' }] : []),
  { key: 'status', label: '진행상황', column: 'status' },
  { key: 'consult_method', label: '문의 채널', column: 'consult_method' },
  { key: 'handling', label: '처리 구분', column: 'handling' },
  ...(SHOW_FOLLOWUP ? [{ key: 'department', label: '담당 부서', column: 'department' }] : []),
  { key: 'platform', label: '플랫폼', column: 'platform' },
  { key: 'handler', label: '처리자', column: 'handler' },
  { key: 'brand', label: '브랜드', column: 'brand' },
  { key: 'issue_kind', label: '개선 이슈 종류', table: 'voc_issues', column: 'kind' },   // 🔧 개선 이슈 (26 SQL, 2026-10-19)
  { key: 'preorder_gift', label: '예약배송 사은품', table: 'none', column: 'gift' },   // "코드 단품) 상품명" 형식 · 앞 숫자 = 오클릭 바코드
  { key: 'daily_platform:핀카', label: '데일리 플랫폼(핀카)', table: 'cs_daily', column: 'platform', match: { brand: '핀카' } },
  { key: 'daily_platform:하타', label: '데일리 플랫폼(하타)', table: 'cs_daily', column: 'platform', match: { brand: '하타' } },
];

// VOC 브랜드 표기 → 상품 마스터 브랜드 표기
const PRODUCT_BRAND = { '핀카': 'FINCA', '하타': 'HaTA' };
// 한 브랜드씩 보는 화면용 선택 버튼
const BRAND_ONLY = [{ key: '핀카', label: '핀카' }, { key: '하타', label: '하타' }];

// 브랜드 과실 여부 (리포트·후속 조치 보드 집계 기준)
// 품질 계열 VOC 구분은 브랜드 과실로 집계 (예전 '(반품)브랜드과실' 표기도 포함)
const FAULT_TYPES = ['품질', '세탁·이염', '내구성'];
const isFault = (vocType) => FAULT_TYPES.includes(vocType) || (vocType || '').includes('브랜드과실');
// 부정 리뷰 (모든 화면 공통, 2026-10-28 사용자 요청): 리뷰 목록의 체크 값이 있으면 그 값('부정'만), 없으면 별점 negMax점 이하
const isNegReview = (r, negMax = 3) => (r.check_status ? r.check_status === '부정' : r.rating !== null && r.rating !== undefined && r.rating <= negMax);

// Supabase는 한 번에 최대 1000행만 돌려주므로 나눠서 전부 가져옴
async function fetchAll(buildQuery) {
  const pageSize = 1000;
  let rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) throw error;
    rows = rows.concat(data);
    if (data.length < pageSize) return rows;
  }
}

// 기간을 정해서 필요한 줄만 불러오기 (리뷰·게시판처럼 계속 쌓이는 데이터가 많아져도 화면이 느려지지 않게)
// since가 없으면 전체. 결과는 최신순
// 돌려주는 값 = [줄, 줄 바꾸기, 실패 이유, 다시 불러오기] · 못 읽으면 빈 목록(= '0건')이 아니라 실패 이유를 줌 → 화면은 LoadError로 (2026-12-23)
function useSince(table, columns, since, dateCol = 'written_at') {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let alive = true;
    setRows(null); setError('');
    fetchAll(() => { let q = db.from(table).select(columns).order('id'); if (since) q = q.gte(dateCol, since); return q; })
      .then(r => { if (alive) setRows(r.sort((a, b) => String(b[dateCol] || '').localeCompare(String(a[dateCol] || '')))); })
      .catch(e => { if (alive) setError(e.message || String(e) || '알 수 없는 오류'); });
    return () => { alive = false; };
  }, [table, columns, since, dateCol, again]);
  return [rows, setRows, error, () => setAgain(n => n + 1)];
}
// n개월 전 1일 (YYYY-MM-DD)
const monthsAgo = (n) => { const d = new Date(); return toISODate(new Date(d.getFullYear(), d.getMonth() - n, 1)); };

// ---------- 날짜 ----------
const pad = (n) => String(n).padStart(2, '0');
const toISODate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => toISODate(new Date());
// DB 시각(written_at 등)은 UTC로 옴 → 날짜는 꼭 이 함수로 한국 날짜로 바꾸기 (.slice(0, 10) 쓰면 0~9시 글이 하루 앞으로, 2026-12-07)
const kstDay = (ts) => (ts ? toISODate(new Date(ts)) : '');

// 팝업 바깥(회색 배경)을 눌렀을 때만 닫기: 팝업 안에서 글자를 드래그하다 바깥에서 놓으면 닫히던 문제 방지 (2026-10-06)
const overlayClose = (onClose) => ({
  onMouseDown: (e) => { e.currentTarget.dataset.down = e.target === e.currentTarget ? '1' : ''; },
  onClick: (e) => { if (e.target === e.currentTarget && e.currentTarget.dataset.down === '1') onClose(); },
});
const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
// 월요일 시작 주
const weekStart = (d) => { const x = new Date(d); const day = (x.getDay() + 6) % 7; x.setDate(x.getDate() - day); x.setHours(0, 0, 0, 0); return x; };
const fmtMD = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
const fmtDate = (s) => (s ? s.slice(2).replace(/-/g, '.') : '');

function periodRange(period) {
  const now = new Date();
  const ws = weekStart(now);
  switch (period) {
    case 'thisWeek': return [toISODate(ws), toISODate(now)];
    case 'lastWeek': return [toISODate(addDays(ws, -7)), toISODate(addDays(ws, -1))];
    case 'thisMonth': return [toISODate(new Date(now.getFullYear(), now.getMonth(), 1)), toISODate(now)];
    case 'lastMonth': return [toISODate(new Date(now.getFullYear(), now.getMonth() - 1, 1)), toISODate(new Date(now.getFullYear(), now.getMonth(), 0))];
    default: return ['2000-01-01', '2999-12-31'];
  }
}
const PERIODS = [
  { key: 'thisWeek', label: '이번 주' },
  { key: 'lastWeek', label: '지난 주' },
  { key: 'thisMonth', label: '이번 달' },
  { key: 'lastMonth', label: '지난 달' },
  { key: 'all', label: '전체' },
];

function countBy(rows, fn) {
  const m = new Map();
  rows.forEach(r => { const k = fn(r) || '(미입력)'; m.set(k, (m.get(k) || 0) + 1); });
  return [...m.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
}

// ---------- 앱 전역 데이터 ----------
const AppContext = createContext(null);
const useApp = () => useContext(AppContext);

function useAppData(session) {
  const [products, setProducts] = useState([]);
  const [codes, setCodes] = useState([]);
  const [cases, setCases] = useState([]);
  const [daily, setDaily] = useState(null);   // CS 데일리는 필요한 화면에서만 불러옴
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [dailyError, setDailyError] = useState('');   // CS 데일리를 못 읽은 이유 ('불러오는 중'에서 멈추지 않게, 2026-12-23)

  const loadCodes = useCallback(async () => {
    const { data, error } = await db.from('code_items').select('*').order('group_key').order('sort_order').order('id');
    if (error) throw error;
    setCodes(data);
  }, []);

  const loadCases = useCallback(async () => {
    const rows = await fetchAll(() => db.from('voc_cases').select('*').order('received_date', { ascending: false }).order('id', { ascending: false }));
    setCases(rows);
  }, []);

  const loadProducts = useCallback(async () => {
    setProducts(await fetchAll(() => db.from('products').select('id,product_name,brand,category,size_gender,line_type').order('id')));
  }, []);

  // 성공하면 true · 실패하면 false + dailyError (화면은 DailyLoadError로 안내)
  const loadDaily = useCallback(async () => {
    setDailyError('');
    try {
      const rows = await fetchAll(() => db.from('cs_daily').select('*').order('report_date').order('id'));
      setDaily(rows);
      return true;
    } catch (e) {
      setDailyError(e.message || String(e) || '알 수 없는 오류');
      return false;
    }
  }, []);

  // 토큰 갱신 때마다 다시 불러오지 않도록 사용자 id 기준
  const userId = session?.user?.id;
  useEffect(() => {
    if (!userId) return;
    (async () => {
      // 로그인 직후 'JWT issued at future'(서버끼리 시계가 1~2초 어긋남)는 잠깐 기다리면 풀림 → 3번까지 다시 시도
      for (let attempt = 1; ; attempt++) {
        try {
          const [prods] = await Promise.all([
            fetchAll(() => db.from('products').select('id,product_name,brand,category,size_gender,line_type').order('id')),
            loadCodes(),
            loadCases(),
          ]);
          setProducts(prods);
          setLoadError('');
          break;
        } catch (e) {
          const msg = e.message || String(e);
          if (/JWT/i.test(msg) && attempt < 3) { await new Promise(r => setTimeout(r, 2000 * attempt)); continue; }
          setLoadError(msg);
          break;
        }
      }
      setReady(true);
    })();
  }, [userId, loadCodes, loadCases]);

  // 슬랙 댓글 → VOC 처리 기록 (2026-12-22, 서버 함수 voc-slack): 대시보드를 열 때 + 10분마다(보고 있을 때만), 바뀐 VOC만 다시 읽음
  //   안 돼도 화면은 그대로 (콘솔에만 남김)
  useEffect(() => {
    if (!userId || !ready) return;
    let alive = true;
    const sync = async () => {
      if (document.hidden) return;
      try {
        const { data, error } = await db.functions.invoke('voc-slack', { body: { sync: true } });
        if (error) throw error;
        if (data.problems) console.warn('슬랙 댓글 가져오기 일부 실패', data.problems);
        if (!data.voc_ids?.length) return;
        const { data: rows, error: e2 } = await db.from('voc_cases').select('*').in('id', data.voc_ids);
        if (e2) throw e2;
        const fresh = new Map(rows.map(r => [r.id, r]));
        if (alive) setCases(prev => prev.map(c => fresh.get(c.id) || c));
      } catch (e) { console.warn('슬랙 댓글 가져오기 실패', e.message || e); }
    };
    sync();
    const timer = setInterval(sync, 10 * 60 * 1000);
    return () => { alive = false; clearInterval(timer); };
  }, [userId, ready]);

  const productById = useMemo(() => new Map(products.map(p => [p.id, p])), [products]);
  const codeOptions = useCallback((group, includeInactive = false) =>
    codes.filter(c => c.group_key === group && (includeInactive || c.active)).map(c => c.label), [codes]);

  return { products, productById, loadProducts, codes, codeOptions, cases, setCases, daily, setDaily, loadDaily, dailyError, loadCodes, loadCases, ready, loadError };
}

// 상품 카테고리 (상품 마스터 기준). 상품이 연결 안 된 건은 '(미분류)'
const NO_CATEGORY = '(미분류)';
const categoryOf = (productId, productById) => (productId && productById.get(productId)?.category) || NO_CATEGORY;
// VOC는 상품 마스터에 없으면 직접 고른 대분류·중분류(category·sub_category)를 씀
const caseCategory = (c, productById) => (c.product_id && productById.get(c.product_id)?.category) || c.category || NO_CATEGORY;
const caseSubCategory = (c, productById) => (c.product_id && productById.get(c.product_id)?.size_gender) || c.sub_category || '-';
// 추가분류 (오클릭 '추가분류': 앵커 / 레귤러 등) — 상품 마스터와 연결된 VOC만
// 추가분류: 상품 마스터와 연결되면 상품 값, 아니면 VOC에 직접 고른 값 (24 SQL voc_cases.line_type, 2026-10-14)
const caseLineType = (c, productById) => (c.product_id && productById.get(c.product_id)?.line_type) || c.line_type || '';
// 추가분류 뜻 (VOC 볼 때: 앵커 = 브랜드 대표라 우선 대응 · 캐리오버 = 재생산·품질 개선 근거)
const LINE_TYPE_INFO = {
  '앵커': { cls: 'chip-blue', desc: '브랜드를 대표하는 핵심 상품 · VOC 한 건도 브랜드 이미지에 직결 → 우선 대응' },
  '레귤러': { cls: 'chip-green', desc: '일반 운영 상품 (상시·시즌 일반 상품)' },
  '캐리오버': { cls: 'chip-amber', desc: '이전 시즌에서 이어지는 상품 · VOC는 재생산·품질 개선 근거' },
};
const LineTypeChip = ({ type }) => (type
  ? <span className={`chip ${(LINE_TYPE_INFO[type] || {}).cls || ''}`} title={(LINE_TYPE_INFO[type] || {}).desc || type}>{type}</span>
  : <span className="muted">-</span>);
const categoryOptions = (products) => [...[...new Set(products.map(p => p.category).filter(c => c && c !== 'null'))].sort(), NO_CATEGORY];

const caseProductName = (c, productById) => (c.product_id && productById.get(c.product_id)?.product_name) || c.product_name || '(상품 미입력)';

// VOC 옵션(색상·사이즈) — 49 SQL voc_cases.option_text, 2026-12-16 사용자 요청
//   주문번호 → 주문 파일(오클릭·사방넷 order_items)의 옵션. 주문 상품이 하나이고 옵션도 하나면 그것,
//   상품이 여러 개면 VOC 상품명과 겹치는 단어가 가장 많은 줄(동점·0점이면 못 고름 → '')
//   '0 / 0'·'.'처럼 0·기호뿐인 옵션은 빈 값 (오클릭 색상·사이즈 칸이 0인 줄) — 50 SQL 일괄 채우기와 같은 규칙
const cleanOption = (s) => (String(s || '').replace(/[0\s/.:|-]/g, '') ? String(s).trim() : '');
async function findOrderOptions(orderNos) {
  const nos = [...new Set(orderNos.map(n => String(n || '').trim()).filter(Boolean))];
  const map = new Map();
  for (let i = 0; i < nos.length; i += 200) {
    const { data, error } = await db.from('order_items').select('order_no,product_name,option_text').in('order_no', nos.slice(i, i + 200));
    if (error) return map;
    (data || []).forEach(r => { if (!map.has(r.order_no)) map.set(r.order_no, []); map.get(r.order_no).push({ ...r, option_text: cleanOption(r.option_text) }); });
  }
  return map;
}
// 주문 줄들의 옵션 후보 (VOC 창에 '여러 개예요' 안내용)
const orderOptionList = (lines) => [...new Set((lines || []).map(l => l.option_text).filter(Boolean))];
function pickOrderOption(lines, productName) {
  const opts = orderOptionList(lines);
  if (!opts.length) return '';
  if (opts.length === 1 && new Set(lines.map(l => l.product_name)).size === 1) return opts[0];
  const words = (s) => new Set(String(s || '').toLowerCase().split(/[^0-9a-z가-힣]+/).filter(w => w.length >= 2));
  const want = words(productName);
  const scored = lines.filter(l => l.option_text).map(l => ({ o: l.option_text, n: [...words(l.product_name)].filter(w => want.has(w)).length })).sort((a, b) => b.n - a.n);
  return scored[0].n > 0 && !scored.some(x => x.n === scored[0].n && x.o !== scored[0].o) ? scored[0].o : '';
}
// 자동으로 만드는 VOC 줄들에 옵션 채우기 (이미 있으면 그대로). 실패해도 VOC 등록은 계속
async function fillVocOptions(rows) {
  const need = rows.filter(r => !r.option_text && r.order_no);
  if (!need.length) return rows;
  try {
    const map = await findOrderOptions(need.map(r => r.order_no));
    return rows.map(r => (r.option_text || !r.order_no ? r : { ...r, option_text: pickOrderOption(map.get(String(r.order_no).trim()), r.product_name) || null }));
  } catch { return rows; }
}

// ---------- 알림 ----------
const ToastContext = createContext(() => {});
const useToast = () => useContext(ToastContext);

function ToastHost({ children }) {
  const [toast, setToast] = useState(null);
  const show = useCallback((text, kind = 'ok') => setToast({ text, kind, at: Date.now() }), []);
  useEffect(() => {
    if (!toast || toast.kind !== 'ok') return;
    const t = setTimeout(() => setToast(null), 2500);
    return () => clearTimeout(t);
  }, [toast]);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast && <div className={`toast ${toast.kind}`} onClick={() => setToast(null)}>{toast.text}</div>}
    </ToastContext.Provider>
  );
}

// ---------- 안전망 (2026-12-23) ----------
// 불러오기 실패 안내: 못 읽은 것을 '0건'·'없어요'·끝없는 '불러오는 중'으로 보이지 않게. bare = 카드 안에 넣을 때 (테두리 없이)
function LoadError({ what = '데이터', error, onRetry, bare }) {
  return (
    <div className={bare ? '' : 'card'} style={{ color: 'var(--danger)' }}>
      ⚠️ <b>{what}</b> — 불러오지 못했어요. 0건이라는 뜻이 아니에요.
      <div className="hint">인터넷 연결을 확인하고 다시 불러와 주세요. 계속되면 새로고침(F5)해 주세요.{error ? ` (${error})` : ''}</div>
      <button className="btn btn-sm no-print" style={{ marginTop: 8 }} onClick={onRetry || (() => location.reload())}>🔄 다시 불러오기</button>
    </div>
  );
}
// CS 데일리 숫자를 못 읽었을 때 (메인·CS 데일리·보고서 공통)
function DailyLoadError() {
  const { dailyError, loadDaily } = useApp();
  return <LoadError what="CS 데일리 숫자" error={dailyError} onRetry={loadDaily} />;
}

// 오류 경계: 한 화면에서 오류가 나도 앱 전체가 하얗게 되지 않고 메뉴는 살아 있게. 다른 메뉴로 가면 다시 그림 (app.jsx에서 key={route})
//   full = 메뉴까지 못 그렸을 때 (화면 전체 안내)
class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  componentDidCatch(error, info) { console.error('화면 오류:', error, info && info.componentStack); }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className={this.props.full ? 'login-wrap' : ''}>
        <div className="card" style={{ color: 'var(--danger)', maxWidth: 640 }}>
          ⚠️ <b>이 화면에서 오류가 났어요.</b>
          <div className="hint">{this.props.full ? '새로고침해 주세요.' : '다른 메뉴는 그대로 쓸 수 있어요. 새로고침하면 대부분 해결돼요.'} 계속되면 아래 글자를 그대로 알려 주세요 (특정 데이터 한 줄이 원인일 수 있어요).</div>
          <div className="hint" style={{ fontFamily: 'monospace', wordBreak: 'break-all' }}>{String((error && error.message) || error).slice(0, 300)}</div>
          <button className="btn" style={{ marginTop: 10 }} onClick={() => location.reload()}>🔄 새로고침</button>
        </div>
      </div>
    );
  }
}
ErrorBoundary.getDerivedStateFromError = (error) => ({ error });

// ---------- 공통 UI ----------
function PageHeader({ title, desc, children }) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {desc && <p>{desc}</p>}
      </div>
      {children && <div className="filters">{children}</div>}
    </div>
  );
}

function Segmented({ options, value, onChange }) {
  return (
    <div className="segmented">
      {options.map(o => (
        <button key={o.key} className={value === o.key ? 'on' : ''} onClick={() => onChange(o.key)}>{o.label}</button>
      ))}
    </div>
  );
}

function Select({ value, onChange, options, placeholder, className = 'input' }) {
  return (
    <select className={className} value={value} onChange={e => onChange(e.target.value)}>
      {placeholder !== undefined && <option value="">{placeholder}</option>}
      {options.map(o => typeof o === 'string'
        ? <option key={o} value={o}>{o}</option>
        : <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

function Kpi({ label, value, sub, alert, onClick }) {
  // onClick이 있으면 눌러서 해당 목록으로 이동 (메인 '오늘 챙길 것'과 같은 모양)
  return (
    <div className={`kpi${alert ? ' alert' : ''}${onClick ? ' todo-kpi' : ''}`} onClick={onClick} role={onClick ? 'button' : undefined} style={onClick ? { cursor: 'pointer' } : undefined}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}

// wide: 상품명처럼 긴 이름은 이름 칸을 넓히고 두 줄까지 · onPick: 이름을 누르면 실행
function Bars({ items, max, color, wide, onPick, empty }) {
  if (!items.length) return <div className="empty">{empty || '데이터가 없습니다'}</div>;
  const top = max || Math.max(...items.map(i => i.count));
  return (
    <div className={`bars${wide ? ' bars-wide' : ''}`}>
      {items.map(i => (
        <div className="bar-row" key={i.label} title={`${i.label}: ${i.count}건`}>
          {onPick ? <button className="bar-label btn-link" onClick={() => onPick(i.label)}>{i.label}</button> : <span className="bar-label">{i.label}</span>}
          <div className="bar-track"><div className="bar-fill" style={{ width: `${(i.count / top) * 100}%`, background: color }} /></div>
          <span className="bar-value">{i.count}</span>
        </div>
      ))}
    </div>
  );
}

const STATUS_CHIP = { '접수': 'chip-blue', '확인중': 'chip-amber', '처리완료': 'chip-green', '보상완료': 'chip-green' };
const StatusChip = ({ status }) => <span className={`chip ${STATUS_CHIP[status] || ''}`}>{status || '-'}</span>;

// 목록을 10개씩 나눠 보여주고 페이지를 넘기는 부품. resetKey가 바뀌면 1페이지로
function Paged({ items, render, size = 10, resetKey, empty }) {
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [resetKey]);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const cur = Math.min(page, pages);
  if (!items.length) return <div className="empty">{empty || '해당하는 항목이 없어요'}</div>;
  return (
    <>
      {items.slice((cur - 1) * size, cur * size).map(render)}
      <Pager page={cur} pages={pages} onChange={setPage} />
    </>
  );
}

// 검색: 띄어쓴 단어가 모두 들어 있으면 찾음 (순서·띄어쓰기 상관없음). 예) '블랙 차렵' → '블랙 어글리도트 차렵이불'
function matchQuery(q, ...fields) {
  // '-단어' = 그 단어가 들어 있으면 빼기 (예: "베개커버 -플럼")
  const all = String(q || '').toLowerCase().split(/\s+/).filter(t => t && t !== '-');
  if (!all.length) return true;
  const toks = all.filter(t => !t.startsWith('-')), nots = all.filter(t => t.startsWith('-')).map(t => t.slice(1));
  const hay = fields.flat().map(f => String(f ?? '').toLowerCase()).join(' ');
  const hayNS = hay.replace(/\s+/g, '');
  const has = (t) => hay.includes(t) || hayNS.includes(t);
  return toks.every(has) && !nots.some(has);
}

// ---------- 분석 메뉴 공용 조건 (2026-12-07) ----------
// '분석' 탭 5개(VOC 현황·반품교환·리뷰·게시판·해피톡)가 같은 브랜드·기간·검색어를 씀 → 위 조건 줄(insights.jsx AnalysisBar)에서 한 번만 고름
// 탭을 옮겨도·새로고침해도 유지 (sessionStorage = 이 창에서만, 창을 닫으면 기본값)
const AF_PERIODS = [
  { key: '7d', label: '지난 7일' }, { key: 'thisMonth', label: '이번 달' }, { key: 'lastMonth', label: '지난 달' },
  { key: '3m', label: '최근 3개월' }, { key: 'year', label: '올해' }, { key: 'custom', label: '직접' },
];
const AF_DEFAULT = { brand: '핀카', period: '3m', from: '', to: '', q: '' };
function afRange(f) {
  const now = new Date(), t = toISODate(now);
  switch (f.period) {
    case '7d': return [toISODate(addDays(now, -6)), t];
    case 'thisMonth': return periodRange('thisMonth');
    case 'lastMonth': return periodRange('lastMonth');
    case 'year': return [`${now.getFullYear()}-01-01`, t];
    case 'custom': return [f.from || t, f.to && f.to >= (f.from || '') ? f.to : t];
    default: return [toISODate(new Date(now.getFullYear(), now.getMonth() - 2, 1)), t];   // 최근 3개월 (이번 달 포함)
  }
}
let afMem = null;
function readAF() {
  if (afMem) return afMem;
  try { afMem = { ...AF_DEFAULT, ...JSON.parse(sessionStorage.getItem('analysisFilter') || '{}') }; } catch { afMem = { ...AF_DEFAULT }; }
  return afMem;
}
function setAF(patch) {
  afMem = { ...readAF(), ...patch };
  try { sessionStorage.setItem('analysisFilter', JSON.stringify(afMem)); } catch {}
  window.dispatchEvent(new Event('analysisfilter'));
}
// { brand, period, q, from, to (YYYY-MM-DD), fromYm, toYm (YYYY-MM), set(patch) }
function useAnalysisFilter() {
  const [f, setF] = useState(readAF);
  useEffect(() => { const on = () => setF(readAF()); window.addEventListener('analysisfilter', on); return () => window.removeEventListener('analysisfilter', on); }, []);
  const [from, to] = afRange(f);
  return { ...f, from, to, fromYm: from.slice(0, 7), toYm: to.slice(0, 7), set: setAF };
}

// 같은 데이터를 두 곳(분석 요약 줄·반품 탭)이 부를 때 한 번만 불러오기 (1분 동안 재사용)
const loadCache = new Map();
function cachedLoad(key, fn, ttl = 60000) {
  const hit = loadCache.get(key);
  if (hit && Date.now() - hit.t < ttl) return hit.p;
  const p = fn();
  loadCache.set(key, { t: Date.now(), p });
  p.catch(() => loadCache.delete(key));
  return p;
}

// 한 페이지에 볼 개수 (목록마다 이 PC에 기억)
const PAGE_SIZES = [15, 50, 100];
function usePageSize(key, def = 15) {
  const [size, setSize] = useState(() => { try { return Number(localStorage.getItem('pageSize:' + key)) || def; } catch { return def; } });
  const set = (n) => { setSize(n); try { localStorage.setItem('pageSize:' + key, String(n)); } catch {} };
  return [size, set];
}

// 페이지 번호 버튼 (현재 페이지 주변 번호만 보여줌) · size/onSize를 주면 '15개씩 · 50개씩 · 100개씩' 선택도 같이
function Pager({ page, pages, onChange, size, onSize }) {
  const sizeSel = onSize ? (
    <select className="input pager-size" value={size} onChange={e => { onSize(Number(e.target.value)); onChange(1); }}>
      {PAGE_SIZES.map(n => <option key={n} value={n}>{n}개씩 보기</option>)}
    </select>
  ) : null;
  if (pages <= 1) return sizeSel ? <div className="pager">{sizeSel}</div> : null;
  const nums = [...new Set([1, page - 2, page - 1, page, page + 1, page + 2, pages])].filter(n => n >= 1 && n <= pages).sort((a, b) => a - b);
  return (
    <div className="pager">
      <button className="btn btn-sm" disabled={page === 1} onClick={() => onChange(page - 1)}>‹ 이전</button>
      {nums.map((n, i) => (
        <React.Fragment key={n}>
          {i > 0 && n - nums[i - 1] > 1 && <span className="muted">…</span>}
          <button className={`btn btn-sm${n === page ? ' btn-primary' : ''}`} onClick={() => onChange(n)}>{n}</button>
        </React.Fragment>
      ))}
      <button className="btn btn-sm" disabled={page === pages} onClick={() => onChange(page + 1)}>다음 ›</button>
      {sizeSel}
    </div>
  );
}
