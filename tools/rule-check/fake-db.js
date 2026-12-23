// 규칙 검사용 가짜 Supabase — 진짜 DB에는 절대 가지 않음 (진짜 supabase-js는 이 페이지에서 불러오지 않음)
// src/lib.jsx 의 `window.supabase.createClient(...)` 가 이 가짜를 받아 감 → 앱 코드는 고치지 않고 그대로 검사
// 표 = window.__FAKE.tables[표 이름] = [줄, ...]  ·  읽기(select)만 흉내 냄 · 쓰기는 기록만 하고 아무것도 안 바꿈
(function () {
  const FAKE = (window.__FAKE = { tables: {}, writes: [], reads: 0 });
  const isTime = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(v);
  // 시각(…T…)끼리는 순간으로, 나머지는 글자·숫자 그대로 비교 (DB의 timestamptz · date 칸과 같은 결과)
  const cmp = (a, b) => {
    if (isTime(a) && isTime(b)) return Date.parse(a) - Date.parse(b);
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  };
  const likeRe = (pat) => new RegExp('^' + String(pat).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%/g, '.*').replace(/_/g, '.') + '$');
  function from(table) {
    const st = { filters: [], order: null, range: null, limit: null, write: null };
    const has = (r, c) => r[c] !== null && r[c] !== undefined;
    const api = {
      select() { return api; },
      eq(c, v) { st.filters.push(r => r[c] === v); return api; },
      neq(c, v) { st.filters.push(r => r[c] !== v); return api; },
      gt(c, v) { st.filters.push(r => has(r, c) && cmp(r[c], v) > 0); return api; },
      gte(c, v) { st.filters.push(r => has(r, c) && cmp(r[c], v) >= 0); return api; },
      lt(c, v) { st.filters.push(r => has(r, c) && cmp(r[c], v) < 0); return api; },
      lte(c, v) { st.filters.push(r => has(r, c) && cmp(r[c], v) <= 0); return api; },
      in(c, vs) { st.filters.push(r => vs.includes(r[c])); return api; },
      is(c, v) { st.filters.push(r => (v === null ? !has(r, c) : r[c] === v)); return api; },
      like(c, p) { const re = likeRe(p); st.filters.push(r => re.test(String(r[c] ?? ''))); return api; },
      ilike(c, p) { const re = new RegExp(likeRe(p).source, 'i'); st.filters.push(r => re.test(String(r[c] ?? ''))); return api; },
      order(c, o) { st.order = [c, !o || o.ascending !== false]; return api; },
      range(a, b) { st.range = [a, b]; return api; },
      limit(n) { st.limit = n; return api; },
      single() { st.single = true; return api; },
      maybeSingle() { st.single = true; return api; },
      insert(v) { st.write = ['insert', v]; return api; },
      upsert(v) { st.write = ['upsert', v]; return api; },
      update(v) { st.write = ['update', v]; return api; },
      delete() { st.write = ['delete']; return api; },
      then(ok, bad) {
        let out;
        if (st.write) { FAKE.writes.push({ table, op: st.write[0] }); out = { data: [], error: null }; }
        else {
          FAKE.reads++;
          let rows = (FAKE.tables[table] || []).filter(r => st.filters.every(f => f(r)));
          if (st.order) rows = [...rows].sort((a, b) => cmp(a[st.order[0]], b[st.order[0]]) * (st.order[1] ? 1 : -1));
          const count = rows.length;
          if (st.range) rows = rows.slice(st.range[0], st.range[1] + 1);
          if (st.limit !== null) rows = rows.slice(0, st.limit);
          out = { data: st.single ? rows[0] || null : rows, error: null, count };
        }
        return Promise.resolve(out).then(ok, bad);
      },
    };
    return api;
  }
  // 로그인·저장소·함수 등 검사에 안 쓰는 부분: 무엇을 불러도 빈 결과
  const blank = () => new Proxy(function () {}, {
    get: (_, k) => (k === 'then' ? undefined : blank()),
    apply: () => Object.assign(Promise.resolve({ data: null, error: null }), { data: null, error: null }),
  });
  const db = { from, auth: blank(), storage: blank(), functions: blank(), channel: blank(), removeChannel: blank() };
  window.supabase = { createClient: () => db };
})();
