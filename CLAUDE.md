# CLAUDE.md — FINCA·HaTA CX 대시보드

Claude용 핵심 메모(매 메시지마다 읽힘 → **짧게 유지**). 사람용 = README.md. 자세한 결정·이력·앞으로 할 일 = **`docs/decisions.md`** — 화면을 고치기 전에 화면 이름·키워드로 검색해서 읽기. 작업 끝날 때마다 커밋·푸시. **결정·규칙 남기는 곳** = 한 줄이면 여기, 자세하면 decisions.md, 기능·메뉴·규칙이 바뀌면 README도(계정·비밀번호 X), 사용법은 업무 매뉴얼 — Claude 대화는 안 넘어감.

## 사용자
- 장진아 = CX팀 팀장(과장), 핀카·하타 CS/VOC. 요청은 대표님에게서. CX팀 = 장진아·김성희(하타·발주·송장)·진이슬(핀카) 3명(이은규 X).
- 코딩 초보 → 한국어로, 클릭 단위로. 붙여 넣을 건 메모장/클립보드로. 명령은 가능하면 직접 실행.
- 기준 = **효율·직관·단순, 클릭 하나라도 줄이기**, 새 화면보다 줄이고 합치기('한 사람·한 업무 = 한 화면').
- **브레이크 역할**: 기능만 늘거나 실제 숫자 확인이 필요하면 먼저 한두 줄로 말하기(2026-09-30 "이제 기능 그만").
- **답변은 짧게**: 결론 먼저, 3~5줄, 중요한 것만(✅ 한 일 / ⚠️ 확인할 것 / ❓ 정할 것). 자세한 건 물어보면. 회의록 등에 데이터·숫자가 나오면 **표로**.
- 답변 끝 인사(수고/쉬세요/내일 봬요) X. 수정 요청은 모아서 보내는 편.
- 매뉴얼을 고치면 **대시보드 업무 매뉴얼 + 노션 '📚 CX 업무 매뉴얼'** 둘 다(초등학생도 알게, 중요한 건 굵게).
- 발주·품절·재고 = 대시보드 말고 **구글 시트**, 그 매뉴얼은 **노션만**.

## 인수인계
- GitHub·Netlify·Supabase = 회사 공용 계정(official@1inahundred.com), 대시보드·데이터는 회사 소유.
- VOC 리포트 스킬 = `skills/finca-voc-report.skill`. 분석 코드 zip은 고객 인용·판매 숫자 포함 → **공개 저장소 금지**(사용자 PC `문서\업무자료\04 VOC 리포트`).
- 백업 = **자동**: 매주 수 12:40(이 PC → 구글 내 드라이브), 자세히는 README '자동 백업'. 보관용 엑셀은 📦 '🗂 백업 받기' 버튼(리포트 때).

## 구성
- https://finca-hata-cx.netlify.app ← GitHub `official679/finca-hata-voc-dashboard` main 푸시 = Netlify 자동 배포.
- 빌드 없음: `index.html` + `app.css` + `src/*.jsx`(React 18 UMD + 브라우저 Babel, 순서는 index.html). CDN 버전 고정, 올릴 땐 하나씩.
- DB = Supabase `hbudvjnqzejqbvkqfklz`, 코드엔 publishable 키만. 테이블·RLS·스토리지 변경은 `supabase/NN_*.sql` → **Claude가 ego 브라우저로 SQL Editor에 붙여 넣고 실행, Run 직전에 사용자 확인**(2026-11-20~, 01~60 적용). RLS = 로그인 직원만. **새 표 = RLS + 백업 목록 2곳**(`tools/auto-backup/backup.mjs` TABLES · orders.jsx `BACKUP_TABLES`)도 같이.
- Git 작성자 official679. git이 PATH에 없으면 `C:\Program Files\Git\cmd\git.exe`.
- 메뉴 = app.jsx `NAV`(가끔 쓰는 건 '더보기'), 위쪽 탭 = `HUBS`. 메인 '오늘 할 일' = home.jsx.

## 데이터 기준 (자세히는 decisions.md, 사람용은 업무 매뉴얼 '숫자 규칙' id 6)
- **집계 규칙을 바꾸면 숫자 규칙 매뉴얼(id 6 + 노션)부터.**
- CS 데일리 = **전일 데이터**(보고일 = 데이터 날짜 + 1, 월요일 = 금~일, 연휴 다음 = 지난 보고일~전날). 한 주 = 월~일. 주간·월간 = periodDate(report_date).
- 주문 = **핀카 오클릭 · 하타 사방넷** 파일 하나씩(판매처 파일과 섞지 않기). 주문건 = 판매처보조번호로 묶은 상품 수. 출고전 취소 자동, 처음 확인된 날로 셈.
- 반품·교환 파일 → 접수일 기준 CS 데일리. 과실(불량·파손·오배송·누락)은 VOC 자동 등록.
- 과실 = VOC 구분 품질·세탁·이염·내구성(`isFault`). 부정 리뷰 = 체크 우선, 없으면 1~3점(`isNegReview`), 새 1~3점은 VOC 자동.
- 브랜드 화면은 '전체' 없이 핀카/하타, 핀카 기본. 해피톡 = 🎧 탭(ht_* 자동), 전화 = 아침 전화 파일 올리면 자동(핀카만).
- 📸 데일리 리포트 = 매일 슬랙 보고용 **가장 중요한 화면**.
- 리포트·표·HTML로 숫자를 낼 때 = **맨 아래에 원본 행 수·합계를 같이** 쓰고, 안 맞으면 ⚠️ 경고 문구.

## 작업 방식
- 고친 뒤: PowerShell HttpListener로 서빙 → Browser 패널에서 가짜 데이터로 확인(가짜로만 봤으면 그렇게 말하기).
- **`src`·집계 규칙을 고치면 푸시 전에 규칙 검사**: `powershell -ExecutionPolicy Bypass -File tools\rule-check\run.ps1 -Headless`(끝 코드 0 = 통과).
- DB 스키마가 바뀌는 코드는 **SQL 실행 후** 푸시.
- 고객 개인정보 저장 X(예외 = 예약배송·VOC **주문자 이름만**, 연락처·주소 X). 저장소 공개 → 고객·매출 파일 커밋 금지.
- **PowerShell 큰따옴표로 .jsx 치환 금지**(`${...}`) → Edit 도구. .ps1은 BOM 저장. 사용자 터미널 = PowerShell 5.1(`&&` X).
- 검색창 = lib.jsx `matchQuery`. 양식 파일은 칸 이름만.
- DB 시각(written_at 등) → 날짜는 **lib.jsx `kstDay`**(`.slice(0, 10)` X = UTC라 하루 밀림).
- 작업 장소 = 이 PC 앱(main 바로 푸시) 또는 claude.ai/code(브랜치 → PR). 동시에 두 곳 X, 시작 전 main 최신으로.
- **대시보드 밖 자동화** = `C:\Users\jinah\ego\`(아침 자료 ego 수집·VOC 빈 칸 채우기 = 고객명·카테고리·**사진**) + 메모리 morning-collection. "자동으로 되나/손으로 하나" 답하기 전에 저장소 코드만 보지 말고 **여기부터 확인**(12/16 틀림).
