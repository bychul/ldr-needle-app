# LDR Needle Allocation — Milestone 1 prototype

> **NOT FOR CLINICAL USE — PROTOTYPE.** 합성(demo) 데이터만 사용. 선량 계산 없음. VariSeed plan을 변경하지 않음.

화면 맨 위에는 케이스 코드와 날짜(케이스 등록일)가 표시됩니다(사용자 요청으로 경고 배너 대체). 그리드에는 US probe 원형 표시만 있고 부채꼴 회색 영역은 없습니다.

VariSeed OR plan의 needle slot(plan 번호)과 제조사 needle 번호(물리 번호)를 맵핑·추적하는 오프라인 PWA 프로토타입입니다. 기준 스펙: *Prostate LDR I-125 Needle Allocation App Dev Spec v1.1*.

## 실행
```bash
npm install
npm test               # Vitest: 안전 불변조건/수용 테스트 (57개)
npm run dev            # http://localhost:5173 개발 서버 (태블릿은 --host 옵션)
npm run build          # dist/  : PWA (manifest + service worker, 오프라인)
npm run build:single   # dist-single/index.html : 단일 파일 미리보기
```

## 화면 구성 (VariSeed 9.0 Source Placement 화면과 유사)
- **상단 한 줄 툴바**: ① 계획 → ② 시술 단계 표시와 전환 버튼, seed 합계 확인(✓ 46), Undo / Redo, **⋮ 메뉴**. Plan Grid가 기본 화면이고, Case & Inventory · Implant Log/Export · Audit log · 작업자 이름 · 상태 수치는 ⋮ 메뉴 안에 있음. 다른 화면에서는 `◀ Grid`로 복귀.
- **Plan Grid**: B-K template (A a B b C c D d E e F f G × 1.0–5.5 cm), 빨간 `+` 격자.
  각 needle 위치: **좌상단 노란 박스 = plan 일련번호** (좌상→우하 순서), **우상단 청록 박스 = seed 개수**, **원 안 = 물리 needle 번호** (미할당 `—`).
  초기 화면은 pre-plan 순서대로 번호 붙인 needle이 이미 들어가 있어 **원 안 번호 = plan 번호**. 바뀐 slot(needle # ≠ plan #)은 주황 테두리. 이식 완료는 보라색 + 사선.
  확대/축소: 핀치, 마우스 휠, 우상단 ＋／－／⟲ (최대 3배). **D1.0이 화면에서 고정된 기준점**이고 좌우·위쪽으로만 커짐(화면 이동 없음). 축 눈금(A…G, 1.0…5.5)은 왼쪽/아래 같은 자리에 머물고 간격만 확대에 맞춰 바뀜. 10 px 이상 움직이면 탭으로 인식하지 않음.
- **오른쪽 패널**: 선택 slot 정보와 작업 버튼, 1/2/3 seed 탭별 needle 칩, needle 라벨 직접 입력(“Check”).
- **Case & Inventory**: 상태별 needle/seed 합계, QA loose seed(5개, 별도) 분리 표시, needle 상태 변경(격리/손상/폐기), 현재 Extra 주문 표시. 새 케이스(Extra 주문 포함)는 ⋮ → 새 케이스 등록에서.
- **⋮ → ＋ 새 케이스 등록**: 케이스 코드(`AMC-`가 미리 들어 있어 일련번호만 입력, 예: AMC-0071 — 순번 포함; VariSeed 파일의 Study Name이 있으면 그것으로 채움, 영문/숫자/.-_ 만, 환자 이름·ID는 별도 칸), source model(기본 I125 (2301)), strength(기본 0.497 U, 숫자 입력·0.49–0.50 U 범위만 허용, 0,497처럼 쉼표도 가능), QA seed 수(−/+) 입력 → 그리드에서 pre-plan 위치를 탭하고 seed 수(1–5) 선택(다시 탭하면 변경/삭제). 화면번호는 좌상→우하 순서로 자동 부여, needle # = 화면번호. Extra 주문(seed 수 × 개수)은 pre-plan 다음 번호부터 입력 순서대로. Extra seed 수·개수는 −/+ 버튼. `케이스 시작…` → 확인 후 ① 계획 단계로 시작(현재 케이스는 저장 목록에 남음). 입력 중인 내용은 브라우저에 임시 저장.
- **⋮ → 💾 이 기기에 저장 / 📂 저장된 케이스 · 파일 내보내기**: 케이스는 변경될 때마다 이 기기(localStorage)에 자동 저장되고, 케이스마다 **Pre-plan**(케이스 등록 직후 상태로 고정, OR 조정 전), **시술전**(첫 니들 이식 전의 마지막 상태 = 최종 플랜), **시술완료**(이식 시작 후 최신 상태) 세 저장본이 따로 남음. 첫 Implanted를 누르는 순간 직전 상태가 시술전으로 고정 저장되고, 이식 뒤 계획 수정으로 돌아가도 시술전 저장본은 바뀌지 않음(시술완료로 저장). 💾 저장은 기기 목록에만 저장하고 파일은 만들지 않음. 목록에서 저장본별로 불러오기·`📤 내보내기`(JSON, 파일 이름 `코드_날짜_preplan|pre|post.json`)·삭제, `📥 파일에서 가져오기`로 다른 기기 파일 추가. 더 뒤 단계 저장본이 있는 케이스의 Pre-plan·시술전 저장본을 열면 경고(열기만 하면 그대로, 고치면 뒤 단계 저장본을 덮어씀). Undo 기록은 저장하지 않음.
- **📁 저장 폴더**: 📂 화면에서 `폴더 지정`(File System Access API, 안드로이드 Chrome·데스크톱 Chrome/Edge)을 하면 저장본이 바뀔 때마다 `<폴더>/케이스코드/케이스코드_날짜_preplan|pre|post.json`으로 자동 기록(케이스 코드에 순번이 들어가므로 별도 순번 없음; 예전 `0003_코드` 폴더도 맞추기 때 그대로 읽음). 앱을 다시 열어 권한이 풀리면 앱 아무 곳이나 처음 누를 때 Chrome이 권한을 다시 물음(따로 `📁 폴더 연결`을 누를 필요 없음; 버튼은 예비로 남음). Chrome이 `방문할 때마다 허용`을 보여주면 그것을 고르고, 홈 화면에 설치한 앱은 권한이 유지되는 경우가 많음. 폴더·파일 이름에는 환자 이름을 쓰지 않음. 미지원 브라우저(iPad Safari 등)에서는 📤 내보내기가 공유 창(→ 파일에 저장)으로 열림. 새 케이스의 Operator 기본값은 Physicist(⋮에서 변경).
- **저장본으로 이어서 진행·점검**: 📂 화면의 `📥 저장본 파일 가져오기`(새 케이스 화면의 `📂 저장본(JSON) 열기`도 같은 곳)에서 Pre-plan·시술전·시술완료 JSON을 여러 개 한 번에 선택 → 목록에 단계별로 추가되고, 한 케이스면 가장 뒤 단계 저장본 `열기` 버튼이 바로 뜸. 열면 그 단계 상태로 이어서 진행. 저장 폴더를 연결하거나 `🔄 폴더와 맞추기`를 누르면 폴더와 목록을 양방향으로 맞춤(폴더에만 있거나 더 새 저장본은 목록으로 가져오고, 목록이 더 새면 폴더에 씀) — 새 태블릿에서 같은 폴더를 지정하면 그대로 이어서 진행 가능. 앱 기본 데모 케이스는 자동 저장하지 않음.
- **Audit log · 단계별 재현**: Before/After를 화면번호 · 니들번호 · seed 수 · 홀 위치로 요약해 표시(각 줄 `원본`을 펼치면 JSON). `▶ 단계별 재현`: 기록마다 저장된 활성 플랜 스냅샷(`snap`)으로 그 시점 그리드를 읽기 전용으로 보여 줌(⏮ ◀ ▶ ⏭, 슬라이더, 키보드 ← →). 현재 케이스는 바뀌지 않음. 스냅샷 저장 이전(2026-12-03 전)에 기록된 케이스는 Pre-plan 화면만 재현.
- **환자 정보 (이름, ID)**: 새 케이스 등록 화면 또는 ⋮ 메뉴에서 입력. 케이스 표시줄과 저장 목록에 표시되고 이 기기에만 저장됨(외부 전송 없음). 내보낸 JSON 파일에는 포함되므로 내보내기 전에 경고 창이 뜸. 파일 이름에는 케이스 코드만 씀. localStorage는 암호화되지 않으니 공용 기기에서는 사용 후 케이스를 삭제할 것. 공개 저장소·테스트에는 실제 환자 정보를 넣지 않음.
- **📄 VariSeed 파일 불러오기**: VariSeed pre-plan의 **Source Location Export (.txt)** 또는 needle export CSV를 선택 → 검토 표 → `적용`. TXT는 seed 1개당 1행이므로 needle 번호별로 묶어 seed 수를 셈(한 needle의 seed가 서로 다른 hole/retraction이면 오류). Col 대소문자 구분(c = 반칸, C ≠ c). Patient Info의 이름(Last First)·Patient ID (Clinic)로 환자 칸을, Study Name으로 빈 케이스 코드를(`20261130 US SIM(RE) (app)` → `20261130_US_SIMRE_app`), SourceType·Activity(U)로 source model·strength를 채움. 데모 예시 버튼은 없앰.
- **CSV 형식**: VariSeed needle export CSV(`Needle Number, Retraction (cm), Hole Location, Number Seeds`, 열 순서 무관, BOM/CRLF 허용)를 선택 → 검토 표(번호·hole·seed·retraction, 행별 ✓/✗) → `적용`. hole은 대소문자 구분(C2.5 ≠ c2.5). CSV Needle Number를 화면번호·needle 번호로 그대로 사용하고 retraction(cm)은 mm로 저장. 중복 needle 번호/hole, 템플릿에 없는 hole, seed 수(1–6) 오류, 번호 누락(1…N)이 있으면 적용 불가. 번호가 좌상→우하 순서와 다르면 경고만 표시. 적용 후 seed 수 변경은 번호 유지, 위치 추가/삭제 시 VariSeed처럼 재번호. Extra는 기존처럼 아래 표에서 입력.
- **Review Changes**: (현재 화면에서 숨김, 사용자 요청) 플랜 버전 비교/표 입력 기능은 코드에 남아 있음.
- **Implant Log**: 이식 기록, seed 수지 대조(46 = 가용+할당+이식+격리+손상+폐기), CSV/JSON 내보내기.
- **Audit**: 모든 변경(시각, 작업자, 전/후, 사유, plan 버전). Undo도 새 이벤트로 기록되며 삭제는 없음.

## OR 워크플로 (역할 분담 기준)
1. **① 계획 업데이트**: 새 US 플랜에서 플래너가 소스 위치를 바꾸면 앱에 그대로 반영(원 탭 메뉴, 드래그, 빈 + 추가). 오른쪽 위 **요약 타일**에 seed 수별 *남은 needle 수와 번호*, 플랜 위치 수가 크게 표시됨 → 시술의사에게 그대로 전달.
2. **최종 플랜 확정 → 시술 시작**: 모든 위치에 needle이 있어야 가능. 최종 플랜(번호·hole·needle·seed)이 감사 기록에 저장되고, 편집·드래그가 잠김. 필요하면 "계획 수정으로 돌아가기"(기록됨). 확정 전에 (a) 앵커링 니들이 하나도 없으면 `그대로 진행` / `취소 · 계획에서 지정`을 묻고, (b) 니들이 15개씩 한 판(#1-15, #16-30, …)으로 오므로 같은 시드 수(·간격·소스)끼리 가장 낮은 번호의 니들들을 쓰도록 **판 순서 재배열**을 제안(이미 배정된 니들 + 같은 종류 재고 AVAILABLE 중 낮은 번호 N개를 쓰고, 화면번호 순서대로 판 순서가 맞도록 — 뒤 판 니들이 앞 판 니들보다 먼저 불리면 서로 맞바꾸고, 앞 판에 남는 니들이 있으면 그것으로 교체. 같은 판 안에서는 바꾸지 않고 바꾸는 개수 최소; 이식된 위치 제외, 화면번호·위치 불변). 제안 항목마다 체크해야 `실행 → 시술`이 켜지며, 감사 기록 `REORDER_NEEDLES`로 남음.
2-1. **⚓ 앵커링 니들**: 계획 단계에서 니들을 누르면 메뉴에 `⚓ 앵커링 니들 (Rt/Lt)` 체크박스. Rt/Lt는 열로 자동 결정(환자 기준: D보다 왼쪽 A…c = Rt, 오른쪽 d…G = Lt, D열은 지정 불가). 같은 쪽을 다른 니들에 체크하면 그 니들로 바뀜(Undo 가능). 추천 위치(맨 위/아래 row 제외, 가장 넓은 row의 양 끝)는 메뉴에 `추천`으로만 표시. **시술 단계** — 호출 패널이 먼저 앵커링 니들을 Rt → Lt 순서로 보여 주고 버튼은 `⚓ Anchored ✓ 다음`. 앵커링이 끝나면 화면번호 1번부터 진행하고, 앵커 위치 차례에는 `⚓ Rt 앵커링 니들` 표시만 나오며 버튼은 일반과 같은 `Implanted ✓ 다음`. 그리드에는 노란 링(점선 = 예정, 실선 = 삽입됨)과 ⚓Rt/⚓Lt 표시.
3. **② 시술 (번호 호출)**: 오른쪽 호출 패널에 화면번호 순서대로 **Needle #(스크럽 간호사용)** 와 **위치 hole(수술의사용)** 을 크게 표시. `Implanted ✓ 다음`을 누르면 기록 후 다음 번호로 이동. ◀ ▶ 또는 원 탭으로 위치 이동. 다음 4개 순서 미리보기.
4. **이식 중/후 추가 삽입**: 시술 단계에서도 빈 `+` → seed 수 선택 → 앞 번호 needle로 새 위치 추가. 계획 단계와 같이 **화면번호가 좌상→우하 순서로 다시 매겨지고**(VariSeed 방식, 이식된 니들 번호도 바뀔 수 있음; needle #는 그대로), 호출 패널이 바로 그 위치로 이동. 남은 needle 타일은 시술 단계에도 표시.
5. **이식된 위치에 추가 소스**: 이식된(보라) 원을 누르면 `Add extra needle at this implanted position` 메뉴 → seed 수 선택 → 앞 번호 needle이 같은 hole에 추가되고 화면번호 재정렬(같은 hole에서는 이식된 니들 다음 번호). 화면에서는 원래 원의 오른쪽 아래에 겹쳐 표시. 같은 hole에 이식 안 된 needle이 있으면 추가 불가.
6. **위치 이동 / 시술 후 시드 보충**: 이식되지 않은 니들을 빈 `+`로 끌어 옮기면 추가·삭제 때처럼 **새 위치 기준으로 화면번호가 다시 매겨짐**(좌상→우하, 2026-12-18 변경). 이식된 위치로 옮기는 보충만 번호가 유지됨. 시술 단계에서는 OR에서 추가한 니들만 옮길 수 있음(최종 플랜 위치는 고정). adaptive plan 시술이 끝난 뒤 이미 이식된 위치에 시드를 보충할 때: 빈 `+`에 니들을 추가(그 위치 기준으로 재번호) → 그 니들을 이식된 원 위로 끌어 놓으면 그 hole로 이동(번호 유지, 이후 재번호 때도 처음 추가한 위치 기준으로 순서를 잡음, 이식된 원은 제자리, 새 니들은 오른쪽 아래로 반쯤 겹쳐 맨 앞에 표시. 같은 위치에 여러 번 보충하면 가장 최근 니들만 겹쳐 보이고 `×N` 배지로 보충 횟수 표시, 전체는 원을 눌러 확인) → 호출 패널에서 `Implanted`. 감사 기록 `MOVE_TO_IMPLANTED_POSITION`. 끌기 대신 **탭으로도 가능**: 시술 단계에서 추가한 니들(#22)을 탭하면 옆에 메뉴가 열리고, 이식된 위치를 고른 뒤 `옮기기`.
7. **버전 확인 / 업데이트**: ⋮ 메뉴에 `버전 YYYY-MM-DD HH:MM KST`(빌드 시각) 표시. 설치된 앱은 온라인 상태에서 열면 새 버전을 받아오며, 완전히 닫았다 다시 열면 적용됨.

## OR 빠른 조작 (Plan Grid, 계획 단계)
- **원 탭 → 바로 옆 메뉴**: `Remove #n`(그 위치를 즉시 삭제, needle은 Available 복귀) / `Implanted`(누르는 즉시 이식 기록, 작업자 이름으로 감사 기록, 잘못 눌렀으면 Undo) / **교체할 seed 수 버튼**(1·2·3 seed). 버튼을 누르면 그 seed 수의 사용 가능한 needle 중 **가장 앞 번호**가 바로 들어감. seed 수가 다르면 slot의 seed 수가 바뀌고 우상단 박스가 주황색으로 표시됨(감사 기록에 남음).
- **드래그 교체**: 장전된 needle을 끌어 다른 원 위에 놓으면 대상이 하이라이트되고, 놓는 순간 서로 교체. seed 수가 달라도 됨. 빈 원에 놓으면 이동.
- **새 위치 추가**: 빈 `+`를 탭 → seed 수 선택 → 앞 번호 needle이 들어간 새 위치 생성(좌상단 박스 초록). needle을 빈 `+`로 드래그하면 그 위치로 이동(원래 위치는 삭제).
- **화면번호 자동 갱신**: 위치가 추가·삭제되면 모든 plan 번호를 VariSeed처럼 좌상→우하 순서로 다시 매김. 원 안 needle 번호는 바뀌지 않고, 이전 번호는 감사 기록(`renumbered`)에 남음.
- 모든 즉시 조작은 하단 토스트/푸터의 **Undo**로 되돌리고 **Redo**로 다시 적용할 수 있음. 둘 다 감사 기록(UNDO/REDO)에 남고, 새 편집을 하면 Redo 목록은 비워짐.
- 오른쪽 패널(Remove 처리 선택: 격리/손상/폐기, 특정 번호 직접 선택, Swap with…)은 그대로 사용 가능.

## 기본 사용 흐름
1. **할당** (제거 후 빈 slot): 빈 원 탭 → 해당 seed 수 탭이 자동 선택, 호환 needle은 초록 테두리 → 칩 탭 → 확인 대화상자(plan vs needle 비교) → Assign.
2. **불일치 차단**: 1-seed slot에 #18(2-seed)을 고르면 *Hard mismatch* 창이 뜨고 아무것도 바뀌지 않음.
3. **제거**: 할당된 원 탭 → Remove allocation → 처리 선택(미이식·정상 → Available 복귀 / 격리 / 개봉·손상 / 폐기).
4. **교체**: Replace needle → 호환 needle 칩 탭. plan 번호와 seed 수는 그대로, 원 안 번호만 바뀜.
5. **맞교환**: Swap with… → 두 번째 원 탭. 양방향 호환성 검사, 전부 성공하거나 전부 취소.
6. **이식 기록**: `Implanted` 한 번 탭으로 즉시 기록(2인 확인 없음, 사용자 요청). 이식된 needle은 제거·교체·이동 불가. 잘못 누른 경우 Undo(기록 남음). Lock 버튼은 현재 화면에서 제거됨(코드에는 남아 있음).
7. **플랜 변경(시나리오 C/E)**: TPS에서 승인·재출력된 plan을 Review Changes 표에 입력 → 새 버전(DRAFT) 생성. hole 기준으로 기존 할당을 이어받고, 맞지 않는 미이식 needle은 Available로 돌려보내며 결과를 대조 목록으로 보여줌. 2인 REVIEWED 후에 이식 가능.

## 소스 주문용 PDF 익명화 (anonymize.html)

`https://bychul.github.io/ldr-needle-app/anonymize.html` (앱 ⋮ 메뉴 → 📄 소스 주문 PDF 익명화)

1. VariSeed plan export PDF(예: `RO-0075.pdf`)를 선택합니다.
2. 첫 쪽의 `Name:`, `PID:` 값을 자동으로 찾고, 파일 이름의 번호로 케이스 번호(`AMC-0075`)를 만듭니다. 모두 고칠 수 있습니다.
3. 첫 쪽부터 마지막 **Needle Loading Report** 쪽까지만 남기고, 이름·등록번호 글자 자체를 케이스 번호로 바꿉니다(가림 상자 아님). 문서 제목/작성자 정보도 지웁니다.
4. 결과 PDF를 pdf.js로 다시 열어 글자를 추출해, 이름(전체·각 부분)과 등록번호가 없는지 검사합니다. 검사를 통과해야 `AMC-0075.pdf`로 저장(또는 공유)할 수 있습니다.

5. 같은 PDF로 **Source Location 파일**(`AMC-0075.txt`, VariSeed Source Location Export 형식)도 만듭니다. Patient Info(이름·ID)는 PDF에 있는 그대로 넣고(익명화는 PDF에만 적용), `Case Code;AMC-0075` 줄을 추가합니다. Needle Loading Report 표(니들 번호·hole·retraction·seed 수)와 seed별 위치(Z)를 옮깁니다. PDF에 seed X/Y 좌표가 없어 X/Y 칸은 비워 둡니다(앱은 쓰지 않음). 앱의 가져오기로 읽히는지, seed 수가 PDF의 Sources와 같은지 검사한 뒤 저장할 수 있고, 앱 ⋮ → ＋ 새 케이스 등록 → 📄 VariSeed 파일 불러오기로 열면 케이스 코드는 AMC-0075(Case Code 줄, 없으면 파일 이름 AMC-/RO- 번호), 환자 이름·ID는 Patient Info에서 채우고, Extra는 1 seed × 3 → 2 seed × 2로 맞춥니다. 이 .txt에는 환자 정보가 있으므로 외부로 보내지 마세요.

파일은 브라우저 안에서만 처리되고 서버로 전송되지 않습니다. 코드: `src/anonymize/` (테스트는 합성 PDF만 사용).

## 안전 불변조건 (src/domain/actions.ts, 순수 함수 + 테스트)
1. 물리 needle 하나는 활성 slot 하나에만 할당.
2. IMPLANTED needle은 제거·교체·맞교환·재할당·Available 복귀 불가.
3. 기본은 seed 수, 간격, source model이 모두 일치해야 할당. OR 적응 조작(메뉴·드래그)은 사용자 요청에 따라 다른 seed 수를 허용하되 slot seed 수를 needle에 맞추고 변경 표시·감사 기록. source model 불일치는 항상 차단.
4. 플랜 변경은 새 불변 버전으로만. 이전 버전 slot과 audit은 수정하지 않음.
5. 앱은 VariSeed 선량/좌표를 바꾸지 않음. 플랜 입력은 *draft 문서화*.
6. 모든 변경은 audit 기록. Undo는 새 이벤트. 이식/잠금 이후 이전 편집은 undo 불가.
7. 46 implant seed 수지 대조. QA loose seed 5개는 별도이며 선택 불가.

## 데모 데이터
- 재고: pre-plan needle #1–21은 pre-plan 일련번호 그대로(#n의 seed 수 = pre-plan slot n의 seed 수, 37 seed). Extra 기본값 1-seed × 3 → #22–24, 2-seed × 3 → #25–27. 합계 27 needle / 46 seed + QA 5 = 51.
- 초기 상태: 21개 slot에 #1–21이 할당됨(RESERVED). Available은 extra #22–27.
- 플랜: 참조 VariSeed 화면의 hole 배치와 seed 수(21 needle, 37 seed)를 옮김. 환자 정보는 포함하지 않음. retraction/offset은 합성값.

## 프로토타입 한계 (Milestone 1)
- 저장은 브라우저 localStorage (스펙의 IndexedDB/Dexie, 로컬 암호화는 Milestone 2 이후).
- 사용자 인증 없음. 작업자 이름은 헤더 입력값.
- PDF Loading Report 가져오기, 스크린샷 배경/보정은 Milestone 2.
- Spacing은 10 mm 고정(합성). 실제 strand loading/offset 필드는 입력 화면 확장 필요.
- 임상 사용 전: 기관 IT/보안/규제/방사선안전 검토, 검증된 소프트웨어 시험 필요.
