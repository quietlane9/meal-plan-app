/**
 * doPost 라우터. body = {token, action, ...}. action으로만 분기한다.
 */
function doPost(e) {
  let body;
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return jsonOutput_({ error: '잘못된 요청 본문' });
  }

  const token = PropertiesService.getScriptProperties().getProperty('ACCESS_TOKEN');
  if (!token || body.token !== token) {
    return jsonOutput_({ error: '인증 실패' });
  }

  try {
    switch (body.action) {
      case 'recommend.today':
        return jsonOutput_(actionRecommendToday_());
      case 'recommend.generate':
        return jsonOutput_(actionRecommendGenerate_());
      case 'recommend.rate':
        return jsonOutput_(actionRecommendRate_(body));
      case 'recommend.history':
        return jsonOutput_(actionRecommendHistory_());
      default:
        return jsonOutput_({ error: '알 수 없는 action: ' + body.action });
    }
  } catch (err) {
    return jsonOutput_({ error: String(err) });
  }
}

function jsonOutput_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
