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

