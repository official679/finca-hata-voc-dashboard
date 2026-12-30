// 규칙 검사 항목 — 가짜 입력 → 기대 값. 여기 값은 전부 지어낸 것 (실제 고객·주문·매출 숫자를 넣지 말 것: 저장소가 공개)
// 규칙을 일부러 바꿀 때 순서: ① 숫자 규칙 매뉴얼(대시보드 id 6 + 노션) → ② src 코드 → ③ 여기 기대 값 → 다시 실행
// src 파일의 함수는 이름 그대로 부름 (앱과 같은 전역). 함수 이름이 바뀌면 그 검사가 '없는 이름'으로 실패함
window.runRuleChecks = async function () {
  const results = [];
  let group = '';
  const norm = (v) => (v === undefined ? 'undefined' : JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(key => [key, x[key]])) : x)));
  // check(규칙 이름, 넣은 값 설명, 실제 값을 내는 함수, 기대 값, { known: 알려진 문제 })
  const check = async (name, input, fn, expected, opt = {}) => {
    let actual, ok;
    try { actual = norm(await fn()); ok = actual === norm(expected); } catch (e) { actual = '오류: ' + (e.message || e); ok = false; }
    results.push({ group, name, input, expected: norm(expected), actual, ok, known: !!opt.known });
  };
  const csv = (head, rows) => [head, ...rows].map(r => r.map(c => (/[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(',')).join('\n');
  const fakeFile = (name, head, rows) => new File([csv(head, rows)], name, { type: 'text/csv' });
  // 업로드 화면(upload.jsx UploadPanel.upload)이 파일 한 줄을 저장할 줄로 바꾸는 것과 같은 순서
  let ID = 0;
  const store = (cfg, rows, createdAt) => rows
    .map(r => ({ ...cfg.toRow(r), brand: r.brand, platform: r.platform, source_key: sourceKeyOf(r) }))
    .map(cfg.finishRow || (x => x))
    .map(r => ({ id: ++ID, created_at: createdAt, ...r }));
  const T = window.__FAKE.tables;
  const REPORT = '2026-12-22', DAY = '2026-12-21', UP = '2026-12-22T09:00:00+09:00';   // 화요일 보고 = 월요일 하루치, 파일은 보고일 아침에 올림
  const pick = (o, keys) => Object.fromEntries(keys.map(k => [k, o[k]]));
  const iso = (d) => toISODate(d);
  const ago = (n) => iso(addDays(new Date(), -n));

  // ---------------------------------------------------------------- 1
  group = '1. 보고일 → 데이터 기간 (dataRangeOf · isReportDay · KR_HOLIDAYS)';
  await check('평일(화) = 전날 하루', "보고일 2026-12-22(화)", () => dataRangeOf('2026-12-22'), ['2026-12-21', '2026-12-21']);
  await check('월요일 = 금~일', "보고일 2026-12-21(월)", () => dataRangeOf('2026-12-21'), ['2026-12-18', '2026-12-20']);
  await check('연휴 다음 날 = 지난 보고일~전날 (개천절·대체공휴일)', "보고일 2026-10-06(화)", () => dataRangeOf('2026-10-06'), ['2026-10-02', '2026-10-05']);
  await check('한글날(금) 다음 월요일', "보고일 2026-10-12(월)", () => dataRangeOf('2026-10-12'), ['2026-10-08', '2026-10-11']);
  await check('추석 연휴 다음 월요일', "보고일 2026-09-28(월)", () => dataRangeOf('2026-09-28'), ['2026-09-23', '2026-09-27']);
  await check('성탄절(금) 다음 월요일', "보고일 2026-12-28(월)", () => dataRangeOf('2026-12-28'), ['2026-12-24', '2026-12-27']);
  await check('신정(금) 다음 월요일 · 해가 바뀜', "보고일 2027-01-04(월)", () => dataRangeOf('2027-01-04'), ['2026-12-31', '2027-01-03']);
  await check('2027 설 연휴(2/6~2/9) 다음 날', "보고일 2027-02-10(수)", () => dataRangeOf('2027-02-10'), ['2027-02-05', '2027-02-09']);
  await check('토요일은 보고일 아님', "2026-12-26(토)", () => isReportDay(parseDate('2026-12-26')), false);
  await check('공휴일은 보고일 아님', "2026-12-25(성탄절)", () => isReportDay(parseDate('2026-12-25')), false);
  await check('평일은 보고일', "2026-12-24(목)", () => isReportDay(parseDate('2026-12-24')), true);
  const yearAhead = addDays(new Date(), 60).getFullYear();
  await check('공휴일 표에 60일 뒤의 해가 들어 있음 (없으면 calendar.jsx KR_HOLIDAYS에 그 해 추가)', `${yearAhead}-01-01`, () => !!KR_HOLIDAYS[`${yearAhead}-01-01`], true);
  await check('주간·월간에 쓰는 날짜: 연휴 보고는 데이터가 시작하는 주 (periodDate)', "보고일 2026-10-06", () => periodDate('2026-10-06'), '2026-10-03');
  await check('월요일 보고는 토요일 날짜로 (같은 주)', "보고일 2026-12-21", () => periodDate('2026-12-21'), '2026-12-19');
  await check('보통 날은 보고일 그대로', "보고일 2026-12-22", () => periodDate('2026-12-22'), '2026-12-22');
  await check('두 달에 걸친 보고 = 데이터 날이 많은 달 (dataMonthOf)', "보고일 2026-11-02(월) = 10/30~11/1", () => dataMonthOf('2026-11-02'), '2026-10');
  await check('1일 보고는 지난달 데이터', "보고일 2026-12-01(화) = 11/30", () => dataMonthOf('2026-12-01'), '2026-11');
  await check('한 달 주차의 날 수 합 = 그달 날 수 (calMonthWeeks)', "2026-12", () => calMonthWeeks('2026-12').map(w => w.days), [6, 7, 7, 7, 4]);
  await check('한 주 = 월~일 데이터 (weekOf)', "보고일 2026-09-01", () => pick(weekOf('2026-09-01'), ['label', 'range']), { label: '9월 1주차', range: '8/31~9/6' });

  // ---------------------------------------------------------------- 2
  group = '2. DB 시각 → 한국 날짜 (kstDay)';
  const kst = new Date().getTimezoneOffset() === -540;   // 이 함수는 PC 시간대를 씀 → 한국 시간 PC가 아니면 '알려진 문제'로만 표시
  await check('UTC 15:30 = 한국 다음 날 0:30', "2026-12-06T15:30:00+00:00", () => kstDay('2026-12-06T15:30:00+00:00'), '2026-12-07', { known: !kst });
  await check('UTC 14:59 = 한국 같은 날 23:59', "2026-12-06T14:59:59+00:00", () => kstDay('2026-12-06T14:59:59+00:00'), '2026-12-06', { known: !kst });
  await check('한국 0시 = 그 날', "2026-12-07T00:00:00+09:00", () => kstDay('2026-12-07T00:00:00+09:00'), '2026-12-07', { known: !kst });
  await check('빈 값 = 빈 글자', "null", () => kstDay(null), '');

  // ---------------------------------------------------------------- 3
  group = '3. 과실 VOC (isFault)';
  for (const [v, exp] of [['품질', true], ['세탁·이염', true], ['내구성', true], ['(반품)브랜드과실', true], ['오배송/누락', false], ['반품/교환', false], ['사이즈·핏', false], [null, false]])
    await check(`VOC 구분 '${v}' → 과실 ${exp ? 'O' : 'X'}`, String(v), () => isFault(v), exp);

  // ---------------------------------------------------------------- 4
  group = '4. 부정 리뷰 (isNegReview · autoReviewCheck)';
  await check('체크 없음 + 3점 = 부정', "{rating: 3}", () => isNegReview({ rating: 3 }), true);
  await check('체크 없음 + 4점 = 부정 아님', "{rating: 4}", () => isNegReview({ rating: 4 }), false);
  await check('사람이 긍정으로 바꾼 2점 = 부정 아님 (체크 우선)', "{rating: 2, check_status: '긍정'}", () => isNegReview({ rating: 2, check_status: '긍정' }), false);
  await check('사람이 부정으로 바꾼 5점 = 부정', "{rating: 5, check_status: '부정'}", () => isNegReview({ rating: 5, check_status: '부정' }), true);
  await check('체크필요는 부정이 아님', "{rating: 5, check_status: '체크필요'}", () => isNegReview({ rating: 5, check_status: '체크필요' }), false);
  await check('별점 없는 리뷰는 부정 아님', "{rating: null}", () => isNegReview({ rating: null }), false);
  await check("리뷰 분석 '2점 이하' = 3점은 부정 아님", "{rating: 3}, negMax 2", () => isNegReview({ rating: 3 }, 2), false);
  await check('올릴 때 자동 체크: 1~3점 = 부정', "2점", () => autoReviewCheck(2, '그냥 그래요'), '부정');
  await check('올릴 때 자동 체크: 4~5점 = 긍정', "5점 '좋아요'", () => autoReviewCheck(5, '좋아요'), '긍정');
  await check('올릴 때 자동 체크: 4~5점 + 불만 말 + 아쉬움 표현 = 체크필요', "5점 '보풀이 생겨서 아쉬워요'", () => autoReviewCheck(5, '보풀이 생겨서 아쉬워요'), '체크필요');
  await check('별점이 없으면 체크도 없음', "별점 없음", () => autoReviewCheck(null, '좋아요'), null);
  const reportCount = (ratings) => { const x = reportInsights('핀카', { boards: [], reviews: ratings.map(rating => ({ brand: '핀카', rating, check_status: null, content: '가짜 글', product_name: '가짜 이불', written_at: '2026-12-21T12:00:00+09:00' })) }, [], '2026-12-21', '2026-12-21', '2026-12-15', new Map()); return { neg: x.neg.length, pos: x.pos.length }; };
  await check('데일리 리포트: 체크가 빈 5점은 몇 번째 줄이든 부정 아님', "체크 없는 5점 10건", () => reportCount(Array(10).fill(5)), { neg: 0, pos: 10 });
  await check('데일리 리포트: 체크가 빈 1~3점은 첫 줄부터 부정', "체크 없는 1·3·4점", () => reportCount([1, 3, 4]), { neg: 2, pos: 1 });

  // ---------------------------------------------------------------- 5
  group = '5. 자동 합계 · 과실 반품교환 수 (withAutoTotals · faults)';
  await check('해피톡 총 상담 = 세부 6칸 합 (VOC 상담은 안 더함)', "배송 2 · 교환/반품 3 · VOC 5", () => withAutoTotals({ ht_delivery: 2, ht_return: 3, ht_voc: 5 }).ht_total, 5);
  await check('세부가 모두 0이면 예전에 넣은 합계 그대로', "총 상담 7 · 세부 0", () => withAutoTotals({ ht_total: 7 }).ht_total, 7);
  await check('전화 총 인입 = 세부 합 (총 발신은 안 더함)', "배송 1 · 기타 2 · 발신 9", () => withAutoTotals({ call_delivery: 1, call_etc: 2, call_out: 9 }).call_in, 3);
  const dr = { orders: 100, return_simple: 2, return_defect: 1, return_etc: 1, exchange_misship: 1 };
  await check('과실 반품·교환 = 상품이상 + 오배송 + 기타 (반품·교환 모두)', norm(dr), () => faults(dr), 3);
  await check('총 반품·교환 = 단순 + 과실', norm(dr), () => returnsExchanges(dr), 5);
  await check('반품·교환율 = 총 반품·교환 ÷ 주문건', norm(dr), () => pct(returnsExchanges(dr), dr.orders), '5.0%');

  // ---------------------------------------------------------------- 6
  group = '6. 핀카 주문건·출고전 취소 = 오클릭 (파일 읽기 → countUploadsForReport)';
  const OC_HEAD = ['주문번호', '주문구분', '교환', '브랜드', '품명', '색상', '사이즈', '바코드', '주문수량', '판매처명', '판매처주문번호', '판매처보조번호', '입력일'];
  const ocFile = fakeFile('가짜_오클릭.csv', OC_HEAD, [
    ['A1', '주문', '', 'FINCA', '가짜 이불 세트 (구성 1)', '블루', 'Q', 'BC1', '1', '2. 29CM(핀카)', 'ORD20261221-0001', 'I1', '20261222'],
    ['A1', '주문', '', 'FINCA', '가짜 이불 세트 (구성 2)', '블루', 'Q', 'BC2', '1', '2. 29CM(핀카)', 'ORD20261221-0001', 'I1', '20261222'],   // 세트 구성품 = 같은 보조번호 → 1건
    ['A1', '주문', '', 'FINCA', '가짜 베개커버', '블루', '', 'BC3', '2', '2. 29CM(핀카)', 'ORD20261221-0001', 'I2', '20261222'],            // 같은 주문 다른 상품 → +1
    ['A2', '주문', '', 'FINCA', '가짜 러그', '', '', 'BC4', '1', '1. 아임웹(핀카)', '202612210002', 'J1', '20261222'],
    ['A2', '취소', '', 'FINCA', '가짜 러그', '', '', 'BC4', '-1', '1. 아임웹(핀카)', '202612210002', 'J1', '20261222'],                    // 짝인 취소 줄 → 주문 1 + 취소 1
    ['A3', '주문', '교환', 'FINCA', '가짜 타월', '', '', 'BC5', '1', '2. 29CM(핀카)', 'ORD20261221-0003', 'K1', '20261222'],                 // 교환 재발송 → 안 셈
    ['A4', '주문', '', 'HaTA', 'HaTA Fake Bikini', '', '', 'BC6', '1', '2. 29CM(하타)', 'ORD20261221-0004', 'H1', '20261222'],             // 하타 줄 → 오클릭에서는 건너뜀
    ['A5', '주문', '', 'FINCA', '가짜 샘플', '', '', 'BC7', '1', '9. 본사출고_샘플, 기타', '', '', '20261221'],                              // 샘플 → CS 데일리에 안 들어감
    ['A6', '주문', '', 'FINCA', '가짜 쿠션', '', '', 'BC8', '1', '2. 29CM(핀카)', 'ORD20261220-0009', 'L1', '20261222'],                    // 전날 주문 → 기간 밖
    ['A7', '분실', '', 'FINCA', '가짜 컵', '', '', 'BC9', '1', '2. 29CM(핀카)', 'ORD20261221-0010', 'M1', '20261222'],                      // 분실 줄 → 안 셈
  ]);
  const ocSheet = (await readUploadFile(ocFile, ['order']))[0];
  await check('오클릭 파일로 알아봄', "가짜 오클릭 CSV 10줄", () => ocSheet.format && ocSheet.format.label, '오클릭 주문');
  await check('하타 줄은 건너뜀 (하타 주문 = 사방넷)', "10줄 중 하타 1줄", () => ocSheet.rows.length, 9);
  await check("판매처 이름 정리: '2. 29CM(핀카)' → 29CM", "첫 줄", () => ocSheet.rows[0].platform, '29CM');
  await check('주문 날짜 = 판매처주문번호 안의 날짜 (입력일 아님)', "ORD20261221-0001 · 입력일 12/22", () => ocSheet.rows[0].when.key, '2026-12-21');
  await check('판매처주문번호가 없으면 입력일 · 쉼표 든 판매처 이름 통일', "'9. 본사출고_샘플, 기타' · 입력일 20261221", () => pick(ocSheet.rows.find(r => r.barcode === 'BC7'), ['platform']).platform + ' / ' + ocSheet.rows.find(r => r.barcode === 'BC7').when.key, '본사출고_샘플 기타 / 2026-12-21');
  await check("판매처 이름 정리 (oclickPlatform)", "'2. 29CM(하타)'", () => oclickPlatform('2. 29CM(하타)'), '29CM');
  let ocRows = store(ORDER_UPLOAD, ocSheet.rows, UP);
  await check('새로 올린 취소 줄에는 확인한 날이 붙음 (finishRow)', "취소 줄 1개", () => ocRows.filter(r => r.status === '취소').every(r => !!r.cancel_seen_date), true);
  ocRows = ocRows.map(r => (r.cancel_seen_date ? { ...r, cancel_seen_date: DAY } : r));   // 올린 날 = 12/22 → 확인한 날 = 12/21 (오늘 날짜와 상관없이 검사하려고 고정)
  T.order_items = [
    ...ocRows,
    // 며칠 전 주문이 이번에 처음 취소로 확인됨 → 주문건 0, 취소 1 (확인한 날 보고에 들어감)
    { id: ++ID, created_at: UP, brand: '핀카', platform: '29CM', source_key: 'OCx1', status: '취소', claim_status: null, order_no: 'ORD20261215-0100', item_no: 'N1', order_date: '2026-12-15', cancel_seen_date: DAY },
    // 기간 안 주문인데 취소는 이미 전날 보고에 들어감 → 주문 1, 취소 0
    { id: ++ID, created_at: UP, brand: '핀카', platform: '무신사', source_key: 'OCx2', status: '주문', claim_status: null, order_no: 'M20261221-1', item_no: 'P1', order_date: DAY, cancel_seen_date: null },
    { id: ++ID, created_at: UP, brand: '핀카', platform: '무신사', source_key: 'OCx3', status: '취소', claim_status: null, order_no: 'M20261221-1', item_no: 'P1', order_date: DAY, cancel_seen_date: '2026-12-20' },
    // 카카오선물하기 = CS 데일리 칸이 있는 판매처 (2026-12-30)
    { id: ++ID, created_at: UP, brand: '핀카', platform: oclickPlatform('6. 카카오선물하기'), source_key: 'OCx4', status: '주문', claim_status: null, order_no: 'K20261221-1', item_no: 'P1', order_date: DAY, cancel_seen_date: null },
  ];
  T.review_items = []; T.board_items = []; T.return_items = []; T.happytalk_items = [];
  const fin = await countUploadsForReport(REPORT, '핀카');
  await check('주문건 = 판매처보조번호로 묶은 상품 수 · 출고전 취소 = 그날 처음 확인된 취소', "위 가짜 오클릭 + 늦은 취소 1 + 이미 센 취소 1", () => fin.byPlatform,
    { '29CM': { orders: 2, cancels: 1 }, '아임웹': { orders: 1, cancels: 1 }, '무신사': { orders: 1 }, '카카오선물하기': { orders: 1 } });
  await check('샘플·시딩·B2B는 CS 데일리 칸이 없는 판매처로 따로 알려 줌', "본사출고_샘플 기타", () => fin.others, ['본사출고_샘플 기타']);
  await check('보고일에 올린 주문 파일이 있음', "올린 시각 12/22 09:00", () => pick(fin.has, ['orders']).orders && !fin.stale.orders, true);
  T.order_items = T.order_items.map(r => ({ ...r, created_at: '2026-12-21T09:00:00+09:00' }));
  const stale = await countUploadsForReport(REPORT, '핀카');
  await check('보고일에 올린 주문 파일이 없으면 채우지 않고 경고 (어제 파일의 반쪽 숫자 방지)', "같은 줄을 전날(12/21)에 올린 것으로", () => ({ has: stale.has.orders, stale: stale.stale.orders, ordersStale: stale.ordersStale }), { has: false, stale: true, ordersStale: true });

  // ---------------------------------------------------------------- 7
  group = '7. 하타 주문건·출고전 취소 = 사방넷';
  const sbFile = fakeFile('가짜_사방넷.csv', ['주문상태', '주문일자', '쇼핑몰', '쇼핑몰주문번호', '사방넷주문번호', '상품코드', '상품명', 'EA'], [
    ['출고대기', '20261221', '29CM', 'S-1', '9001', 'HT1', 'HaTA Fake Bikini', '1'],
    ['취소완료', '20261221', '무신사', 'S-2', '9002', 'HT2', 'HaTA Fake Monokini', '1'],     // 주문 1 + 취소 1
    ['취소접수', '20261221', '29CM', 'S-3', '9003', 'HT3', 'HaTA Fake Bag', '1'],            // 취소 요청만 → 취소 아님
    ['반품회수준비', '20261221', '29CM', 'S-1', '9004', 'HT1', 'HaTA Fake Bikini', '1'],      // 회수 줄 → 새 주문 아님
    ['교환발송준비', '20261221', 'EQL/H패션몰', 'S-5', '9005', 'HT4', 'HaTA Fake Cap', '1'],  // 교환 재발송 → 새 주문 아님
    ['출고완료', '20261221', 'EQL/H패션몰', 'S-6', '9006', 'HT5', 'HaTA Fake Towel', '1'],
    ['출고완료', '20261220', 'W컨셉', 'S-7', '9007', 'HT6', 'HaTA Fake Top', '1'],            // 기간 밖
  ]);
  const sbSheet = (await readUploadFile(sbFile, ['order']))[0];
  await check('사방넷 파일로 알아봄 · 브랜드 = 하타', "가짜 사방넷 CSV 7줄", () => [sbSheet.format && sbSheet.format.label, [...new Set(sbSheet.rows.map(r => r.brand))].join()], ['사방넷 주문 (하타)', '하타']);
  await check("쇼핑몰 이름 정리: 'EQL/H패션몰' → EQL", "6번째 줄", () => sbSheet.rows[5].platform, 'EQL');
  T.order_items = store(ORDER_UPLOAD, sbSheet.rows, UP).map(r => (r.cancel_seen_date ? { ...r, cancel_seen_date: DAY } : r));
  const hat = await countUploadsForReport(REPORT, '하타');
  await check("하타 취소 = '취소완료'만 · 회수·교환발송 줄은 주문건에서 뺌", "위 가짜 사방넷", () => hat.byPlatform, { '29CM': { orders: 2 }, '무신사': { orders: 1, cancels: 1 }, 'EQL': { orders: 1 } });
  await check("취소 줄 판정: 사방넷 '취소접수' = 취소 아님", "{source_key: 'SB1', status: '취소접수'}", () => isCancelRow({ source_key: 'SB1', status: '취소접수' }), false);
  await check("취소 줄 판정: 사방넷 '취소완료' = 취소", "{source_key: 'SB1', status: '취소완료'}", () => isCancelRow({ source_key: 'SB1', status: '취소완료' }), true);
  await check("취소 줄 판정: 오클릭 '취소' = 취소", "{source_key: 'OCa', status: '취소'}", () => isCancelRow({ source_key: 'OCa', status: '취소' }), true);
  await check('취소를 확인한 날 = 올린 날의 전날 (최근 주문)', "주문일 = 3일 전", () => cancelSeenDate(ago(3)) === ago(1), true);
  await check('오늘 주문의 취소 = 주문 날짜 그대로 (다음 보고에 들어감)', "주문일 = 오늘", () => cancelSeenDate(ago(0)) === ago(0), true);
  await check('9일보다 오래된 주문의 취소 = 주문 날짜 그대로 (지난 기간 몰아 올릴 때)', "주문일 = 20일 전", () => cancelSeenDate(ago(20)) === ago(20), true);

  // ---------------------------------------------------------------- 8
  group = '8. 리뷰 · 게시판 (기간 = 한국 날짜 하루)';
  const rvSheet = (await readUploadFile(fakeFile('가짜_29CM_리뷰.csv', ['리뷰번호', '상품명', '별점', '리뷰 내용', '등록일시', '주문번호'], [
    ['1', '가짜 이불', '5', '아주 좋아요', '2026.12.21 00:30:00', 'ORD-1'],        // 한국 0:30 (UTC로는 전날) → 기간 안
    ['2', '가짜 베개', '2', '별로예요', '2026.12.21 23:59:00', 'ORD-2'],
    ['3', 'HaTA Fake Bikini', '4', '예뻐요', '2026.12.21 12:00:00', 'ORD-3'],      // 상품명에 HaTA → 하타
    ['4', '가짜 러그', '5', '', '2026.12.21 13:00:00', 'ORD-4'],                    // 글 없는 리뷰 → 저장 안 함
    ['5', '가짜 컵', '5', '다음 날 쓴 리뷰', '2026.12.22 00:00:00', 'ORD-5'],       // 기간 밖
  ]), ['review']))[0];
  await check('글 없는 리뷰는 저장하지 않음', "5줄 중 내용 빈 1줄", () => rvSheet.rows.length, 4);
  T.review_items = store(REVIEW_UPLOAD, rvSheet.rows, UP);
  await check('저장 시각은 한국 시간(+09:00)으로', "2026.12.21 00:30:00", () => T.review_items[0].written_at, '2026-12-21T00:30:00+09:00');
  // 같은 분(分)에 같은 글을 쓴 리뷰 (2026-12-23): 번호가 있는 판매처는 번호로 구분, 없는 판매처는 한 건으로 봄
  const sameText = (no, sec) => [no, '가짜 이불', '5', '선물하려고 샀어요', `2026.12.21 15:00:${sec}`, `ORD-${no}`];
  const dupSheet = (await readUploadFile(fakeFile('가짜_29CM_리뷰_같은글.csv', ['리뷰번호', '상품명', '별점', '리뷰 내용', '등록일시', '주문번호'],
    [sameText('11', '10'), sameText('12', '20'), sameText('13', '30'), sameText('13', '30')]), ['review']))[0];   // 13번은 두 번 나옴 (두 파일에 겹친 것처럼)
  await check('29CM 리뷰: 같은 분·같은 글이어도 리뷰번호가 다르면 따로 셈', "같은 글 3건(리뷰번호 11·12·13) + 13번 한 번 더", () => dropSameKey(store(REVIEW_UPLOAD, dupSheet.rows, UP)).length, 3);
  const noNoSheet = (await readUploadFile(fakeFile('가짜_무신사_리뷰.csv', ['상품명', '후기 내용', '평점', '등록일시'],
    [['가짜 이불', '선물하려고 샀어요', '5', '2026.12.21 15:00:10'], ['가짜 이불', '선물하려고 샀어요', '5', '2026.12.21 15:00:20'], ['가짜 이불', '선물하려고 샀어요', '5', '2026.12.21 15:01:00']]), ['review']))[0];
  await check('리뷰번호가 없는 파일(무신사 등): 같은 분·같은 글은 1건, 분이 다르면 따로', "같은 글 3줄 (15:00에 2줄 · 15:01에 1줄)", () => dropSameKey(store(REVIEW_UPLOAD, noNoSheet.rows.map(r => ({ ...r, brand: '핀카' })), UP)).length, 2);
  // 지난 파일을 다시 올릴 때 (2026-12-23): 이미 저장된 리뷰와 '같은 날·같은 내용'인 줄은 이미 있는 개수만큼 건너뜀 — 주문번호·상품명이 같은 줄부터 짝지음
  const again = async (rows) => (await readUploadFile(fakeFile('가짜_29CM_리뷰_다시.csv', ['리뷰번호', '상품명', '별점', '리뷰 내용', '등록일시', '주문번호'], rows), ['review']))[0].rows;
  const saved = (o) => ({ id: 900, platform: '29CM', written_at: '2026-12-21T06:00:00+00:00', content: '선물하려고 샀어요', ...o });   // DB는 시각을 UTC로 돌려줌 (= 한국 15:00)
  const toAdd = (rows, existing) => { const { skip } = sameContentPairs(rows, existing); return rows.filter(r => !skip.has(r)); };
  const twoItems = store(REVIEW_UPLOAD, await again([['21', '가짜 이불', '5', '선물하려고 샀어요', '2026.12.21 15:00:10', 'ORD-21'], ['22', '가짜 베개', '5', '선물하려고 샀어요', '2026.12.21 15:00:20', 'ORD-21']]), UP);
  await check('다시 올리기: 한 주문·두 상품에 같은 글 → 이미 저장된 상품은 건너뛰고 빠졌던 상품이 들어감', "이미 있는 것 = '가짜 베개' 1건, 파일 = 이불·베개 2건", () => toAdd(twoItems, [saved({ product_name: '가짜 베개', order_no: 'ORD-21' })]).map(r => r.product_name), ['가짜 이불']);
  const threeOrders = store(REVIEW_UPLOAD, await again(['31', '32', '33'].map((no, i) => [no, '가짜 이불', '5', '선물하려고 샀어요', `2026.12.21 15:00:${i + 1}0`, `ORD-${no}`])), UP);
  await check('다시 올리기: 같은 상품·주문 3건에 같은 글 → 이미 저장된 주문은 건너뛰고 나머지 2건이 들어감', "이미 있는 것 = ORD-33 1건, 파일 = ORD-31·32·33", () => toAdd(threeOrders, [saved({ product_name: '가짜 이불', order_no: 'ORD-33' })]).map(r => r.order_no), ['ORD-31', 'ORD-32']);
  await check('다시 올리기: 이미 있는 개수만큼만 건너뜀 (상품명이 다르게 저장돼 있어도) · 빈 주문번호는 채움', "이미 있는 것 = 주문번호 없는 2건, 파일 = 3건",
    () => { const r = sameContentPairs(threeOrders, [saved({ id: 901, product_name: '다른 이름 A' }), saved({ id: 902, product_name: '다른 이름 B' })]); return { skip: r.skip.size, fill: r.fill.map(f => `${f.id}=${f.order_no}`) }; }, { skip: 2, fill: ['901=ORD-31', '902=ORD-32'] });
  // 따로 올린 파일 (2026-12-23): 브랜드나 주문번호가 다르면 글이 같아도 다른 리뷰
  const oneRow = (o) => ({ brand: '하타', platform: '무신사', written_at: '2026-12-21T15:00:00+09:00', content: '선물하려고 샀어요', product_name: 'HaTA Fake Bag', order_no: null, ...o });
  await check('따로 올리기: 핀카에 같은 글이 있어도 하타 리뷰는 들어감', "이미 있는 것 = 핀카 1건, 파일 = 하타 1건 (주문번호 없는 판매처)", () => toAdd([oneRow()], [saved({ platform: '무신사', brand: '핀카', product_name: '가짜 이불' })]).length, 1);
  await check('따로 올리기: 주문번호가 다르면 같은 글이어도 들어감', "이미 있는 것 = ORD-41, 파일 = ORD-42", () => toAdd([oneRow({ order_no: 'ORD-42' })], [saved({ platform: '무신사', brand: '하타', product_name: 'HaTA Fake Bag', order_no: 'ORD-41' })]).length, 1);
  await check('같은 파일을 다시 올리면 0건 (주문번호 있는 판매처 · 없는 판매처)', "이미 있는 것과 같은 줄", () => [
    toAdd(threeOrders, threeOrders.map(r => ({ ...r }))).length, toAdd([oneRow()], [oneRow({ id: 903 })]).length], [0, 0]);
  await check('다시 올리기: 글이 같아도 쓴 날이 다르면 새 리뷰', "이미 있는 것 = 전날 쓴 같은 글 1건, 파일 = 2건", () => toAdd(twoItems, [saved({ written_at: '2026-12-20T06:00:00+00:00', product_name: '가짜 베개', order_no: 'ORD-21' })]).length, 2);
  const bdSheet = (await readUploadFile(fakeFile('가짜_29CM_QnA.csv', ['문의번호', '작성일', '브랜드', '상품명', '문의 내용'], [
    ['101', '2026-12-21 10:00', '핀카', '가짜 이불', '재입고 언제 되나요?'],
    ['102', '2026-12-21 11:00', '핀카', '가짜 이불', '안녕하세요 핀카입니다. 답변드립니다.'],   // 우리 답변 → 문의 수에서 뺌
    ['103', '2026-12-21 12:00', '하타', 'HaTA Fake Bikini', 'ㅎㅎ'],
  ]), ['board']))[0];
  T.board_items = store(BOARD_UPLOAD, bdSheet.rows, UP);
  await check('게시판 유형 자동: 재입고 / 우리 답변 / 상품에 달린 글 = 상품문의', "위 3줄", () => T.board_items.map(r => r.inquiry_type), ['재입고', ANSWER_TYPE, '상품문의']);
  T.order_items = [];
  const finR = await countUploadsForReport(REPORT, '핀카'), hatR = await countUploadsForReport(REPORT, '하타');
  await check('핀카: 리뷰 2(부정 1·긍정 1) · 게시판 1 (우리 답변 제외)', "가짜 리뷰·Q&A", () => finR.byPlatform, { '29CM': { reviews_total: 2, reviews_negative: 1, reviews_positive: 1, board_total: 1 } });
  await check('하타: 상품명 HaTA 리뷰 1 · 게시판 1', "가짜 리뷰·Q&A", () => hatR.byPlatform, { '29CM': { reviews_total: 1, reviews_positive: 1, board_total: 1 } });
  await check("우리 답변 알아보기: '안녕하세요 핀카입니다…'", "'[답변] 안녕하세요, 고객님 HaTA 입니다'", () => [isStaffAnswer('안녕하세요 핀카입니다. 문의 주셔서'), isStaffAnswer('[답변] 안녕하세요, 고객님 HaTA 입니다'), isStaffAnswer('핀카 이불 재입고 문의')], [true, true, false]);
  await check('상품 없는 글은 기타', "'ㅎㅎ', 상품 없음", () => classifyBoard('ㅎㅎ', false), '기타');

  // ---------------------------------------------------------------- 9
  group = '9. 반품·교환 (접수일 기준 · 사유 → 과실)';
  const reasons = [
    ['파트너부담 > 상품파손/상품불량', '', '불량·파손', true],
    ['상품/사은품누락', '', '오배송·누락', true],
    ['고객부담 > 단순변심', '', '단순변심', false],
    ['고객부담 > 사이즈', '', '사이즈·옵션', false],
    ['배송 지연', '', '배송', false],
    ['서비스 및 상품 불만족 (판매자 부담)', '이염이 심해요', '불량·파손', true],     // 판매처 사유는 불만족인데 고객 말이 불량 → 과실 (2026-11-23)
    ['기타', '다른 상품이 왔어요 오배송', '오배송·누락', true],
    ['고객부담 > 단순변심', '찢어졌어요', '단순변심', false],                         // 단순변심을 고른 건은 그대로
    ['', '세탁했는데 이불이 찢어졌어요', '불량·파손', true],                          // 사유가 비면 고객 말로
    ['', '', '기타', false],
  ];
  for (const [raw, detail, g, f] of reasons)
    await check(`'${raw || '(사유 없음)'}'${detail ? ` + '${detail}'` : ''} → ${g}${f ? ' (과실)' : ''}`, `사유 '${raw}', 상세 '${detail}'`, () => returnReasonGroup(raw, detail), { group: g, fault: f });
  const rtSheet = (await readUploadFile(fakeFile('가짜_29CM_반품.csv', ['처리상태', '주문번호', '반품사유', '상세사유', '반품접수일', '브랜드', '상품명', '옵션', '수량', '상품순번'], [
    ['반품 접수', 'R-1', '파트너부담 > 상품파손/상품불량', '', '2026-12-21', '핀카', '가짜 이불', '블루 / Q', '1', '1'],
    ['반품 철회', 'R-2', '고객부담 > 단순변심', '', '2026-12-21', '핀카', '가짜 베개', '', '1', '1'],     // 철회 → 뺌
    ['반품 접수', 'R-3', '고객부담 > 단순변심', '', '2026-12-21', '핀카', '가짜 러그', '', '1', '1'],
    ['반품 접수', '', '고객부담 > 단순변심', '', '2026-12-21', '핀카', '가짜 컵', '', '1', '1'],          // 주문번호 없음 → 뺌
    ['반품 접수', 'R-5', '고객부담 > 단순변심', '', '2026-12-20', '핀카', '가짜 쿠션', '', '1', '1'],     // 접수일이 기간 밖
  ]), ['return']))[0];
  await check('29CM 반품 파일: 철회·주문번호 없는 줄은 뺌', "5줄 중 철회 1 · 번호 없음 1", () => rtSheet.rows.length, 3);
  const prepared = await RETURN_UPLOAD.prepare(rtSheet.rows);
  T.return_items = [...store(RETURN_UPLOAD, prepared, UP),
    { id: ++ID, created_at: UP, brand: '핀카', platform: '아임웹', kind: '교환', reason_group: '오배송·누락', claim_date: DAY },
    { id: ++ID, created_at: UP, brand: '핀카', platform: '아임웹', kind: '교환', reason_group: '사이즈·옵션', claim_date: DAY }];
  T.review_items = []; T.board_items = [];
  const finT = await countUploadsForReport(REPORT, '핀카');
  await check('반품·교환 = 접수일 기준 · 불량 → 상품이상, 오배송·누락 → 오배송, 나머지 → 단순', "가짜 29CM 반품 + 아임웹 교환 2", () => finT.byPlatform,
    { '29CM': { return_defect: 1, return_simple: 1 }, '아임웹': { exchange_misship: 1, exchange_simple: 1 } });
  await check('반품·교환 파일을 올린 판매처만 채움', "29CM · 아임웹", () => [...finT.returnPlatforms].sort(), ['29CM', '아임웹']);

  // ---------------------------------------------------------------- 10
  group = '10. 해피톡 · 전화';
  const ht = htDailyCounts([
    { ht_type: '배송', content: '언제 오나요', answer: '안내함' },
    { ht_type: '불량·오배송', content: '찢어져서 왔어요', answer: '교환 접수' },     // 교환/반품 + VOC 상담 둘 다
    { ht_type: '재입고', content: '재입고 되나요', answer: '안내함' },               // 상품문의로
    { ht_type: '기타', content: '', answer: '안내함' },                              // 고객 메시지 없음 = ONLY 접수
    { ht_type: '교환·반품', content: '고객 메시지 없이 접수만', answer: '' },        // ONLY 접수
    { ht_type: '배송', content: '송장 알려 주세요', answer: '[봇] 자동 응답' },      // 봇만 응대 → 안 셈
  ]);
  await check('해피톡 칸 세기: 봇 제외 · ONLY 접수 · 불량 = 교환/반품 + VOC · 재입고 = 상품문의', "가짜 상담 6건", () => ht, { values: { ht_only: 2, ht_delivery: 1, ht_return: 1, ht_cancel: 0, ht_product: 1, ht_etc: 0, ht_voc: 1 }, counted: 5, bots: 1 });
  await check('해피톡 유형 맞추기 (htType)', "불량/오배송 문의 · 주문취소/변경 · 교환/반품 · 입고 문의 · 잡담", () => ['불량/오배송 문의', '주문취소/변경', '교환/반품', '입고 문의', '잡담'].map(htType), ['불량·오배송', '취소·변경', '교환·반품', '재입고', '기타']);
  const callSheet = (await readUploadFile(fakeFile('가짜_전화.csv', ['전화 날짜', '총 인입', '배송', '반품', '교환', '취소/변경', '상품', '기타', '총 발신'], [['2026-12-21', '10', '1', '1', '0', '1', '1', '2', '7']]), ['call']))[0];
  await check('전화 파일: 총 인입이 번호별 합보다 많으면 남는 수는 기타', "총 인입 10 · 번호별 합 6", () => callSheet.rows[0].calls, { call_delivery: 1, call_return: 1, call_exchange: 0, call_cancel: 1, call_product: 1, call_etc: 6, call_out: 7 });
  const callSheet2 = (await readUploadFile(fakeFile('가짜_전화2.csv', ['전화 날짜', '총 인입', '배송', '반품', '교환', '취소/변경', '상품', '기타', '총 발신'], [['2026-12-21', '3.0', '1.0', '0', '0', '0', '0', '2.0', '1,200']]), ['call']))[0];
  await check("전화 파일: '3.0'처럼 소수점이 붙어도 3 · 쉼표 든 수", "총 인입 '3.0' · 배송 '1.0' · 기타 '2.0' · 발신 '1,200'", () => pick(callSheet2.rows[0].calls, ['call_delivery', 'call_etc', 'call_out']), { call_delivery: 1, call_etc: 2, call_out: 1200 });

  // ---------------------------------------------------------------- 11
  group = '11. 파일 값 읽기 (날짜 · 별점)';
  await check("날짜 글자 'YYYY.MM.DD HH:mm:ss' = 한국 시간", "'2026.12.21 09:05:00'", () => parseWhen('2026.12.21 09:05:00').iso, '2026-12-21T09:05:00+09:00');
  await check('엑셀 날짜 숫자', "45000.5", () => parseWhen(45000.5).iso, '2023-03-15T12:00:00+09:00');
  await check('날짜가 아니면 null', "'날짜 아님'", () => parseWhen('날짜 아님'), null);
  await check('별점 글자 → 숫자', "'5'", () => num('5'), 5);
  await check('별점 숫자 그대로', "4", () => num(4), 4);
  await check("소수점 별점은 버림 (45로 읽지 않음)", "'4.5'", () => num('4.5'), 4);
  await check("'5.0'은 5점", "'5.0'", () => num('5.0'), 5);
  await check('엑셀 숫자 칸의 소수점도 버림', "4.5 (숫자)", () => num(4.5), 4);
  await check("3.5점 = 3점 → 부정 리뷰 (1~3점)", "'3.5'", () => [num('3.5'), autoReviewCheck(num('3.5'), '그냥 그래요')], [3, '부정']);
  await check("글자가 붙은 별점", "'5점' · '★ 4'", () => [num('5점'), num('★ 4')], [5, 4]);
  await check('천 단위 쉼표는 지우고 읽음', "'1,234'", () => num('1,234'), 1234);
  await check('빈 칸 · 숫자 없는 칸 = 값 없음', "'' · null · '없음'", () => [num(''), num(null), num('없음')], [null, null, null]);

  // ---------------------------------------------------------------- 12
  group = '12. 검사 자체';
  await check('검사 중 DB 쓰기 0번 (가짜 DB에도 쓰지 않음)', "쓰기 기록", () => window.__FAKE.writes.length, 0);
  return results;
};
