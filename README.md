# 오늘의 메뉴 추천 (meal-plan-app)

Gemini에게 **한식 1개 · 비한식 1개 · 아침용 한 접시 간편식 1개**를 추천받는 개인용 모바일 웹앱.
계절 재료를 살린 메뉴를 우선한다.
재료·간단 레시피·조리시간·난도를 함께 보여주고, 카드마다 좋아요·싫어요를 남길 수 있다.

> 이전에는 업로드→추출→재고→주간 식단(21끼)·장보기까지 다루는 더 큰 앱이었는데,
> 2026-12-07에 기능을 이 한 화면으로 단순화했다. 과거 설계는 git 기록과
> `docs/spec.md`·`docs/prompts.md`에 남아 있지만 지금 코드와는 더 이상 맞지 않는다.
>
> 처음에는 Google 검색 그라운딩(`tools: googleSearch`)을 켜서 최근 1~2주 SNS·뉴스에서
> 화제인 메뉴를 실시간으로 찾으려 했는데, 무료 등급 계정에서 그라운딩 자체가 거의 0에
> 가까운 한도로 막혀 있는 걸 실측으로 확인했다(그라운딩 없는 일반 호출은 바로 성공,
> 그라운딩을 켜면 모델을 바꿔도 전부 429 RESOURCE_EXHAUSTED). 그래서 지금은 그라운딩 없이
> 모델이 가진 지식만으로 추천한다 — 실시간 트렌드 정확도는 떨어지지만 비용 없이 안정적으로
> 동작한다. 나중에 결제를 연결하면 그라운딩을 다시 켤 수 있다(`gas/gemini.js`의 과거
> 커밋 기록에 그라운딩 버전이 남아 있다).

## 화면
- **추천**: 오늘의 추천 3개(한식/비한식/간편식) 카드 + 좋아요·싫어요 + 지난 14일 기록(접어서 표시)
- **설정**: 접속 토큰(ACCESS_TOKEN) 입력 — 이 기기의 브라우저에만 저장됨

## 동작 방식
- 화면을 열면 오늘 이미 만들어진 추천이 있는지만 가볍게 조회한다(Gemini 호출 없음).
- "오늘의 메뉴 추천받기"(없을 때) 또는 "다른 메뉴 추천받기"(있을 때) 버튼을 눌러야만
  실제로 Gemini를 호출해 그날 추천을 (다시) 만든다.
- 최근 30일 안에 추천했던 메뉴와, 싫어요를 받은 메뉴(전체 기간)는 프롬프트에서 제외 목록으로
  전달해 반복을 피한다.
- responseSchema로 JSON 출력을 강제해서 받는다(위에서 설명한 이유로 검색 도구는 안 쓴다).

## 로컬에서 당장 할 수 있는 테스트
이 앱은 브라우저 ↔ GAS 통신과 Gemini 호출이 전부라, 순수 로직 단위 테스트는 없다.
문법만 빠르게 확인하려면:
```bash
node --check web/app.js
node --check gas/Code.js
```

## 배포 순서

### 1. 구글시트 & Gemini API 준비
1. 구글시트를 새로 만들고(또는 기존 시트를 재사용하고) URL의 시트 ID를 복사해 둔다.
2. https://aistudio.google.com 에서 Gemini API 키를 발급한다.

### 2. clasp로 Apps Script 프로젝트 연결
```bash
npm i -g @google/clasp
clasp login
```
- https://script.google.com/home/usersettings 에서 "Google Apps Script API"를 켠다.
- 새 standalone 프로젝트를 만들거나(`cd gas && clasp create-script --type standalone --title "meal-plan-app" --rootDir .`) 기존 프로젝트의 스크립트 ID를 쓴다.
- `clasp create-script`가 `appsscript.json`을 기본값으로 덮어쓰므로, 실행 후 `timeZone: Asia/Seoul`과 `webapp` 설정이 그대로인지 확인한다.
- `gas/.clasp.json.example`을 참고해 `gas/.clasp.json`을 만들고 `scriptId`를 채운다. (`.clasp.json`은 `.gitignore`에 있어 커밋되지 않는다.)

### 3. 코드 업로드
```bash
cd gas
clasp push
```

### 4. Script Properties 입력 (clasp push와 웹앱 배포 사이에 꼭 하기)
Apps Script 편집기 → 프로젝트 설정 → **스크립트 속성**에서 아래 4개를 추가한다.

