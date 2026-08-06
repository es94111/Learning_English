const state = {
  admin: null,
  content: [],
  users: [],
  settings: null,
  tts: null,
  ttsClearKeys: new Set(),
  currentSection: 'dashboard',
  selectedContentIds: new Set(),
  selectedUserIds: new Set(),
  contentPage: 1,
  contentPageSize: 50,
  contentTotal: 0,
  contentTotalPages: 1,
  additionalExamples: [],
};

const sectionMeta = {
  dashboard: ['CONTROL ROOM', '營運概覽'],
  content: ['LEARNING LIBRARY', '學習內容'],
  users: ['PEOPLE & ACCESS', '使用者管理'],
  access: ['ACCOUNT CONTROLS', '存取設定'],
  tts: ['TTS STUDIO', '語音設定'],
};

// Keep in sync with ADMIN_SECTION_PATHS in server/src/site-routes.js so a
// hard refresh on any of these paths still serves the admin shell.
const sectionPaths = {
  dashboard: '/admin/overview',
  content: '/admin/learning_library',
  users: '/admin/people',
  access: '/admin/access_control',
  tts: '/admin/tts',
};
const pathToSection = Object.fromEntries(
  Object.entries(sectionPaths).map(([section, path]) => [path, section]),
);

function sectionFromLocation() {
  return pathToSection[window.location.pathname] || 'dashboard';
}

// 各分區可透過查詢字串共享的檢視狀態；貼上含查詢字串的連結即可還原同樣畫面。
function sectionSearchParams(section) {
  const params = new URLSearchParams();
  if (section === 'content') {
    params.set('q', element('content-search').value.trim());
    params.set('type', element('content-type-filter').value);
    params.set('status', element('content-status-filter').value);
    params.set('audio', element('content-audio-filter').value);
    params.set('page', String(state.contentPage));
  } else if (section === 'users') {
    params.set('q', element('user-search').value.trim());
    params.set('status', element('user-status-filter').value);
  }
  return params;
}

function sectionUrl(section) {
  const search = sectionSearchParams(section).toString();
  return sectionPaths[section] + (search ? `?${search}` : '');
}

// 從當前網址的查詢字串還原分區檢視狀態到 UI 與 state。
function applySectionParamsFromUrl(section) {
  const params = new URLSearchParams(window.location.search);
  if (section === 'content') {
    element('content-search').value = params.get('q') ?? '';
    element('content-type-filter').value = params.get('type') ?? '';
    element('content-status-filter').value = params.get('status') ?? '';
    element('content-audio-filter').value = params.get('audio') ?? '';
    const page = Number.parseInt(params.get('page') ?? '', 10);
    state.contentPage = Number.isInteger(page) && page > 0 ? page : 1;
  } else if (section === 'users') {
    element('user-search').value = params.get('q') ?? '';
    element('user-status-filter').value = params.get('status') ?? '';
  }
}

// 把目前分區的檢視狀態同步回網址（replace，不新增瀏覽歷史）。
function syncSectionUrl() {
  const section = state.currentSection;
  const url = sectionUrl(section);
  const current = window.location.pathname + window.location.search;
  if (current !== url) {
    window.history.replaceState({ section }, '', url);
  }
}

function element(id) {
  return document.getElementById(id);
}

function formatDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('zh-TW', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

function formatBytes(value) {
  const bytes = Number(value || 0);
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    ...options,
  });
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && !path.endsWith('/auth/login')) {
      showLogin();
    }
    const error = new Error(data.message || '操作失敗，請稍後再試');
    error.status = response.status;
    error.data = data;
    const retryAfter = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
    error.retryAfter = Number.isInteger(retryAfter) && retryAfter > 0 ? retryAfter : null;
    throw error;
  }
  return data;
}

function setMessage(message, isError = false) {
  const target = element('global-message');
  target.textContent = message;
  target.classList.toggle('error', isError);
  if (message) {
    window.setTimeout(() => {
      if (target.textContent === message) target.textContent = '';
    }, 4500);
  }
}

function showLogin() {
  state.admin = null;
  element('admin-view').hidden = true;
  element('login-view').hidden = false;
}

function showAdmin(admin) {
  state.admin = admin;
  element('admin-email').textContent = admin.email;
  element('login-view').hidden = true;
  element('admin-view').hidden = false;
  const section = sectionFromLocation();
  showSection(section, { updateHistory: false });
  // 保留登入前連結帶的查詢字串，讓初次進入就能還原檢視狀態。
  window.history.replaceState({ section }, '', sectionUrl(section));
  void loadDashboard();
  void loadSettings();
}

function showSection(section, { updateHistory = true } = {}) {
  if (!sectionPaths[section]) section = 'dashboard';
  const previous = state.currentSection;
  state.currentSection = section;
  document.querySelectorAll('.admin-section').forEach((node) => {
    node.hidden = node.id !== `section-${section}`;
  });
  document.querySelectorAll('.nav-item').forEach((button) => {
    button.classList.toggle('active', button.dataset.section === section);
  });
  element('section-kicker').textContent = sectionMeta[section][0];
  element('section-title').textContent = sectionMeta[section][1];
  // 切換分區前，先把舊分區的檢視狀態寫回網址，確保上一頁/重新整理能還原。
  if (updateHistory && previous !== section && sectionPaths[previous]) {
    window.history.replaceState(
      { section: previous },
      '',
      sectionUrl(previous),
    );
  }
  // 從查詢字串還原目標分區的檢視狀態，再以該狀態載入資料。
  applySectionParamsFromUrl(section);
  if (updateHistory) {
    const target = sectionUrl(section);
    if (window.location.pathname + window.location.search !== target) {
      window.history.pushState({ section }, '', target);
    }
  }
  if (section === 'content') void loadContent();
  if (section === 'users') void loadUsers();
  if (section === 'access') void loadSettings();
  if (section === 'tts') void loadTtsSettings();
}

async function loadDashboard() {
  try {
    const data = await api('/v1/admin/dashboard');
    element('metric-users').textContent = data.users.total;
    element('metric-users-note').textContent =
      `${data.users.active} 位使用中 · 近 30 天新增 ${data.users.new_30_days}`;
    element('metric-content').textContent = data.content.published;
    element('metric-content-note').textContent =
      `全部 ${data.content.total} 筆 · ${data.content.draft} 份草稿`;
    element('metric-backups').textContent = data.backups.total;
    element('metric-backups-note').textContent =
      `合計 ${formatBytes(data.backups.bytes)}`;
  } catch (error) {
    setMessage(error.message, true);
  }
}

function renderAccessSnapshot() {
  if (!state.settings) return;
  const register = element('snapshot-register');
  const login = element('snapshot-login');
  register.textContent = state.settings.registrationEnabled ? '開放' : '暫停';
  login.textContent = state.settings.loginEnabled ? '開放' : '暫停';
  register.className = state.settings.registrationEnabled ? 'enabled' : 'disabled';
  login.className = state.settings.loginEnabled ? 'enabled' : 'disabled';
}

async function loadSettings() {
  try {
    state.settings = await api('/v1/admin/settings');
    element('registration-toggle').checked = state.settings.registrationEnabled;
    element('login-toggle').checked = state.settings.loginEnabled;
    element('access-updated').textContent =
      `上次更新：${formatDate(state.settings.updatedAt)}`;
    renderAccessSnapshot();
  } catch (error) {
    setMessage(error.message, true);
  }
}

async function saveSettings() {
  const button = element('save-access-button');
  button.disabled = true;
  try {
    state.settings = await api('/v1/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        registrationEnabled: element('registration-toggle').checked,
        loginEnabled: element('login-toggle').checked,
      }),
    });
    element('access-updated').textContent =
      `上次更新：${formatDate(state.settings.updatedAt)}`;
    renderAccessSnapshot();
    setMessage('存取設定已儲存');
  } catch (error) {
    setMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
}

