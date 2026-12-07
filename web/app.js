/**
 * 탭 전환(추천/설정) + '오늘의 메뉴 추천' 화면 동작.
 */
let todayRecommendations = [];
let historyLoaded = false;

function initTabs() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById('screen-' + btn.dataset.screen).classList.add('active');
    });
  });
}

function initSettingsScreen() {
  const tokenInput = document.getElementById('token-input');
  tokenInput.value = getToken();

  document.getElementById('btn-save-token').addEventListener('click', () => {
    setToken(tokenInput.value.trim());
    alert('토큰을 저장했습니다.');
  });
}

function escapeAttr(value) {
  return (value ?? '').toString().replace(/"/g, '&quot;');
}

function friendlySummary(message) {
  if (/503|high demand|과부하/i.test(message)) return '모델이 붐벼요. 잠시 후 다시 시도해 주세요.';
  if (/429|quota|rate limit/i.test(message)) return '요청이 많아 잠시 제한됐어요. 잠시 후 다시 시도해 주세요.';
  if (/인증 실패/.test(message)) return '토큰이 맞지 않아요. 설정 탭에서 확인해 주세요.';
  if (/시간.*(초과|넘게)/.test(message)) return '응답이 너무 오래 걸려요. 잠시 후 다시 시도해 주세요.';
  return '오류가 발생했어요.';
}

function errorHtml(err) {
  return `${escapeAttr(friendlySummary(err.message))} <details><summary>자세히</summary>${escapeAttr(err.message)}</details>`;
}

function initRecommendScreen() {
  document.getElementById('btn-main-action').addEventListener('click', generateRecommendations);

  const historyDetails = document.getElementById('history-details');
  historyDetails.addEventListener('toggle', () => {
    if (historyDetails.open && !historyLoaded) loadHistory();
  });

  loadToday();
}

/** Gemini를 호출하지 않는 가벼운 조회. 오늘 이미 생성된 추천이 있으면 그대로 보여준다. */
async function loadToday() {
  const statusEl = document.getElementById('recommend-status');
  statusEl.textContent = '불러오는 중...';

  try {
    const result = await callApi('recommend.today', {});
    todayRecommendations = result.recommendations || [];
    renderRecommendCards();
    statusEl.textContent = '';
  } catch (err) {
    statusEl.innerHTML = errorHtml(err);
  }
}

let cooldownTimer = null;

/**
 * 429(분당 요청 한도 초과)를 받으면 버튼을 60초간 비활성화한다. 무료 등급 분당 한도가
 * 모델당 2~15건으로 매우 낮아서, 바로 다시 누르면 아직 한도가 안 풀린 모델들에 또 429를
 * 받을 뿐더러 한도를 더 깎아 먹는다.
 * <details>는 한 번만 그리고, 매초 갱신은 그 바깥의 카운트다운 숫자(span)만 건드린다.
 * innerHTML을 통째로 매초 다시 쓰면 <details>도 새로 만들어져서 펼쳐도 1초 안에 다시
 * 닫혀 버리는 문제가 있었다.
 */
function startCooldown(seconds, rawMessage) {
  const btn = document.getElementById('btn-main-action');
  const statusEl = document.getElementById('recommend-status');

  clearInterval(cooldownTimer);
  btn.disabled = true;
  let remaining = seconds;

  statusEl.innerHTML = `<span id="cooldown-text"></span><details><summary>자세히</summary>${escapeAttr(rawMessage)}</details>`;
  const textEl = document.getElementById('cooldown-text');

  const tick = () => {
    if (remaining <= 0) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
      btn.disabled = false;
      textEl.textContent = '';
      return;
    }
    textEl.textContent = `요청이 많아 잠시 제한됐어요. ${remaining}초 후 다시 시도할 수 있어요.`;
    remaining--;
  };

  tick();
  cooldownTimer = setInterval(tick, 1000);
}

/** 실제 Gemini 호출. 처음 추천받기든 '다른 메뉴'든 이 함수를 쓰며, 오늘 행을 교체한다. */
async function generateRecommendations() {
  const statusEl = document.getElementById('recommend-status');
  const btn = document.getElementById('btn-main-action');

  btn.disabled = true;
  statusEl.textContent = '메뉴를 추천하는 중...';

  try {
    const result = await callApi('recommend.generate', {}, 90000);
    todayRecommendations = result.recommendations || [];
    renderRecommendCards();
    statusEl.textContent = '완료';
    btn.disabled = false;
  } catch (err) {
    if (/429|quota|rate limit/i.test(err.message)) {
      startCooldown(60, err.message);
    } else {
      statusEl.innerHTML = errorHtml(err);
      btn.disabled = false;
    }
  }
}