| 키 | 값 |
| --- | --- |
| `GEMINI_API_KEY` | AI Studio에서 발급한 키 |
| `ACCESS_TOKEN` | 임의로 정한 비밀 문자열(웹앱 호출 인증용) |
| `SHEET_ID` | 1단계에서 만든 구글시트 ID |
| `GEMINI_MODEL` | 예: `["gemini-3.5-flash-lite","gemini-3.1-flash-lite","gemini-3.8-flash","gemini-3.6-flash"]` (비워두면 이 목록이 기본값) |

`GEMINI_MODEL`은 모델 하나(문자열) 또는 여러 개(쉼표 목록 `a,b`나 JSON 배열 `["a","b"]`)로 둘 수 있다. 여러 개 적어도 **앞에서부터 최대 4개까지만** 폴백으로 쓴다.
- 429(분당 요청 한도 초과)와 503(과부하) 모두 재시도 없이 바로 다음 모델로 넘어간다. 무료 등급의 분당 요청 한도(RPM)는 AI Studio의 "Gemini API 비율 제한" 페이지에서 실측해 보면 모델에 따라 2~15건 수준으로 아주 낮다(`*-flash-lite` 계열이 `*-flash`보다 넉넉한 편이라 기본 목록에서 앞에 둔다). 같은 모델에 바로 재시도하면 거의 항상 또 429를 받을 뿐더러 그 모델의 빠듯한 분당 한도를 더 깎아 먹어서, 재시도 대신 다음 모델로 바로 넘어가는 쪽이 낫다.
- 전체 호출은 90초를 넘기면 바로 실패로 끝낸다.
- 네 모델이 전부 429면 무료 등급 분당 한도를 그 순간 다 쓴 것이다. 화면이 60초 동안 버튼을 잠그고 안내하니 그 뒤에 다시 눌러 보면 된다(짧은 간격으로 여러 번 누르면 한도가 더 늦게 풀린다).
- 이 속성에 이전에 다른 값을 넣어둔 적이 있다면 그 값이 계속 우선된다. Apps Script 편집기에서 `reset_gemini_model()` 함수를 한 번 실행하면 위 기본 목록으로 덮어쓴다.

입력 후 Apps Script 편집기에서 `setup` 함수를 한 번 실행한다. (Recommendations 탭이 없으면 자동 생성, 누락된 속성은 로그에 안내)

### 5. 웹앱 배포
Apps Script 편집기 → **배포 → 새 배포**
- 유형: **웹 앱**
- 실행: **나**
- 액세스 권한: **모든 사용자**

배포 후 나오는 웹앱 URL을 복사해 둔다.

**이후 코드를 고칠 때마다 주의**: `clasp push`는 스크립트 내용만 올릴 뿐, 이미 배포된 웹앱 URL은 그 시점의 버전에 고정돼 있어 자동으로 갱신되지 않는다. 같은 URL을 유지하면서 최신 코드를 반영하려면 `clasp push` 후 아래처럼 그 배포를 재배포한다.
```bash
clasp deployments               # 배포 ID 확인
clasp deploy -i <배포ID> -d "설명"
```
(`-i` 없이 `clasp deploy`만 실행하면 새 URL의 배포가 또 생기므로, 반드시 기존 배포 ID를 지정한다.)

### 6. 프런트에 URL 연결
`web/config.js`:
```js
const GAS_URL = '여기에 5번에서 복사한 웹앱 URL';
```

웹 화면의 **설정** 탭에서 4번의 `ACCESS_TOKEN`과 같은 값을 입력해 저장한다(브라우저 로컬 저장).

### 7. 동작 확인
- 추천 탭에서 "오늘의 메뉴 추천받기"를 눌러 한식·비한식·간편식 카드 3개가 뜨는지 확인한다.
- 같은 날 다시 열었을 때 Gemini를 다시 호출하지 않고 그대로 보이는지(=Apps Script 실행 로그에
  새 호출이 안 찍히는지) 확인한다.
- "다른 메뉴 추천받기"를 누르면 그날 추천이 교체되는지 확인한다.

## GitHub Pages 배포
`.github/workflows/pages.yml`이 `web/` 폴더만 GitHub Pages로 배포한다(`main` 브랜치의 `web/**` 변경 시 자동 실행).
저장소 설정의 **Settings → Pages → Source**를 "GitHub Actions"로 지정해야 한다.
