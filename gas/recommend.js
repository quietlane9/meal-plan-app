/**
 * '오늘의 메뉴 추천' — 한식 1개·비한식 1개·간편식(아침용) 1개를 추천한다. 액션은 4개로 나뉜다.
 * - recommend.today: Gemini를 호출하지 않고 오늘 날짜의 "가장 최근 배치"만 돌려준다(캐시 조회).
 * - recommend.generate: 실제로 Gemini를 호출해 새 배치(batch_id = 생성 시각 ms)를 만든다.
 *   같은 날 여러 번 받아도 이전 배치를 지우지 않고 계속 쌓는다 — 그래서 recommend.history에서
 *   오늘 안에 여러 번 받은 것도 전부 남는다. 최초 "추천받기" 버튼과 "다른 메뉴" 버튼 모두
 *   이 액션을 쓰고, 화면에는 항상 방금 만든 배치만 보여준다.
 * - recommend.rate: 카드의 좋아요/싫어요를 저장한다. 같은 날 같은 type이 여러 배치에 걸쳐
 *   있을 수 있어 date+type만으로는 어느 배치를 평가하는지 알 수 없다 — batch_id까지 매칭해
 *   정확히 그 카드의 행만 바꾼다.
 * - recommend.history: 최근 14일의 모든 배치를 돌려준다(화면 하단에 접어서 표시).
 *
 * 원래는 Google 검색 그라운딩으로 실시간 화제 메뉴를 찾으려 했으나, 무료 등급 계정에서
 * 그라운딩 자체가 거의 0 한도로 막혀 있는 걸 실측으로 확인해서(gas/gemini.js 상단 주석 참고)
 * 지금은 그라운딩 없이 모델이 가진 지식만으로 추천한다. sources 열은 비워 둔다(향후 그라운딩이
 * 다시 가능해지면 쓸 수 있게 스키마는 그대로 남겨 둠).
 */
const RECOMMEND_TYPES = ['한식', '비한식', '간편식'];
const RECOMMEND_COUNT = RECOMMEND_TYPES.length;
const RECOMMEND_MAX_OUTPUT_TOKENS = 3072;
const EXCLUDE_WINDOW_DAYS = 30;
const HISTORY_WINDOW_DAYS = 14;

const RECOMMEND_SCHEMA = {
  type: 'array',
  minItems: RECOMMEND_COUNT,
  maxItems: RECOMMEND_COUNT,
  items: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: RECOMMEND_TYPES },
      menu: { type: 'string' },
      intro: { type: 'string' },
      ingredients: { type: 'array', items: { type: 'string' } },
      steps: { type: 'array', items: { type: 'string' } },
      time: { type: 'string' },
      difficulty: { type: 'string', enum: ['쉬움', '보통', '손 많이 감'] }
    },
    required: ['type', 'menu', 'ingredients', 'steps', 'difficulty']
  }
};

function todayStr_() {
  return Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
}

function addDaysStr_(dateStr, days) {
  const d = new Date(dateStr + 'T00:00:00+09:00');
  d.setDate(d.getDate() + days);
  return Utilities.formatDate(d, 'Asia/Seoul', 'yyyy-MM-dd');
}

/** 현재(한국 시간) 달 기준으로 계절과 제철 재료 예시를 돌려준다. 프롬프트에 제철 재료 힌트로 쓴다. */
function getSeasonInfo_() {
  const month = Number(Utilities.formatDate(new Date(), 'Asia/Seoul', 'M'));
  if (month === 12 || month <= 2) return { season: '겨울', example: '배추, 시금치, 귤, 굴, 대구, 무' };
  if (month <= 5) return { season: '봄', example: '냉이, 달래, 두릅, 딸기, 주꾸미' };
  if (month <= 8) return { season: '여름', example: '수박, 오이, 가지, 옥수수, 복숭아' };
  return { season: '가을', example: '버섯, 단호박, 고구마, 사과, 배' };
}

/** date의 행들 중 batch_id가 가장 큰(=가장 최근) 배치만 돌려준다. */
function latestBatchForDate_(date) {
  const rows = readRows('Recommendations').filter(r => r.date === date);
  if (!rows.length) return [];
  const maxBatch = Math.max(...rows.map(r => Number(r.batch_id) || 0));
  return rows.filter(r => Number(r.batch_id) === maxBatch);
}

function actionRecommendToday_() {
  return { recommendations: latestBatchForDate_(todayStr_()) };
}