function renderRecommendCards() {
  const container = document.getElementById('recommend-cards');
  const btn = document.getElementById('btn-main-action');

  if (todayRecommendations.length === 0) {
    container.innerHTML = '';
    btn.textContent = '오늘의 메뉴 추천받기';
    return;
  }

  btn.textContent = '다른 메뉴 추천받기';

  container.innerHTML = todayRecommendations.map(r => {
    const sources = (r.sources || '').split(',').map(s => s.trim()).filter(Boolean);
    const sourcesHtml = sources.length
      ? `<div class="card-sources">${sources.map(s => `<a href="${escapeAttr(s)}" target="_blank" rel="noopener">출처 보기</a>`).join(' · ')}</div>`
      : '';

    return `
      <div class="recommend-card" data-date="${escapeAttr(r.date)}" data-type="${escapeAttr(r.type)}" data-batch="${escapeAttr(r.batch_id)}">
        <div class="card-type">${escapeAttr(r.type)}</div>
        <div class="card-menu">${escapeAttr(r.menu)}</div>
        <div class="card-intro">${escapeAttr(r.intro)}</div>
        <div class="card-meta">
          <span class="difficulty-badge" data-level="${escapeAttr(r.difficulty)}">${escapeAttr(r.difficulty)}</span>
          <span>${escapeAttr(r.time)}</span>
        </div>
        <div class="card-section">
          <strong>재료</strong>
          <p>${escapeAttr(r.ingredients)}</p>
        </div>
        <div class="card-section">
          <strong>레시피</strong>
          <p>${escapeAttr(r.steps)}</p>
        </div>
        ${sourcesHtml}
        <div class="card-rating">
          <button class="chip rating-btn ${r.rating === '좋아요' ? 'selected' : ''}" data-rating="좋아요">좋아요</button>
          <button class="chip rating-btn ${r.rating === '싫어요' ? 'selected' : ''}" data-rating="싫어요">싫어요</button>
        </div>
      </div>
    `;
  }).join('');

  container.querySelectorAll('.recommend-card').forEach(card => {
    card.querySelectorAll('.rating-btn').forEach(btn2 => {
      btn2.addEventListener('click', () => rateRecommendation(card.dataset.date, card.dataset.type, card.dataset.batch, btn2.dataset.rating));
    });
  });
}

async function rateRecommendation(date, type, batchId, rating) {
  try {
    await callApi('recommend.rate', { date: date, type: type, batch_id: batchId, rating: rating });
    const item = todayRecommendations.find(r => r.date === date && r.type === type && String(r.batch_id) === String(batchId));
    if (item) item.rating = rating;
    renderRecommendCards();
  } catch (err) {
    alert(friendlySummary(err.message));
  }
}

async function loadHistory() {
  const list = document.getElementById('history-list');
  list.innerHTML = '<p class="muted">불러오는 중...</p>';

  try {
    const result = await callApi('recommend.history', {});
    const rows = result.recommendations || [];
    historyLoaded = true;

    list.innerHTML = rows.length
      ? rows.map(r => {
        // 같은 날 여러 번 받은 걸 구분할 수 있게 batch_id(생성 시각)를 시:분으로 같이 보여준다.
        const batchTime = r.batch_id
          ? new Date(Number(r.batch_id)).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })
          : '';
        return `
          <div class="history-item">
            <span class="history-date">${escapeAttr(r.date)}${batchTime ? ' ' + escapeAttr(batchTime) : ''}</span>
            <span class="history-type">${escapeAttr(r.type)}</span>
            <span class="history-menu">${escapeAttr(r.menu)}</span>
            ${r.rating ? `<span class="history-rating">${escapeAttr(r.rating)}</span>` : ''}
          </div>
        `;
      }).join('')
      : '<p class="muted">지난 14일 추천 기록이 없습니다.</p>';
  } catch (err) {
    list.innerHTML = `<p class="muted">${errorHtml(err)}</p>`;
  }
}

initTabs();
initRecommendScreen();
initSettingsScreen();
