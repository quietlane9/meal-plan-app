/**
 * 시트 열 구조 정의. 모든 읽기·쓰기는 이 파일만 참조한다.
 *
 * dateColumns: 날짜가 들어가는 열. 시트가 Date로 자동 변환해 버리는 걸 읽을 때 바로잡기 위해
 *   sheets.js의 readRows가 이 목록에 있는 열은 Date면 'yyyy-MM-dd' 문자열로 정규화한다.
 * textDateColumns: dateColumns 중에서도 애초에 'yyyy-MM-dd' 문자열로 쓰고 비교·매칭에 쓰는 열
 *   (Recommendations.date). 시트가 문자열을 날짜로 자동 변환하지 못하게 열 서식을 텍스트('@')로
 *   미리 지정해 둔다.
 *
 * 열을 새로 추가할 때는 항상 그 탭의 columns 배열 맨 끝에 붙인다. 중간에 끼워 넣으면 이미
 * 데이터가 있는 시트의 기존 열과 어긋난다(sheets.js의 migrateHeader_는 끝에 모자란 헤더만
 * 채워 넣지, 중간 삽입은 처리하지 않는다).
 *
 * 구글시트에 과거(식단·업로드·재고 기능 당시) 만들어진 Items·Purchases·Inventory·MealPlans·
 * Feedback·Settings 탭이 남아 있을 수 있다. 지금 이 앱은 그 탭들을 더 이상 읽거나 쓰지 않고,
 * 삭제도 하지 않는다(사람이 보던 과거 데이터이므로 그대로 둔다).
 */
const SCHEMA = {
  Recommendations: {
    // batch_id: 한 번의 recommend.generate 호출(=한 번의 '추천받기'/'다른 메뉴')을 식별하는
    // 생성 시각(ms, 숫자). 같은 날 여러 번 받아도 지우지 않고 계속 쌓아서, batch_id로
    // "오늘의 최신 추천"과 "지난 모든 추천"을 구분한다. 숫자라 시트가 날짜로 오인해
    // 자동 변환할 위험이 없어 date 열과 달리 별도 정규화가 필요 없다.
    columns: ['date', 'type', 'menu', 'intro', 'ingredients', 'steps', 'time', 'difficulty', 'sources', 'rating', 'batch_id'],
    dateColumns: ['date'],
    textDateColumns: ['date']
  }
};
