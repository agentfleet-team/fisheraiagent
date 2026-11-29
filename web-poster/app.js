(() => {
  'use strict';

  const STRINGS = {
    en: {
      title: 'Poster copy',
      tagline: 'Describe the poster you need. Get a full copy draft built from your brief and your brand text.',
      settings: 'Settings',
      close: 'Close',
      save: 'Save',
      clear: 'Clear all',
      signIn: 'Sign in with Google',
      signOut: 'Sign out',
      gateSignIn: 'Sign in to use the poster tool.',
      gateNotInvited: 'This account is not invited yet. Ask AgentFleet to add your e-mail address.',
      gateUnavailable: 'The service could not be reached. Reload the page to try again.',
      storeHint: 'Everything here stays in this browser (localStorage). The service receives it only when you press Generate.',
      brandTitle: 'Brand text',
      brandLabel: 'Paste your brand story, product notes and facts',
      brandFile: 'Or load a .txt or .md file',
      brandSaved: 'Brand text stored in this browser.',
      brandEmpty: 'No brand text stored. The draft will use the brief only.',
      brandTooLong: 'That text is too long and was cut to the limit.',
      keysTitle: 'API keys',
      keysState: 'Keys stored in this browser: ',
      keysNone: 'none',
      briefLabel: 'Brief',
      providerLabel: 'Model',
      submit: 'Generate',
      copy: 'Copy',
      copied: 'Copied to clipboard.',
      copyFailed: 'Copy failed. Select the text and copy it manually.',
      needKey: 'Add the API key for the chosen model in Settings first.',
      queued: 'Job queued…',
      running: 'Writing the draft…',
      errNetwork: 'Cannot reach the service. Check your connection.',
      errInvalidRequest: 'The request was not valid. Shorten the brief or the brand text and try again.',
      errMissingKey: 'Add the API key for the chosen model in Settings first.',
      errKeyRejected: 'The provider rejected that API key. Check it in Settings.',
      errQuota: 'The provider says this key is out of quota. Try again later or use another key.',
      errTimeout: 'The provider request timed out. Please try again.',
      errUpstream: 'The provider rejected the request. Check the model setting or try again.',
      errModel: 'The configured model was not found at the provider.',
      errBadOutput: 'The model returned a draft the service could not read. Please try again.',
      errInvented: 'The draft kept facts that are not in your brief or brand text. Add the facts you want to use and try again.',
      errTooMany: 'Two drafts are already running. Wait for one to finish.',
      errUnauthorized: 'Your sign-in expired. Reload the page and sign in again.',
      errNotInvited: 'This account is not invited yet.',
      errNotFound: 'That job is gone (the service may have restarted). Please generate again.',
      errInternal: 'Something went wrong on the service. Please try again.',
    },
    zh: {
      title: '海報文案',
      tagline: '描述你需要的海報。依據你的企劃與品牌文字，產出完整文案草稿。',
      settings: '設定',
      close: '關閉',
      save: '儲存',
      clear: '全部清除',
      signIn: '使用 Google 登入',
      signOut: '登出',
      gateSignIn: '請先登入才能使用海報工具。',
      gateNotInvited: '這個帳號尚未受邀。請請 AgentFleet 加入你的 e-mail。',
      gateUnavailable: '無法連線到服務，請重新整理頁面。',
      storeHint: '這裡的內容只保存在這個瀏覽器（localStorage）。只有按下產生時才會傳給服務。',
      brandTitle: '品牌文字',
      brandLabel: '貼上品牌故事、產品說明與事實資料',
      brandFile: '或載入 .txt、.md 檔案',
      brandSaved: '品牌文字已儲存在此瀏覽器。',
      brandEmpty: '尚未儲存品牌文字，草稿只會依據企劃內容。',
      brandTooLong: '文字太長，已截到上限。',
      keysTitle: 'API 金鑰',
      keysState: '已儲存在此瀏覽器的金鑰：',
      keysNone: '無',
      briefLabel: '企劃內容',
      providerLabel: '模型',
      submit: '產生文案',
      copy: '複製',
      copied: '已複製到剪貼簿。',
      copyFailed: '複製失敗，請選取文字後手動複製。',
      needKey: '請先在設定中輸入所選模型的 API 金鑰。',
      queued: '工作已排入佇列……',
      running: '撰寫草稿中……',
      errNetwork: '無法連線到服務，請檢查網路連線。',
      errInvalidRequest: '請求格式有誤，請縮短企劃或品牌文字後再試。',
      errMissingKey: '請先在設定中輸入所選模型的 API 金鑰。',
      errKeyRejected: '供應商拒絕了這組 API 金鑰，請到設定中確認。',
      errQuota: '供應商表示這組金鑰配額已用盡，請稍後再試或改用其他金鑰。',
      errTimeout: '供應商請求逾時，請再試一次。',
      errUpstream: '供應商拒絕了請求，請確認模型設定或再試一次。',
      errModel: '供應商找不到設定的模型。',
      errBadOutput: '模型回傳了服務無法解讀的草稿，請再試一次。',
      errInvented: '草稿含有企劃與品牌文字中沒有的事實。請補上想用的事實後再試。',
      errTooMany: '已有兩份草稿在產生中，請等其中一份完成。',
      errUnauthorized: '登入已逾期，請重新整理頁面並再次登入。',
      errNotInvited: '這個帳號尚未受邀。',
      errNotFound: '該工作已不存在（服務可能重新啟動），請重新產生。',
      errInternal: '服務發生錯誤，請再試一次。',
    },
  };

  const ERROR_KEYS = {
    invalid_request: 'errInvalidRequest',
    missing_key: 'errMissingKey',
    key_rejected: 'errKeyRejected',
    quota_exceeded: 'errQuota',
    upstream_timeout: 'errTimeout',
    upstream_rejected: 'errUpstream',
    model_not_found: 'errModel',
    bad_model_output: 'errBadOutput',
    invented_fact: 'errInvented',
    too_many_jobs: 'errTooMany',
    unauthorized: 'errUnauthorized',
    not_invited: 'errNotInvited',
    not_found: 'errNotFound',
    internal_error: 'errInternal',
  };

  const lang = /^zh/i.test(navigator.language || '') ? 'zh' : 'en';
  document.documentElement.lang = lang === 'zh' ? 'zh-Hant' : 'en';
  const t = (key) => STRINGS[lang][key] ?? STRINGS.en[key] ?? key;
  const $ = (id) => document.getElementById(id);
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);

  const PROVIDER_IDS = ['gemini', 'openai', 'xai'];
  const LS_BRAND = 'poster.brandText';
  const LS_PROVIDER = 'poster.provider';
  const lsKey = (id) => `poster.key.${id}`;
  const POLL_MS = 1500;

  const stageBox = $('stage');
  const gate = $('gate');
  const workspace = $('workspace');
  const statusBox = $('status');
  const resultBox = $('result');
  const form = $('job-form');
  const briefInput = $('brief-input');
  const providerSelect = $('provider-select');
  const submitBtn = $('submit-btn');
  const drawer = $('settings-drawer');
  const backdrop = $('drawer-backdrop');
  const brandInput = $('brand-input');
  const brandState = $('brand-state');
  const keysState = $('keys-state');
  const settingsBtn = $('settings-btn');

  let config = { providers: [], limits: { max_brand_text_chars: 50000 } };
  let draft = null;
  let busy = false;

  function showStatus(text, { error = false } = {}) {
    statusBox.hidden = false;
    statusBox.classList.toggle('error', error);
    statusBox.textContent = text;
  }
  function hideStatus() {
    statusBox.hidden = true;
    statusBox.classList.remove('error');
    statusBox.textContent = '';
  }
  const codeMessage = (code) => t(ERROR_KEYS[code] ?? 'errInternal');

  // Settings ---------------------------------------------------------
  const brandText = () => localStorage.getItem(LS_BRAND) || '';
  const keyFor = (id) => localStorage.getItem(lsKey(id)) || '';

  function refreshSettingsState() {
    brandState.textContent = brandText() ? t('brandSaved') : t('brandEmpty');
    const stored = PROVIDER_IDS.filter((id) => keyFor(id) !== '');
    keysState.textContent = `${t('keysState')}${stored.length ? stored.join(', ') : t('keysNone')}`;
  }
  function openDrawer() {
    brandInput.value = brandText();
    drawer.hidden = false;
    backdrop.hidden = false;
    refreshSettingsState();
    brandInput.focus();
  }
  function closeDrawer() {
    drawer.hidden = true;
    backdrop.hidden = true;
    for (const id of PROVIDER_IDS) $(`key-${id}`).value = '';
  }
  settingsBtn.addEventListener('click', openDrawer);
  $('close-drawer').addEventListener('click', closeDrawer);
  backdrop.addEventListener('click', closeDrawer);

  $('save-settings').addEventListener('click', () => {
    const text = brandInput.value.trim();
    if (text) localStorage.setItem(LS_BRAND, text);
    else localStorage.removeItem(LS_BRAND);
    for (const id of PROVIDER_IDS) {
      const value = $(`key-${id}`).value.trim();
      if (value) localStorage.setItem(lsKey(id), value);
      $(`key-${id}`).value = '';
    }
    refreshSettingsState();
  });
  $('clear-settings').addEventListener('click', () => {
    localStorage.removeItem(LS_BRAND);
    for (const id of PROVIDER_IDS) localStorage.removeItem(lsKey(id));
    brandInput.value = '';
    refreshSettingsState();
  });
  $('brand-file').addEventListener('change', async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    const max = config.limits.max_brand_text_chars;
    let text = await file.text();
    if (text.length > max) {
      text = text.slice(0, max);
      brandState.textContent = t('brandTooLong');
    }
    brandInput.value = text;
    event.target.value = '';
  });

  // Session gate -----------------------------------------------------
  function showGate(textKey, { signIn = false } = {}) {
    gate.hidden = false;
    workspace.hidden = true;
    $('gate-text').textContent = t(textKey);
    $('signin-link').hidden = !signIn;
  }

  async function start() {
    let me;
    try {
      const res = await fetch('/auth/me');
      me = await res.json();
    } catch {
      showGate('gateUnavailable');
      return;
    }
    if (!me?.signed_in) {
      showGate('gateSignIn', { signIn: true });
      return;
    }
    $('signed-in').hidden = false;
    $('user-label').textContent = me.email ?? '';
    if (!me.invited) {
      showGate('gateNotInvited');
      return;
    }
    try {
      const res = await fetch('/v1/config');
      if (!res.ok) throw new Error('config');
      config = await res.json();
    } catch {
      showGate('gateUnavailable');
      return;
    }
    for (const p of config.providers) {
      const option = document.createElement('option');
      option.value = p.id;
      option.textContent = p.id === 'xai' ? 'xAI (Grok)' : p.id === 'openai' ? 'OpenAI' : 'Gemini';
      providerSelect.append(option);
    }
    const last = localStorage.getItem(LS_PROVIDER);
    if (last && config.providers.some((p) => p.id === last)) providerSelect.value = last;
    gate.hidden = true;
    workspace.hidden = false;
    settingsBtn.hidden = false;
  }
  providerSelect.addEventListener('change', () => localStorage.setItem(LS_PROVIDER, providerSelect.value));

  // Copy job ---------------------------------------------------------
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  async function pollJob(jobId) {
    for (;;) {
      await sleep(POLL_MS);
      const res = await fetch(`/v1/copy-jobs/${encodeURIComponent(jobId)}`);
      const body = await res.json().catch(() => ({}));
      if (res.status !== 200) return { status: 'failed', error: body?.error ?? { code: 'internal_error' } };
      if (body.status === 'done' || body.status === 'failed') return body;
      showStatus(t(body.status === 'queued' ? 'queued' : 'running'));
    }
  }

  function renderDraft(d) {
    draft = d;
    $('r-headline').textContent = d.headline;
    $('r-sub').textContent = d.sub;
    $('r-body').textContent = d.body;
    const list = $('r-points');
    list.replaceChildren();
    for (const point of d.selling_points) {
      const li = document.createElement('li');
      li.textContent = point;
      list.append(li);
    }
    $('r-cta').textContent = d.cta;
    resultBox.hidden = false;
  }

  const draftAsText = (d) =>
    [d.headline, d.sub, '', d.body, '', ...d.selling_points.map((p) => `- ${p}`), '', d.cta].join('\n');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy) return;
    const provider = providerSelect.value;
    const entry = config.providers.find((p) => p.id === provider);
    const key = keyFor(provider);
    if (!entry || !key) {
      showStatus(t('needKey'), { error: true });
      openDrawer();
      return;
    }
    resultBox.hidden = true;
    draft = null;
    busy = true;
    submitBtn.disabled = true;
    showStatus(t('queued'));
    try {
      const res = await fetch('/v1/copy-jobs', {
        method: 'POST',
        headers: { 'content-type': 'application/json', [entry.key_header]: key },
        body: JSON.stringify({ brief: briefInput.value.trim(), brand_text: brandText(), provider }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.status !== 202) {
        showStatus(codeMessage(body?.error?.code), { error: true });
        return;
      }
      const job = await pollJob(body.job_id);
      if (job.status === 'done' && job.result) {
        renderDraft(job.result);
        stageBox.dataset.stage = job.stage === 'copy' ? 'copy' : 'empty';
        hideStatus();
      } else {
        showStatus(codeMessage(job?.error?.code), { error: true });
      }
    } catch {
      showStatus(t('errNetwork'), { error: true });
    } finally {
      busy = false;
      submitBtn.disabled = false;
    }
  });

  $('copy-btn').addEventListener('click', async () => {
    if (!draft) return;
    const text = draftAsText(draft);
    try {
      await navigator.clipboard.writeText(text);
      showStatus(t('copied'));
    } catch {
      showStatus(t('copyFailed'), { error: true });
    }
  });

  void start();
})();
