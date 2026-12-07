/**
 * Gemini 호출(구조화 JSON 출력). '오늘의 메뉴 추천'은 원래 Google 검색 그라운딩(tools:
 * googleSearch)을 켜서 실시간 화제 메뉴를 찾으려 했으나, 실측으로 확인한 결과 이 무료 등급
 * 계정에서는 그라운딩 자체가 거의 0에 가까운 한도로 막혀 있었다(그라운딩 없는 일반 호출은
 * Lite 모델에서 즉시 성공, 그라운딩을 켜면 모델을 바꿔도 전부 429 RESOURCE_EXHAUSTED).
 * 그래서 지금은 그라운딩 없이, 모델이 학습 당시 알고 있는 지식만으로 추천한다
 * (recommend.js의 프롬프트도 "검색으로 찾아라"가 아니라 "알고 있는 걸 바탕으로 추천하라"로
 * 되어 있다). 덕분에 tools와 responseSchema를 함께 못 쓰는 문제도 사라져서, 구조화 출력을
 * 그냥 바로 강제할 수 있다.
 *
 * - GEMINI_MODEL은 모델 하나(문자열) 또는 여러 개(쉼표 목록 "a,b" 또는 JSON 배열 '["a","b"]')로
 *   둘 수 있다. 앞에서부터 최대 MAX_FALLBACK_MODELS개까지 순서대로 시도한다.
 * - 429(분당/일일 한도 초과)와 503(과부하) 모두 같은 모델로 재시도하지 않고 바로 다음 모델로
 *   넘어간다. 무료 등급의 분당 요청 한도(RPM)가 모델에 따라 2~15건으로 매우 낮아서(AI Studio
 *   "Gemini API 비율 제한" 페이지에서 실측), 짧은 대기 후 같은 모델을 다시 두드리는 건 거의
 *   항상 다시 429를 받을 뿐더러 그 모델의 이미 빠듯한 한도를 더 깎아 먹는다.
 * - 기본 목록은 한도가 더 넉넉한 Lite 계열을 앞에 둔다(실측: *-flash-lite류가 *-flash류보다
 *   RPM·RPD 모두 넉넉함).
 * - 전체 호출(모델 폴백 전체)은 TOTAL_TIME_BUDGET_MS 안에 끝나야 하며, 넘으면 더 시도하지
 *   않고 바로 실패를 던진다.
 * - 모델명·입력 문자수·소요시간(ms)·HTTP 코드·usageMetadata 출력 토큰 수를 매 요청마다 console.log로 남긴다.
 */
const MAX_FALLBACK_MODELS = 4;
const TOTAL_TIME_BUDGET_MS = 90000;

const DEFAULT_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-3.6-flash'];

function resolveGeminiModels_() {
  const raw = PropertiesService.getScriptProperties().getProperty('GEMINI_MODEL');
  let models = DEFAULT_GEMINI_MODELS;

  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length) models = parsed;
    } catch (err) {
      const list = raw.split(',').map(s => s.trim()).filter(Boolean);
      if (list.length) models = list;
    }
  }

  return models.slice(0, MAX_FALLBACK_MODELS);
}

function throwHttp_(code, message) {
  const err = new Error(message);
  err.httpCode = code;
  throw err;
}

/** promptText로 구조화(JSON) 호출을 한다. 모델 폴백을 거쳐 성공한 raw API 응답(JSON)을 돌려준다. */
function callGeminiJson_(promptText, schema, options) {
  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!apiKey) throw new Error('Script Properties에 GEMINI_API_KEY가 없습니다.');

  const models = resolveGeminiModels_();
  const deadline = Date.now() + TOTAL_TIME_BUDGET_MS;
  const errors = [];

  for (let i = 0; i < models.length; i++) {
    if (Date.now() >= deadline) {
      errors.push(models[i] + ': 전체 시간 상한(' + (TOTAL_TIME_BUDGET_MS / 1000) + '초) 초과로 시도 안 함');
      console.log('Gemini 중단 — 모델: ' + models[i] + ', 사유: 전체 시간 상한 초과');
      break;
    }
    try {
      return performRequest_(models[i], apiKey, promptText, schema, options, deadline);
    } catch (err) {
      errors.push(models[i] + ': ' + err.message);
    }
  }

  throw new Error('Gemini 호출 실패(전체 상한 ' + (TOTAL_TIME_BUDGET_MS / 1000) + '초):\n' + errors.join('\n'));
}

function performRequest_(model, apiKey, promptText, schema, options, deadline) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + apiKey;

  const generationConfig = {
    temperature: options.temperature,
    maxOutputTokens: options.maxOutputTokens,
    responseMimeType: 'application/json',
    responseSchema: schema
  };

  const payload = {
    contents: [{ role: 'user', parts: [{ text: promptText }] }],
    generationConfig: generationConfig
  };
  const inputChars = promptText.length;

  const fetchOptions = {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  if (Date.now() >= deadline) throwHttp_(0, '전체 시간 상한 초과');

  console.log('Gemini 요청 — 모델: ' + model + ', 입력 문자수: ' + inputChars);

  const start = Date.now();
  const res = UrlFetchApp.fetch(url, fetchOptions);
  const code = res.getResponseCode();
  const elapsed = Date.now() - start;
  const bodyText = res.getContentText();

  let usage = null;
  if (code === 200) {
    try { usage = JSON.parse(bodyText).usageMetadata || null; } catch (err) { usage = null; }
  }

  console.log(
    'Gemini 응답 — 모델: ' + model + ', 소요: ' + elapsed + 'ms, HTTP: ' + code +
    (usage ? ', 출력토큰: ' + usage.candidatesTokenCount + ', 전체토큰: ' + usage.totalTokenCount : '')
  );

  if (code === 200) return JSON.parse(bodyText);

  if (code === 400) {
    console.log('Gemini 400 요청 본문 — generationConfig: ' + JSON.stringify(generationConfig));
    throwHttp_(400, '호출 실패(400): ' + bodyText);
  }

  if (code === 429) throwHttp_(429, '호출 실패(429): ' + bodyText);
  if (code === 503) throwHttp_(503, '호출 실패(503): ' + bodyText);

  throwHttp_(code, '호출 실패(' + code + '): ' + bodyText);
}

/** 응답 후보의 여러 parts를 합쳐 텍스트(= responseSchema를 지정했으므로 JSON 문자열)로 돌려준다. */
function extractText_(apiResponse) {
  const candidate = apiResponse.candidates && apiResponse.candidates[0];
  if (!candidate) throw new Error('Gemini 응답에 candidates가 없습니다.');
  return (candidate.content.parts || []).map(p => p.text || '').join('');
}