const ttsFieldIds = {
  openai: {
    apiKey: 'tts-openai-api-key',
    model: 'tts-openai-model',
    voice: 'tts-openai-voice',
  },
  'openai-compatible': {
    baseUrl: 'tts-openai-compatible-base-url',
    apiKey: 'tts-openai-compatible-api-key',
    model: 'tts-openai-compatible-model',
    voice: 'tts-openai-compatible-voice',
  },
  elevenlabs: {
    apiKey: 'tts-elevenlabs-api-key',
    apiKeys: 'tts-elevenlabs-api-keys',
    model: 'tts-elevenlabs-model',
    voice: 'tts-elevenlabs-voice',
  },
  kokoro: {
    baseUrl: 'tts-kokoro-base-url',
    apiKey: 'tts-kokoro-api-key',
    model: 'tts-kokoro-model',
    voice: 'tts-kokoro-voice',
    responseFormat: 'tts-kokoro-response-format',
    downloadFormat: 'tts-kokoro-download-format',
    speed: 'tts-kokoro-speed',
    wordSpeed: 'tts-kokoro-word-speed',
    exampleSpeed: 'tts-kokoro-example-speed',
    stream: 'tts-kokoro-stream',
    returnDownloadLink: 'tts-kokoro-return-download-link',
    langCode: 'tts-kokoro-lang-code',
    volumeMultiplier: 'tts-kokoro-volume-multiplier',
    normalizationOptions: {
      normalize: 'tts-kokoro-normalize',
      unitNormalization: 'tts-kokoro-unit-normalization',
      urlNormalization: 'tts-kokoro-url-normalization',
      emailNormalization: 'tts-kokoro-email-normalization',
      optionalPluralizationNormalization:
        'tts-kokoro-optional-pluralization-normalization',
      phoneNormalization: 'tts-kokoro-phone-normalization',
      replaceRemainingSymbols: 'tts-kokoro-replace-remaining-symbols',
    },
  },
  google: {
    apiKey: 'tts-google-api-key',
    model: 'tts-google-model',
    voice: 'tts-google-voice',
    languageCode: 'tts-google-language-code',
  },
  gemini: {
    apiKey: 'tts-gemini-api-key',
    model: 'tts-gemini-model',
    voice: 'tts-gemini-voice',
  },
};

// 各 provider 卡片上的文字欄位（不含 API Key，由 renderTtsSettings 另外處理）。
const ttsProviderTextFields = (provider, ids) => {
  const fields = [];
  if (provider === 'kokoro' || provider === 'openai-compatible') {
    fields.push(['baseUrl', ids.baseUrl]);
  }
  fields.push(['model', ids.model], ['voice', ids.voice]);
  if (provider === 'google') {
    fields.push(['languageCode', ids.languageCode]);
  }
  return fields;
};

// Kokoro-FastAPI Web/API 的非文字欄位。normalizationOptions 內的 checkbox
// 會在儲存時合併成一個完整物件，再由 server 轉成 API 要求的 snake_case。
const ttsProviderControlFields = (provider, ids) => {
  if (provider !== 'kokoro') return [];
  return [
    ['responseFormat', ids.responseFormat, 'select'],
    ['downloadFormat', ids.downloadFormat, 'select'],
    ['speed', ids.speed, 'number'],
    ['wordSpeed', ids.wordSpeed, 'number'],
    ['exampleSpeed', ids.exampleSpeed, 'number'],
    ['stream', ids.stream, 'checkbox'],
    ['returnDownloadLink', ids.returnDownloadLink, 'checkbox'],
    ['langCode', ids.langCode, 'text'],
    ['volumeMultiplier', ids.volumeMultiplier, 'number'],
    ...Object.entries(ids.normalizationOptions).map(([option, id]) => [
      'normalizationOptions',
      id,
      'checkbox',
      option,
    ]),
  ];
};

const TTS_SETTING_PROVIDERS = [
  'openai',
  'openai-compatible',
  'elevenlabs',
  'kokoro',
  'google',
  'gemini',
];

function renderTtsProviderCard() {
  const provider = element('tts-provider-select').value;
  for (const name of [...TTS_SETTING_PROVIDERS, 'fake']) {
    element(`tts-card-${name}`).hidden = name !== provider;
  }
}

// 文字欄位初始保持空白，讓已儲存值只出現在 placeholder，避免把設定值
// 回傳到可編輯欄位造成誤覆寫。記錄使用者是否真的編輯過，讓「未修改」和
// 「主動清空以回退環境變數」可以區分開來。
function bindTtsTextFieldTracking() {
  for (const provider of TTS_SETTING_PROVIDERS) {
    const ids = ttsFieldIds[provider];
    for (const [, id] of ttsProviderTextFields(provider, ids)) {
      element(id).addEventListener('input', (event) => {
        event.currentTarget.dataset.ttsDirty = 'true';
      });
    }
  }
}

function bindTtsControlFieldTracking() {
  for (const provider of TTS_SETTING_PROVIDERS) {
    const ids = ttsFieldIds[provider];
    for (const [, id] of ttsProviderControlFields(provider, ids)) {
      const input = element(id);
      input.addEventListener('change', (event) => {
        event.currentTarget.dataset.ttsDirty = 'true';
      });
      if (input.type !== 'checkbox' && input.type !== 'select-one') {
        input.addEventListener('input', (event) => {
          event.currentTarget.dataset.ttsDirty = 'true';
        });
      }
    }
  }
}

async function loadTtsSettings() {
  try {
    state.tts = await api('/v1/admin/tts-settings');
    state.ttsClearKeys = new Set();
    renderTtsSettings();
  } catch (error) {
    setMessage(error.message, true);
  }
}

function renderTtsSettings() {
  const data = state.tts;
  if (!data) return;
  element('tts-provider-select').value = data.provider;
  element('tts-provider-note').textContent = data.providerInDb
    ? `已儲存設定指定使用 ${data.provider}；未儲存的欄位沿用環境變數。`
    : `目前依環境變數 TTS_PROVIDER 使用 ${data.provider}；儲存後將改以網頁設定為準。`;
  element('tts-updated').textContent =
    `上次更新：${formatDate(data.updatedAt)}`;
  for (const provider of TTS_SETTING_PROVIDERS) {
    const section = data[provider];
    const ids = ttsFieldIds[provider];
    for (const [field, id] of ttsProviderTextFields(provider, ids)) {
      const input = element(id);
      input.value = '';
      input.dataset.ttsDirty = 'false';
      // 留空儲存 = 清除 DB 值、改回環境變數；placeholder 顯示目前生效值。
      input.placeholder = section[`${field}InDb`]
        ? `已儲存（${section[field]}），留空＝改回環境變數`
        : `環境變數：${section[field]}`;
    }
    for (const [field, id, type, option] of ttsProviderControlFields(provider, ids)) {
      const input = element(id);
      input.dataset.ttsDirty = 'false';
      if (field === 'normalizationOptions') {
        input.checked = Boolean(section.normalizationOptions?.[option]);
      } else if (type === 'checkbox') {
        input.checked = Boolean(section[field]);
      } else {
        input.value = section[field] ?? '';
      }
    }
    const apiKeyInput = element(ids.apiKey);
    apiKeyInput.value = '';
    apiKeyInput.placeholder = section.apiKeyStored
      ? `已儲存（${section.apiKeyHint}），輸入新金鑰可取代`
      : '未儲存，留空＝沿用環境變數金鑰';
    // ElevenLabs 多組金鑰欄位：只顯示生效的 key 總數提示，不送回完整金鑰。
    if (provider === 'elevenlabs') {
      const multiInput = element(ids.apiKeys);
      multiInput.value = '';
      multiInput.placeholder =
        section.apiKeyCount > 0
          ? `目前生效 ${section.apiKeyCount} 把金鑰，輸入逗號分隔多把可取代`
          : '未設定多組金鑰，留空＝沿用環境變數';
    }
  }
  renderTtsProviderCard();
}