function actionRecommendGenerate_() {
  const today = todayStr_();
  const excludeMenus = getExcludeMenus_(today);
  const items = requestRecommendations_(excludeMenus);
  const batchId = Date.now();

  items.forEach(item => {
    appendRow('Recommendations', {
      date: today,
      type: item.type,
      menu: item.menu,
      intro: item.intro || '',
      ingredients: (item.ingredients || []).join(', '),
      steps: (item.steps || []).join(' / '),
      time: item.time || '',
      difficulty: item.difficulty || '',
      sources: '',
      rating: '',
      batch_id: batchId
    });
  });

  return { recommendations: latestBatchForDate_(today) };
}

function actionRecommendRate_(body) {
  const date = body.date;
  const type = body.type;
  const batchId = body.batch_id;
  const rating = body.rating;
  if (!date || !type || !batchId || !rating) throw new Error('date, type, batch_id, rating이 필요합니다.');

  upsertByMatch('Recommendations', { date: date, type: type, batch_id: batchId }, { rating: rating });
  return { ok: true };
}

/** 최근 14일의 모든 배치를 날짜·배치 최신순으로 돌려준다(하루에 여러 번 받은 것도 전부 포함). */
function actionRecommendHistory_() {
  const cutoff = addDaysStr_(todayStr_(), -HISTORY_WINDOW_DAYS);
  const rows = readRows('Recommendations')
    .filter(r => r.date >= cutoff)
    .sort((a, b) => {
      if (a.date !== b.date) return a.date > b.date ? -1 : 1;
      return (Number(b.batch_id) || 0) - (Number(a.batch_id) || 0);
    });
  return { recommendations: rows };
}

/** 최근 30일 추천 메뉴(다양성용) + 싫어요 받은 메뉴(전체 기간, 다시 추천하지 않음)를 합쳐 중복 없이 돌려준다. */
function getExcludeMenus_(today) {
  const rows = readRows('Recommendations');
  const cutoff = addDaysStr_(today, -EXCLUDE_WINDOW_DAYS);
  const recentMenus = rows.filter(r => r.date >= cutoff).map(r => r.menu);
  const dislikedMenus = rows.filter(r => r.rating === '싫어요').map(r => r.menu);
  return Array.from(new Set(recentMenus.concat(dislikedMenus).filter(Boolean)));
}

function requestRecommendations_(excludeMenus) {
  const prompt = buildRecommendPrompt_(excludeMenus);
  const apiResponse = callGeminiJson_(prompt, RECOMMEND_SCHEMA, {
    temperature: 0.9,
    maxOutputTokens: RECOMMEND_MAX_OUTPUT_TOKENS
  });

  const text = extractText_(apiResponse);
  const items = JSON.parse(text);

  if (!Array.isArray(items) || items.length < RECOMMEND_COUNT) {
    throw new Error('추천 형식이 배열(' + RECOMMEND_COUNT + '개)이 아닙니다.');
  }
  return items.slice(0, RECOMMEND_COUNT);
}

function buildRecommendPrompt_(excludeMenus) {
  const season = getSeasonInfo_();

  const lines = [
    '너는 한국 음식을 추천하는 도우미다. 네가 알고 있는 지식을 바탕으로, 평소 즐겨 먹거나 화제가 됐던 메뉴 중 다음 세 가지를 각각 1개씩 추천하라: ' +
      '1) 한식 메뉴 1개, ' +
      '2) 비한식(양식·중식·일식·동남아 음식 등 한식이 아닌 외국 음식) 메뉴 1개, ' +
      '3) 아침에 간단히 먹기 좋은 한 접시 메뉴 1개(토스트·샌드위치·죽·오트밀·간단 덮밥 등, 준비와 식사가 빠르고 간단해야 한다).',
    '지금은 ' + season.season + '이다. 가능하면 제철 재료(예: ' + season.example + ' 등)를 살린 메뉴를 추천하라.'
  ];

  if (excludeMenus.length) {
    lines.push('다음 메뉴는 최근 30일 안에 추천했거나 싫어요를 받은 메뉴라 제외하라: ' + excludeMenus.join(', '));
  }

  lines.push(
    '각 메뉴마다 다음 정보를 담아라: type("한식"/"비한식"/"간편식" 중 하나), menu(메뉴명), intro(이 메뉴의 매력 포인트를 한 줄로), ingredients(재료 4~8개 배열), steps(간단 레시피 3~5단계 배열), time(예상 조리시간, 예: "20분"), difficulty("쉬움"/"보통"/"손 많이 감" 중 하나).'
  );

  return lines.join('\n');
}
