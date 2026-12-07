/**
 * Gemini 호출(검색 그라운딩 전용). '오늘의 메뉴 추천'은 tools: [{googleSearch:{}}]를 켜서 호출한다.
 *
 * - responseSchema(강제 JSON 출력)와 검색 도구(tools)를 모델에 따라 함께 쓸 수 없을 수 있다.
 *   그래서 schema를 넘기면 먼저 schema+tools로 시도하고, 그 조합이 400으로 거부되면 같은 모델로
 *   schema 없이(프롬프트가 요구하는 JSON 형식 텍스트만) 한 번 더 시도한다. 호출하는 쪽
 *   (recommend.js)이 텍스트에서 JSON을 직접 파싱하므로, 어느 경로로 성공하든 결과는 같다.
 * - GEMINI_MODEL은 모델 하나(문자열) 또는 여러 개(쉼표 목록 "a,b" 또는 JSON 배열 '["a","b"]')로
 *   둘 수 있다. 앞에서부터 최대 MAX_FALLBACK_MODELS개까지 순서대로 시도한다.
 * - 429(한도 초과)는 같은 요청을 1초 쉬고 한 번만 재시도한다. 503(과부하)은 재시도 없이 바로
 *   다음 모델로 넘어간다. 무료 등급은 몰리는 시간대에 503이 흔한데, 이건 구글 쪽 처리 지연이라
 *   모델을 여러 개 등록해 두는 것 외에는 코드로 고칠 수 없다.
 * - 전체 호출(모델·재시도 통틀어)은 TOTAL_TIME_BUDGET_MS 안에 끝나야 하며, 넘으면 더 시도하지
 *   않고 바로 실패를 던진다(UrlFetchApp은 중간에 끊을 수 없어 이미 보낸 요청이 느리면 못 지킬 수 있음).
 * - 모델명·입력 문자수·소요시간(ms)·HTTP 코드·usageMetadata 출력 토큰 수를 매 시도마다 console.log로 남긴다.
 */
const MAX_FALLBACK_MODELS = 4;
const MAX_ATTEMPTS_PER_REQUEST = 2; // 429 재시도 포함 최대 2번(최초 + 1회)
const TOTAL_TIME_BUDGET_MS = 90000;

const DEFAULT_GEMINI_MODELS = ['gemini-3.8-flash', 'gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-3.1-flash-lite'];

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

/**
 * promptText로 Google 검색 그라운딩 호출을 한다. schema를 넘기면 구조화 출력을 먼저 시도하고,
 * 거부되면 schema 없이 재시도한다. 모델 폴백을 거쳐 성공한 raw API 응답(JSON)을 돌려준다.
 */
function callGeminiWithSearch_(promptText, schema, options) {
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
      return callModelWithSchemaFallback_(models[i], apiKey, promptText, schema, options, deadline);
    } catch (err) {
      errors.push(models[i] + ': ' + err.message);
    }
  }

  throw new Error('Gemini 호출 실패(전체 상한 ' + (TOTAL_TIME_BUDGET_MS / 1000) + '초):\n' + errors.join('\n'));
}

function callModelWithSchemaFallback_(model, apiKey, promptText, schema, options, deadline) {
  if (!schema) {
    return performSearchRequest_(model, apiKey, promptText, null, options, deadline);
  }

  try {
    return performSearchRequest_(model, apiKey, promptText, schema, options, deadline);
  } catch (err) {
    if (err.httpCode !== 400) throw err;
    console.log('Gemini 400 — 모델: ' + model + ', tools+responseSchema 조합 거부됨. schema 없이 재시도');
    return performSearchRequest_(model, apiKey, promptText, null, options, deadline);
  }
}

function performSearchRequest_(model, apiKey, promptText, schema, options, deadline) {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + apiKey;

  const generationConfig = {
    temperature: options.temperature,
    maxOutputTokens: options.maxOutputTokens
  };
  if (schema) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseSchema = schema;
  }

  const payload = {
    contents: [{ role: 'user', parts: [{ text: promptText }] }],
    tools: [{ googleSearch: {} }],
    generationConfig: generationConfig
  };
  const inputChars = promptText.length;

  const fetchOptions = {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };

  let lastError = '';
  for (let attempt = 0; attempt < MAX_ATTEMPTS_PER_REQUEST; attempt++) {
    if (Date.now() >= deadline) throwHttp_(0, '전체 시간 상한 초과');

    console.log(
      'Gemini 요청 — 모델: ' + model +
      ', 시도: ' + (attempt + 1) + '/' + MAX_ATTEMPTS_PER_REQUEST +
      ', 입력 문자수: ' + inputChars + ', schema: ' + (schema ? '사용' : '미사용')
    );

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
      console.log('Gemini 400 요청 본문 — generationConfig: ' + JSON.stringify(generationConfig) + ', tools: ' + JSON.stringify(payload.tools));
      throwHttp_(400, '호출 실패(400): ' + bodyText);
    }

    if (code === 429) {
      lastError = bodyText;
      const hasRetryLeft = attempt < MAX_ATTEMPTS_PER_REQUEST - 1;
      if (hasRetryLeft && Date.now() + 1000 < deadline) Utilities.sleep(1000);
      continue;
    }

    if (code === 503) throwHttp_(503, '호출 실패(503): ' + bodyText);

    throwHttp_(code, '호출 실패(' + code + '): ' + bodyText);
  }

  throwHttp_(429, '재시도 초과: ' + lastError);
}

/** 응답 후보에서 텍스트(여러 parts 합침)와 groundingMetadata의 출처 링크(최대 2개)를 뽑는다. */
function extractTextAndSources_(apiResponse) {
  const candidate = apiResponse.candidates && apiResponse.candidates[0];
  if (!candidate) throw new Error('Gemini 응답에 candidates가 없습니다.');

  const text = (candidate.content.parts || []).map(p => p.text || '').join('');
  const chunks = (candidate.groundingMetadata && candidate.groundingMetadata.groundingChunks) || [];
  const sources = chunks
    .map(c => c.web && c.web.uri)
    .filter(Boolean)
    .slice(0, 2);

  return { text: text, sources: sources };
}