async function saveTtsSettings() {
  const button = element('save-tts-button');
  button.disabled = true;
  try {
    const payload = { provider: element('tts-provider-select').value };
    for (const provider of TTS_SETTING_PROVIDERS) {
      const ids = ttsFieldIds[provider];
      const section = {};
      // API Key：有輸入就取代；標記「清除」則傳空字串（改回環境變數）；
      // 否則不帶欄位（保持原值）。
      const apiKeyValue = element(ids.apiKey).value.trim();
      if (apiKeyValue) {
        section.apiKey = apiKeyValue;
      } else if (state.ttsClearKeys.has(provider)) {
        section.apiKey = '';
      }
      if (provider === 'kokoro' || provider === 'openai-compatible') {
        section.baseUrl = element(ids.baseUrl).value.trim();
      }
      // ElevenLabs 多組金鑰：有輸入（逗號分隔）就取代，否則不帶欄位。
      if (provider === 'elevenlabs' && ids.apiKeys) {
        const apiKeysValue = element(ids.apiKeys).value.trim();
        if (apiKeysValue) section.apiKeys = apiKeysValue;
      }
      // 未修改的空白欄位不送出，避免把目前已儲存的 voice/model 清掉；
      // 使用者若真的清空欄位，input 事件會標記 dirty，才會送出空字串回退環境變數。
      for (const [field, id] of ttsProviderTextFields(provider, ids)) {
        const input = element(id);
        if (input.dataset.ttsDirty === 'true') {
          section[field] = input.value.trim();
        }
      }
      const kokoroNormalizationOptions =
        provider === 'kokoro'
          ? { ...(state.tts?.kokoro?.normalizationOptions || {}) }
          : null;
      let normalizationDirty = false;
      for (const [field, id, type, option] of ttsProviderControlFields(provider, ids)) {
        const input = element(id);
        if (input.dataset.ttsDirty !== 'true') continue;
        if (field === 'normalizationOptions') {
          kokoroNormalizationOptions[option] = input.checked;
          normalizationDirty = true;
        } else if (type === 'checkbox') {
          section[field] = input.checked;
        } else if (type === 'number') {
          section[field] = input.value.trim() === '' ? '' : Number(input.value);
        } else {
          section[field] = input.value.trim();
        }
      }
      if (normalizationDirty) {
        section.normalizationOptions = kokoroNormalizationOptions;
      }
      payload[provider] = section;
    }
    state.tts = await api('/v1/admin/tts-settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    state.ttsClearKeys = new Set();
    renderTtsSettings();
    setMessage('語音設定已儲存並立即生效');
  } catch (error) {
    setMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
}

function bindTtsApiKeyClear(provider) {
  const input = element(ttsFieldIds[provider].apiKey);
  element(`${ttsFieldIds[provider].apiKey}-clear`).addEventListener('click', () => {
    input.value = '';
    state.ttsClearKeys.add(provider);
    input.placeholder = '未儲存，留空＝沿用環境變數金鑰';
  });
  input.addEventListener('input', () => {
    if (input.value.trim()) state.ttsClearKeys.delete(provider);
  });
}

async function loadContent() {
  void checkActiveBatchTtsJob();
  const params = new URLSearchParams({
    q: element('content-search').value.trim(),
    type: element('content-type-filter').value,
    status: element('content-status-filter').value,
    audio: element('content-audio-filter').value,
    page: String(state.contentPage),
    pageSize: String(state.contentPageSize),
  });
  try {
    const data = await api(`/v1/admin/content?${params}`);
    state.content = data.items;
    state.contentPage = data.page;
    state.contentPageSize = data.pageSize;
    state.contentTotal = data.total;
    state.contentTotalPages = data.totalPages;
    renderContentList();
    renderContentPager();
    syncSectionUrl();
  } catch (error) {
    setMessage(error.message, true);
  }
}

function renderContentPager() {
  const pager = element('content-pager');
  const { contentPage, contentTotalPages, contentTotal } = state;
  if (contentTotalPages <= 1) {
    pager.hidden = true;
    pager.innerHTML = '';
    return;
  }
  pager.hidden = false;

  const pages = [];
  const add = (n) => pages.push({ n, current: n === contentPage });
  const addGap = () => pages.push({ gap: true });

  const window = 2;
  for (let n = 1; n <= contentTotalPages; n++) {
    if (
      n === 1 ||
      n === contentTotalPages ||
      (n >= contentPage - window && n <= contentPage + window)
    ) {
      add(n);
    } else if (pages[pages.length - 1]?.gap !== true) {
      addGap();
    }
  }

  const button = (label, page, disabled, ariaLabel) =>
    `<button class="pager-button${disabled ? ' disabled' : ''}" type="button"
      ${disabled ? 'disabled' : `data-content-page="${page}"`} aria-label="${ariaLabel}">${label}</button>`;

  pager.innerHTML = `
    <span class="pager-info">第 ${contentPage} / ${contentTotalPages} 頁 · 共 ${contentTotal} 筆</span>
    <div class="pager-controls">
      ${button('‹ 上一頁', contentPage - 1, contentPage <= 1, '上一頁')}
      ${pages
        .map((p) =>
          p.gap
            ? '<span class="pager-gap">…</span>'
            : `<button class="pager-button${p.current ? ' active' : ''}" type="button"
                data-content-page="${p.n}"${p.current ? ' disabled aria-current="page"' : ''}>${p.n}</button>`,
        )
        .join('')}
      ${button('下一頁 ›', contentPage + 1, contentPage >= contentTotalPages, '下一頁')}
    </div>`;

  pager.querySelectorAll('[data-content-page]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.contentPage = Number(btn.dataset.contentPage);
      loadContent();
      element('content-list').scrollIntoView({ block: 'start' });
    });
  });
}

function typeLabel(type) {
  return { word: '單字', grammar: '文法', sentence: '句子' }[type] || type;
}

function statusLabel(status) {
  return { draft: '草稿', published: '已發布', archived: '已封存' }[status] || status;
}

const TTS_PROVIDER_LABELS = {
  openai: 'OpenAI',
  'openai-compatible': '相容 OpenAI API',
  elevenlabs: 'ElevenLabs',
  kokoro: 'Kokoro',
  google: 'Google Cloud TTS',
  gemini: 'Gemini TTS',
  fake: 'Fake',
};

function ttsProviderLabel(provider) {
  return TTS_PROVIDER_LABELS[provider] || provider || '—';
}

// 內容清單一列要同時看出「單字」「例句」是否已產生語音與來源（provider），
// 供批次瀏覽時快速標註；沒有例句的內容則不顯示例句這個標籤。
function contentTtsBadge(label, source) {
  if (source) {
    return `<span class="tts-status tts-ready">${escapeHtml(label)}：${escapeHtml(ttsProviderLabel(source.provider))}</span>`;
  }
  return `<span class="tts-status tts-missing">${escapeHtml(label)}：尚未產生</span>`;
}

function contentTtsBadgesHtml(item) {
  const badges = [contentTtsBadge('單字', item.englishAudio)];
  if ((item.exampleSentence || '').trim()) {
    badges.push(contentTtsBadge('例句', item.exampleAudio));
  }
  return `<div class="record-tts-row">${badges.join('')}</div>`;
}

function updateContentBatchBar() {
  const count = state.selectedContentIds.size;
  element('content-batch-bar').hidden = count === 0;
  element('content-selected-count').textContent = `已選取 ${count} 筆`;
  const selectAll = element('content-select-all');
  const pageIds = state.content.map((item) => item.id);
  const pageSelected = pageIds.filter((id) =>
    state.selectedContentIds.has(id),
  ).length;
  selectAll.checked =
    pageIds.length > 0 && pageSelected === pageIds.length;
  selectAll.indeterminate =
    pageSelected > 0 && pageSelected < pageIds.length;
}

function renderContentList() {
  const target = element('content-list');
  const currentId = element('content-id').value;
  if (!state.content.length) {
    target.innerHTML = '<div class="empty-state">目前沒有符合條件的內容</div>';
    updateContentBatchBar();
    return;
  }
  target.innerHTML = state.content
    .map(
      (item) => `
        <div class="record-item">
          <input class="record-checkbox" type="checkbox" aria-label="選取 ${escapeHtml(item.title)}"
            data-select-content="${escapeHtml(item.id)}" ${state.selectedContentIds.has(item.id) ? 'checked' : ''}>
          <button class="record-link ${currentId === item.id ? 'active' : ''}"
            type="button" data-content-id="${escapeHtml(item.id)}">
            <strong>${escapeHtml(item.title)}</strong>
            <span class="record-badge badge-${escapeHtml(item.status)}">${statusLabel(item.status)}</span>
            <small>${typeLabel(item.contentType)} · ${escapeHtml(item.difficulty)}</small>
            ${contentTtsBadgesHtml(item)}
          </button>
        </div>`,
    )
    .join('');
  target.querySelectorAll('[data-content-id]').forEach((button) => {
    button.addEventListener('click', () => {
      const item = state.content.find((candidate) => candidate.id === button.dataset.contentId);
      if (item) fillContentForm(item);
    });
  });
  target.querySelectorAll('[data-select-content]').forEach((checkbox) => {
    checkbox.addEventListener('change', () => {
      const id = checkbox.dataset.selectContent;
      if (checkbox.checked) state.selectedContentIds.add(id);
      else state.selectedContentIds.delete(id);
      updateContentBatchBar();
    });
  });
  updateContentBatchBar();
}

