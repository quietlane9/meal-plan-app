/**
 * '오늘의 메뉴 추천' — Google 검색 그라운딩으로 최근 화제 메뉴를 받아 한식 1개·간편식 1개를
 * 추천한다. 액션은 4개로 나뉜다.
 * - recommend.today: Gemini를 호출하지 않고 오늘 이미 저장된 추천만 돌려준다(캐시 조회).
 * - recommend.generate: 실제로 Gemini를 호출하고, 성공하면 오늘 날짜의 기존 행을 지우고
 *   새로 쓴다. 최초 "추천받기" 버튼과 "다른 메뉴" 버튼 모두 이 액션을 쓴다.
 * - recommend.rate: 카드의 좋아요/싫어요를 저장한다.
 * - recommend.history: 최근 14일 추천 기록을 돌려준다(화면 하단에 접어서 표시).
 *
 * 한 번의 호출로 한식·간편식 두 개를 함께 받는다(출처 링크는 응답 전체에 걸려 있어 두 카드에
 * 똑같이 붙는다 — 품목별로 따로 받으려면 호출을 두 번 해야 해서 비용·시간이 늘어난다).
 */
const RECOMMEND_TYPES = ['한식', '간편식'];
const RECOMMEND_MAX_OUTPUT_TOKENS = 3072;
const EXCLUDE_WINDOW_DAYS = 30;
const HISTORY_WINDOW_DAYS = 14;

const RECOMMEND_SCHEMA = {
  type: 'array',
  minItems: 2,
  maxItems: 2,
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

function actionRecommendToday_() {
  const today = todayStr_();
  return { recommendations: readRows('Recommendations').filter(r => r.date === today) };
}

function actionRecommendGenerate_() {
  const today = todayStr_();
  const excludeMenus = getExcludeMenus_(today);
  const result = requestRecommendations_(excludeMenus);

  deleteRowsByMatch('Recommendations', { date: today });
  result.items.forEach(item => {
    appendRow('Recommendations', {
      date: today,
      type: item.type,
      menu: item.menu,
      intro: item.intro || '',
      ingredients: (item.ingredients || []).join(', '),
      steps: (item.steps || []).join(' / '),
      time: item.time || '',
      difficulty: item.difficulty || '',
      sources: result.sources.join(', '),
      rating: ''
    });
  });

  return { recommendations: readRows('Recommendations').filter(r => r.date === today) };
}

function actionRecommendRate_(body) {
  const date = body.date;
  const type = body.type;
  const rating = body.rating;
  if (!date || !type || !rating) throw new Error('date, type, rating이 필요합니다.');

  upsertByMatch('Recommendations', { date: date, type: type }, { rating: rating });
  return { ok: true };
}

function actionRecommendHistory_() {
  const cutoff = addDaysStr_(todayStr_(), -HISTORY_WINDOW_DAYS);
  const rows = readRows('Recommendations')
    .filter(r => r.date >= cutoff)
    .sort((a, b) => (a.date === b.date ? 0 : (a.date > b.date ? -1 : 1)));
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

/** 1차 요청이 JSON으로 파싱되지 않으면 "순수 JSON만" 강조한 프롬프트로 한 번만 더 시도한다. */
function requestRecommendations_(excludeMenus) {
  let prompt = buildRecommendPrompt_(excludeMenus);
  let lastErr;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const apiResponse = callGeminiWithSearch_(prompt, RECOMMEND_SCHEMA, {
        temperature: 0.9,
        maxOutputTokens: RECOMMEND_MAX_OUTPUT_TOKENS
      });
      const { text, sources } = extractTextAndSources_(apiResponse);
      const items = parseRecommendJson_(text);
      return { items: items, sources: sources };
    } catch (err) {
      lastErr = err;
      prompt += '\n\n다시 요청한다: 출력은 반드시 순수 JSON 배열 하나만 써라. 설명 문장, 마크다운 코드블록(```) 없이 JSON만 출력하라.';
    }
  }

  throw new Error('추천 응답을 해석하지 못했습니다: ' + (lastErr ? lastErr.message : ''));
}

function buildRecommendPrompt_(excludeMenus) {
  const lines = [
    '너는 한국 음식 트렌드를 추천하는 도우미다. Google 검색으로 최근 1~2주 한국 SNS·뉴스에서 많이 언급되는 메뉴를 찾아라.',
    '다음 두 가지를 각각 1개씩 추천하라: 1) 한식 메뉴 1개, 2) 한 접시로 간단히 먹는 간편식 1개(원팬·덮밥·샌드위치 등).'
  ];

  if (excludeMenus.length) {
    lines.push('다음 메뉴는 최근 30일 안에 추천했거나 싫어요를 받은 메뉴라 제외하라: ' + excludeMenus.join(', '));
  }

  lines.push(
    '각 메뉴마다 다음 정보를 담아라: type("한식" 또는 "간편식"), menu(메뉴명), intro(왜 요즘 화제인지 한 줄), ingredients(재료 4~8개 배열), steps(간단 레시피 3~5단계 배열), time(예상 조리시간, 예: "20분"), difficulty("쉬움"/"보통"/"손 많이 감" 중 하나).',
    '출력은 반드시 아래 형식의 JSON 배열 하나만 써라. 다른 말이나 마크다운 코드블록 없이 순수 JSON만 출력하라.',
    '[{"type":"한식","menu":"...","intro":"...","ingredients":["...","..."],"steps":["...","..."],"time":"...","difficulty":"..."},{"type":"간편식","menu":"...","intro":"...","ingredients":["...","..."],"steps":["...","..."],"time":"...","difficulty":"..."}]'
  );

  return lines.join('\n');
}

function parseRecommendJson_(text) {
  const fenced = text.match(/```json([\s\S]*?)```/) || text.match(/```([\s\S]*?)```/);
  const jsonText = (fenced ? fenced[1] : text).trim();
  const parsed = JSON.parse(jsonText);

  if (!Array.isArray(parsed) || parsed.length < 2) {
    throw new Error('추천 형식이 배열(2개)이 아닙니다.');
  }
  return parsed.slice(0, 2);
}
