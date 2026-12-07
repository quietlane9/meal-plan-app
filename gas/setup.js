/**
 * Apps Script 편집기에서 한 번 실행: Recommendations 탭 생성 + Script Properties 점검.
 */
function setup() {
  ensureAllSheets();

  const props = PropertiesService.getScriptProperties();
  const required = ['GEMINI_API_KEY', 'ACCESS_TOKEN', 'SHEET_ID', 'GEMINI_MODEL'];
  const missing = required.filter(k => !props.getProperty(k));

  if (missing.length) {
    Logger.log('Script Properties에 다음 값을 설정하세요: ' + missing.join(', '));
    Logger.log('설정 위치: Apps Script 편집기 > 프로젝트 설정 > 스크립트 속성');
  } else {
    Logger.log('Script Properties 설정 완료. Recommendations 탭 생성 완료.');
  }
}

/** GEMINI_MODEL Script Property를 gemini.js의 기본 폴백 목록으로 덮어쓴다(이전에 넣어둔 값을 지우고 싶을 때 실행). */
function reset_gemini_model() {
  PropertiesService.getScriptProperties().setProperty('GEMINI_MODEL', JSON.stringify(DEFAULT_GEMINI_MODELS));
  Logger.log('GEMINI_MODEL을 ' + JSON.stringify(DEFAULT_GEMINI_MODELS) + '로 재설정했습니다.');
}

/** 실제로 Gemini를 호출해 오늘의 추천을 만들어 본다(요금 발생, 오늘 행이 있으면 교체됨). */
function test_recommend() {
  const result = actionRecommendGenerate_();
  Logger.log(JSON.stringify(result));
}

/**
 * 진단용: 검색 그라운딩(tools) 없이 아주 가벼운 호출을 해본다.
 * 추천 기능은 매번 모델을 바꿔도 전부 429로 막히는데, 이게 모델별 한도 문제라면
 * 적어도 하나는 성공해야 정상이다. 전부 똑같이 막힌다는 건 모델 쪽 한도가 아니라
 * 검색 그라운딩(tools: googleSearch) 자체가 별도의(훨씬 작은) 한도로 묶여 있을
 * 가능성을 가리킨다. 이 함수로 "그라운딩 없는 일반 호출"이 성공하는지 확인해서
 * 그 가설을 검증한다. 성공하면 문제가 그라운딩 한정이라는 뜻이고, 이마저도 429면
 * 모델/키 전체가 막힌 것이다.
 */
function test_gemini_plain() {
  const apiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  const models = resolveGeminiModels_();

  models.forEach(model => {
    const url = 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent?key=' + apiKey;
    const payload = {
      contents: [{ role: 'user', parts: [{ text: '숫자 1을 출력해라.' }] }],
      generationConfig: { maxOutputTokens: 16 }
    };
    const res = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
    Logger.log('그라운딩 없이 — 모델: ' + model + ', HTTP: ' + res.getResponseCode() + ', 본문: ' + res.getContentText());
  });
}