async function applyContentBatchStatus() {
  const ids = [...state.selectedContentIds];
  if (!ids.length) return;
  const status = element('content-batch-status').value;
  if (
    !window.confirm(
      `確定要將已選取的 ${ids.length} 筆內容設為「${statusLabel(status)}」嗎？`,
    )
  ) {
    return;
  }
  const button = element('content-batch-apply');
  button.disabled = true;
  try {
    const data = await api('/v1/admin/content/status', {
      method: 'PATCH',
      body: JSON.stringify({ ids, status }),
    });
    await loadContent();
    await loadDashboard();
    setMessage(`已更新 ${data.updated} 筆內容狀態`);
  } catch (error) {
    setMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
}

const BATCH_TTS_FIELDS = [
  { key: 'english', label: '單字/英文內容' },
  { key: 'exampleSentence', label: '例句' },
];
const BATCH_TTS_RESOLVE_CHUNK_SIZE = 500;
// 批次語音改為 server 背景執行（見 server/src/tts-batch-job.js），前端只需輪詢
// 目前 job 的進度，不再自己跑併發 worker。
const BATCH_TTS_POLL_INTERVAL_MS = 2000;
const BATCH_TTS_ACTIVE_STATUSES = new Set(['queued', 'scanning', 'running']);
const BATCH_TTS_STATUS_LABELS = {
  queued: '已排入佇列，準備開始',
  scanning: '掃描中',
  running: '處理中',
  completed: '已完成',
  cancelled: '已取消',
  failed: '失敗',
};
let batchTtsScanning = false;
// 目前正在追蹤（輪詢）的 server 端批次 job id；null 代表沒有在執行中的批次。
let batchTtsJobId = null;
let batchTtsPollTimer = null;

// 需與 server/src/audio-key.js 的 normalizeSpeechText 保持一致，否則掃描結果對不上文字。
function normalizeSpeechText(text) {
  return text.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

function chunkList(list, size) {
  const chunks = [];
  for (let i = 0; i < list.length; i += size) chunks.push(list.slice(i, i + size));
  return chunks;
}

function setBatchTtsControlsDisabled(disabled) {
  element('content-batch-tts').disabled = disabled;
  element('content-batch-apply').disabled = disabled;
  element('content-tts-all-button').disabled = disabled;
  element('content-tts-clear-all-button').disabled = disabled;
  element('content-publish-all-button').disabled = disabled;
}

// 在讀取內容/掃描階段顯示過渡動畫，讓使用者知道點擊後正在處理中；
// 此階段尚未真正開始產生語音，取消按鈕先隱藏，避免點擊卻沒有作用。
function showBatchTtsProgress(text) {
  const progressBar = element('content-batch-tts-bar');
  element('content-batch-tts-cancel').hidden = true;
  element('content-batch-tts-progress').textContent = text;
  progressBar.hidden = false;
}

function hideBatchTtsProgress() {
  element('content-batch-tts-bar').hidden = true;
}

// 一次把待處理文字送到後端批次查詢是否已有語音，取代逐筆呼叫 /v1/audio/resolve，
// 避免掃描階段就送出大量請求觸發限流。回傳「尚未產生語音」的正規化文字集合。
async function fetchMissingTtsTexts(texts) {
  const unique = [
    ...new Set(texts.map((text) => normalizeSpeechText(text)).filter(Boolean)),
  ];
  const missing = new Set();
  for (const batch of chunkList(unique, BATCH_TTS_RESOLVE_CHUNK_SIZE)) {
    const data = await api('/v1/audio/resolve-batch', {
      method: 'POST',
      body: JSON.stringify({ texts: batch }),
    });
    for (const text of data.missing) missing.add(normalizeSpeechText(text));
  }
  return missing;
}

function stopBatchTtsPolling() {
  if (batchTtsPollTimer != null) {
    window.clearTimeout(batchTtsPollTimer);
    batchTtsPollTimer = null;
  }
}

function renderBatchTtsJobProgress(job) {
  const label = BATCH_TTS_STATUS_LABELS[job.status] || job.status;
  const progressBar = element('content-batch-tts-bar');
  const cancelButton = element('content-batch-tts-cancel');
  progressBar.hidden = false;
  cancelButton.hidden = !BATCH_TTS_ACTIVE_STATUSES.has(job.status);
  const limitSuffix = job.limit ? `（上限 ${job.limit} 筆）` : '';
  element('content-batch-tts-progress').textContent =
    job.status === 'queued' || job.status === 'scanning'
      ? label + limitSuffix
      : `${label}… ${job.doneCount}/${job.totalCount}` + limitSuffix +
        `（新產生 ${job.generatedCount}、已存在 ${job.alreadyReadyCount}、失敗 ${job.failedCount}）`;
}

// 批次產生語音在 server 背景執行（見 server/src/tts-batch-job.js），這裡只需每隔
// 一段時間輪詢目前 job 的進度；分頁關閉或重新整理都不影響 server 端繼續處理，
// 重新進入時 checkActiveBatchTtsJob() 會偵測到還在跑的 job 並接手輪詢。
async function pollBatchTtsJob() {
  let job;
  try {
    const data = await api('/v1/admin/audio/batch-jobs/current');
    job = data.job;
  } catch {
    batchTtsPollTimer = window.setTimeout(pollBatchTtsJob, BATCH_TTS_POLL_INTERVAL_MS);
    return;
  }
  if (!job || job.id !== batchTtsJobId) {
    batchTtsJobId = null;
    setBatchTtsControlsDisabled(false);
    hideBatchTtsProgress();
    return;
  }
  renderBatchTtsJobProgress(job);
  if (!BATCH_TTS_ACTIVE_STATUSES.has(job.status)) {
    batchTtsJobId = null;
    setBatchTtsControlsDisabled(false);
    refreshAllTtsStatus();
    const cancelledSuffix = job.status === 'cancelled' ? '（使用者已取消，僅處理部分項目）' : '';
    const failedSuffix =
      job.status === 'failed' && job.errorMessage ? `（${job.errorMessage}）` : '';
    setMessage(
      `批次語音處理${BATCH_TTS_STATUS_LABELS[job.status] || job.status}：` +
        `新產生 ${job.generatedCount}、已存在 ${job.alreadyReadyCount}、失敗 ${job.failedCount}` +
        cancelledSuffix + failedSuffix,
      job.status === 'failed' || job.failedCount > 0,
    );
    window.setTimeout(hideBatchTtsProgress, 3000);
    return;
  }
  batchTtsPollTimer = window.setTimeout(pollBatchTtsJob, BATCH_TTS_POLL_INTERVAL_MS);
}

function trackBatchTtsJob(jobId) {
  batchTtsJobId = jobId;
  setBatchTtsControlsDisabled(true);
  stopBatchTtsPolling();
  void pollBatchTtsJob();
}

// 一有 job 在跑就回 409 並附上該 job，前端直接改成追蹤它而不視為錯誤。
async function startBatchTtsJob(payload) {
  try {
    const data = await api('/v1/admin/audio/batch-jobs', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return { job: data.job, conflict: false };
  } catch (error) {
    if (error.status === 409 && error.data?.job) {
      return { job: error.data.job, conflict: true };
    }
    throw error;
  }
}

// 管理後台重新整理或切回「學習內容」分區時呼叫，偵測是否已有 server 端批次
// job 還在跑（例如稍早關閉分頁前觸發的批次），有的話接手顯示進度並繼續輪詢。
async function checkActiveBatchTtsJob() {
  if (batchTtsJobId) return;
  try {
    const data = await api('/v1/admin/audio/batch-jobs/current');
    if (data.job && BATCH_TTS_ACTIVE_STATUSES.has(data.job.status)) {
      trackBatchTtsJob(data.job.id);
    }
  } catch {
    // 靜默失敗即可，不影響內容列表載入。
  }
}

// 先掃描 tasks 中哪些文字尚未產生語音，全部已產生時直接告知並跳過確認；否則用實際
// 缺少的筆數組出確認訊息，使用者按下確定後才呼叫 startPayload 對應的 server 端點
// 建立背景 job（真正執行/併發交給 server，見 tts-batch-job.js）。
async function scanAndConfirmBatchTts(tasks, buildConfirmMessage, startPayload) {
  if (batchTtsJobId || batchTtsScanning) {
    setMessage('已有批次語音處理進行中，請稍候或先取消', true);
    return;
  }
  batchTtsScanning = true;
  setBatchTtsControlsDisabled(true);
  showBatchTtsProgress('掃描中，確認尚未產生語音的內容…');
  try {
    let missing;
    try {
      missing = await fetchMissingTtsTexts(tasks.map((task) => task.text));
    } catch (error) {
      setMessage(error.message, true);
      return;
    }
    const missingCount = tasks.filter((task) =>
      missing.has(normalizeSpeechText(task.text)),
    ).length;
    if (missingCount === 0) {
      setMessage('掃描完成：所有文字都已產生語音，不需要重新產生');
      return;
    }
    hideBatchTtsProgress();
    if (!window.confirm(buildConfirmMessage(missingCount, tasks.length))) {
      return;
    }
    showBatchTtsProgress('正在建立批次工作…');
    let result;
    try {
      result = await startBatchTtsJob(startPayload);
    } catch (error) {
      setMessage(error.message, true);
      return;
    }
    if (result.conflict) {
      setMessage('已有批次語音處理進行中，改為顯示目前進度', true);
    }
    trackBatchTtsJob(result.job.id);
  } finally {
    batchTtsScanning = false;
    if (!batchTtsJobId) {
      setBatchTtsControlsDisabled(false);
      hideBatchTtsProgress();
    }
  }
}

// 需與 App 端 lib/widgets/common_widgets.dart 的 TappableSentenceText._wordPattern
// 保持一致：練習畫面點擊例句單字時，App 會用該正則切出的原始字串（保留大小寫）去查
// /v1/audio/resolve，查不到就悄悄回退裝置 TTS。這裡把例句拆出的單字也納入批次產生，
// 才不會讓「單字＋例句」都有語音、但例句裡點得到的個別單字卻永遠沒有的落差。
const SENTENCE_WORD_PATTERN = /[A-Za-z]+(?:['’][A-Za-z]+)*/g;

function buildBatchTtsTasks(items) {
  const tasks = [];
  const seenWords = new Set();
  const collectSentenceWords = (sentence) => {
    for (const match of sentence.matchAll(SENTENCE_WORD_PATTERN)) {
      const word = match[0];
      if (seenWords.has(word)) continue;
      seenWords.add(word);
      tasks.push({ itemTitle: '', field: '例句單字', text: word });
    }
  };
  for (const item of items) {
    for (const field of BATCH_TTS_FIELDS) {
      const text = (item[field.key] || '').trim();
      if (text) tasks.push({ itemTitle: item.title, field: field.label, text });
    }
    const sentence = (item.exampleSentence || '').trim();
    if (sentence) collectSentenceWords(sentence);
    (item.additionalExamples || []).forEach((example, index) => {
      const text = (example.text || '').trim();
      if (text) {
        tasks.push({ itemTitle: item.title, field: `更多例句 ${index + 1}`, text });
        collectSentenceWords(text);
      }
    });
  }
  return tasks;
}

function collectBatchTtsTasks(ids) {
  const idSet = new Set(ids);
  return buildBatchTtsTasks(state.content.filter((item) => idSet.has(item.id)));
}

async function runBatchTts() {
  if (batchTtsJobId) return;
  const ids = [...state.selectedContentIds];
  if (!ids.length) return;
  const tasks = collectBatchTtsTasks(ids);
  if (!tasks.length) {
    setMessage('已選取的內容沒有可產生語音的單字或例句文字', true);
    return;
  }
  await scanAndConfirmBatchTts(
    tasks,
    (missingCount, totalCount) =>
      `確定要為已選取的 ${ids.length} 筆內容批次產生語音嗎？共 ${totalCount} 段文字（單字＋例句＋更多例句＋例句中的單字），其中 ${missingCount} 段尚未產生語音（已產生過的會自動略過）。\n（批次產生語音僅處理「目前頁面」中已選取的項目，跨頁選取的項目請切到該頁再執行。）`,
    { scope: 'selected', ids },
  );
}

async function publishAllContent() {
  const filters = {
    q: element('content-search').value.trim(),
    type: element('content-type-filter').value,
    status_filter: element('content-status-filter').value,
  };
  if (
    !window.confirm(
      `確定要將目前搜尋/篩選條件下的「全部」內容設為「已發布」嗎？\n（不限於目前頁面或已選取項目，符合條件的內容都會一起更新。）`,
    )
  ) {
    return;
  }
  const button = element('content-publish-all-button');
  button.disabled = true;
  try {
    const data = await api('/v1/admin/content/status/all', {
      method: 'PATCH',
      body: JSON.stringify({ ...filters, status: 'published' }),
    });
    await loadContent();
    await loadDashboard();
    setMessage(`已將 ${data.updated} 筆內容設為已發布`);
  } catch (error) {
    setMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
}

// 透過 export 端點取得目前篩選條件下的全部內容,組成 TTS 任務後逐筆產生。
async function runAllBatchTts() {
  if (batchTtsJobId || batchTtsScanning) {
    setMessage('已有批次語音處理進行中,請稍候或先取消', true);
    return;
  }
  const baseParams = {
    q: element('content-search').value.trim(),
    type: element('content-type-filter').value,
    status: element('content-status-filter').value,
  };
  // 指定要產生的語音筆數上限（可選）：留空 = 全部。
  let limit = null;
  const limitRaw = window.prompt(
    '要產生幾筆語音？（單字＋例句＋例句中的單字都各算一筆；留空 = 產生全部）',
    '',
  );
  if (limitRaw !== null) {
    const trimmed = limitRaw.trim();
    if (trimmed !== '') {
      const parsed = Number.parseInt(trimmed, 10);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        setMessage('語音筆數必須是正整數，或留空產生全部', true);
        return;
      }
      limit = parsed;
    }
  }
  // 讀取全部內容前先顯示過渡動畫並鎖定相關按鈕，避免使用者以為點擊沒有反應；
  // 若已進入掃描/產生階段，controls 與進度條交由 scanAndConfirmBatchTts 接手管理。
  setBatchTtsControlsDisabled(true);
  showBatchTtsProgress('讀取內容中…');
  try {
    let items = [];
    try {
      let offset = 0;
      let hasMore = true;
      while (hasMore) {
        const params = new URLSearchParams({ ...baseParams, offset: String(offset) });
        const data = await api(`/v1/admin/content/export?${params}`);
        items = items.concat(data.items);
        hasMore = data.hasMore;
        offset += data.items.length;
        showBatchTtsProgress(`讀取內容中…已讀取 ${items.length} 筆`);
      }
    } catch (error) {
      setMessage(error.message, true);
      return;
    }
    if (!items.length) {
      setMessage('目前搜尋/篩選條件下沒有可產生語音的內容', true);
      return;
    }
    const tasks = buildBatchTtsTasks(items);
    if (!tasks.length) {
      setMessage('符合條件的內容都沒有可產生語音的單字或例句文字', true);
      return;
    }
    // 有指定上限時，只產生前 N 段語音。
    const limitedTasks = limit ? tasks.slice(0, limit) : tasks;
    await scanAndConfirmBatchTts(
      limitedTasks,
      (missingCount, totalCount) =>
        `確定要為目前搜尋/篩選條件下的「全部」${items.length} 筆內容批次產生語音嗎？` +
        (limit ? `（已指定只產生前 ${limit} 段語音）` : '') +
        `共 ${totalCount} 段文字（單字＋例句＋更多例句＋例句中的單字），其中 ${missingCount} 段尚未產生語音（已產生過的會自動略過）。\n（不限於目前頁面或已選取項目,數量較多時會花較長時間,可隨時取消。）`,
      {
        scope: 'filter',
        q: baseParams.q,
        type: baseParams.type,
        status: baseParams.status,
        limit,
      },
    );
  } finally {
    if (!batchTtsJobId && !batchTtsScanning) {
      setBatchTtsControlsDisabled(false);
      hideBatchTtsProgress();
    }
  }
}

// 一鍵全部清除語音：刪除所有 audio_assets 並同步刪除對應的 S3 物件，
// 讓整站回到「未產生語音」狀態，之後可重新批次產生。
async function clearAllTtsAudio() {
  if (!window.confirm('確定要清除「全部」已產生的語音嗎？\n（會一併刪除 S3 上的音檔，無法復原，之後需重新產生。此操作不限於目前頁面或已選取項目。）')) {
    return;
  }
  const button = element('content-tts-clear-all-button');
  button.disabled = true;
  try {
    const data = await api('/v1/admin/audio/all', { method: 'DELETE' });
    await refreshAllTtsStatus();
    setMessage(`已清除 ${data.deleted} 筆語音並刪除對應的 S3 音檔`);
  } catch (error) {
    setMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
}

const ttsFields = {
  english: {
    textId: 'content-english',
    statusId: 'tts-status-english',
    buttonId: 'tts-generate-english',
    deleteId: 'tts-delete-english',
    audioId: 'tts-audio-english',
  },
  example: {
    textId: 'content-example',
    statusId: 'tts-status-example',
    buttonId: 'tts-generate-example',
    deleteId: 'tts-delete-example',
    audioId: 'tts-audio-example',
  },
};

async function fetchTtsAsset(text) {
  const response = await fetch(
    `/v1/audio/resolve?${new URLSearchParams({ text })}`,
    { credentials: 'same-origin' },
  );
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('無法查詢語音狀態');
  return response.json();
}

async function refreshTtsStatusFor(text, statusEl, audioEl, deleteButton) {
  if (!text) {
    statusEl.textContent = '—';
    statusEl.className = 'tts-status';
    audioEl.hidden = true;
    audioEl.removeAttribute('src');
    if (deleteButton) deleteButton.disabled = true;
    return;
  }
  statusEl.textContent = '檢查中…';
  statusEl.className = 'tts-status';
  try {
    const asset = await fetchTtsAsset(text);
    if (asset) {
      statusEl.textContent = `已產生語音（${ttsProviderLabel(asset.provider)} · ${asset.voice}）`;
      statusEl.className = 'tts-status tts-ready';
      audioEl.src = asset.url;
      audioEl.hidden = false;
      if (deleteButton) deleteButton.disabled = false;
    } else {
      statusEl.textContent = '尚未產生語音';
      statusEl.className = 'tts-status tts-missing';
      audioEl.hidden = true;
      audioEl.removeAttribute('src');
      if (deleteButton) deleteButton.disabled = true;
    }
  } catch {
    statusEl.textContent = '查詢失敗';
    statusEl.className = 'tts-status tts-failed';
    audioEl.hidden = true;
    if (deleteButton) deleteButton.disabled = true;
  }
}

async function generateTtsFor(text, { statusEl, audioEl, button, deleteButton }) {
  if (!text) {
    setMessage('請先輸入文字內容才能產生語音', true);
    return;
  }
  button.disabled = true;
  statusEl.textContent = '產生中…';
  statusEl.className = 'tts-status tts-generating';
  try {
    const data = await api('/v1/admin/audio/synthesize', {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
    if (data.status === 'generating') {
      statusEl.textContent = '產生中，請稍後再確認';
      setMessage('語音正在產生，請稍候再檢查狀態');
      return;
    }
    statusEl.textContent = `已產生語音（${ttsProviderLabel(data.provider)} · ${data.voice}）`;
    statusEl.className = 'tts-status tts-ready';
    audioEl.src = data.url;
    audioEl.hidden = false;
    if (deleteButton) deleteButton.disabled = false;
    setMessage(data.generated ? '語音已產生完成' : '語音先前已產生，可直接播放確認');
  } catch (error) {
    statusEl.textContent = '產生失敗';
    statusEl.className = 'tts-status tts-failed';
    setMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
}

async function deleteTtsFor(text, { statusEl, audioEl, deleteButton }) {
  if (!text) {
    setMessage('請先輸入文字內容', true);
    return;
  }
  if (!window.confirm('確定要刪除這段已產生的語音嗎？刪除後需要重新產生。')) return;
  deleteButton.disabled = true;
  try {
    await api(`/v1/admin/audio?${new URLSearchParams({ text })}`, {
      method: 'DELETE',
    });
    statusEl.textContent = '尚未產生語音';
    statusEl.className = 'tts-status tts-missing';
    audioEl.hidden = true;
    audioEl.removeAttribute('src');
    setMessage('語音已刪除');
  } catch (error) {
    if (error.status === 404) {
      setMessage('這段文字尚未產生語音，不需刪除', true);
      await refreshTtsStatusFor(text, statusEl, audioEl, deleteButton);
    } else {
      deleteButton.disabled = false;
      setMessage(error.message, true);
    }
  }
}

async function refreshTtsStatus(key) {
  const field = ttsFields[key];
  const text = element(field.textId).value.trim();
  await refreshTtsStatusFor(
    text,
    element(field.statusId),
    element(field.audioId),
    element(field.deleteId),
  );
}

async function generateTts(key) {
  const field = ttsFields[key];
  const text = element(field.textId).value.trim();
  await generateTtsFor(text, {
    statusEl: element(field.statusId),
    audioEl: element(field.audioId),
    button: element(field.buttonId),
    deleteButton: element(field.deleteId),
  });
}

async function deleteTts(key) {
  const field = ttsFields[key];
  const text = element(field.textId).value.trim();
  await deleteTtsFor(text, {
    statusEl: element(field.statusId),
    audioEl: element(field.audioId),
    deleteButton: element(field.deleteId),
  });
}

function additionalExampleRow(index) {
  return document.querySelector(
    `#content-additional-examples [data-example-index="${index}"]`,
  );
}

async function refreshExampleTtsStatus(index) {
  const row = additionalExampleRow(index);
  if (!row) return;
  const text = (state.additionalExamples[index]?.text || '').trim();
  await refreshTtsStatusFor(
    text,
    row.querySelector('[data-example-tts-status]'),
    row.querySelector('[data-example-tts-audio]'),
    row.querySelector('[data-example-tts-delete]'),
  );
}

function refreshAllExampleTtsStatus() {
  state.additionalExamples.forEach((_, index) => void refreshExampleTtsStatus(index));
}

async function generateExampleTts(index) {
  const row = additionalExampleRow(index);
  if (!row) return;
  const text = (state.additionalExamples[index]?.text || '').trim();
  await generateTtsFor(text, {
    statusEl: row.querySelector('[data-example-tts-status]'),
    audioEl: row.querySelector('[data-example-tts-audio]'),
    button: row.querySelector('[data-example-tts-generate]'),
    deleteButton: row.querySelector('[data-example-tts-delete]'),
  });
}

async function deleteExampleTts(index) {
  const row = additionalExampleRow(index);
  if (!row) return;
  const text = (state.additionalExamples[index]?.text || '').trim();
  await deleteTtsFor(text, {
    statusEl: row.querySelector('[data-example-tts-status]'),
    audioEl: row.querySelector('[data-example-tts-audio]'),
    deleteButton: row.querySelector('[data-example-tts-delete]'),
  });
}

function refreshAllTtsStatus() {
  void refreshTtsStatus('english');
  void refreshTtsStatus('example');
  refreshAllExampleTtsStatus();
}

let exampleTtsDebouncers = new Map();
function exampleTtsDebouncer(index) {
  if (!exampleTtsDebouncers.has(index)) {
    exampleTtsDebouncers.set(
      index,
      debounce(() => refreshExampleTtsStatus(index), 500),
    );
  }
  return exampleTtsDebouncers.get(index);
}

function renderAdditionalExamples() {
  const target = element('content-additional-examples');
  exampleTtsDebouncers = new Map();
  if (!state.additionalExamples.length) {
    target.innerHTML = '<p class="table-muted">尚未新增更多例句。</p>';
    return;
  }
  target.innerHTML = state.additionalExamples
    .map(
      (example, index) => `
        <div class="example-row" data-example-index="${index}">
          <div class="example-row-fields">
            <textarea class="example-text" rows="2" maxlength="4000"
              placeholder="英文例句" data-example-field="text">${escapeHtml(example.text || '')}</textarea>
            <div class="tts-row">
              <span class="tts-status" data-example-tts-status="${index}">—</span>
              <button class="mini-button" type="button" data-example-tts-generate="${index}">產生語音</button>
              <button class="mini-button danger" type="button" data-example-tts-delete="${index}" disabled>刪除語音</button>
              <audio data-example-tts-audio="${index}" controls hidden></audio>
            </div>
            <textarea class="example-translation" rows="2" maxlength="4000"
              placeholder="中文翻譯（選填）" data-example-field="translation">${escapeHtml(example.translation || '')}</textarea>
          </div>
          <button class="mini-button danger" type="button" data-remove-example="${index}">刪除</button>
        </div>`,
    )
    .join('');
  target.querySelectorAll('[data-example-field]').forEach((field) => {
    field.addEventListener('input', (event) => {
      const row = event.currentTarget.closest('[data-example-index]');
      const index = Number(row.dataset.exampleIndex);
      state.additionalExamples[index][event.currentTarget.dataset.exampleField] =
        event.currentTarget.value;
      if (event.currentTarget.dataset.exampleField === 'text') {
        exampleTtsDebouncer(index)();
      }
    });
  });
  target.querySelectorAll('[data-remove-example]').forEach((button) => {
    button.addEventListener('click', () => {
      state.additionalExamples.splice(Number(button.dataset.removeExample), 1);
      renderAdditionalExamples();
      refreshAllExampleTtsStatus();
    });
  });
  target.querySelectorAll('[data-example-tts-generate]').forEach((button) => {
    button.addEventListener('click', () => {
      generateExampleTts(Number(button.dataset.exampleTtsGenerate));
    });
  });
  target.querySelectorAll('[data-example-tts-delete]').forEach((button) => {
    button.addEventListener('click', () => {
      deleteExampleTts(Number(button.dataset.exampleTtsDelete));
    });
  });
}

function resetContentForm() {
  element('content-form').reset();
  element('content-id').value = '';
  element('content-type').value = 'word';
  element('content-status').value = 'draft';
  element('content-difficulty').value = 'A2-B1';
  element('content-source-name').value = 'RecallLoop editorial';
  element('content-license').value = 'Original';
  element('content-attribution').value = 'RecallLoop';
  state.additionalExamples = [];
  renderAdditionalExamples();
  element('editor-title').textContent = '新增學習內容';
  element('delete-content-button').hidden = true;
  renderContentList();
  refreshAllTtsStatus();
}

function fillContentForm(item) {
  element('content-id').value = item.id;
  element('content-type').value = item.contentType;
  element('content-status').value = item.status;
  element('content-title').value = item.title;
  element('content-english').value = item.english;
  element('content-chinese').value = item.chinese;
  element('content-pos').value = item.partOfSpeech;
  element('content-difficulty').value = item.difficulty;
  element('content-definition').value = item.definition;
  element('content-explanation').value = item.explanation;
  element('content-example').value = item.exampleSentence;
  element('content-example-translation').value = item.exampleTranslation;
  state.additionalExamples = Array.isArray(item.additionalExamples)
    ? item.additionalExamples.map((example) => ({
        text: example.text || '',
        translation: example.translation || '',
      }))
    : [];
  renderAdditionalExamples();
  element('content-tags').value = (item.tags || []).join(', ');
  element('content-source-name').value = item.sourceName;
  element('content-source-url').value = item.sourceUrl;
  element('content-source-id').value = item.sourceRecordId;
  element('content-license').value = item.licenseId;
  element('content-attribution').value = item.attribution;
  element('editor-title').textContent = `編輯：${item.title}`;
  element('delete-content-button').hidden = false;
  renderContentList();
  refreshAllTtsStatus();
}

function contentPayload() {
  return {
    contentType: element('content-type').value,
    status: element('content-status').value,
    title: element('content-title').value,
    english: element('content-english').value,
    chinese: element('content-chinese').value,
    partOfSpeech: element('content-pos').value,
    difficulty: element('content-difficulty').value,
    definition: element('content-definition').value,
    explanation: element('content-explanation').value,
    exampleSentence: element('content-example').value,
    exampleTranslation: element('content-example-translation').value,
    additionalExamples: state.additionalExamples,
    tags: element('content-tags').value,
    sourceName: element('content-source-name').value,
    sourceUrl: element('content-source-url').value,
    sourceRecordId: element('content-source-id').value,
    licenseId: element('content-license').value,
    attribution: element('content-attribution').value,
  };
}

async function saveContent(event) {
  event.preventDefault();
  const id = element('content-id').value;
  const submit =
    event.submitter || event.currentTarget.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const data = await api(id ? `/v1/admin/content/${id}` : '/v1/admin/content', {
      method: id ? 'PUT' : 'POST',
      body: JSON.stringify(contentPayload()),
    });
    await loadContent();
    fillContentForm(data.item);
    await loadDashboard();
    setMessage(id ? '內容已更新' : '內容已建立');
  } catch (error) {
    setMessage(error.message, true);
  } finally {
    submit.disabled = false;
  }
}

async function deleteContent() {
  const id = element('content-id').value;
  if (!id || !window.confirm('確定永久刪除這筆內容？此操作無法復原。')) return;
  try {
    await api(`/v1/admin/content/${id}`, { method: 'DELETE' });
    resetContentForm();
    await loadContent();
    await loadDashboard();
    setMessage('內容已刪除');
  } catch (error) {
    setMessage(error.message, true);
  }
}

async function importContentFile(file) {
  let items;
  try {
    items = JSON.parse(await file.text());
  } catch {
    setMessage('JSON 檔案格式錯誤，請確認內容可正確解析', true);
    return;
  }
  const mode = element('content-import-mode').value === 'upsert' ? 'upsert' : 'insert';
  try {
    const data = await api(`/v1/admin/content/import?mode=${mode}`, {
      method: 'POST',
      body: JSON.stringify(items),
    });
    await loadContent();
    await loadDashboard();
    const parts = [`已新增 ${data.created} 筆`];
    if (data.updated) parts.push(`已更新 ${data.updated} 筆`);
    if (data.skipped) parts.push(`略過 ${data.skipped} 筆（已存在）`);
    if (data.errors.length) parts.push(`${data.errors.length} 筆格式錯誤`);
    setMessage(
      parts.join('，'),
      data.errors.length > 0 && data.created === 0 && data.updated === 0,
    );
    if (data.errors.length) {
      console.warn('內容匯入錯誤', data.errors);
    }
  } catch (error) {
    setMessage(error.message, true);
  }
}

// 逐頁呼叫 export 端點(每頁上限 5000 筆),合併後一次下載完整清單。
async function fetchAllContentExport() {
  const baseParams = {
    q: element('content-search').value.trim(),
    type: element('content-type-filter').value,
    status: element('content-status-filter').value,
  };
  const items = [];
  let offset = 0;
  let hasMore = true;
  while (hasMore) {
    const params = new URLSearchParams({ ...baseParams, offset: String(offset) });
    const data = await api(`/v1/admin/content/export?${params}`);
    items.push(...data.items);
    hasMore = Boolean(data.hasMore);
    offset += data.items.length;
  }
  return items;
}

async function downloadContentExport() {
  try {
    const items = await fetchAllContentExport();
    const blob = new Blob([JSON.stringify({ items }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 10);
    const link = document.createElement('a');
    link.href = url;
    link.download = `recallloop-content-${stamp}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setMessage(`已下載 ${items.length} 筆內容`);
  } catch (error) {
    setMessage(error.message, true);
  }
}

async function searchDictionary() {
  const query = element('dictionary-query').value.trim();
  const target = element('dictionary-results');
  if (!query) return;
  target.innerHTML = '<div class="empty-state">正在搜尋…</div>';
  try {
    const data = await api(
      `/v1/admin/dictionary/suggest?q=${encodeURIComponent(query)}`,
    );
    if (!data.entries.length) {
      target.innerHTML = '<div class="empty-state">找不到結果；請先執行 OEWN 匯入器，或改用手動新增。</div>';
      return;
    }
    target.innerHTML = data.entries
      .map((entry, index) => {
        const examples = Array.isArray(entry.examples) ? entry.examples : [];
        const example = examples[0] || '';
        return `
          <article class="dictionary-entry">
            <strong>${escapeHtml(entry.lemma)} <small>${escapeHtml(entry.part_of_speech)}</small></strong>
            <p>${escapeHtml(entry.definition)}</p>
            ${example ? `<p><em>${escapeHtml(example)}</em></p>` : ''}
            ${examples.length > 1 ? `<p class="table-muted">共 ${examples.length} 句例句，帶入時會一併加入「更多例句」</p>` : ''}
            <button class="mini-button" type="button" data-entry-index="${index}">帶入</button>
          </article>`;
      })
      .join('');
    target.querySelectorAll('[data-entry-index]').forEach((button) => {
      button.addEventListener('click', () => {
        importDictionaryEntry(data.entries[Number(button.dataset.entryIndex)]);
      });
    });
  } catch (error) {
    target.innerHTML = `<div class="empty-state">${escapeHtml(error.message)}</div>`;
  }
}

function importDictionaryEntry(entry) {
  const examples = Array.isArray(entry.examples) ? entry.examples : [];
  const [primary, ...rest] = examples;
  element('content-type').value = 'word';
  element('content-title').value = entry.lemma;
  element('content-english').value = entry.lemma;
  element('content-pos').value = entry.part_of_speech;
  element('content-definition').value = entry.definition;
  element('content-example').value = primary || '';
  state.additionalExamples = rest
    .filter((text) => typeof text === 'string' && text.trim())
    .map((text) => ({ text, translation: '' }));
  renderAdditionalExamples();
  element('content-tags').value = Array.isArray(entry.synonyms)
    ? entry.synonyms.slice(0, 8).join(', ')
    : '';
  element('content-source-name').value = entry.source_name;
  element('content-source-url').value = entry.source_url;
  element('content-source-id').value = entry.id;
  element('content-license').value = entry.license_id;
  element('content-attribution').value = entry.attribution;
  element('dictionary-dialog').close();
  refreshAllTtsStatus();
  setMessage(
    rest.length
      ? `已帶入開源字典資料（含 ${rest.length} 句更多例句）；請補上中文翻譯並確認內容`
      : '已帶入開源字典資料；請補上中文翻譯並確認內容',
  );
}

async function loadUsers() {
  const params = new URLSearchParams({
    q: element('user-search').value.trim(),
    status: element('user-status-filter').value,
  });
  try {
    const data = await api(`/v1/admin/users?${params}`);
    state.users = data.users;
    state.selectedUserIds.clear();
    renderUsers();
    syncSectionUrl();
  } catch (error) {
    setMessage(error.message, true);
  }
}

function updateUsersBatchBar() {
  const count = state.selectedUserIds.size;
  element('users-batch-bar').hidden = count === 0;
  element('users-selected-count').textContent = `已選取 ${count} 位`;
  const selectAll = element('users-select-all');
  selectAll.checked = state.users.length > 0 && count === state.users.length;
  selectAll.indeterminate = count > 0 && count < state.users.length;
}

function renderUsers() {
  const target = element('users-table');
  if (!state.users.length) {
    target.innerHTML = '<tr><td colspan="6" class="empty-state">目前沒有符合條件的使用者</td></tr>';
    updateUsersBatchBar();
    return;
  }
  target.innerHTML = state.users
    .map(
      (user) => `
        <tr>
          <td><input class="record-checkbox" type="checkbox" aria-label="選取 ${escapeHtml(user.email)}"
            data-select-user="${escapeHtml(user.id)}" ${state.selectedUserIds.has(user.id) ? 'checked' : ''}></td>
          <td>
            <div class="user-cell">
              <strong>${escapeHtml(user.displayName)}</strong>
              <span>${escapeHtml(user.email)}</span>
            </div>
          </td>
          <td><span class="status-badge status-${escapeHtml(user.status)}">${user.status === 'active' ? '使用中' : '已停權'}</span></td>
          <td>${formatDate(user.lastLoginAt)}</td>
          <td>${user.backup ? `v${user.backup.revision} · ${formatBytes(user.backup.sizeBytes)}<br><span class="table-muted">${formatDate(user.backup.updatedAt)}</span>` : '尚無備份'}</td>
          <td>
            <div class="table-actions">
              <button class="mini-button ${user.status === 'active' ? 'danger' : ''}" type="button"
                data-user-status="${escapeHtml(user.id)}">${user.status === 'active' ? '停權' : '恢復'}</button>
              <button class="mini-button" type="button" data-revoke-user="${escapeHtml(user.id)}">登出全部裝置</button>
              <button class="mini-button danger" type="button" data-delete-user="${escapeHtml(user.id)}">刪除帳號</button>
            </div>
          </td>
        </tr>`,
    )
    .join('');
  target.querySelectorAll('[data-select-user]').forEach((checkbox) => {
    checkbox.addEventListener('change', () => {
      const id = checkbox.dataset.selectUser;
      if (checkbox.checked) state.selectedUserIds.add(id);
      else state.selectedUserIds.delete(id);
      updateUsersBatchBar();
    });
  });
  target.querySelectorAll('[data-user-status]').forEach((button) => {
    button.addEventListener('click', () => toggleUserStatus(button.dataset.userStatus));
  });
  target.querySelectorAll('[data-revoke-user]').forEach((button) => {
    button.addEventListener('click', () => revokeUserSessions(button.dataset.revokeUser));
  });
  target.querySelectorAll('[data-delete-user]').forEach((button) => {
    button.addEventListener('click', () => deleteUser(button.dataset.deleteUser));
  });
  updateUsersBatchBar();
}

async function applyUsersBatchStatus() {
  const ids = [...state.selectedUserIds];
  if (!ids.length) return;
  const status = element('users-batch-status').value;
  const label = status === 'active' ? '使用中' : '已停權';
  if (!window.confirm(`確定要將已選取的 ${ids.length} 位使用者設為「${label}」嗎？`)) {
    return;
  }
  const button = element('users-batch-apply');
  button.disabled = true;
  try {
    const data = await api('/v1/admin/users/status', {
      method: 'PATCH',
      body: JSON.stringify({ ids, status }),
    });
    await loadUsers();
    await loadDashboard();
    setMessage(`已更新 ${data.updated} 位使用者狀態`);
  } catch (error) {
    setMessage(error.message, true);
  } finally {
    button.disabled = false;
  }
}

async function toggleUserStatus(id) {
  const user = state.users.find((candidate) => candidate.id === id);
  if (!user) return;
  const next = user.status === 'active' ? 'suspended' : 'active';
  const action = next === 'suspended' ? '停權' : '恢復';
  if (!window.confirm(`確定要${action} ${user.email}？`)) return;
  try {
    await api(`/v1/admin/users/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: next }),
    });
    await loadUsers();
    await loadDashboard();
    setMessage(`使用者已${action}`);
  } catch (error) {
    setMessage(error.message, true);
  }
}

async function revokeUserSessions(id) {
  const user = state.users.find((candidate) => candidate.id === id);
  if (!user || !window.confirm(`要讓 ${user.email} 從所有裝置登出嗎？`)) return;
  try {
    const data = await api(`/v1/admin/users/${id}/revoke-sessions`, {
      method: 'POST',
    });
    setMessage(`已撤銷 ${data.revoked} 個登入工作階段`);
  } catch (error) {
    setMessage(error.message, true);
  }
}

async function deleteUser(id) {
  const user = state.users.find((candidate) => candidate.id === id);
  if (
    !user ||
    !window.confirm(
      `確定永久刪除 ${user.email}？登入工作階段與雲端備份會一併刪除，且無法復原。`,
    )
  ) {
    return;
  }
  try {
    await api(`/v1/admin/users/${id}`, { method: 'DELETE' });
    await loadUsers();
    await loadDashboard();
    setMessage('使用者帳號與雲端備份已刪除');
  } catch (error) {
    setMessage(error.message, true);
  }
}

function debounce(callback, delay = 280) {
  let timer;
  return (...args) => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => callback(...args), delay);
  };
}

document.addEventListener('DOMContentLoaded', async () => {
  element('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const submit = event.submitter || formElement.querySelector('[type="submit"]');
    const errorTarget = element('login-error');
    errorTarget.textContent = '';
    submit.disabled = true;
    try {
      const data = await api('/v1/admin/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: form.get('email'),
          password: form.get('password'),
          'cf-turnstile-response': form.get('cf-turnstile-response'),
        }),
      });
      formElement.reset();
      showAdmin(data.admin);
    } catch (error) {
      errorTarget.textContent = error.message;
    } finally {
      submit.disabled = false;
      // Turnstile tokens are single-use; reset so a retry gets a fresh one
      // instead of being rejected as timeout-or-duplicate.
      window.turnstile?.reset();
    }
  });

  element('logout-button').addEventListener('click', async () => {
    try {
      await api('/v1/admin/auth/logout', { method: 'POST' });
    } finally {
      showLogin();
    }
  });

  document.querySelectorAll('.nav-item').forEach((button) => {
    button.addEventListener('click', () => showSection(button.dataset.section));
  });
  document.querySelectorAll('[data-go-section]').forEach((button) => {
    button.addEventListener('click', () => showSection(button.dataset.goSection));
  });
  window.addEventListener('popstate', () => {
    if (!state.admin) return;
    showSection(sectionFromLocation(), { updateHistory: false });
  });

  element('save-access-button').addEventListener('click', saveSettings);
  element('new-content-button').addEventListener('click', resetContentForm);
  element('content-export-button').addEventListener('click', downloadContentExport);
  element('content-import-button').addEventListener('click', () => {
    element('content-import-input').click();
  });
  element('content-import-input').addEventListener('change', async (event) => {
    const [file] = event.currentTarget.files;
    event.currentTarget.value = '';
    if (file) await importContentFile(file);
  });
  element('content-form').addEventListener('submit', saveContent);
  element('delete-content-button').addEventListener('click', deleteContent);
  element('add-additional-example').addEventListener('click', () => {
    state.additionalExamples.push({ text: '', translation: '' });
    renderAdditionalExamples();
    const fields = document.querySelectorAll(
      '#content-additional-examples .example-text',
    );
    fields[fields.length - 1]?.focus();
  });
  element('tts-generate-english').addEventListener('click', () => generateTts('english'));
  element('tts-generate-example').addEventListener('click', () => generateTts('example'));
  element('tts-delete-english').addEventListener('click', () => deleteTts('english'));
  element('tts-delete-example').addEventListener('click', () => deleteTts('example'));
  element('content-english').addEventListener(
    'input',
    debounce(() => refreshTtsStatus('english'), 500),
  );
  element('content-example').addEventListener(
    'input',
    debounce(() => refreshTtsStatus('example'), 500),
  );
  element('content-search').addEventListener(
    'input',
    debounce(() => {
      state.contentPage = 1;
      loadContent();
    }),
  );
  element('content-type-filter').addEventListener('change', () => {
    state.contentPage = 1;
    loadContent();
  });
  element('content-status-filter').addEventListener('change', () => {
    state.contentPage = 1;
    loadContent();
  });
  element('content-audio-filter').addEventListener('change', () => {
    state.contentPage = 1;
    loadContent();
  });
  element('content-select-all').addEventListener('change', (event) => {
    if (event.currentTarget.checked) {
      state.content.forEach((item) => state.selectedContentIds.add(item.id));
    } else {
      state.content.forEach((item) =>
        state.selectedContentIds.delete(item.id),
      );
    }
    renderContentList();
  });
  element('content-batch-apply').addEventListener('click', applyContentBatchStatus);
  element('content-batch-tts').addEventListener('click', runBatchTts);
  element('content-publish-all-button').addEventListener('click', publishAllContent);
  element('content-tts-all-button').addEventListener('click', runAllBatchTts);
  element('content-tts-clear-all-button').addEventListener('click', clearAllTtsAudio);
  element('content-batch-tts-cancel').addEventListener('click', () => {
    if (!batchTtsJobId) return;
    void api(`/v1/admin/audio/batch-jobs/${batchTtsJobId}/cancel`, {
      method: 'POST',
    }).catch((error) => setMessage(error.message, true));
  });
  element('user-search').addEventListener('input', debounce(loadUsers));
  element('user-status-filter').addEventListener('change', loadUsers);
  element('users-select-all').addEventListener('change', (event) => {
    if (event.currentTarget.checked) {
      state.users.forEach((user) => state.selectedUserIds.add(user.id));
    } else {
      state.selectedUserIds.clear();
    }
    renderUsers();
  });
  element('users-batch-apply').addEventListener('click', applyUsersBatchStatus);

  element('save-tts-button').addEventListener('click', saveTtsSettings);
  element('tts-provider-select').addEventListener('change', renderTtsProviderCard);
  bindTtsTextFieldTracking();
  bindTtsControlFieldTracking();
  for (const provider of TTS_SETTING_PROVIDERS) {
    bindTtsApiKeyClear(provider);
  }

  element('dictionary-button').addEventListener('click', () => {
    element('dictionary-query').value = element('content-title').value;
    element('dictionary-results').innerHTML = '';
    element('dictionary-dialog').showModal();
    element('dictionary-query').focus();
  });
  element('dictionary-search-button').addEventListener('click', searchDictionary);
  element('dictionary-query').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void searchDictionary();
    }
  });

  try {
    const data = await api('/v1/admin/session');
    showAdmin(data.admin);
  } catch {
    showLogin();
  }
});
