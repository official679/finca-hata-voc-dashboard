// VOC 접수 폼 · VOC 목록

function usePhotoUrls(paths) {
  const [urls, setUrls] = useState({});
  const key = (paths || []).join('|');
  useEffect(() => {
    if (!paths || !paths.length) { setUrls({}); return; }
    let alive = true;
    db.storage.from(PHOTO_BUCKET).createSignedUrls(paths, 3600).then(({ data }) => {
      if (!alive || !data) return;
      setUrls(Object.fromEntries(data.filter(d => d.signedUrl).map(d => [d.path, d.signedUrl])));
    });
    return () => { alive = false; };
  }, [key]);
  return urls;
}

// 사진 크게 보기 · list를 주면 ‹ › 버튼(키보드 ←→)으로 다음 사진 (2026-10-06)
function Lightbox({ src, list, onClose }) {
  const all = list && list.length ? list : (src ? [src] : []);
  const [i, setI] = useState(0);
  useEffect(() => { setI(Math.max(0, all.indexOf(src))); }, [src]);
  const n = all.length;
  const move = (d) => setI(x => (x + d + n) % n);
  useEffect(() => {
    if (!src) return;
    const onKey = (e) => { if (e.key === 'ArrowRight') move(1); else if (e.key === 'ArrowLeft') move(-1); else if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [src, n]);
  if (!src) return null;
  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
  return (
    <div className="lightbox" onClick={onClose}>
      <img src={all[i] || src} alt="" />
      {n > 1 && <>
        <button type="button" className="lightbox-nav prev" onClick={stop(() => move(-1))} title="이전 사진 (←)">‹</button>
        <button type="button" className="lightbox-nav next" onClick={stop(() => move(1))} title="다음 사진 (→)">›</button>
        <div className="lightbox-count">{i + 1} / {n}</div>
      </>}
    </div>
  );
}

const MAX_PHOTOS = 5;

function PhotoPicker({ existing, onRemoveExisting, files, onAddFiles, onRemoveFile }) {
  const urls = usePhotoUrls(existing);
  const [zoom, setZoom] = useState(null);
  const inputRef = useRef(null);
  const total = existing.length + files.length;
  const [dragOver, setDragOver] = useState(false);
  const addFiles = (list) => {
    const imgs = [...list].filter(f => /^image\//.test(f.type)).slice(0, MAX_PHOTOS - total);
    if (imgs.length) onAddFiles(imgs.map(file => Object.assign(file, { preview: URL.createObjectURL(file) })));
    return imgs.length;
  };
  // 캡처한 이미지를 Ctrl+V로 바로 붙여넣기 (VOC 입력 창이 열려 있을 때)
  const addRef = useRef(addFiles); addRef.current = addFiles;
  useEffect(() => {
    const onPaste = (e) => { const fs = [...(e.clipboardData?.files || [])]; if (fs.some(f => /^image\//.test(f.type)) && addRef.current(fs)) e.preventDefault(); };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, []);
  return (
    <div onDragOver={e => { e.preventDefault(); setDragOver(true); }} onDragLeave={() => setDragOver(false)}
      onDrop={e => { e.preventDefault(); setDragOver(false); addFiles(e.dataTransfer.files); }}
      style={dragOver ? { outline: '2px dashed var(--accent)', outlineOffset: 4, borderRadius: 8 } : null}>
      <div className="photos">
        {existing.map(p => (
          <div className="photo" key={p}>
            {urls[p] && <img src={urls[p]} alt="" onClick={() => setZoom(urls[p])} />}
            <button type="button" className="remove" onClick={() => onRemoveExisting(p)}>×</button>
          </div>
        ))}
        {files.map((f, i) => (
          <div className="photo" key={f.preview}>
            <img src={f.preview} alt="" onClick={() => setZoom(f.preview)} />
            <button type="button" className="remove" onClick={() => onRemoveFile(i)}>×</button>
          </div>
        ))}
        {total < MAX_PHOTOS && (
          <div className="photo-add" onClick={() => inputRef.current.click()}>
            <span style={{ fontSize: 22 }}>＋</span>사진 추가
          </div>
        )}
      </div>
      <input ref={inputRef} type="file" accept="image/*" multiple hidden onChange={e => { addFiles(e.target.files); e.target.value = ''; }} />
      <div className="hint">최대 {MAX_PHOTOS}장 · <b>캡처 후 Ctrl+V로 바로 붙여넣기</b> 또는 사진을 끌어다 놓아도 돼요 · 사진을 누르면 크게 볼 수 있어요</div>
      <Lightbox src={zoom} list={[...existing.map(p => urls[p]).filter(Boolean), ...files.map(f => f.preview)]} onClose={() => setZoom(null)} />
    </div>
  );
}

// 상품명 검색: 단어 일부만 넣어도 (띄어 써도) 목록에서 찾아 고르기
function ProductSearchInput({ value, onChange, products }) {
  const [open, setOpen] = useState(false);
  // 판매처 이름을 그대로 붙여 넣어도 찾을 수 있게 말머리·상품번호·색상/사이즈 수·ver는 빼고 찾음
  //   예: '[29CM 단독] 시티워커 나일론스판 쇼츠 16COLORS' → '시티워커 나일론스판 쇼츠'
  const q = value.replace(/\[[^\]]*\]|\(\d{5,}\)/g, ' ').replace(/\b\d+\s*(colors?|sizes?|patterns?)\b|\bver\s*[\d.]+|\bsize\s*\w+/gi, ' ').trim();
  let hits = value.trim() ? products.filter(p => matchQuery(value, p.product_name) || (q && matchQuery(q, p.product_name))).slice(0, 12) : [];
  // 단어가 모두 들어간 상품이 없으면 → 겹치는 단어가 많은 상품부터 (예: '시그니처 알러지케어 베개커버' → '… 베개커버 (알러지케어)')
  if (!hits.length && q) {
    const words = [...new Set(q.toLowerCase().split(/\s+/).filter(w => w.length >= 2))];
    const need = Math.min(2, words.length);
    hits = products.map(p => { const n = String(p.product_name || '').toLowerCase(); return { p, s: words.filter(w => n.includes(w)).length }; })
      .filter(x => x.s >= need).sort((a, b) => b.s - a.s).slice(0, 12).map(x => x.p);
  }
  const exact = products.some(p => p.product_name === value.trim());
  return (
    <div style={{ position: 'relative' }}>
      <input value={value} onChange={e => { onChange(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder="상품명 단어 일부를 입력하고 목록에서 선택 (예: 블랙 차렵)" autoComplete="off" style={{ paddingRight: 64 }} />
      {value && <button type="button" className="btn btn-sm" onMouseDown={e => e.preventDefault()} onClick={() => { onChange(''); setOpen(true); }}
        style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)' }} title="상품명을 지우고 새로 검색">지우기</button>}
      {open && !exact && hits.length > 0 && (
        <div className="product-suggest">
          {hits.map(p => (
            <button type="button" key={p.id} onMouseDown={e => e.preventDefault()} onClick={() => { onChange(p.product_name); setOpen(false); }}>
              {p.product_name}<span className="muted"> · {p.category || '-'} · {p.size_gender || '-'}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const emptyCase = () => ({
  received_date: today(), brand: '핀카', handler: '', platform: '', order_no: '', orderer: '', receiver: '',
  product_name: '', option_text: '', voc_type: '', consult_method: '', status: '접수', reason_category: '', reason_detail: '',
  note: '', action_required: '', photos: [], handling: '', department: '', completed_at: '', category: '', sub_category: '', line_type: '',
});

// 추가분류 추천: 분류 추천과 같은 방식(이름의 단어가 들어간 상품들의 추가분류가 70% 이상 같으면)
//   색 이름(버건디브라운·핑크민트 등)은 상품 라인과 상관없어서 건너뜀
const GUESS_COLOR = /^(딥|라이트|다크|페일|더스트)?(버건디|와인|퍼플|라일락|라벤더|플럼|핑크|로즈|마젠타|체리|레드|코랄|오렌지|옐로우|레몬|버터|베이지|크림|아이보리|화이트|그레이|차콜|블랙|네이비|블루|스카이|틸|민트|그린|올리브|카키|브라운|초콜릿|모카|카멜|골드|실버)+$/;
function guessLineType(name, products) {
  const words = [...new Set(coreName(name).toLowerCase().split(/[\s_/,·&+()-]+/).filter(w => w.length >= 2 && !/^\d+$/.test(w) && !GUESS_SKIP.test(w) && !GUESS_COLOR.test(w)))].reverse();
  for (const word of words) {
    const hits = products.filter(p => p.line_type && String(p.product_name || '').toLowerCase().includes(word));
    if (hits.length < 2) continue;
    const count = {}; hits.forEach(p => { count[p.line_type] = (count[p.line_type] || 0) + 1; });
    const [top, n] = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
    if (n / hits.length < 0.7) continue;
    return { word, n: hits.length, line_type: top };
  }
  return null;
}

// 상품 마스터에 없는 이름의 분류 추천: 이름의 단어마다 그 단어가 들어간 같은 브랜드 상품을 모아,
// 분류가 거의 하나로 모이는(80% 이상, 2개 이상) 단어를 고름. 상품 종류는 보통 이름 끝에 오므로 뒤 단어부터 봄
// (예: 'Halter Neck Bikini Set' → SW · TP 투피스/셋업). 무늬·색·소재 같은 꾸밈말은 건너뜀 (패턴 → 양말로 잘못 가는 것 방지)
const GUESS_SKIP = /^(패턴|패턴즈|patterns?|스트라이프|stripe|체크|check|도트|dot|컬러|colors?|빈티지|vintage|베이직|basic|클래식|classic|코튼|cotton|순면|단독|기프트|gift|신규|new|리뉴얼|골라담기|핀카|hata|finca|하타)$/i;
// (2026-12-15) 마스터는 발매트도 '러그 50x70'처럼 '러그'로 적음 → 이름에 '발매트·주방매트'가 있으면 'MT 발매트' 소분류로
// 소분류가 갈리면(예: '러그' = 크기에 따라 AR 대형러그/MT 발매트 반반) 대분류만 추천, 소분류는 비움
const subOf = (p) => (p.size_gender && p.size_gender !== 'null' ? p.size_gender : '');
function guessCategory(name, products) {
  const words = [...new Set(coreName(name).toLowerCase().split(/[\s_/,·&+()-]+/).filter(w => w.length >= 2 && !/^\d+$/.test(w) && !GUESS_SKIP.test(w)))].reverse();
  // 1차 = 대분류+소분류가 모이는 단어 → 발매트 이름 → 2차 = 대분류만 모이는 단어
  for (const withSub of [true, false]) {
    // 미니어처 베딩 = HM / MB (2026-12-18 사용자: 옛 단품 코드는 마스터에 AC/ET로 남아 80% 규칙에 안 걸림, 키링·인형·콜라보·패키지는 뺌)
    if (withSub && /미니어처/.test(String(name || '')) && /베딩|베개|이불|매트리스/.test(String(name || '')) && !/키링|인형|퍼글러|산리오|패키지/.test(String(name || ''))) {
      const mb = products.filter(p => p.category === 'HM' && /^MB\b/.test(subOf(p)));
      if (mb.length) return { word: '미니어처', n: mb.length, category: 'HM', sub: subOf(mb[0]) };
    }
    if (!withSub && /발매트|주방매트/.test(String(name || ''))) {
      const mats = products.filter(p => p.category && /^MT\b/.test(subOf(p)));
      if (mats.length >= 2) return { word: '발매트', n: mats.length, category: mats[0].category, sub: subOf(mats[0]) };
    }
    for (const word of words) {
      const hits = products.filter(p => p.category && String(p.product_name || '').toLowerCase().includes(word));
      if (hits.length < 2) continue;
      const count = {};
      hits.forEach(p => { const k = withSub ? `${p.category}|${subOf(p)}` : `${p.category}|`; count[k] = (count[k] || 0) + 1; });
      const [top, n] = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
      if (n / hits.length < 0.8) continue;
      const [category, sub] = top.split('|');
      return { word, n: hits.length, category, sub };
    }
  }
  return null;
}

// 처리 기록 (2026-10-14 사용자 요청, 25 SQL voc_cases.process_log): 팀마다 한 줄씩 쌓음 [{ d, dept, text }]
//   담당 부서 = 기록에 나온 부서('CX, 물류'처럼 쉼표로 한 칸), 처리 메모(note) = 기록을 글로 이은 것(데일리 리포트·검색용)
//   이미 있는 VOC는 추가·지우기 즉시 저장. 기록이 없는 예전 VOC는 처리 메모를 첫 기록으로 보여 줌
const splitDepts = (v) => String(v || '').split(',').map(x => x.trim()).filter(Boolean);
const logDepts = (log) => [...new Set(log.map(l => l.dept).filter(Boolean))].join(', ');
const logNote = (log) => log.map(l => `${fmtDate(l.d)} ${l.dept ? l.dept + ': ' : ''}${l.text}`).join('\n');
const initialLog = (c) => {
  if (Array.isArray(c?.process_log) && c.process_log.length) return c.process_log;
  if (c?.note && String(c.note).trim()) return [{ d: c.received_date || today(), dept: splitDepts(c.department)[0] || 'CX', text: String(c.note).trim() }];
  return [];
};

function ProcessLog({ log, options, onAdd, onRemove, busy }) {
  const [dept, setDept] = useState(options.includes('CX') ? 'CX' : (options[0] || ''));
  const [text, setText] = useState('');
  const add = async () => {
    const t = text.trim();
    if (!t || busy) return;
    if (await onAdd({ d: today(), dept, text: t })) setText('');
  };
  return (
    <div className="plog">
      {log.length === 0 && <div className="plog-empty">아직 기록이 없어요</div>}
      {log.map((l, i) => (
        <div className="plog-row" key={i}>
          <span className="muted">{fmtDate(l.d)}</span>
          <span>{l.dept && <span className="plog-dept">{l.dept}</span>}</span>
          <span style={{ whiteSpace: 'pre-wrap' }}>{l.text}</span>
          <button type="button" className="plog-del" title="이 기록 지우기" disabled={busy} onClick={() => onRemove(i)}>×</button>
        </div>
      ))}
      <div className="plog-add">
        <div className="plog-depts">
          <span className="muted">부서</span>
          {options.map(d => <button type="button" key={d} className={'dept-opt' + (d === dept ? ' on' : '')} onClick={() => setDept(d)}>{d}</button>)}
        </div>
        <div className="plog-line">
          {/* 여러 줄 기록 (2026-10-22 사용자 요청): Enter = 추가, Shift+Enter = 줄바꿈 · 한글 입력 중 Enter는 무시 */}
          <textarea className="input" rows={Math.min(6, Math.max(1, text.split('\n').length))} value={text} onChange={e => setText(e.target.value)}
            placeholder="무엇을 했는지 적기 (예: 재발송 처리, 상품팀에 불량 사진 전달) · 줄바꿈 = Shift+Enter"
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); add(); } }} />
          <button type="button" className="btn btn-primary btn-sm" disabled={busy || !text.trim()} onClick={add}>{busy ? '저장 중…' : '추가'}</button>
        </div>
      </div>
    </div>
  );
}

// 저장 전에 '창을 연 뒤 다른 사람(또는 Claude)이 먼저 고쳤는지' 확인 (2026-12-07 사용자 요청)
//   VOC 창은 열 때 내용을 통째로 저장해서, 열어 둔 사이 바뀐 상태·기록이 조용히 덮였음 (리콜로 닫은 VOC가 다시 '확인중'이 됨)
//   voc_cases에 수정 시각 칸이 없어서, 창을 열 때 값과 지금 DB 값을 칸별로 비교 · issue_id·product_id 연결처럼 창에 없는 칸은 비교 안 함
const VOC_CONFLICT_KEYS = ['received_date', 'brand', 'handler', 'platform', 'order_no', 'orderer', 'receiver', 'product_name', 'option_text', 'voc_type', 'consult_method',
  'status', 'reason_category', 'reason_detail', 'process_log', 'note', 'action_required', 'handling', 'department', 'completed_at', 'action_done', 'photos'];
const vocConflictVal = (v) => (v === null || v === undefined || v === '' ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
// 바뀌었으면 { fresh, keys } (fresh = 지금 DB 행), 아니면 null
async function findVocConflict(base) {
  const { data, error } = await db.from('voc_cases').select('*').eq('id', base.id).single();
  if (error) throw new Error('최신 내용 확인 실패: ' + error.message);
  const keys = VOC_CONFLICT_KEYS.filter(k => vocConflictVal(base[k]) !== vocConflictVal(data[k]));
  return keys.length ? { fresh: data, keys } : null;
}
const VOC_CONFLICT_LABEL = { status: '진행 상태', process_log: '처리 기록', note: '처리 기록', completed_at: '완료일', handling: '처리 구분', action_required: '후속 조치', action_done: '후속 조치', photos: '사진', voc_type: 'VOC 구분', department: '담당 부서' };

function VocForm({ initial, onSaved, onCancel }) {
  const { products, productById, codeOptions, setCases } = useApp();
  const toast = useToast();
  const [form, setForm] = useState(() => {
    if (!initial) return emptyCase();
    const f = { ...emptyCase(), ...initial };
    Object.keys(f).forEach(k => { if (f[k] === null) f[k] = ''; });
    f.product_name = caseProductName(initial, productById);
    if (f.product_name === '(상품 미입력)') f.product_name = '';
    return f;
  });
  const [keptPhotos, setKeptPhotos] = useState(initial?.photos || []);
  const [newFiles, setNewFiles] = useState([]);
  const [saving, setSaving] = useState(false);
  const [log, setLog] = useState(() => initialLog(initial));
  const [logBusy, setLogBusy] = useState(false);
  // 담당 부서: 기록이 있으면 기록에서, 없으면 예전 값 그대로
  const deptOf = (l) => (l.length ? logDepts(l) : (form.department || ''));
  // 창을 연 때의 DB 값 (기록을 바로 저장하면 그 결과로 바뀜) → 저장 전에 지금 DB와 비교
  const baseRef = useRef(initial);
  // 먼저 고친 게 있으면 저장 멈춤 + 목록을 최신으로 바꿔 둠 → 창을 다시 열면 최신 내용
  const stopIfChanged = async () => {
    if (!initial) return false;
    const c = await findVocConflict(baseRef.current);
    if (!c) return false;
    setCases(prev => prev.map(x => x.id === c.fresh.id ? c.fresh : x));
    const what = [...new Set(c.keys.map(k => VOC_CONFLICT_LABEL[k] || '내용'))].join('·');
    toast(`⚠️ 이 창을 연 뒤 다른 사람이 먼저 고쳤어요 (${what}). 덮어쓰지 않으려고 저장을 멈췄어요. 창을 닫고 다시 열어서 고쳐 주세요.`, 'err');
    return true;
  };

  // 이미 있는 VOC = 바로 저장 (사용자 선택: 추가하는 순간 저장), 새 VOC = 'VOC 접수' 때 같이 저장
  const saveLog = async (next) => {
    if (!initial) { setLog(next); return true; }
    setLogBusy(true);
    try { if (await stopIfChanged()) { setLogBusy(false); return false; } }
    catch (err) { setLogBusy(false); toast('❌ ' + err.message, 'err'); return false; }
    const patch = { process_log: next, department: deptOf(next) || null, note: logNote(next) || null };
    const { data, error } = await db.from('voc_cases').update(patch).eq('id', initial.id).select().single();
    setLogBusy(false);
    if (error) { toast('❌ 기록 저장 실패: ' + error.message, 'err'); return false; }
    baseRef.current = data;
    setLog(next);
    setForm(prev => ({ ...prev, department: patch.department || '', note: patch.note || '' }));
    setCases(prev => prev.map(c => c.id === data.id ? data : c));
    toast('✅ 기록 저장');
    return true;
  };
  const addLog = (entry) => saveLog([...log, entry]);
  const removeLog = (i) => (confirm('이 기록을 지울까요?') ? saveLog(log.filter((_, j) => j !== i)) : false);

  const set = (k) => (v) => setForm(prev => ({ ...prev, [k]: v }));
  const onInput = (k) => (e) => set(k)(e.target.value);

  // 옵션이 비어 있고 주문번호가 있으면 주문 파일(오클릭·사방넷)에서 옵션 찾아 넣기 (2026-12-16) — 저장해야 들어감
  const [optHint, setOptHint] = useState('');
  useEffect(() => {
    const no = form.order_no.trim();
    if (!no || form.option_text.trim()) return;
    let alive = true;
    const t = setTimeout(async () => {
      const lines = (await findOrderOptions([no])).get(no);
      if (!alive || !lines) return;
      const opt = pickOrderOption(lines, form.product_name);
      if (opt) { setForm(prev => (prev.option_text.trim() ? prev : { ...prev, option_text: opt })); setOptHint('주문 파일에서 찾았어요 · 저장하면 들어가요'); }
      else if (orderOptionList(lines).length) setOptHint(`주문에 상품·옵션이 여러 개예요: ${orderOptionList(lines).join(', ')} — 맞는 걸 적어 주세요`);
    }, 500);
    return () => { alive = false; clearTimeout(t); };
  }, [form.order_no]);

  const brandProducts = useMemo(
    () => products.filter(p => p.brand === PRODUCT_BRAND[form.brand]),
    [products, form.brand]);
  const matchedProduct = brandProducts.find(p => p.product_name === form.product_name.trim());

  const allCategories = useMemo(() => categoryOptions(products).filter(c => c !== NO_CATEGORY), [products]);
  const subCategories = useMemo(() => [...new Set(products.filter(p => p.category === form.category).map(p => p.size_gender).filter(v => v && v !== 'null'))].sort(), [products, form.category]);

  const withCurrent = (opts, current) => (current && !opts.includes(current) ? [...opts, current] : opts);
  // 마스터에 없는 상품 → 이름에 같은 단어가 들어간 상품들의 분류를 추천 (자동 적용은 안 함, 버튼으로)
  const categoryHint = useMemo(
    () => (matchedProduct || !form.product_name.trim() ? null : guessCategory(form.product_name, brandProducts)),
    [matchedProduct, form.product_name, brandProducts]);
  const lineHint = useMemo(
    () => (matchedProduct || !form.product_name.trim() ? null : guessLineType(form.product_name, brandProducts)),
    [matchedProduct, form.product_name, brandProducts]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (await stopIfChanged()) return;   // 사진 올리기 전에 확인 (멈추면 사진도 안 올라감)
      const uploaded = [];
      for (const original of newFiles) {
        const file = await shrinkImage(original);
        const ext = file === original ? (file.name.split('.').pop() || 'jpg').toLowerCase() : 'jpg';
        const path = `${form.received_date.slice(0, 7)}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
        const { error } = await db.storage.from(PHOTO_BUCKET).upload(path, file, { contentType: file.type });
        if (error) throw new Error('사진 업로드 실패: ' + error.message);
        uploaded.push(path);
      }

      const row = {
        received_date: form.received_date,
        brand: form.brand,
        handler: form.handler || null,
        platform: form.platform || null,
        order_no: form.order_no.trim() || null,
        orderer: form.orderer.trim() || null,
        receiver: form.receiver.trim() || null,
        product_id: matchedProduct ? matchedProduct.id : null,
        product_name: form.product_name.trim() || null,
        option_text: form.option_text.trim() || null,
        voc_type: form.voc_type || null,
        consult_method: form.consult_method || null,
        status: form.status || '접수',
        reason_category: form.reason_category || null,
        reason_detail: form.reason_detail.trim() || null,
        process_log: log,
        note: logNote(log) || null,
        action_required: form.action_required || null,
        handling: form.handling || null,
        department: deptOf(log) || null,
        completed_at: form.completed_at || null,
        // 상품 마스터에 없는 상품만 직접 고른 분류 저장 (마스터와 연결되면 마스터 분류 사용)
        ...(matchedProduct || !(form.category || initial?.category) ? {} : { category: form.category || null, sub_category: form.category ? (form.sub_category || null) : null }),
        ...(matchedProduct ? (initial?.line_type ? { line_type: null } : {}) : (form.line_type || initial?.line_type ? { line_type: form.line_type || null } : {})),
        // 후속 조치가 바뀌면 다시 '진행 중'으로
        action_done: !!(initial && initial.action_done && (initial.action_required || '') === form.action_required),
        photos: [...keptPhotos, ...uploaded],
      };

      const query = initial
        ? db.from('voc_cases').update(row).eq('id', initial.id)
        : db.from('voc_cases').insert(row);
      const { data, error } = await query.select().single();
      if (error) throw error;

      const removed = (initial?.photos || []).filter(p => !keptPhotos.includes(p));
      if (removed.length) await db.storage.from(PHOTO_BUCKET).remove(removed);

      if (initial) baseRef.current = data;
      setCases(prev => initial ? prev.map(c => c.id === data.id ? data : c) : [data, ...prev]);
      toast(initial ? '✅ VOC 수정 완료' : '✅ VOC 접수 완료');
      newFiles.forEach(f => URL.revokeObjectURL(f.preview));
      if (onSaved) onSaved(data);
      if (!initial) { setForm(prev => ({ ...emptyCase(), received_date: prev.received_date, brand: prev.brand, handler: prev.handler })); setKeptPhotos([]); setNewFiles([]); setLog([]); setOptHint(''); }
    } catch (err) {
      toast('❌ 저장 실패: ' + (err.message || err), 'err');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!confirm('이 VOC를 삭제할까요? 되돌릴 수 없어요.')) return;
    const { error } = await db.from('voc_cases').delete().eq('id', initial.id);
    if (error) { toast('❌ 삭제 실패: ' + error.message, 'err'); return; }
    if (initial.photos?.length) await db.storage.from(PHOTO_BUCKET).remove(initial.photos);
    setCases(prev => prev.filter(c => c.id !== initial.id));
    toast('✅ 삭제 완료');
    if (onSaved) onSaved(null);
  };

  const field = (label, control, required) => (
    <div className="field"><label>{label}{required && <span className="req"> *</span>}</label>{control}</div>
  );

  return (
    <form onSubmit={handleSubmit}>
      <div className="form-section">기본 정보</div>
      <div className="form-grid">
        {field('접수일', <input type="date" value={form.received_date} onChange={onInput('received_date')} required />, true)}
        {field('브랜드', <Select className="" value={form.brand} onChange={set('brand')} options={withCurrent(codeOptions('brand'), form.brand)} />, true)}
        {field('처리자', <Select className="" value={form.handler} onChange={set('handler')} options={withCurrent(codeOptions('handler'), form.handler)} placeholder="선택" />)}
        {field('구매 플랫폼', <Select className="" value={form.platform} onChange={set('platform')} options={withCurrent(codeOptions('platform'), form.platform)} placeholder="선택" />)}
        {field('주문번호', <input value={form.order_no} onChange={onInput('order_no')} />)}
        {field('주문자', <input value={form.orderer} onChange={onInput('orderer')} />)}
      </div>

      <div className="form-section">상품 · 내용</div>
      <div className="form-grid">
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label>상품명</label>
          <ProductSearchInput value={form.product_name} onChange={set('product_name')} products={brandProducts} />
          <div className="hint">
            {form.product_name.trim() === '' ? `${form.brand} 상품 ${brandProducts.length.toLocaleString()}개에서 검색돼요`
              : matchedProduct ? `✓ 상품 마스터와 연결됨 (대분류 ${matchedProduct.category || '-'} · 중분류 ${matchedProduct.size_gender || '-'})`
              : '상품 마스터에 없는 이름이에요. 아래 대분류·중분류를 직접 골라 주세요.'}
          </div>
        </div>
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label>옵션 (색상 / 사이즈)</label>
          <input value={form.option_text} onChange={e => { setOptHint(''); set('option_text')(e.target.value); }} placeholder="예: 네이비 / Q" />
          {optHint && <div className="hint">{optHint}</div>}
        </div>
        {/* 대분류·중분류는 항상 보임: 상품 마스터와 연결되면 상품 분류로 자동(고칠 수 없음), 아니면 직접 고름 */}
        {matchedProduct ? <>
          {field('대분류 (상품에서 자동)', <input value={matchedProduct.category || '-'} disabled />)}
          {field('중분류 (상품에서 자동)', <input value={matchedProduct.size_gender || '-'} disabled />)}
          {field('추가분류 (상품에서 자동)', <input value={matchedProduct.line_type || '-'} disabled />)}
        </> : <>
          {field('추가분류', <Select className="" value={form.line_type} onChange={set('line_type')} options={withCurrent(Object.keys(LINE_TYPE_INFO), form.line_type)} placeholder="선택" />)}
          {lineHint && form.line_type !== lineHint.line_type && (
            <div className="hint" style={{ gridColumn: '1 / -1' }}>
              💡 이름에 <b>'{lineHint.word}'</b>가 들어간 상품 {lineHint.n}개는 주로 <b>{lineHint.line_type}</b>이에요{' '}
              <button type="button" className="btn btn-sm" onClick={() => set('line_type')(lineHint.line_type)}>추가분류 넣기</button>
            </div>
          )}
          {field('대분류', <Select className="" value={form.category} onChange={v => setForm(prev => ({ ...prev, category: v, sub_category: '' }))} options={withCurrent(allCategories, form.category)} placeholder="선택" />)}
          {field('중분류', <Select className="" value={form.sub_category} onChange={set('sub_category')} options={withCurrent(subCategories, form.sub_category)} placeholder={form.category ? '선택' : '대분류 먼저'} />)}
          {categoryHint && (form.category !== categoryHint.category || form.sub_category !== (categoryHint.sub || '')) && (
            <div className="hint" style={{ gridColumn: '1 / -1' }}>
              💡 이름에 <b>'{categoryHint.word}'</b>가 들어간 상품 {categoryHint.n}개는 <b>{categoryHint.category}{categoryHint.sub ? ` · ${categoryHint.sub}` : ''}</b>이에요{' '}
              <button type="button" className="btn btn-sm" onClick={() => setForm(prev => ({ ...prev, category: categoryHint.category, sub_category: categoryHint.sub || '' }))}>이 분류로 넣기</button>
            </div>
          )}
        </>}
        {field('VOC 구분', <Select className="" value={form.voc_type} onChange={set('voc_type')} options={withCurrent(codeOptions('voc_type'), form.voc_type)} placeholder="선택" />)}
        {field('문의 채널', <Select className="" value={form.consult_method} onChange={set('consult_method')} options={withCurrent(codeOptions('consult_method'), form.consult_method)} placeholder="선택" />)}
        {field('사유 카테고리', <Select className="" value={form.reason_category} onChange={set('reason_category')} options={withCurrent(codeOptions('reason'), form.reason_category)} placeholder="선택" />)}
        {/오배송|누락/.test(form.voc_type || '') && (
          <div className="muted" style={{ gridColumn: '1 / -1', fontSize: 12, marginTop: -6 }}>
            출고 오류 원인 (2026-12-14~): <b>오매칭</b> = 오클릭·사방넷 매칭이 잘못돼 다른 상품 출고 · <b>물류 오출고</b> = 매칭은 맞는데 창고에서 잘못 보냄 · <b>구성 누락</b> = 일부·사은품이 빠짐
          </div>
        )}
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label>상세 사유 (고객 문의 내용)</label>
          <textarea value={form.reason_detail} onChange={onInput('reason_detail')} rows="3" />
        </div>
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label>사진</label>
          <PhotoPicker
            existing={keptPhotos}
            onRemoveExisting={p => setKeptPhotos(prev => prev.filter(x => x !== p))}
            files={newFiles}
            onAddFiles={fs => setNewFiles(prev => [...prev, ...fs])}
            onRemoveFile={i => setNewFiles(prev => prev.filter((_, j) => j !== i))}
          />
        </div>
      </div>

      <div className="form-section">처리</div>
      <div className="form-grid">
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label>처리 기록 <span className="muted" style={{ fontWeight: 400 }}>{initial ? '(추가하면 바로 저장돼요)' : '(VOC 접수 때 같이 저장돼요)'}</span>
            {deptOf(log) && <span style={{ marginLeft: 8 }}>담당 부서 {splitDepts(deptOf(log)).map(d => <span key={d} className="plog-dept">{d}</span>)}</span>}
          </label>
          <ProcessLog log={log} options={codeOptions('department')} onAdd={addLog} onRemove={removeLog} busy={logBusy} />
        </div>
        {initial && canSlack(initial) && <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label>💬 슬랙 공유 <span className="muted" style={{ fontWeight: 400 }}>(저장된 내용으로 올라가요 · 고친 게 있으면 저장 먼저)</span></label>
          <VocSlackPost key={initial.id} vocCase={initial} />
        </div>}
        {initial && <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label>🔧 개선 이슈 <span className="muted" style={{ fontWeight: 400 }}>(원인을 고쳐야 할 때 · 여러 VOC를 한 이슈로 묶어 부서별로 팔로업)</span></label>
          <VocIssueLink vocCase={initial} productName={form.product_name} />
        </div>}
        {field('진행상황', <Select className="" value={form.status} onChange={set('status')} options={withCurrent(codeOptions('status'), form.status)} />)}
        {field('처리 구분', <Select className="" value={form.handling} onChange={set('handling')} options={withCurrent(codeOptions('handling'), form.handling)} placeholder="선택" />)}
        {field('완료일', <input type="date" value={form.completed_at} onChange={onInput('completed_at')} />)}
        {SHOW_FOLLOWUP && field('후속 조치', <Select className="" value={form.action_required} onChange={set('action_required')} options={withCurrent(codeOptions('action'), form.action_required)} placeholder="없음" />)}
      </div>

      <div className="form-actions">
        {initial && <button type="button" className="btn btn-danger" style={{ marginRight: 'auto' }} onClick={handleDelete}>삭제</button>}
        {onCancel && <button type="button" className="btn" onClick={onCancel}>취소</button>}
        <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? '저장 중...' : initial ? '수정 저장' : 'VOC 접수'}</button>
      </div>
    </form>
  );
}

function VocEntryPage() {
  return (
    <>
      <PageHeader title="VOC 접수" desc="브랜드 과실 교환·반품, 강성 고객, 재입고 문의 등 개별 VOC를 접수해요." />
      <div className="card" style={{ maxWidth: 960 }}><VocForm /></div>
    </>
  );
}

// 노션·슬랙에 붙일 대시보드 주소 복사 (2026-11-16): 한 건 = #/voc-list?id=N, 목록 = 지금 걸린 조건 그대로
async function copyVocLink(hash, toast, label) {
  const url = `${location.origin}${location.pathname}${hash}`;
  try { await navigator.clipboard.writeText(url); toast(`🔗 ${label} 링크를 복사했어요`); } catch { toast('❌ 복사하지 못했어요', 'err'); }
}

// 💬 슬랙에 올리기 (2026-12-22, 테스트 기간 = 버튼으로): 과실·오매칭 VOC만. 글·태그는 서버 함수 voc-slack이 만듦
//   사진은 처음엔 하나도 안 골라짐: 송장(이름·주소)이 찍힌 사진은 사람이 보고 빼야 해서. 저장된 내용으로 올라감
const canSlack = (c) => isFault(c.voc_type) || c.reason_category === '오매칭';   // voc-slack canPost와 같은 기준
async function callVocSlack(body) {
  const { data, error } = await db.functions.invoke('voc-slack', { body });
  if (!error) return data;
  let why = error.message;
  try { why = (await error.context.json()).error || why; } catch { /* 응답 글이 없으면 기본 문구 */ }
  throw new Error(why);
}
// 처리 기록 중 슬랙 댓글로 들어온 것의 수 (voc-slack이 글 끝에 ' (슬랙)'을 붙임)
const slackReplies = (c) => (Array.isArray(c.process_log) ? c.process_log : []).filter(l => / \(슬랙\)$/.test(l.text || '')).length;
const slackPlain = (t) => String(t || '').replace(/<@[^>]*>/g, '@담당자').replace(/<!subteam[^>]*>/g, '@팀').replace(/<[^|>]*\|([^>]*)>/g, '🔗 $1')
  .replace(/[*_]/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

function VocSlackPost({ vocCase }) {
  const toast = useToast();
  const [view, setView] = useState(null);      // 미리보기 결과
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const [zoom, setZoom] = useState(null);
  const photos = vocCase.photos || [];
  const urls = usePhotoUrls(view ? photos : []);
  const call = async (send) => {
    setBusy(true);
    try {
      const res = (await callVocSlack({ items: [{ id: vocCase.id, photos: send ? picked : [] }], ...(send ? { send: true } : {}) })).results[0];
      if (!send) { setPicked([]); setView(res); return; }
      if (res.result !== '보냄' && res.result !== '이미 보냄') throw new Error(`${res.result}${res.error ? ' · ' + res.error : ''}`);
      setView({ ...res, result: '이미 보냄' });
      if (res.photo_errors) toast(`⚠️ 글은 올렸는데 사진 ${res.photo_errors.length}장이 안 올라갔어요`, 'err');
      else toast(res.result === '보냄' ? '✅ 슬랙에 올렸어요' : '이미 슬랙에 올린 VOC예요');
    } catch (e) { toast('❌ 슬랙: ' + (e.message || e), 'err'); }
    finally { setBusy(false); }
  };
  if (!view) return <button type="button" className="btn btn-sm" disabled={busy} onClick={() => call(false)}>{busy ? '불러오는 중...' : '💬 슬랙에 올리기'}</button>;
  if (view.result === '이미 보냄') return <div className="hint">✅ 슬랙에 올린 VOC예요 · 댓글은 처리 기록에 자동으로 붙어요</div>;
  if (view.result !== '미리보기') return <div className="hint">올릴 수 없어요: {view.result}</div>;
  const toggle = (p) => setPicked(prev => (prev.includes(p) ? prev.filter(x => x !== p) : [...prev, p]));
  return (
    <div className="slack-post">
      <div className="slack-text">{slackPlain(view.text)}</div>
      {photos.length > 0 && <>
        <div className="hint">⚠️ <b>송장·이름·주소가 보이는 사진은 고르지 마세요</b> · 사진을 누르면 크게 보여요</div>
        <div className="photos">
          {photos.map((p, i) => (
            <label key={p} className="slack-photo">
              <div className="photo">{urls[p] && <img src={urls[p]} alt="" onClick={e => { e.preventDefault(); setZoom(urls[p]); }} />}</div>
              <span><input type="checkbox" checked={picked.includes(p)} onChange={() => toggle(p)} /> {i + 1}번</span>
            </label>
          ))}
        </div>
      </>}
      <div className="slack-actions">
        <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => call(true)}>{busy ? '올리는 중...' : `올리기 (사진 ${picked.length}장)`}</button>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setView(null)}>취소</button>
      </div>
      <Lightbox src={zoom} list={photos.map(p => urls[p]).filter(Boolean)} onClose={() => setZoom(null)} />
    </div>
  );
}

function VocEditPanel({ vocCase, onClose }) {
  const toast = useToast();
  if (!vocCase) return null;
  return (
    <div className="overlay" {...overlayClose(onClose)}>
      <div className="panel" onClick={e => e.stopPropagation()}>
        <div className="panel-head">
          <h2>VOC 상세 · 수정</h2>
          {vocCase.id && <button className="btn btn-sm" style={{ marginLeft: 'auto', marginRight: 6 }} onClick={() => copyVocLink(`#/voc-list?id=${vocCase.id}`, toast, `VOC #${vocCase.id}`)} title="이 VOC 한 건만 여는 주소 (노션·슬랙에 붙여 넣기)">🔗 링크 복사</button>}
          <button className="btn btn-sm" onClick={onClose}>닫기</button>
        </div>
        <div className="card"><VocForm initial={vocCase} onSaved={onClose} onCancel={onClose} /></div>
      </div>
    </div>
  );
}

function downloadCsv(filename, header, rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '﻿' + [header, ...rows].map(r => r.map(esc).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

const REASON_EMPTY = '(미입력)';   // 사유 카테고리를 안 넣은 VOC (리뷰에서 자동 등록된 건 등)

function VocListPage({ initialFilter }) {
  const { cases, codeOptions, productById, products } = useApp();
  // 다른 화면에서 조건을 넘겨 열기 (예: 메인 '과실 VOC 사유' 막대 → #/voc-list?brand=핀카&from=…&fault=1&reason=(미입력))
  const EMPTY_FILTER = { from: '', to: '', brand: '', handler: '', platform: '', channel: '', voc_type: '', status: '', reason: '', action: '', dept: '', category: '', line: '', fault: '', q: '' };
  const urlFilter = useMemo(() => Object.fromEntries([...new URLSearchParams(location.hash.split('?')[1] || '')].filter(([k]) => k in EMPTY_FILTER)), []);
  const [f, setF] = useState({ ...EMPTY_FILTER, ...initialFilter, ...urlFilter });
  // 위쪽 탭 (2026-10-14 정리): 처리할 것(접수·확인중) / 끝난 것 / 전체 · 다른 화면에서 조건을 넘겨 열면 전체로
  const OPEN_STATUS = ['접수', '확인중'];
  const [tab, setTab] = useState(() => (new URLSearchParams(location.hash.split('?')[1] || '').get('tab') === 'issues' ? 'issues'
    : Object.keys(urlFilter).length || (initialFilter && Object.keys(initialFilter).length) ? 'all' : 'open'));
  // 🔧 개선 이슈 탭 숫자 (진행 중)
  const [openIssues, setOpenIssues] = useState(0);
  useEffect(() => { db.from('voc_issues').select('id', { count: 'exact', head: true }).neq('status', '완료').then(({ count }) => setOpenIssues(count || 0)); }, [tab]);
  // 자주 안 쓰는 필터는 접어 둠 (걸려 있으면 펼침)
  const MORE_KEYS = ['handler', 'platform', 'channel', 'voc_type', 'category', 'line', 'reason', 'fault', 'status', 'dept', 'action'];
  const [moreOpen, setMoreOpen] = useState(() => MORE_KEYS.some(k => ({ ...initialFilter, ...urlFilter })[k]));
  const lineOptions = useMemo(() => [...new Set(products.map(p => p.line_type).filter(Boolean))].sort(), [products]);
  const [editing, setEditing] = useState(null);
  const set = (k) => (v) => setF(prev => ({ ...prev, [k]: v }));
  // 회의록 등에서 #/voc-list?id=123 으로 오면 그 VOC 상세를 바로 엶 (2026-10-14)
  const openId = useMemo(() => new URLSearchParams(location.hash.split('?')[1] || '').get('id'), []);
  useEffect(() => {
    if (!openId) return;
    const c = cases.find(x => String(x.id) === openId);
    if (c) setEditing(c);
  }, [openId, cases.length]);

  const rows = useMemo(() => {
    const q = f.q.trim().toLowerCase();
    return cases.filter(c =>
      (tab === 'all' || (tab === 'open' ? OPEN_STATUS.includes(c.status || '접수') : !OPEN_STATUS.includes(c.status || '접수'))) &&
      (!f.dept || splitDepts(c.department).includes(f.dept)) &&
      (!f.from || c.received_date >= f.from) && (!f.to || c.received_date <= f.to) &&
      (!f.brand || c.brand === f.brand) && (!f.handler || c.handler === f.handler) && (!f.platform || c.platform === f.platform) && (!f.channel || c.consult_method === f.channel) &&
      (!f.voc_type || c.voc_type === f.voc_type) && (!f.status || c.status === f.status) &&
      (!f.reason || (f.reason === REASON_EMPTY ? !c.reason_category : c.reason_category === f.reason)) && (!f.fault || isFault(c.voc_type)) && (!f.category || caseCategory(c, productById) === f.category) &&
      (!f.line || caseLineType(c, productById) === f.line) &&
      (!f.action || (f.action === '__any' ? !!c.action_required : c.action_required === f.action)) &&
      matchQuery(q, caseProductName(c, productById), c.option_text, c.handler, c.order_no, c.orderer, c.receiver, c.reason_detail, c.note, c.voc_type, c.reason_category));
  }, [cases, f, productById, tab]);
  const openCount = useMemo(() => cases.filter(c => OPEN_STATUS.includes(c.status || '접수') && (!f.brand || c.brand === f.brand)).length, [cases, f.brand]);

  const exportCsv = () => downloadCsv(`VOC목록_${today()}.csv`,
    ['접수일', '브랜드', '처리자', '플랫폼', '주문번호', '주문자', '수령자', '상품명', '옵션', '대분류', '중분류', '추가분류', 'VOC구분', '처리구분', '문의채널', '진행상황', '담당부서', '완료일', '사유카테고리', '상세사유', '처리메모', '후속조치', '사진수'],
    rows.map(c => [c.received_date, c.brand, c.handler, c.platform, c.order_no, c.orderer, c.receiver, caseProductName(c, productById), c.option_text,
      caseCategory(c, productById), caseSubCategory(c, productById), caseLineType(c, productById), c.voc_type, c.handling, c.consult_method, c.status, c.department, c.completed_at, c.reason_category, c.reason_detail, c.note, c.action_required, (c.photos || []).length]));

  const hasFilter = Object.values(f).some(Boolean);

  // (미분류) VOC: 상품명으로 상품 마스터를 다시 찾아 연결 (리뷰에서 온 것 등)
  const toast = useToast();
  const { setCases } = useApp();
  const [relinking, setRelinking] = useState(false);
  const unlinked = cases.filter(c => !c.product_id && !c.category && c.product_name);
  const relink = async () => {
    setRelinking(true);
    let n = 0;
    const updated = new Map();
    for (const c of unlinked) {
      const pid = findReviewProductId(c.product_name, c.brand, products);
      if (!pid) continue;
      const { error } = await db.from('voc_cases').update({ product_id: pid }).eq('id', c.id);
      if (!error) { n++; updated.set(c.id, pid); }
    }
    setCases(prev => prev.map(c => (updated.has(c.id) ? { ...c, product_id: updated.get(c.id) } : c)));
    setRelinking(false);
    toast(n ? `✅ ${n}건 상품을 찾아 대분류·중분류를 채웠어요${unlinked.length - n ? ` · 못 찾은 ${unlinked.length - n}건은 VOC를 눌러 직접 골라주세요` : ''}` : '상품 마스터에서 찾은 상품이 없어요. VOC를 눌러 대분류·중분류를 직접 골라주세요');
  };

  // 15건씩 페이지로 (필터를 바꾸면 1페이지로)
  const [PAGE_SIZE, setPageSize] = usePageSize('voc');
  const [page, setPage] = useState(1);
  useEffect(() => { setPage(1); }, [f, tab]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const cur = Math.min(page, pages);

  return (
    <>
      <PageHeader title="VOC 목록" desc={`전체 ${cases.length.toLocaleString()}건 중 ${rows.length.toLocaleString()}건`}>
        {unlinked.length > 0 && <button className="btn" onClick={relink} disabled={relinking} title="상품명으로 상품 마스터를 다시 찾아서 대분류·중분류를 채워요">{relinking ? '찾는 중...' : `🔗 미분류 ${unlinked.length}건 상품 다시 찾기`}</button>}
        <button className="btn" onClick={exportCsv}>⬇ 엑셀(CSV) 다운로드</button>
      </PageHeader>
      {/* ① 할 일 탭 + 늘 보이는 조건(브랜드·기간·검색) */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div className="filters" style={{ marginBottom: 10 }}>
          <Segmented options={[{ key: 'open', label: `🔥 처리할 것 ${openCount}` }, { key: 'done', label: '✅ 끝난 것' }, { key: 'all', label: '전체' }, { key: 'issues', label: `🔧 개선 이슈${openIssues ? ' ' + openIssues : ''}` }]} value={tab} onChange={setTab} />
          <span style={{ flex: 1 }} />
          <Segmented options={[{ key: '', label: '전체' }, ...codeOptions('brand', true).map(b => ({ key: b, label: b }))]} value={f.brand} onChange={set('brand')} />
        </div>
        {tab !== 'issues' && <>
        <div className="filters">
          <input className="input" type="date" value={f.from} onChange={e => set('from')(e.target.value)} title="시작일" />
          <span className="muted">~</span>
          <input className="input" type="date" value={f.to} onChange={e => set('to')(e.target.value)} title="종료일" />
          <input className="input" style={{ flex: 1, minWidth: 220 }} value={f.q} onChange={e => set('q')(e.target.value)} placeholder="상품명·주문번호·고객명·처리자·내용 검색" />
          {hasFilter && <button className="btn-link" onClick={() => copyVocLink(`#/voc-list?${new URLSearchParams(Object.entries(f).filter(([, v]) => v))}`, toast, '이 목록')} title="지금 조건(브랜드·기간·검색어 등) 그대로 여는 주소">🔗 이 목록 링크 복사</button>}
          {hasFilter && <button className="btn-link" onClick={() => setF(EMPTY_FILTER)}>필터 초기화</button>}
        </div>
        {/* ② 나머지 필터는 접어 둠 · 걸린 조건은 칩으로 */}
        <div className="filters" style={{ marginTop: 10 }}>
          <button className="btn-link" onClick={() => setMoreOpen(o => !o)}>{moreOpen ? '▾' : '▸'} 필터 더보기</button>
          {MORE_KEYS.filter(k => f[k]).map(k => (
            <span key={k} className={`chip ${k === 'fault' ? 'chip-red' : 'chip-blue'}`}>
              {k === 'fault' ? '과실만' : k === 'action' && f.action === '__any' ? '후속 조치 있음' : f[k]}
              <button className="btn-link" style={{ marginLeft: 4 }} onClick={() => set(k)('')} title="조건 빼기">✕</button>
            </span>
          ))}
        </div>
        {moreOpen && (
          <div className="filters" style={{ marginTop: 8, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
            <Select value={f.handler} onChange={set('handler')} options={codeOptions('handler', true)} placeholder="처리자 전체" />
            <Select value={f.platform} onChange={set('platform')} options={codeOptions('platform', true)} placeholder="플랫폼 전체" />
            <Select value={f.channel} onChange={set('channel')} options={codeOptions('consult_method', true)} placeholder="문의 채널 전체" />
            <Select value={f.voc_type} onChange={set('voc_type')} options={codeOptions('voc_type', true)} placeholder="VOC 구분 전체" />
            <Select value={f.category} onChange={set('category')} options={categoryOptions(products)} placeholder="대분류 전체" />
            {lineOptions.length > 0 && <Select value={f.line} onChange={set('line')} options={lineOptions} placeholder="추가분류 전체" />}
            <Select value={f.reason} onChange={set('reason')} options={[...codeOptions('reason', true), REASON_EMPTY]} placeholder="사유 전체" />
            <label style={{ display: 'flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap' }}><input type="checkbox" checked={!!f.fault} onChange={e => set('fault')(e.target.checked ? '1' : '')} /> 과실만</label>
            <Select value={f.status} onChange={set('status')} options={codeOptions('status', true)} placeholder="진행상황 전체" />
            {SHOW_FOLLOWUP && <Select value={f.dept} onChange={set('dept')} options={codeOptions('department', true)} placeholder="담당 부서 전체" />}
            {SHOW_FOLLOWUP && <Select value={f.action} onChange={set('action')} options={[{ value: '__any', label: '후속 조치 있는 것' }, ...codeOptions('action', true)]} placeholder="후속 조치 전체" />}
          </div>
        )}
        </>}
      </div>
      {tab === 'issues' ? <IssueBoard brand={f.brand} onOpenVoc={setEditing} /> : <>
      {/* ③ 목록: 분류·플랫폼은 상품명 아래, VOC 구분은 사유 아래, 담당 부서·후속 조치는 진행 아래 작게 */}
      <div className="card" style={{ padding: 0 }}>
        <div className="table-wrap">
          <table className="table voc-table">
            <thead>
              <tr><th>접수일</th><th>주문번호</th><th>고객명</th><th>상품</th><th>사유</th><th>진행</th><th>처리자</th><th className="cnt" title="사진 수">📷</th><th className="cnt" title="슬랙 댓글 수">💬</th><th className="fill" /></tr>
            </thead>
            <tbody>
              {rows.slice((cur - 1) * PAGE_SIZE, cur * PAGE_SIZE).map(c => {
                const meta = [caseCategory(c, productById), caseSubCategory(c, productById), c.platform].filter(x => x && x !== '-' && x !== '(미분류)');
                const follow = [c.department, c.action_required].filter(Boolean);
                const lastLog = Array.isArray(c.process_log) && c.process_log.length ? c.process_log[c.process_log.length - 1] : null;
                return (
                  <tr key={c.id} className="clickable" onClick={() => setEditing(c)}>
                    <td style={{ whiteSpace: 'nowrap' }}>{fmtDate(c.received_date)}{tab === 'all' || !f.brand ? <div className="muted" style={{ fontSize: 12 }}>{c.brand}</div> : null}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{c.order_no || '-'}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{c.orderer || '-'}</td>
                    <td className="prod">
                      <div className="ellipsis" title={caseProductName(c, productById)}>{c.consult_method === '리뷰' && <span className="chip chip-amber" style={{ marginRight: 6 }} title={c.note || '리뷰에서 등록'}>⭐ 리뷰</span>}{caseProductName(c, productById)}</div>
                      <div className="muted" style={{ fontSize: 12, marginTop: 2, display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                        {/* 29CM 옵션은 길어서 옆 '사유' 칸을 덮음 → 칸 너비에서 자르고 전체는 마우스를 올리면 */}
                        {c.option_text && <span className="chip" title={c.option_text} style={{ maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.option_text}</span>}
                        <span>{meta.join(' · ') || '분류 없음'}</span>
                        {caseLineType(c, productById) && <LineTypeChip type={caseLineType(c, productById)} />}
                      </div>
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{c.reason_category || '-'}{c.voc_type && <div className="muted" style={{ fontSize: 12 }}>{c.voc_type}</div>}</td>
                    <td style={{ whiteSpace: 'nowrap', maxWidth: 220 }}><StatusChip status={c.status} />{follow.length > 0 && <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{follow.join(' · ')}</div>}
                      {lastLog && <div className="muted ellipsis" style={{ fontSize: 12 }} title={logNote(c.process_log)}>최근: {lastLog.dept ? lastLog.dept + ' ' : ''}{lastLog.text}</div>}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{c.handler || '-'}</td>
                    <td className="cnt">{(c.photos || []).length || ''}</td>
                    <td className="cnt">{slackReplies(c) || ''}</td>
                    <td className="fill" />
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && <div className="empty">{tab === 'open' && !hasFilter ? '처리할 VOC가 없어요 👍' : '조건에 맞는 VOC가 없어요'}</div>}
        </div>
        <div style={{ padding: '0 16px 16px' }}><Pager page={cur} pages={pages} onChange={setPage} size={PAGE_SIZE} onSize={setPageSize} /></div>
      </div>
      </>}
      <VocEditPanel vocCase={editing} onClose={() => setEditing(null)} />
    </>
  );
}
