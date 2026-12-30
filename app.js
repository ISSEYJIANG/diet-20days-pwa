/* =========================================================================
   20天穩定減脂｜智慧飲食追蹤 PWA — Main Application Logic
   Pure Vanilla JS + localStorage Offline Cache + GAS Proxy & Google Sheets Sync
   ========================================================================= */

(function () {
  'use strict';

  // -------------------- Constants & Storage Keys --------------------
  const STORAGE_KEYS = {
    STATE: 'slim20_state_v1',
    STATE_PREFIX: 'slim20_state_v1_',
    GAS_URL: 'slim20_gas_url',
    PASSCODE: 'slim20_gas_passcode',
    USER_ID: 'slim20_user_id',
    MODEL: 'slim20_gemini_model',
    CHAT: 'slim20_chat_v1',
    THEME: 'slim20_theme',
    IOS_BANNER: 'slim20_ios_banner_dismissed',
    LEGACY_API_KEY: 'slim20_gemini_key'
  };

  const USER_PRESET_LABELS = {
    octavio: 'OCTAVIO',
    wife: '老婆',
    test: '測試區',
    default: '預設'
  };

  const CATEGORIES = [
    { id: '早餐', label: '早餐', icon: '☀️', color: '#F59E0B' },
    { id: '午餐', label: '午餐', icon: '🍱', color: '#10B981' },
    { id: '晚餐', label: '晚餐', icon: '🌙', color: '#3B82F6' },
    { id: '點心', label: '點心／加餐', icon: '🍪', color: '#A855F7' }
  ];

  // MET values for reference-only bonus burn (never added back to food calorie budget)
  const ACTIVITY_TYPES = {
    walk: { id: 'walk', label: '散步 / 走路', icon: '🚶', met: 3.5 },
    yoga: { id: 'yoga', label: '瑜珈 / 伸展', icon: '🧘', met: 2.5 },
    other: { id: 'other', label: '其他運動', icon: '🏃', met: 5.5 }
  };
  const ACTIVITY_DURATIONS = [15, 30, 45, 60];

  const DEFAULT_GAS_URL =
    'https://script.google.com/macros/s/AKfycby8yn_ECqRJ41LciUEjZNlgVjQHpe2RrQxwmcQWpRksRzyP1sJ4b-wBlSJzHv9v2CGZHg/exec';
  const DEFAULT_MODEL = 'gemini-2.5-flash';
  const RING_CIRCUMFERENCE = 2 * Math.PI * 58; // r=58 => ~364.4247

  // -------------------- Date Helpers (Local Timezone Safe) --------------------
  function getLocalDateStr(date = new Date()) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function parseLocalDate(dateStr) {
    const [y, m, d] = dateStr.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function addDays(dateStr, delta) {
    const dt = parseLocalDate(dateStr);
    dt.setDate(dt.getDate() + delta);
    return getLocalDateStr(dt);
  }

  function formatDisplayDate(dateStr) {
    const today = getLocalDateStr();
    const yesterday = addDays(today, -1);
    const dt = parseLocalDate(dateStr);
    const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
    const md = `${dt.getMonth() + 1}月${dt.getDate()}日 (${weekdays[dt.getDay()]})`;
    if (dateStr === today) return `今天 · ${md}`;
    if (dateStr === yesterday) return `昨天 · ${md}`;
    return md;
  }

  function formatShortDate(dateStr) {
    const dt = parseLocalDate(dateStr);
    return `${dt.getMonth() + 1}/${dt.getDate()}`;
  }

  function getCurrentTimeStr() {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }

  function generateId(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  // -------------------- Default State --------------------
  function getDefaultPresets() {
    return [
      {
        id: 'preset_soymilk',
        name: '無糖高纖豆漿 400ml',
        category: '早餐',
        calories: 160,
        carbs: 12,
        protein: 14,
        fat: 6,
        hiddenFatRisk: '低風險：優質植物蛋白'
      },
      {
        id: 'preset_teaegg',
        name: '茶葉蛋 1 顆',
        category: '早餐',
        calories: 75,
        carbs: 1,
        protein: 7,
        fat: 5,
        hiddenFatRisk: '低風險：無額外烹調油'
      },
      {
        id: 'preset_sweetpotato',
        name: '烤地瓜 150g',
        category: '早餐',
        calories: 190,
        carbs: 44,
        protein: 2.5,
        fat: 0.3,
        hiddenFatRisk: '低風險：原型碳水無額外用油'
      },
      {
        id: 'preset_chicken',
        name: '舒肥嫩雞胸 1 份',
        category: '午餐',
        calories: 135,
        carbs: 2,
        protein: 26,
        fat: 2.5,
        hiddenFatRisk: '低風險：低油高蛋白首選'
      }
    ];
  }

  function getDefaultState() {
    return {
      profile: {
        gender: '女',
        age: 49,
        height: 155,
        weight: 56,
        calorieLimit: 1800,
        proteinTarget: 90,
        startDate: getLocalDateStr()
      },
      meals: [],
      activities: [],
      presets: getDefaultPresets(),
      lastReport: null
    };
  }

  // -------------------- App Runtime State --------------------
  let state = loadState();
  let chatHistory = loadChatHistory();
  let selectedDate = getLocalDateStr();
  let activeTab = 'overview';
  let analyticsRange = 7;
  let pendingImage = null; // { base64, mimeType, previewUrl, thumbUrl, infoText }
  const MAX_MEAL_MODAL_PHOTOS = 5;
  let pendingMealPhotos = []; // Array of { base64, mimeType, previewUrl, thumbUrl, infoText }
  let isAiLoading = false;
  let isSyncing = false;
  let isGasSettingsUnlocked = false;
  let selectedRecScene = '超商外食';
  let latestRecommendations = [];
  let latestRecommendSummary = '';
  let pendingActivityType = null;
  let mealModalMode = 'single';
  let pendingBatchItems = [];
  let selectedChatMealType = '午餐';
  let chatMealTypeManuallySet = false;
  let charts = { trend: null, macro: null, category: null };
  let toastTimer = null;

  const INVALID_USER_ID_MESSAGE =
    '尚未選擇使用者身分！請先到設定頁點選「OCTAVIO」、「老婆」或「測試區」。';
  const AUTO_PULL_COOLDOWN_MS = 30 * 1000;
  let lastCloudPullAt = 0;

  // -------------------- Persistence & GAS Config Helpers --------------------
  function sanitizeUserId(raw) {
    return String(raw || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_]/g, '')
      .slice(0, 32);
  }

  function isValidUserId(raw) {
    const cleaned = sanitizeUserId(raw);
    return Boolean(cleaned && cleaned !== 'default');
  }

  function getUserId() {
    const cleaned = sanitizeUserId(localStorage.getItem(STORAGE_KEYS.USER_ID));
    return isValidUserId(cleaned) ? cleaned : '';
  }

  function getUserDisplayLabel(uid = getUserId()) {
    const clean = sanitizeUserId(uid);
    if (!isValidUserId(clean)) return '未選擇身分';
    return USER_PRESET_LABELS[clean] || clean;
  }

  function getStateStorageKey(uid = getUserId()) {
    const clean = sanitizeUserId(uid);
    const keySuffix = isValidUserId(clean) ? clean : 'default';
    return `${STORAGE_KEYS.STATE_PREFIX}${keySuffix}`;
  }

  function ensureUserSelected({ alertUser = true, redirectToSettings = true } = {}) {
    if (isValidUserId(getUserId())) return true;
    showToast(INVALID_USER_ID_MESSAGE, 4500);
    if (alertUser) {
      alert(INVALID_USER_ID_MESSAGE);
    }
    if (redirectToSettings) {
      closeModal('mealModal');
      closeModal('presetModal');
      closeModal('recommendModal');
      isGasSettingsUnlocked = true;
      switchTab('settings');
      const uidGroup = document.getElementById('userIdPresetGroup');
      if (uidGroup) {
        uidGroup.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }
    return false;
  }

  function loadState(uid = getUserId()) {
    try {
      const cleanUid = sanitizeUserId(uid);
      let raw = localStorage.getItem(getStateStorageKey(cleanUid));
      // One-time seamless fallback for legacy single-user cache when no partition selected yet
      if (!raw && !isValidUserId(cleanUid)) {
        raw = localStorage.getItem(STORAGE_KEYS.STATE);
      }
      if (!raw) return getDefaultState();
      const parsed = JSON.parse(raw);
      const defaults = getDefaultState();
      return {
        profile: { ...defaults.profile, ...(parsed.profile || {}) },
        meals: Array.isArray(parsed.meals) ? parsed.meals : [],
        activities: Array.isArray(parsed.activities) ? parsed.activities : [],
        presets: Array.isArray(parsed.presets) ? parsed.presets : defaults.presets,
        lastReport: parsed.lastReport || null
      };
    } catch (err) {
      console.error('Failed to load state:', err);
      return getDefaultState();
    }
  }

  function saveState() {
    if (!isValidUserId(getUserId())) {
      console.warn('Blocked saveState: no valid userId selected.');
      return;
    }
    try {
      localStorage.setItem(getStateStorageKey(getUserId()), JSON.stringify(state));
    } catch (err) {
      console.error('Failed to save state:', err);
      showToast('本機儲存空間不足，建議匯出備份後清理舊對話');
    }
  }

  function loadChatHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.CHAT);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(-24) : [];
    } catch {
      return [];
    }
  }

  function saveChatHistory() {
    try {
      const trimmed = chatHistory.slice(-24).map((msg) => ({
        ...msg,
        imageBase64: undefined
      }));
      localStorage.setItem(STORAGE_KEYS.CHAT, JSON.stringify(trimmed));
    } catch (err) {
      console.warn('Chat history save trimmed due to quota:', err);
      try {
        const light = chatHistory.slice(-10).map((msg) => ({
          ...msg,
          imageBase64: undefined,
          imageThumb: undefined
        }));
        localStorage.setItem(STORAGE_KEYS.CHAT, JSON.stringify(light));
      } catch {}
    }
  }

  function getGasUrl() {
    return (localStorage.getItem(STORAGE_KEYS.GAS_URL) || DEFAULT_GAS_URL).trim();
  }

  function getPasscode() {
    return (localStorage.getItem(STORAGE_KEYS.PASSCODE) || '').trim();
  }

  function isGasConfigured() {
    return Boolean(getGasUrl() && getPasscode());
  }

  function getGeminiModel() {
    return localStorage.getItem(STORAGE_KEYS.MODEL) || DEFAULT_MODEL;
  }

  // -------------------- GAS Proxy Network Layer --------------------
  function updateSyncStatusUI(statusText, icon = '☁️', spinning = false) {
    const subtitle = document.getElementById('headerSubtitle');
    const syncIcon = document.getElementById('headerSyncIcon');
    if (subtitle && statusText) subtitle.textContent = statusText;
    if (syncIcon) {
      syncIcon.textContent = icon;
      syncIcon.classList.toggle('animate-spin', spinning);
    }
  }

  async function callGasPost(payload, customConfig = null) {
    const gasUrl = (customConfig?.gasUrl ?? getGasUrl()).trim();
    const passcode = (customConfig?.passcode ?? getPasscode()).trim();
    const userId = sanitizeUserId(customConfig?.userId ?? getUserId());
    const action = String(payload?.action || '').toLowerCase();

    if (!gasUrl || !passcode) {
      throw new Error('尚未設定 GAS 網址或專屬通關密語');
    }

    if ((action === 'sync' || action === 'ping') && !isValidUserId(userId)) {
      throw new Error(INVALID_USER_ID_MESSAGE);
    }

    // Use text/plain;charset=utf-8 to avoid browser CORS OPTIONS preflight against GAS
    const res = await fetch(gasUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...payload, passcode, userId }),
      redirect: 'follow'
    });

    const rawText = await res.text();
    let data;
    try {
      data = JSON.parse(rawText);
    } catch {
      throw new Error(`GAS 回應非預期格式（HTTP ${res.status}），請確認部署權限已設為「任何人」`);
    }

    if (!res.ok || !data.ok) {
      throw new Error(data?.error || `GAS 連線失敗（HTTP ${res.status}）`);
    }
    return data;
  }

  async function callGasGet(action = 'records', customConfig = null) {
    const gasUrl = (customConfig?.gasUrl ?? getGasUrl()).trim();
    const passcode = (customConfig?.passcode ?? getPasscode()).trim();
    const userId = sanitizeUserId(customConfig?.userId ?? getUserId());

    if (!gasUrl || !passcode) {
      throw new Error('尚未設定 GAS 網址或專屬通關密語');
    }

    if (!isValidUserId(userId)) {
      throw new Error(INVALID_USER_ID_MESSAGE);
    }

    const sep = gasUrl.includes('?') ? '&' : '?';
    const url = `${gasUrl}${sep}action=${encodeURIComponent(action)}&passcode=${encodeURIComponent(passcode)}&userId=${encodeURIComponent(userId)}`;

    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow'
    });

    const rawText = await res.text();
    let data;
    try {
      data = JSON.parse(rawText);
    } catch {
      throw new Error(`GAS 回應非預期格式（HTTP ${res.status}），請確認部署權限已設為「任何人」`);
    }

    if (!res.ok || !data.ok) {
      throw new Error(data?.error || `GAS 讀取失敗（HTTP ${res.status}）`);
    }
    return data;
  }

  async function callGeminiViaGas({ model, systemPrompt, contents, text, imageBase64, imageMime, images, weightGrams = null, mealType = null, temperature = 0.35 }) {
    const data = await callGasPost({
      action: 'analyze',
      model: model || getGeminiModel(),
      systemPrompt,
      contents,
      text,
      imageBase64,
      imageMime,
      images,
      mealType: mealType || null,
      weightGrams: normalizeWeightGrams(weightGrams),
      temperature
    });
    if (!data.text) {
      throw new Error('AI 回傳內容為空，請稍後再試');
    }
    return data.text;
  }

  function clearUnsyncedFlags(syncPayload) {
    let changed = false;
    const syncedMealIds = new Set();
    if (syncPayload?.meal?.id) syncedMealIds.add(String(syncPayload.meal.id));
    if (Array.isArray(syncPayload?.meals)) {
      syncPayload.meals.forEach((m) => {
        if (m?.id) syncedMealIds.add(String(m.id));
      });
    }
    if (syncedMealIds.size > 0 && Array.isArray(state.meals)) {
      state.meals.forEach((m) => {
        if (m && syncedMealIds.has(String(m.id)) && m._unsynced) {
          delete m._unsynced;
          changed = true;
        }
      });
    }

    const syncedActIds = new Set();
    if (syncPayload?.activity?.id) syncedActIds.add(String(syncPayload.activity.id));
    if (Array.isArray(syncPayload?.activities)) {
      syncPayload.activities.forEach((a) => {
        if (a?.id) syncedActIds.add(String(a.id));
      });
    }
    if (syncedActIds.size > 0 && Array.isArray(state.activities)) {
      state.activities.forEach((a) => {
        if (a && syncedActIds.has(String(a.id)) && a._unsynced) {
          delete a._unsynced;
          changed = true;
        }
      });
    }

    if (changed) saveState();
  }

  function normalizeRemoteMeal(m) {
    return {
      id: String(m.id || generateId('meal')),
      date: String(m.date || getLocalDateStr()),
      time: String(m.time || ''),
      category: normalizeCategory(m.category),
      name: String(m.name || '未命名餐點'),
      calories: Math.max(0, round1(m.calories)),
      carbs: Math.max(0, round1(m.carbs)),
      protein: Math.max(0, round1(m.protein)),
      fat: Math.max(0, round1(m.fat)),
      hiddenFatRisk: String(m.hiddenFatRisk || ''),
      weightGrams: normalizeWeightGrams(m.weightGrams),
      createdAt: Number(m.createdAt) || Date.now(),
      updatedAt: Number(m.updatedAt) || 0
    };
  }

  function normalizeRemoteActivity(a) {
    return {
      id: String(a.id || generateId('act')),
      date: String(a.date || getLocalDateStr()),
      time: String(a.time || ''),
      type: String(a.type || 'other'),
      label: String(a.label || '其他運動'),
      icon: String(a.icon || '🏃'),
      minutes: Math.max(0, Number(a.minutes) || 0),
      calories: Math.max(0, Math.round(Number(a.calories) || 0)),
      createdAt: Number(a.createdAt) || Date.now(),
      updatedAt: Number(a.updatedAt) || 0
    };
  }

  function mergeRecordListsUnion(localList, remoteList, normalizeFn, labelKey) {
    const byId = new Map();
    const fallbackSigToId = new Map();

    const makeSig = (item) => {
      const ts = Number(item.createdAt) || 0;
      if (!ts) return '';
      return `${item.date || ''}|${ts}|${String(item[labelKey] || '').trim()}`;
    };

    (Array.isArray(localList) ? localList : []).forEach((raw) => {
      if (!raw) return;
      const item = { ...raw };
      const key = String(item.id || '').trim() || makeSig(item);
      if (!key) return;
      byId.set(key, item);
      const sig = makeSig(item);
      if (sig) fallbackSigToId.set(sig, key);
    });

    (Array.isArray(remoteList) ? remoteList : []).forEach((raw) => {
      if (!raw) return;
      const remoteItem = normalizeFn(raw);
      const idKey = String(remoteItem.id || '').trim();
      const sig = makeSig(remoteItem);
      const matchedKey =
        (idKey && byId.has(idKey) ? idKey : '') ||
        (sig && fallbackSigToId.has(sig) ? fallbackSigToId.get(sig) : '');

      if (matchedKey) {
        const localItem = byId.get(matchedKey);
        if (localItem && localItem._unsynced) {
          // Preserve unsynced local edits/records — never silently overwrite
          return;
        }
        const localUpdated = Number(localItem?.updatedAt) || 0;
        const remoteUpdated = Number(remoteItem.updatedAt) || 0;
        if (localUpdated > 0 && remoteUpdated > 0 && localUpdated > remoteUpdated) {
          return;
        }
        byId.set(matchedKey, { ...localItem, ...remoteItem });
      } else {
        const insertKey = idKey || sig || generateId('rec');
        byId.set(insertKey, remoteItem);
        if (sig) fallbackSigToId.set(sig, insertKey);
      }
    });

    return Array.from(byId.values()).sort((a, b) => {
      const dateCmp = String(a.date || '').localeCompare(String(b.date || ''));
      if (dateCmp !== 0) return dateCmp;
      return (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0);
    });
  }

  function mergePresetsUnion(localPresets, remotePresets) {
    const merged = [];
    const seenIds = new Set();
    const seenNames = new Set();

    const addOne = (p) => {
      if (!p || !p.name) return;
      const id = String(p.id || '').trim();
      const nameKey = String(p.name).trim().toLowerCase();
      if ((id && seenIds.has(id)) || seenNames.has(nameKey)) return;
      if (id) seenIds.add(id);
      seenNames.add(nameKey);
      merged.push(p);
    };

    (Array.isArray(remotePresets) ? remotePresets : []).forEach(addOne);
    (Array.isArray(localPresets) ? localPresets : []).forEach(addOne);
    return merged;
  }

  async function syncToSheet(syncPayload, { silent = true } = {}) {
    if (!isValidUserId(getUserId())) {
      updateSyncStatusUI('未選擇身分', '⚠️', false);
      if (!silent) {
        ensureUserSelected({ alertUser: true, redirectToSettings: true });
      }
      return false;
    }

    if (!isGasConfigured()) {
      updateSyncStatusUI('本機離線快取', '💾', false);
      return false;
    }

    isSyncing = true;
    updateSyncStatusUI('同步至試算表中…', '🔄', true);
    try {
      await callGasPost({
        action: 'sync',
        ...syncPayload
      });
      clearUnsyncedFlags(syncPayload);
      updateSyncStatusUI(`雲端已同步 ${getCurrentTimeStr()}`, '☁️', false);
      if (!silent) showToast('已同步至 Google 試算表');
      return true;
    } catch (err) {
      console.warn('Cloud sync failed (kept in local cache):', err);
      updateSyncStatusUI('本機快取（待同步）', '⚠️', false);
      if (!silent) showToast(`雲端同步失敗：${err.message}`);
      return false;
    } finally {
      isSyncing = false;
    }
  }

  async function pullFromSheet({ silent = false, force = false } = {}) {
    if (!isValidUserId(getUserId())) {
      updateSyncStatusUI('未選擇身分', '⚠️', false);
      if (!silent) {
        ensureUserSelected({ alertUser: true, redirectToSettings: true });
      }
      return false;
    }

    if (!isGasConfigured()) {
      updateSyncStatusUI('本機離線快取', '💾', false);
      if (!silent) {
        showToast('請先至「設定」填寫 GAS 網址與通關密語');
        switchTab('settings');
      }
      return false;
    }

    const now = Date.now();
    if (!force && lastCloudPullAt > 0 && now - lastCloudPullAt < AUTO_PULL_COOLDOWN_MS) {
      return false;
    }

    if (isSyncing) return false;
    isSyncing = true;
    updateSyncStatusUI('拉取雲端紀錄中…', '🔄', true);

    try {
      const data = await callGasGet('records');
      const defaults = getDefaultState();

      if (Array.isArray(data.meals)) {
        state.meals = mergeRecordListsUnion(state.meals, data.meals, normalizeRemoteMeal, 'name');
      }

      if (Array.isArray(data.activities)) {
        state.activities = mergeRecordListsUnion(
          state.activities,
          data.activities,
          normalizeRemoteActivity,
          'label'
        );
      }

      if (data.profile && typeof data.profile === 'object') {
        state.profile = { ...defaults.profile, ...(state.profile || {}), ...data.profile };
      }

      if (Array.isArray(data.presets) && data.presets.length > 0) {
        state.presets = mergePresetsUnion(state.presets, data.presets);
      }

      lastCloudPullAt = Date.now();
      saveState();
      updateSyncStatusUI(`雲端已同步 ${getCurrentTimeStr()}`, '☁️', false);

      // Re-render current active view
      renderOverview();
      renderAiContextBar();
      if (activeTab === 'analytics') renderAnalytics();
      if (activeTab === 'settings') renderSettings();

      if (!silent) showToast(`已從雲端更新「${getUserDisplayLabel()}」（共 ${state.meals.length} 筆紀錄）`);
      return true;
    } catch (err) {
      console.warn('Pull from sheet failed (using local cache):', err);
      updateSyncStatusUI('離線快取模式', '💾', false);
      if (!silent) showToast(`拉取雲端失敗：${err.message}`);
      return false;
    } finally {
      isSyncing = false;
    }
  }

  function triggerAutoPullIfEligible() {
    if (document.visibilityState && document.visibilityState !== 'visible') return;
    if (!isGasConfigured() || !isValidUserId(getUserId())) return;
    if (isSyncing) return;
    if (lastCloudPullAt > 0 && Date.now() - lastCloudPullAt < AUTO_PULL_COOLDOWN_MS) return;
    pullFromSheet({ silent: true, force: false });
  }

  // -------------------- Safe HTML & Formatting --------------------
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderSafeMarkdown(text) {
    const escaped = escapeHtml(text || '').trim();
    if (!escaped) return '';

    const lines = escaped.split(/\r?\n/);
    const htmlParts = [];
    let inUl = false;
    let inOl = false;

    const closeLists = () => {
      if (inUl) { htmlParts.push('</ul>'); inUl = false; }
      if (inOl) { htmlParts.push('</ol>'); inOl = false; }
    };

    const formatInline = (line) =>
      line
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/`([^`]+)`/g, '<code class="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-sm">$1</code>');

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        closeLists();
        continue;
      }

      if (/^#{1,3}\s+/.test(line)) {
        closeLists();
        const heading = formatInline(line.replace(/^#{1,3}\s+/, ''));
        htmlParts.push(`<p class="font-bold text-slate-900 dark:text-white pt-1">${heading}</p>`);
        continue;
      }

      if (/^[-*•]\s+/.test(line)) {
        if (inOl) { htmlParts.push('</ol>'); inOl = false; }
        if (!inUl) { htmlParts.push('<ul>'); inUl = true; }
        htmlParts.push(`<li>${formatInline(line.replace(/^[-*•]\s+/, ''))}</li>`);
        continue;
      }

      if (/^\d+[.)、]\s+/.test(line)) {
        if (inUl) { htmlParts.push('</ul>'); inUl = false; }
        if (!inOl) { htmlParts.push('<ol>'); inOl = true; }
        htmlParts.push(`<li>${formatInline(line.replace(/^\d+[.)、]\s+/, ''))}</li>`);
        continue;
      }

      closeLists();
      htmlParts.push(`<p>${formatInline(line)}</p>`);
    }
    closeLists();
    return htmlParts.join('');
  }

  function formatNumber(num, decimals = 0) {
    const n = Number(num) || 0;
    if (decimals === 0) return Math.round(n).toLocaleString('zh-TW');
    return Number(n.toFixed(decimals)).toLocaleString('zh-TW');
  }

  function round1(num) {
    const n = Number(num);
    if (!Number.isFinite(n)) return 0;
    const sign = n < 0 ? -1 : 1;
    return (sign * Math.round((Math.abs(n) + Number.EPSILON) * 10)) / 10;
  }

  function normalizeWeightGrams(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return null;
    const rounded = round1(n);
    return rounded > 0 ? rounded : null;
  }

  function hasAnyValueRoundedTo1(rawValues) {
    return rawValues.some((raw) => {
      const s = String(raw ?? '').trim();
      if (s === '') return false;
      const n = Number(s);
      if (!Number.isFinite(n) || n < 0) return false;
      return Math.abs(n - round1(n)) > 1e-9;
    });
  }

  function showToast(message, durationMs = 2800) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, durationMs);
  }

  // -------------------- Theme Management --------------------
  function getSavedTheme() {
    return localStorage.getItem(STORAGE_KEYS.THEME) || 'system';
  }

  function applyTheme(choice) {
    localStorage.setItem(STORAGE_KEYS.THEME, choice);
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const isDark = choice === 'dark' || (choice === 'system' && prefersDark);

    document.documentElement.classList.toggle('dark', isDark);

    const meta = document.getElementById('themeColorMeta');
    if (meta) meta.setAttribute('content', isDark ? '#0B1117' : '#F5F7F6');

    const icon = document.getElementById('themeToggleIcon');
    if (icon) icon.textContent = isDark ? '☀️' : '🌙';

    document.querySelectorAll('.theme-choice-btn').forEach((btn) => {
      btn.classList.toggle('active-theme', btn.dataset.themeChoice === choice);
    });

    if (activeTab === 'analytics') {
      renderAnalytics();
    }
  }

  function toggleQuickTheme() {
    const isCurrentlyDark = document.documentElement.classList.contains('dark');
    applyTheme(isCurrentlyDark ? 'light' : 'dark');
  }

  // -------------------- Data Aggregation Helpers --------------------
  function getMealsByDate(dateStr) {
    return state.meals
      .filter((m) => m.date === dateStr)
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }

  function getDayTotals(dateStr) {
    const list = getMealsByDate(dateStr);
    return list.reduce(
      (acc, m) => {
        acc.calories += Number(m.calories) || 0;
        acc.carbs += Number(m.carbs) || 0;
        acc.protein += Number(m.protein) || 0;
        acc.fat += Number(m.fat) || 0;
        acc.count += 1;
        return acc;
      },
      { calories: 0, carbs: 0, protein: 0, fat: 0, count: 0 }
    );
  }

  function getJourneyDayNumber() {
    const start = parseLocalDate(state.profile.startDate || getLocalDateStr());
    const current = parseLocalDate(selectedDate);
    const diff = Math.floor((current - start) / 86400000) + 1;
    if (diff < 1) return '未開始';
    if (diff > 20) return `Day ${diff}`;
    return `Day ${diff}/20`;
  }

  function normalizeCategory(cat) {
    if (!cat) return '點心';
    const str = String(cat).trim();
    if (str.includes('早')) return '早餐';
    if (str.includes('午')) return '午餐';
    if (str.includes('晚')) return '晚餐';
    return '點心';
  }

  // -------------------- Navigation & Tab Switching --------------------
  function switchTab(tabName) {
    if (activeTab === 'settings' && tabName !== 'settings') {
      isGasSettingsUnlocked = false;
      const passEl = document.getElementById('inputPasscode');
      if (passEl) passEl.type = 'password';
    }
    activeTab = tabName;
    document.querySelectorAll('.tab-view').forEach((sec) => {
      sec.classList.toggle('hidden', sec.id !== `view-${tabName}`);
    });
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tabName);
    });

    if (tabName === 'overview') {
      renderOverview();
    } else if (tabName === 'ai') {
      if (!chatMealTypeManuallySet) {
        selectedChatMealType = guessCategoryByTime();
      }
      renderChatMealTypeSelector();
      renderAiContextBar();
      renderChatMessages();
    } else if (tabName === 'analytics') {
      renderAnalytics();
    } else if (tabName === 'settings') {
      renderSettings();
    }

    if (tabName !== 'ai') {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }

  // -------------------- Header & Overview Rendering --------------------
  function renderHeader() {
    const dayBadge = document.getElementById('headerDayBadge');
    if (dayBadge) dayBadge.textContent = getJourneyDayNumber();

    const uid = getUserId();
    const label = getUserDisplayLabel(uid);
    const userBadge = document.getElementById('headerUserBadge');
    const syncMeta = document.getElementById('overviewSyncMeta');

    if (userBadge) {
      const hasValidUid = isValidUserId(uid);
      const isTest = uid === 'test';
      if (!hasValidUid) {
        userBadge.innerHTML = `<span>⚠️</span><span>尚未選擇身分（點此設定）</span>`;
        userBadge.className =
          'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-bold bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-300 cursor-pointer';
      } else {
        userBadge.innerHTML = isTest
          ? `<span>🧪</span><span>目前分流：${escapeHtml(label)}</span>`
          : `<span>👤</span><span>目前分流：${escapeHtml(label)}</span>`;
        userBadge.className = isTest
          ? 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-bold bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800/70 text-amber-700 dark:text-amber-300'
          : 'inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-sm font-semibold bg-white dark:bg-[#141D26] border border-slate-200/80 dark:border-slate-800 text-slate-600 dark:text-slate-300';
      }
    }
    if (syncMeta) {
      syncMeta.textContent = isValidUserId(uid) ? `Meals_${uid}` : '未綁定分頁';
    }
  }

  function renderOverview() {
    renderHeader();

    const todayStr = getLocalDateStr();
    const limit = Math.max(1, Number(state.profile.calorieLimit) || 1800);
    const proteinTarget = Math.max(1, Number(state.profile.proteinTarget) || 90);
    const totals = getDayTotals(selectedDate);

    // Date bar
    document.getElementById('selectedDateLabel').textContent = formatDisplayDate(selectedDate);
    document.getElementById('datePickerInput').value = selectedDate;
    document.getElementById('btnJumpToday').classList.toggle('hidden', selectedDate === todayStr);

    // Calorie Ring & Budget
    const consumed = Math.round(totals.calories);
    const remaining = limit - consumed;
    const ratio = Math.min(consumed / limit, 1);
    const offset = RING_CIRCUMFERENCE * (1 - ratio);

    const ring = document.getElementById('calorieRingProgress');
    ring.style.strokeDasharray = `${RING_CIRCUMFERENCE}`;
    ring.style.strokeDashoffset = `${offset}`;

    const badge = document.getElementById('calorieStatusBadge');
    const remLabel = document.getElementById('remainingLabel');
    const remVal = document.getElementById('remainingCalories');

    if (consumed === 0) {
      ring.setAttribute('stroke', '#10B981');
      remLabel.textContent = '剩餘額度';
      remVal.textContent = formatNumber(limit);
      remVal.className = 'text-[28px] font-extrabold tracking-tight tabular-nums text-slate-900 dark:text-white leading-tight mt-0.5';
      badge.textContent = '尚未開始記錄';
      badge.className = 'inline-flex items-center px-2.5 py-0.5 rounded-full text-sm font-semibold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300';
    } else if (remaining >= limit * 0.15) {
      ring.setAttribute('stroke', '#10B981');
      remLabel.textContent = '剩餘額度';
      remVal.textContent = formatNumber(remaining);
      remVal.className = 'text-[28px] font-extrabold tracking-tight tabular-nums text-emerald-600 dark:text-emerald-400 leading-tight mt-0.5';
      badge.textContent = '穩健控制中';
      badge.className = 'inline-flex items-center px-2.5 py-0.5 rounded-full text-sm font-semibold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300';
    } else if (remaining >= 0) {
      ring.setAttribute('stroke', '#F59E0B');
      remLabel.textContent = '剩餘額度';
      remVal.textContent = formatNumber(remaining);
      remVal.className = 'text-[28px] font-extrabold tracking-tight tabular-nums text-amber-600 dark:text-amber-400 leading-tight mt-0.5';
      badge.textContent = '接近每日上限';
      badge.className = 'inline-flex items-center px-2.5 py-0.5 rounded-full text-sm font-semibold bg-amber-50 text-amber-700 dark:bg-amber-950/70 dark:text-amber-300';
    } else {
      ring.setAttribute('stroke', '#F43F5E');
      remLabel.textContent = '超出額度';
      remVal.textContent = `+${formatNumber(Math.abs(remaining))}`;
      remVal.className = 'text-[28px] font-extrabold tracking-tight tabular-nums text-rose-600 dark:text-rose-400 leading-tight mt-0.5';
      badge.textContent = '微幅超標 · 下餐調整';
      badge.className = 'inline-flex items-center px-2.5 py-0.5 rounded-full text-sm font-semibold bg-rose-50 text-rose-700 dark:bg-rose-950/70 dark:text-rose-300';
    }

    document.getElementById('consumedCalories').textContent = formatNumber(consumed);
    document.getElementById('calorieLimitDisplay').textContent = formatNumber(limit);

    // Protein Bar
    const proteinVal = Number(totals.protein.toFixed(1));
    const proteinPct = Math.round((proteinVal / proteinTarget) * 100);
    const proteinRemaining = Math.max(0, Number((proteinTarget - proteinVal).toFixed(1)));

    document.getElementById('proteinConsumed').textContent = formatNumber(proteinVal, 1);
    document.getElementById('proteinTargetDisplay').textContent = formatNumber(proteinTarget);
    document.getElementById('proteinPct').textContent = `(${proteinPct}%)`;
    document.getElementById('proteinProgressBar').style.width = `${Math.min(100, proteinPct)}%`;

    const proteinHint = document.getElementById('proteinHint');
    if (proteinVal >= proteinTarget) {
      proteinHint.textContent = `🎉 太棒了！今日蛋白質已達標（${formatNumber(proteinVal, 1)}g）`;
    } else {
      proteinHint.textContent = `距離今日目標還差 ${formatNumber(proteinRemaining, 1)}g 蛋白質`;
    }

    // 3 Macros
    document.getElementById('totalCarbs').textContent = formatNumber(totals.carbs, 1);
    document.getElementById('totalProtein').textContent = formatNumber(totals.protein, 1);
    document.getElementById('totalFat').textContent = formatNumber(totals.fat, 1);

    renderTodayActivityCard();
    renderQuickPresetsStrip();
    renderMealsList();
  }

  // -------------------- Daily Light Activity (Reference Bonus Only) --------------------
  function estimateActivityBurn(typeId, minutes) {
    const info = ACTIVITY_TYPES[typeId] || ACTIVITY_TYPES.other;
    const weightKg = Math.max(30, Number(state.profile.weight) || 56);
    // Standard MET formula: MET * weight(kg) * duration(hr)
    return Math.max(1, Math.round(info.met * weightKg * (minutes / 60)));
  }

  function getActivitiesByDate(dateStr) {
    return (state.activities || [])
      .filter((a) => a.date === dateStr)
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }

  function renderTodayActivityCard() {
    const list = getActivitiesByDate(selectedDate);
    const totalMinutes = list.reduce((sum, a) => sum + (Number(a.minutes) || 0), 0);
    const totalBurn = list.reduce((sum, a) => sum + (Number(a.calories) || 0), 0);

    const summaryEl = document.getElementById('todayActivitySummary');
    const listEl = document.getElementById('todayActivityList');
    if (!summaryEl || !listEl) return;

    if (list.length === 0) {
      summaryEl.innerHTML = '選一項紀錄今日活動，作為減脂額外加分！';
      listEl.classList.add('hidden');
      listEl.innerHTML = '';
    } else {
      summaryEl.innerHTML = `今日累積 <strong class="text-slate-900 dark:text-white tabular-nums">${totalMinutes} 分鐘</strong> · 參考消耗 <strong class="text-teal-600 dark:text-teal-400 tabular-nums">+${formatNumber(totalBurn)} kcal</strong>`;
      listEl.classList.remove('hidden');
      listEl.innerHTML = list
        .map(
          (a) => `
          <div class="flex items-center justify-between gap-2 rounded-xl bg-slate-50 dark:bg-[#0E151D] px-3 py-2">
            <div class="flex items-center gap-2 min-w-0">
              <span class="text-lg leading-none">${escapeHtml(a.icon || '🏃')}</span>
              <div class="min-w-0">
                <p class="text-[15px] font-bold text-slate-800 dark:text-slate-100 truncate">${escapeHtml(a.label)} · ${a.minutes} 分鐘</p>
                <p class="text-sm text-teal-600 dark:text-teal-400 tabular-nums">參考消耗 +${formatNumber(a.calories)} kcal${a.time ? ` · ${escapeHtml(a.time)}` : ''}</p>
              </div>
            </div>
            <button type="button" data-delete-activity="${escapeHtml(a.id)}" aria-label="刪除活動紀錄"
              class="w-9 h-9 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-rose-600 text-sm font-bold flex items-center justify-center shrink-0 transition">✕</button>
          </div>
        `
        )
        .join('');
    }

    renderActivityDurationPanel();
  }

  function renderActivityDurationPanel() {
    const panel = document.getElementById('activityDurationPanel');
    const titleEl = document.getElementById('activityDurationTitle');
    const btnsEl = document.getElementById('activityDurationButtons');
    if (!panel || !titleEl || !btnsEl) return;

    document.querySelectorAll('#activityTypeGroup .activity-btn').forEach((btn) => {
      btn.classList.toggle('active-activity', btn.dataset.activityType === pendingActivityType);
    });

    if (!pendingActivityType || !ACTIVITY_TYPES[pendingActivityType]) {
      panel.classList.add('hidden');
      return;
    }

    const info = ACTIVITY_TYPES[pendingActivityType];
    const weightKg = Math.max(30, Number(state.profile.weight) || 56);
    titleEl.textContent = `${info.icon} ${info.label}（依 ${weightKg}kg 估算）`;
    btnsEl.innerHTML = ACTIVITY_DURATIONS.map((mins) => {
      const kcal = estimateActivityBurn(pendingActivityType, mins);
      return `
        <button type="button" data-activity-min="${mins}"
          class="h-12 px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:border-teal-500 active:scale-[0.97] flex items-center justify-between gap-1 transition">
          <span class="text-base font-bold text-slate-900 dark:text-white">${mins} 分鐘</span>
          <span class="text-sm font-semibold text-teal-600 dark:text-teal-400 tabular-nums">約 ${kcal} 卡</span>
        </button>
      `;
    }).join('');
    panel.classList.remove('hidden');
  }

  function addActivityRecord(typeId, minutes) {
    if (!ensureUserSelected()) return;
    const info = ACTIVITY_TYPES[typeId] || ACTIVITY_TYPES.other;
    const kcal = estimateActivityBurn(typeId, minutes);
    const nowTs = Date.now();
    const entry = {
      id: generateId('act'),
      date: selectedDate,
      time: getCurrentTimeStr(),
      type: info.id,
      label: info.label,
      icon: info.icon,
      minutes: Number(minutes) || 30,
      calories: kcal,
      createdAt: nowTs,
      updatedAt: nowTs,
      _unsynced: true
    };
    if (!Array.isArray(state.activities)) state.activities = [];
    state.activities.push(entry);
    pendingActivityType = null;
    saveState();
    // NOTE: Strictly NEVER modifies calorieLimit, consumedCalories, or remainingCalories!
    renderTodayActivityCard();
    syncToSheet({ operation: 'upsert_workout', activity: entry }, { silent: true });
    showToast(`已紀錄「${info.label} ${minutes}分」（參考消耗 +${kcal} kcal，不回補額度）`);
  }

  function deleteActivityById(id) {
    if (!ensureUserSelected()) return;
    state.activities = (state.activities || []).filter((a) => a.id !== id);
    saveState();
    renderTodayActivityCard();
    syncToSheet({ operation: 'delete_workout', activityId: id }, { silent: true });
    showToast('已刪除該筆活動紀錄');
  }

  function renderQuickPresetsStrip() {
    const strip = document.getElementById('quickPresetsStrip');
    const section = document.getElementById('quickPresetsSection');
    if (!state.presets.length) {
      section.classList.add('hidden');
      return;
    }
    section.classList.remove('hidden');
    strip.innerHTML = state.presets
      .map(
        (p) => `
        <button type="button" data-quick-preset="${escapeHtml(p.id)}"
          class="shrink-0 px-3.5 py-2.5 rounded-xl bg-white dark:bg-[#141D26] border border-slate-200/80 dark:border-slate-800 hover:border-emerald-400 active:scale-95 transition text-left shadow-xs">
          <div class="text-[15px] font-bold text-slate-800 dark:text-slate-100 flex items-center gap-1">
            <span class="text-emerald-500">＋</span>
            <span class="max-w-[165px] truncate">${escapeHtml(p.name)}</span>
          </div>
          <div class="text-sm text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
            ${formatNumber(p.calories, 1)} kcal · 蛋 ${formatNumber(p.protein, 1)}g${Number(p.weightGrams) > 0 ? ` · ${formatNumber(p.weightGrams, 1)}g` : ''}
          </div>
        </button>
      `
      )
      .join('');
  }

  function isMealInPresets(name) {
    const target = String(name || '').trim().toLowerCase();
    if (!target) return false;
    return state.presets.some((p) => String(p.name || '').trim().toLowerCase() === target);
  }

  function addMealToPresets(source) {
    if (!ensureUserSelected()) return false;
    const name = String(source?.name || '').trim();
    if (!name) {
      showToast('請先輸入餐點名稱');
      return false;
    }

    const wasRounded = hasAnyValueRoundedTo1([
      source.weightGrams,
      source.calories,
      source.protein,
      source.carbs,
      source.fat
    ]);
    const roundNote = wasRounded ? '（數值已四捨五入調整至小數點後 1 位）' : '';

    const presetData = {
      name,
      category: normalizeCategory(source.category || guessCategoryByTime()),
      weightGrams: normalizeWeightGrams(source.weightGrams),
      calories: Math.max(0, round1(source.calories)),
      carbs: Math.max(0, round1(source.carbs)),
      protein: Math.max(0, round1(source.protein)),
      fat: Math.max(0, round1(source.fat)),
      hiddenFatRisk: String(source.hiddenFatRisk || '').trim()
    };

    const existingIdx = state.presets.findIndex(
      (p) => String(p.name || '').trim().toLowerCase() === name.toLowerCase()
    );

    if (existingIdx !== -1) {
      if (!confirm(`常吃餐點庫已有「${name}」，要以這筆數值覆蓋更新嗎？`)) {
        return false;
      }
      state.presets[existingIdx] = { ...state.presets[existingIdx], ...presetData };
      saveState();
      renderQuickPresetsStrip();
      renderPresetsList();
      renderMealsList();
      syncToSheet({ operation: 'config_only', presets: state.presets }, { silent: true });
      showToast(`已更新常吃餐點快記：「${name}」${roundNote}`, wasRounded ? 3800 : 2800);
      return true;
    }

    state.presets.unshift({
      id: generateId('preset'),
      ...presetData
    });
    saveState();
    renderQuickPresetsStrip();
    renderPresetsList();
    renderMealsList();
    syncToSheet({ operation: 'config_only', presets: state.presets }, { silent: true });
    showToast(`已加入常吃餐點快記：「${name}」${roundNote}`, wasRounded ? 3800 : 2800);
    return true;
  }

  function renderMealsList() {
    const container = document.getElementById('mealsContainer');
    const dayMeals = getMealsByDate(selectedDate);
    document.getElementById('dailyMealCount').textContent = `共 ${dayMeals.length} 筆紀錄`;

    container.innerHTML = CATEGORIES.map((cat) => {
      const items = dayMeals.filter((m) => normalizeCategory(m.category) === cat.id);
      const subCal = items.reduce((sum, m) => sum + (Number(m.calories) || 0), 0);

      const itemsHtml = items.length
        ? items
            .map((m) => {
              const fatNote = (m.hiddenFatRisk || '').trim();
              const isHighFat = /高|炸|裹粉|沙拉醬|滷汁|偏油|多油/.test(fatNote);
              return `
                <div class="py-3.5 first:pt-2.5 last:pb-1 border-t border-slate-100 dark:border-slate-800/80 flex items-start justify-between gap-2.5">
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-2 flex-wrap">
                      <p class="text-base font-bold text-slate-900 dark:text-white leading-snug">${escapeHtml(m.name)}</p>
                      ${Number(m.weightGrams) > 0 ? `<span class="text-sm font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">⚖️ ${formatNumber(m.weightGrams, 1)}g</span>` : ''}
                      ${m.time ? `<span class="text-sm text-slate-400 tabular-nums">${escapeHtml(m.time)}</span>` : ''}
                    </div>
                    <p class="text-sm text-slate-500 dark:text-slate-400 tabular-nums mt-1">
                      碳 ${formatNumber(m.carbs, 1)}g · 蛋 ${formatNumber(m.protein, 1)}g · 脂 ${formatNumber(m.fat, 1)}g
                    </p>
                    ${
                      fatNote
                        ? `<p class="mt-1.5 inline-flex items-center gap-1 text-sm px-2.5 py-0.5 rounded-lg ${
                            isHighFat
                              ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
                              : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                          }"><span>🫧</span><span>${escapeHtml(fatNote)}</span></p>`
                        : ''
                    }
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    <div class="text-right mr-1">
                      <span class="text-lg font-extrabold tabular-nums text-slate-900 dark:text-white leading-tight">${formatNumber(m.calories, 1)}</span>
                      <span class="block text-sm text-slate-400 leading-tight">kcal</span>
                    </div>
                    <button type="button" data-fav-meal="${escapeHtml(m.id)}" aria-label="加入常吃餐點快記" title="${isMealInPresets(m.name) ? '已在常吃餐點快記（點擊可更新）' : '加入常吃餐點快記'}"
                      class="w-9 h-9 rounded-lg ${isMealInPresets(m.name) ? 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/60 text-amber-500' : 'bg-slate-100 hover:bg-amber-50 dark:bg-slate-800 dark:hover:bg-amber-950/50 text-slate-400 hover:text-amber-500'} text-base flex items-center justify-center transition">${isMealInPresets(m.name) ? '★' : '☆'}</button>
                    <button type="button" data-edit-meal="${escapeHtml(m.id)}" aria-label="編輯餐點"
                      class="w-9 h-9 rounded-lg bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-base flex items-center justify-center transition">✏️</button>
                    <button type="button" data-delete-meal="${escapeHtml(m.id)}" aria-label="刪除餐點"
                      class="w-9 h-9 rounded-lg bg-slate-100 hover:bg-rose-100 dark:bg-slate-800 dark:hover:bg-rose-950/70 text-base flex items-center justify-center transition">🗑️</button>
                  </div>
                </div>
              `;
            })
            .join('')
        : `<p class="pt-2.5 pb-1 text-sm text-slate-400 dark:text-slate-500 border-t border-slate-100 dark:border-slate-800/80">尚無紀錄</p>`;

      return `
        <div class="card px-4 py-3.5">
          <div class="flex items-center justify-between gap-2 pb-2">
            <div class="flex items-center gap-2">
              <span class="text-lg leading-none">${cat.icon}</span>
              <h3 class="text-[17px] font-bold text-slate-900 dark:text-white">${cat.label}</h3>
            </div>
            <div class="flex items-center gap-2">
              <span class="text-[15px] font-bold tabular-nums text-slate-600 dark:text-slate-300">${formatNumber(subCal)} kcal</span>
              <button type="button" data-add-cat="${cat.id}" aria-label="新增${cat.label}"
                class="w-9 h-9 rounded-lg bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/60 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 text-lg font-bold flex items-center justify-center active:scale-95 transition">＋</button>
            </div>
          </div>
          <div>${itemsHtml}</div>
        </div>
      `;
    }).join('');
  }

  // -------------------- Meal CRUD & Modal --------------------
  function openModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(modalId) {
    const el = document.getElementById(modalId);
    if (el) el.classList.add('hidden');
    if (modalId === 'mealModal') {
      clearMealModalPhotos();
    }
  }

  function renderMealModalPhotos() {
    const bar = document.getElementById('mealPhotoPreviewBar');
    const list = document.getElementById('mealPhotoPreviewList');
    if (!bar || !list) return;

    if (!pendingMealPhotos.length) {
      bar.classList.add('hidden');
      list.innerHTML = '';
      return;
    }

    bar.classList.remove('hidden');
    list.innerHTML = pendingMealPhotos
      .map(
        (photo, idx) => `
        <div class="meal-photo-thumb">
          <img src="${photo.thumbUrl || photo.previewUrl}" alt="餐點照片 ${idx + 1}" />
          <button type="button" data-remove-meal-photo="${idx}" aria-label="移除第 ${idx + 1} 張照片" class="meal-photo-remove-btn">×</button>
        </div>
      `
      )
      .join('');
  }

  function clearMealModalPhotos() {
    pendingMealPhotos = [];
    const camInput = document.getElementById('mealCameraInput');
    const galInput = document.getElementById('mealGalleryInput');
    if (camInput) camInput.value = '';
    if (galInput) galInput.value = '';
    renderMealModalPhotos();
  }

  function removeMealModalPhoto(idx) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= pendingMealPhotos.length) return;
    pendingMealPhotos.splice(idx, 1);
    renderMealModalPhotos();
  }

  async function handleMealModalPhotoFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && (!f.type || f.type.startsWith('image/')));
    if (!files.length) return;

    const remainingSlots = MAX_MEAL_MODAL_PHOTOS - pendingMealPhotos.length;
    if (remainingSlots <= 0) {
      showToast(`最多可同時附上 ${MAX_MEAL_MODAL_PHOTOS} 張照片，請先移除不需要的照片`);
      return;
    }

    const truncated = files.length > remainingSlots;
    const toProcess = files.slice(0, remainingSlots);
    const btnTake = document.getElementById('btnMealTakePhoto');
    const btnUpload = document.getElementById('btnMealUploadPhotos');
    if (btnTake) btnTake.disabled = true;
    if (btnUpload) btnUpload.disabled = true;

    try {
      showToast(toProcess.length > 1 ? `正在壓縮 ${toProcess.length} 張照片…` : '正在壓縮照片…');
      let addedCount = 0;
      for (const file of toProcess) {
        try {
          const compressed = await compressImageFile(file);
          pendingMealPhotos.push(compressed);
          addedCount += 1;
        } catch (err) {
          console.error('Meal modal image compress failed:', err);
        }
      }

      renderMealModalPhotos();

      if (addedCount === 0) {
        showToast('照片處理失敗，請重新選取');
      } else if (truncated) {
        showToast(`已加入 ${addedCount} 張照片（上限 ${MAX_MEAL_MODAL_PHOTOS} 張）`);
      } else {
        showToast(`已加入 ${addedCount} 張照片（共 ${pendingMealPhotos.length} 張），點「✨ AI 估算」即可辨識`);
      }
    } finally {
      if (btnTake) btnTake.disabled = false;
      if (btnUpload) btnUpload.disabled = false;
    }
  }

  function setMealNutritionFieldsVisible(visible) {
    const fieldsEl = document.getElementById('mealNutritionFields');
    const toggleBtn = document.getElementById('btnToggleNutritionFields');
    if (!fieldsEl || !toggleBtn) return;
    fieldsEl.classList.toggle('hidden', !visible);
    toggleBtn.innerHTML = visible
      ? '<span>收合營養數值欄位 ▴</span>'
      : '<span>✏️ 或自行輸入營養標示數字 ▾</span>';
  }

  function setMealModalMode(mode) {
    mealModalMode = mode === 'batch' ? 'batch' : 'single';
    document.querySelectorAll('#mealModeTabs .meal-mode-btn').forEach((btn) => {
      btn.classList.toggle('active-mode', btn.dataset.mealMode === mealModalMode);
    });
    const singlePanel = document.getElementById('mealSinglePanel');
    const batchPanel = document.getElementById('mealBatchPanel');
    if (singlePanel) singlePanel.classList.toggle('hidden', mealModalMode !== 'single');
    if (batchPanel) batchPanel.classList.toggle('hidden', mealModalMode !== 'batch');
  }

  function resetSingleMealFields() {
    document.getElementById('mealFormId').value = '';
    document.getElementById('mealFormName').value = '';
    document.getElementById('mealFormWeight').value = '';
    document.getElementById('mealFormCalories').value = '';
    document.getElementById('mealFormProtein').value = 0;
    document.getElementById('mealFormCarbs').value = 0;
    document.getElementById('mealFormFat').value = 0;
    document.getElementById('mealFormHiddenFat').value = '';
    clearMealModalPhotos();
    const tipBox = document.getElementById('mealAiTipBox');
    if (tipBox) {
      tipBox.classList.add('hidden');
      tipBox.innerHTML = '';
    }
    setMealNutritionFieldsVisible(false);
  }

  function resetBatchMealFields() {
    pendingBatchItems = [];
    const batchInput = document.getElementById('mealBatchInput');
    if (batchInput) batchInput.value = '';
    const resBox = document.getElementById('mealBatchResults');
    if (resBox) resBox.classList.add('hidden');
    const tipEl = document.getElementById('mealBatchSummaryTip');
    if (tipEl) {
      tipEl.classList.add('hidden');
      tipEl.textContent = '';
    }
    const listEl = document.getElementById('mealBatchList');
    if (listEl) listEl.innerHTML = '';
  }

  function openMealModal(meal = null, defaultCat = null) {
    if (!ensureUserSelected()) return;
    const isEdit = Boolean(meal);
    clearMealModalPhotos();
    document.getElementById('mealModalTitle').textContent = isEdit ? '編輯餐點紀錄' : '新增餐點';
    document.getElementById('mealFormDate').value = isEdit ? meal.date : selectedDate;
    document.getElementById('mealFormCategory').value = isEdit
      ? normalizeCategory(meal.category)
      : defaultCat || guessCategoryByTime();

    const modeTabs = document.getElementById('mealModeTabs');
    const btnSaveAndNext = document.getElementById('btnSaveAndNext');
    const btnCancelSingle = document.getElementById('btnMealCancelSingle');
    const btnSaveSingle = document.getElementById('btnSaveSingleMeal');
    const btnAddToPresets = document.getElementById('btnAddMealToPresets');

    if (isEdit) {
      modeTabs.classList.add('hidden');
      setMealModalMode('single');
      btnSaveAndNext.classList.add('hidden');
      btnCancelSingle.classList.remove('hidden');
      if (btnAddToPresets) btnAddToPresets.classList.remove('hidden');
      btnSaveSingle.textContent = '儲存修改';

      document.getElementById('mealFormId').value = meal.id;
      document.getElementById('mealFormName').value = meal.name;
      const normalizedWeight = normalizeWeightGrams(meal.weightGrams);
      document.getElementById('mealFormWeight').value = normalizedWeight !== null ? normalizedWeight : '';
      document.getElementById('mealFormCalories').value = Math.max(0, round1(meal.calories));
      document.getElementById('mealFormProtein').value = Math.max(0, round1(meal.protein));
      document.getElementById('mealFormCarbs').value = Math.max(0, round1(meal.carbs));
      document.getElementById('mealFormFat').value = Math.max(0, round1(meal.fat));
      document.getElementById('mealFormHiddenFat').value = meal.hiddenFatRisk || '';
      const tipBox = document.getElementById('mealAiTipBox');
      if (tipBox) {
        tipBox.classList.add('hidden');
        tipBox.innerHTML = '';
      }
      setMealNutritionFieldsVisible(true);
    } else {
      modeTabs.classList.remove('hidden');
      setMealModalMode('single');
      btnSaveAndNext.classList.remove('hidden');
      btnCancelSingle.classList.add('hidden');
      if (btnAddToPresets) btnAddToPresets.classList.add('hidden');
      btnSaveSingle.textContent = '儲存';

      resetSingleMealFields();
      resetBatchMealFields();
    }

    openModal('mealModal');
  }

  function saveSingleMealFromForm({ keepOpenForNext = false } = {}) {
    if (!ensureUserSelected()) return false;
    const id = document.getElementById('mealFormId').value;
    const nameVal = document.getElementById('mealFormName').value.trim();
    const rawCal = document.getElementById('mealFormCalories').value.trim();

    if (!nameVal) {
      showToast('請輸入餐點名稱');
      document.getElementById('mealFormName').focus();
      return false;
    }

    if (rawCal === '' || Number.isNaN(Number(rawCal))) {
      setMealNutritionFieldsVisible(true);
      showToast('請先點「✨ AI 估算」或輸入熱量數字');
      document.getElementById('mealFormCalories').focus();
      return false;
    }

    const rawWeightVal = (document.getElementById('mealFormWeight')?.value || '').trim();
    const rawProtein = document.getElementById('mealFormProtein').value;
    const rawCarbs = document.getElementById('mealFormCarbs').value;
    const rawFat = document.getElementById('mealFormFat').value;
    const wasRounded = hasAnyValueRoundedTo1([rawWeightVal, rawCal, rawProtein, rawCarbs, rawFat]);
    const roundNote = wasRounded ? '（數值已四捨五入調整至小數點後 1 位）' : '';
    const weightGrams = rawWeightVal !== '' ? normalizeWeightGrams(rawWeightVal) : null;

    const payload = {
      date: document.getElementById('mealFormDate').value || selectedDate,
      category: document.getElementById('mealFormCategory').value,
      name: nameVal,
      calories: Math.max(0, round1(rawCal)),
      protein: Math.max(0, round1(rawProtein)),
      carbs: Math.max(0, round1(rawCarbs)),
      fat: Math.max(0, round1(rawFat)),
      hiddenFatRisk: document.getElementById('mealFormHiddenFat').value.trim(),
      weightGrams
    };

    if (id) {
      const idx = state.meals.findIndex((m) => m.id === id);
      if (idx !== -1) {
        state.meals[idx] = { ...state.meals[idx], ...payload, updatedAt: Date.now(), _unsynced: true };
        saveState();
        selectedDate = payload.date;
        renderOverview();
        showToast(`已更新餐點紀錄${roundNote}`, wasRounded ? 3800 : 2800);
        syncToSheet({ operation: 'upsert', meal: state.meals[idx] }, { silent: true });
      }
      closeModal('mealModal');
      return true;
    }

    selectedDate = payload.date;
    const created = addMealRecord(payload);
    if (!created) return false;

    if (keepOpenForNext) {
      // Preserve same Date & Category; clear name, weight & nutrition to avoid mis-carrying previous grams
      resetSingleMealFields();
      showToast(`已儲存「${nameVal}」${roundNote}！請繼續記下一筆`, wasRounded ? 3800 : 2800);
      document.getElementById('mealFormName').focus();
    } else {
      showToast(`已儲存「${nameVal}」${roundNote}`, wasRounded ? 3800 : 2800);
      closeModal('mealModal');
    }
    return true;
  }

  function renderBatchPreviewList() {
    const listEl = document.getElementById('mealBatchList');
    const totalsBar = document.getElementById('mealBatchTotalsBar');
    const commitBtn = document.getElementById('btnCommitBatchMeals');
    const category = document.getElementById('mealFormCategory').value || '午餐';
    if (!listEl || !totalsBar || !commitBtn) return;

    listEl.innerHTML = pendingBatchItems
      .map(
        (item, idx) => `
        <label class="flex items-start gap-3 rounded-xl border p-3 cursor-pointer transition ${
          item.checked
            ? 'bg-white dark:bg-[#0E151D] border-emerald-200/90 dark:border-emerald-800/70'
            : 'bg-slate-50/70 dark:bg-slate-900/50 border-slate-200/60 dark:border-slate-800 opacity-55'
        }">
          <input type="checkbox" data-batch-check="${idx}" ${item.checked ? 'checked' : ''}
            class="mt-1 w-5 h-5 rounded accent-emerald-500 shrink-0 cursor-pointer" />
          <div class="flex-1 min-w-0">
            <div class="flex items-start justify-between gap-2">
              <p class="text-base font-bold text-slate-900 dark:text-white leading-snug">${escapeHtml(item.name)}</p>
              <span class="text-lg font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400 whitespace-nowrap shrink-0">${formatNumber(item.calories, 1)} <span class="text-sm font-normal text-slate-400">kcal</span></span>
            </div>
            <p class="text-sm text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
              蛋 ${formatNumber(item.protein, 1)}g · 碳 ${formatNumber(item.carbs, 1)}g · 脂 ${formatNumber(item.fat, 1)}g
            </p>
            ${
              item.tip
                ? `<p class="text-sm text-amber-700 dark:text-amber-300 mt-1 leading-snug">🫧 ${escapeHtml(item.tip)}</p>`
                : ''
            }
          </div>
        </label>
      `
      )
      .join('');

    const checked = pendingBatchItems.filter((it) => it.checked);
    const sumCal = checked.reduce((s, it) => s + (Number(it.calories) || 0), 0);
    const sumProt = checked.reduce((s, it) => s + (Number(it.protein) || 0), 0);

    totalsBar.innerHTML = `
      <span>已勾選 ${checked.length} 項</span>
      <span class="text-emerald-600 dark:text-emerald-400">${formatNumber(sumCal)} kcal · 蛋 ${formatNumber(sumProt, 1)}g</span>
    `;

    commitBtn.disabled = checked.length === 0;
    const catLabel = category === '點心' ? '點心／加餐' : category;
    commitBtn.textContent = checked.length > 0
      ? `＋ 全部加入「${catLabel}」（${checked.length} 筆）`
      : '請至少勾選 1 個項目';
  }

  async function analyzeBatchMealWithAi() {
    if (!ensureUserSelected()) return;
    const inputEl = document.getElementById('mealBatchInput');
    const batchText = (inputEl.value || '').trim();
    const mealType = document.getElementById('mealFormCategory').value || '午餐';

    if (!batchText) {
      showToast('請先輸入整餐餐點內容');
      inputEl.focus();
      return;
    }

    if (!isGasConfigured()) {
      closeModal('mealModal');
      showToast('請先至「設定」輸入專屬通關密語');
      switchTab('settings');
      const focusTarget = getGasUrl() ? 'inputPasscode' : 'inputGasUrl';
      document.getElementById(focusTarget).focus();
      return;
    }

    const btn = document.getElementById('btnAiAnalyzeBatch');
    const resultsBox = document.getElementById('mealBatchResults');
    const tipEl = document.getElementById('mealBatchSummaryTip');
    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span>⏳</span><span>AI 正在拆解整餐細項…</span>';

    try {
      const presetsHint = state.presets.length
        ? state.presets
            .map((f) => `- ${f.name}：${f.calories} kcal（碳${f.carbs}g/蛋${f.protein}g/脂${f.fat}g）`)
            .join('\n')
        : '';

      const data = await callGasPost({
        action: 'analyzeBatch',
        text: batchText,
        mealType,
        presetsHint,
        model: getGeminiModel()
      });

      const list = Array.isArray(data.items) ? data.items : [];
      if (!list.length) {
        throw new Error('AI 未拆解出食物項目，請補充更明確的餐點內容');
      }

      pendingBatchItems = list.map((it) => ({
        name: String(it.name || '未命名食物').trim(),
        calories: Math.max(0, round1(it.calories)),
        protein: Math.max(0, round1(it.protein)),
        carbs: Math.max(0, round1(it.carbs)),
        fat: Math.max(0, round1(it.fat)),
        tip: String(it.tip || '').trim(),
        checked: true
      }));

      if (data.summary && tipEl) {
        tipEl.innerHTML = `<strong>💡 整餐小提醒：</strong>${escapeHtml(data.summary)}`;
        tipEl.classList.remove('hidden');
      } else if (tipEl) {
        tipEl.classList.add('hidden');
      }

      resultsBox.classList.remove('hidden');
      renderBatchPreviewList();
      resultsBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      showToast(`✨ 已拆解為 ${pendingBatchItems.length} 筆細項，確認勾選後即可加入`);
    } catch (err) {
      console.error('Batch analyze error:', err);
      resultsBox.classList.remove('hidden');
      if (tipEl) {
        tipEl.innerHTML = `⚠️ 拆解失敗：${escapeHtml(err.message)}<br/><span class="text-sm opacity-85">提醒：請確認已在 Google Apps Script 更新部署最新版 Code.gs。</span>`;
        tipEl.classList.remove('hidden');
      }
      pendingBatchItems = [];
      document.getElementById('mealBatchList').innerHTML = '';
      document.getElementById('mealBatchTotalsBar').innerHTML = '<span>尚無可加入項目</span><span>0 kcal</span>';
      document.getElementById('btnCommitBatchMeals').disabled = true;
    } finally {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  }

  function commitBatchMeals() {
    if (!ensureUserSelected()) return;
    const selected = pendingBatchItems.filter((it) => it.checked);
    if (!selected.length) {
      showToast('請至少勾選 1 個項目');
      return;
    }

    const targetDate = document.getElementById('mealFormDate').value || selectedDate;
    const targetCategory = normalizeCategory(document.getElementById('mealFormCategory').value);
    const nowTime = getCurrentTimeStr();
    const baseTs = Date.now();

    const addedEntries = selected.map((item, idx) => ({
      id: generateId('meal'),
      date: targetDate,
      time: nowTime,
      category: targetCategory,
      name: item.name,
      calories: Math.max(0, round1(item.calories)),
      carbs: Math.max(0, round1(item.carbs)),
      protein: Math.max(0, round1(item.protein)),
      fat: Math.max(0, round1(item.fat)),
      hiddenFatRisk: item.tip || '',
      weightGrams: null,
      createdAt: baseTs + idx,
      updatedAt: baseTs + idx,
      _unsynced: true
    }));

    state.meals.push(...addedEntries);
    saveState();
    selectedDate = targetDate;
    renderOverview();
    renderAiContextBar();

    // Sync all added items to Google Sheet in one batch upsert
    syncToSheet({ operation: 'upsert', meals: addedEntries }, { silent: true });

    const catLabel = targetCategory === '點心' ? '點心／加餐' : targetCategory;
    showToast(`已一次加入 ${addedEntries.length} 筆紀錄至「${catLabel}」`);
    closeModal('mealModal');
  }

  async function estimateMealWithAi() {
    if (!ensureUserSelected()) return;
    const nameInput = document.getElementById('mealFormName');
    const weightInput = document.getElementById('mealFormWeight');
    const mealText = (nameInput.value || '').trim();
    const category = document.getElementById('mealFormCategory').value || '午餐';
    const rawWeight = (weightInput?.value || '').trim();
    const weightGrams = rawWeight !== '' ? normalizeWeightGrams(rawWeight) : null;
    const hasPhotos = pendingMealPhotos.length > 0;

    if (!mealText && !hasPhotos) {
      showToast('請先輸入餐點名稱，或拍照／上傳照片後再估算');
      nameInput.focus();
      return;
    }

    if (!isGasConfigured()) {
      closeModal('mealModal');
      showToast('請先至「設定」輸入專屬通關密語');
      switchTab('settings');
      const focusTarget = getGasUrl() ? 'inputPasscode' : 'inputGasUrl';
      document.getElementById(focusTarget).focus();
      return;
    }

    const btn = document.getElementById('btnAiEstimateMeal');
    const btnTake = document.getElementById('btnMealTakePhoto');
    const btnUpload = document.getElementById('btnMealUploadPhotos');
    const tipBox = document.getElementById('mealAiTipBox');
    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    if (btnTake) btnTake.disabled = true;
    if (btnUpload) btnUpload.disabled = true;
    btn.innerHTML = '<span>⏳</span><span>AI 估算中…</span>';

    try {
      const p = state.profile;
      const presetsHint = state.presets.length
        ? state.presets
            .map((f) => `- ${f.name}：${f.calories} kcal（碳${f.carbs}g/蛋${f.protein}g/脂${f.fat}g）`)
            .join('\n')
        : '（無）';

      const systemPrompt = [
        '你是熟悉台灣常見餐點、早餐店、便當、超商、包裝食品營養標示與外食份量的減脂營養師（繁體中文）。',
        '使用者正在「單筆快速記餐表單」透過純文字、單張或多張餐點／包裝／營養標示照片、或照片搭配文字與實秤重量，希望直接獲得最務實的熱量與三大營養素估算值（不要反問問題，直接綜合所有資訊給出合理估算）。',
        '',
        '【包裝營養標示與多圖綜合判讀核心規則】',
        '1. 優先精準抄錄標示：只要照片中包含包裝「營養標示表」或「成分表」，務必優先直接精準讀取並抄錄標示數值，切勿憑空猜測或以一般經驗值覆蓋。',
        '2. 「每一份量」與「每 100 公克」比例換算：',
        '   - 若標示同時列出「每一份量（與本包裝含幾份）」及「每 100 公克／每 100 毫升」，且使用者在「重量 (g)」欄位或餐點名稱中註明了實際食用克數或比例（例如：150g、吃半包、只喝一半、2片），務必依比例精準換算（優先以「每 100 公克 × 實際克數 ÷ 100」或「本包裝總量 × 食用比例」計算）。',
        '   - 若未註明比例／克數，請依合理單次食用份量或單人包裝總份量計算，並在 nutritionTip 簡要註明換算基準（例如：依每100g標示換算150g、或依整包2份計算）。',
        '3. 正面包裝＋背面標示綜合辨識：',
        '   - 若同時上傳「餐點／包裝正面」與「背面標示／成分表」，請綜合正面品名／品牌與背面標示整理出精準簡潔的餐點名稱（name）。',
        '   - 請主動檢視成分表，辨識是否含有隱形油脂（如棕櫚油、植物油、氫化油、起酥油、奶精、奶油、沙拉醬等）或添加糖（如蔗糖、果糖、高果糖糖漿、麥芽糖、葡萄糖、濃縮果汁等），並將辨識結果明確寫入 hiddenFatRisk 備註欄。',
        '4. 多張食物照片：若附上多張不同角度或主食＋配菜／飲品照片，請綜合所有照片整體估算為本筆紀錄的總數值。',
        '',
        '請嚴格只輸出合法 JSON（不可加上多餘說明文字），格式如下：',
        '{',
        '  "name": "辨識或整理後的簡潔餐點名稱（繁體中文，25字內）",',
        '  "weightGrams": null,',
        '  "calories": 480,',
        '  "protein": 24,',
        '  "carbs": 46,',
        '  "fat": 21,',
        '  "hiddenFatRisk": "中等：成分含棕櫚油與精緻蔗糖（15～35字內；若成分單純請註明低風險）",',
        '  "nutritionTip": "一句溫暖客觀、零批判的營養小提醒與換算基準（35字內）"',
        '}',
        '輸出限制：',
        '- calories、protein、carbs、fat 必須為純數字（最多小數點後 1 位）。',
        '- name 務必回傳清楚簡潔的繁體中文餐點名稱（特別是使用者僅上傳照片未填名稱時）。',
        '- weightGrams：若使用者已提供實秤克數請回傳該數字；若包裝／營養標示明確標示實際食用份量或本包總淨重（公克）可回傳該數字；否則回傳 null。'
      ].join('\n');

      const userPromptParts = [
        `使用者基準：${p.gender} / ${p.age}歲 / ${p.height}cm / ${p.weight}kg，每日上限 ${p.calorieLimit} kcal，蛋白質目標 ${p.proteinTarget}g。`,
        `常吃餐點庫參考：\n${presetsHint}`,
        `本次餐別：${category}`,
        mealText
          ? `餐點名稱／文字補充（若含「吃半包、一半、2片」等食用比例請務必換算）：${mealText}`
          : '餐點名稱／文字補充：（未填寫文字，請直接依附圖辨識餐點名稱、份量與營養數值）'
      ];

      if (hasPhotos) {
        userPromptParts.push(
          `【附圖資訊】使用者共附上 ${pendingMealPhotos.length} 張照片（可能包含餐點實物、包裝正面、背面營養標示或成分表）。若有營養標示請優先精準抄錄並依實際食用克數／比例換算；若有成分表請辨識隱形油脂與添加糖寫入 hiddenFatRisk。`
        );
      }

      userPromptParts.push(
        weightGrams
          ? `【實秤重量】使用者已實際秤重，本份實際食用重量為 ${weightGrams} 公克。若照片有「每 100 公克」或「每一份量」營養標示，請務必依 ${weightGrams} 公克按比例精準換算熱量、蛋白質、碳水與脂肪。`
          : '（未填寫秤重克數，請依營養標示、文字食用比例、照片份量或台灣常見標準份量估算）'
      );
      userPromptParts.push('請立刻回傳估算 JSON。');

      const imagesPayload = pendingMealPhotos.map((img) => ({
        base64: img.base64,
        mimeType: img.mimeType || 'image/jpeg'
      }));

      const requestPayload = {
        action: 'analyze',
        model: getGeminiModel(),
        weightGrams,
        text: userPromptParts.join('\n\n'),
        systemPrompt,
        temperature: 0.25,
        responseMimeType: 'application/json'
      };

      if (imagesPayload.length > 0) {
        requestPayload.images = imagesPayload;
        if (imagesPayload.length === 1) {
          requestPayload.imageBase64 = imagesPayload[0].base64;
          requestPayload.imageMime = imagesPayload[0].mimeType;
        }
      }

      const data = await callGasPost(requestPayload);

      let rawText = String(data.text || '').trim();
      const fenceMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
      if (fenceMatch) rawText = fenceMatch[1].trim();

      let parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        const objMatch = rawText.match(/\{[\s\S]*\}/);
        if (!objMatch) throw new Error('AI 回傳格式無法解析，請再試一次或自行輸入數值');
        parsed = JSON.parse(objMatch[0]);
      }

      const item = Array.isArray(parsed.meals) && parsed.meals.length ? parsed.meals[0] : parsed;
      const aiName = String(item.name || '').trim();
      const calories = Math.max(0, round1(item.calories));
      const protein = Math.max(0, round1(item.protein));
      const carbs = Math.max(0, round1(item.carbs));
      const fat = Math.max(0, round1(item.fat));
      const aiWeight = normalizeWeightGrams(item.weightGrams);
      const hiddenFatRisk = String(item.hiddenFatRisk || '').trim();
      const nutritionTip = String(item.nutritionTip || '').trim();

      if (!mealText && aiName) {
        nameInput.value = aiName;
      }
      if (weightInput) {
        if (weightGrams) {
          weightInput.value = round1(weightGrams);
        } else if (aiWeight !== null) {
          weightInput.value = aiWeight;
        }
      }
      document.getElementById('mealFormCalories').value = calories;
      document.getElementById('mealFormProtein').value = protein;
      document.getElementById('mealFormCarbs').value = carbs;
      document.getElementById('mealFormFat').value = fat;
      document.getElementById('mealFormHiddenFat').value = hiddenFatRisk;

      setMealNutritionFieldsVisible(true);

      const tipLines = [];
      if (nutritionTip) tipLines.push(`<strong>💡 營養小提醒：</strong>${escapeHtml(nutritionTip)}`);
      if (hiddenFatRisk) tipLines.push(`<strong>🫧 隱形油脂／添加糖：</strong>${escapeHtml(hiddenFatRisk)}`);
      if (tipLines.length && tipBox) {
        tipBox.innerHTML = tipLines.join('<br/>');
        tipBox.classList.remove('hidden');
      }

      showToast(`✨ AI 估算完成（約 ${calories} kcal），請確認或微調後再按「儲存」`);
    } catch (err) {
      console.error('AI quick estimate error:', err);
      if (tipBox) {
        tipBox.innerHTML = `⚠️ AI 估算失敗：${escapeHtml(err.message)}（您也可直接手動填寫下方數字）`;
        tipBox.classList.remove('hidden');
      }
      setMealNutritionFieldsVisible(true);
    } finally {
      btn.disabled = false;
      if (btnTake) btnTake.disabled = false;
      if (btnUpload) btnUpload.disabled = false;
      btn.innerHTML = originalHtml;
    }
  }

  function guessCategoryByTime() {
    const now = new Date();
    const totalMins = now.getHours() * 60 + now.getMinutes();
    if (totalMins < 10 * 60 + 30) return '早餐'; // 10:30 前
    if (totalMins < 14 * 60 + 30) return '午餐'; // 10:30 - 14:30
    if (totalMins < 17 * 60) return '點心';      // 14:30 - 17:00
    return '晚餐';                               // 17:00 後
  }

  function renderChatMealTypeSelector() {
    const group = document.getElementById('chatMealTypeGroup');
    const hint = document.getElementById('chatMealTypeHint');
    if (!group) return;
    group.querySelectorAll('.chat-meal-pill').forEach((btn) => {
      btn.classList.toggle('active-chat-meal', btn.dataset.chatMealType === selectedChatMealType);
    });
    if (hint) {
      hint.textContent = chatMealTypeManuallySet
        ? `將記錄至：${selectedChatMealType}`
        : `依時間預選：${selectedChatMealType}`;
    }
  }

  // -------------------- AI Proactive Next-Meal Recommendation --------------------
  function getCurrentBudgetSnapshot() {
    const limit = Math.max(1, Number(state.profile.calorieLimit) || 1800);
    const proteinTarget = Math.max(1, Number(state.profile.proteinTarget) || 90);
    const totals = getDayTotals(selectedDate);
    const remainingCalories = Math.round(limit - totals.calories);
    const remainingProtein = Math.max(0, Number((proteinTarget - totals.protein).toFixed(1)));
    const mealType = selectedRecScene === '低卡點心' ? '點心' : guessCategoryByTime();
    return { remainingCalories, remainingProtein, mealType };
  }

  function refreshRecommendStatusUI() {
    const { remainingCalories, remainingProtein, mealType } = getCurrentBudgetSnapshot();
    const statusEl = document.getElementById('recommendStatusText');
    const mealHintEl = document.getElementById('recommendMealTypeHint');
    if (!statusEl || !mealHintEl) return;

    const proteinPart =
      remainingProtein > 0 ? `蛋白質缺 ${formatNumber(remainingProtein, 1)}g` : '蛋白質已達標 🎉';

    if (remainingCalories >= 0) {
      statusEl.textContent = `距離今日目標還剩 ${formatNumber(remainingCalories)} kcal｜${proteinPart}`;
    } else {
      statusEl.textContent = `今日已超出 ${formatNumber(Math.abs(remainingCalories))} kcal｜${proteinPart}`;
    }

    const mealLabel = mealType === '點心' ? '點心／加餐' : mealType;
    mealHintEl.textContent = `系統判斷餐別：${mealLabel}（記錄日：${formatShortDate(selectedDate)}）`;
  }

  function openRecommendModal() {
    refreshRecommendStatusUI();
    openModal('recommendModal');
  }

  function renderRecommendationResults(summaryText, items) {
    const box = document.getElementById('recommendResults');
    if (!box) return;
    box.classList.remove('hidden');

    const summaryHtml = summaryText
      ? `<p class="text-[15px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/40 rounded-xl px-3.5 py-2.5 leading-relaxed">💡 ${escapeHtml(summaryText)}</p>`
      : '';

    const cardsHtml = items
      .map(
        (item, idx) => `
        <div class="rounded-2xl bg-slate-50 dark:bg-[#0E151D] border border-slate-200/80 dark:border-slate-700/80 p-4 space-y-3">
          <div class="flex items-start justify-between gap-2.5">
            <div class="min-w-0 flex-1">
              <span class="inline-block text-sm font-bold px-2 py-0.5 rounded-md bg-emerald-100/80 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200 mb-1">選項 ${idx + 1} · ${escapeHtml(item.category)}</span>
              <h4 class="text-base font-bold text-slate-900 dark:text-white leading-snug">${escapeHtml(item.name)}</h4>
            </div>
            <div class="text-right shrink-0">
              <span class="text-xl font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400 leading-tight">${formatNumber(item.calories)}</span>
              <span class="block text-sm text-slate-400 leading-tight">kcal</span>
            </div>
          </div>

          <div class="grid grid-cols-3 gap-1.5 text-center text-sm tabular-nums">
            <div class="rounded-lg bg-blue-50/90 dark:bg-blue-950/40 py-1.5 text-blue-800 dark:text-blue-300 font-bold">蛋 ${formatNumber(item.protein, 1)}g</div>
            <div class="rounded-lg bg-amber-50/90 dark:bg-amber-950/40 py-1.5 text-amber-800 dark:text-amber-300 font-semibold">碳 ${formatNumber(item.carbs, 1)}g</div>
            <div class="rounded-lg bg-rose-50/90 dark:bg-rose-950/40 py-1.5 text-rose-800 dark:text-rose-300 font-semibold">脂 ${formatNumber(item.fat, 1)}g</div>
          </div>

          ${
            item.reason
              ? `<p class="text-[15px] text-slate-700 dark:text-slate-200 leading-relaxed">${escapeHtml(item.reason)}</p>`
              : ''
          }

          ${
            item.tip
              ? `<div class="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-900/50 px-3 py-2 text-sm text-amber-800 dark:text-amber-200 leading-relaxed">
                   <strong>⚠️ 避雷提醒：</strong>${escapeHtml(item.tip)}
                 </div>`
              : ''
          }

          <div class="flex flex-wrap items-center gap-2 pt-1">
            <a href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.mapQuery || item.name)}"
              target="_blank" rel="noopener noreferrer"
              class="flex-1 min-w-[138px] h-11 px-3 rounded-xl bg-white hover:bg-slate-100 dark:bg-slate-800 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-[15px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap active:scale-[0.98] transition">
              <span>📍</span><span>找附近哪裡買</span>
            </a>
            <button type="button" data-adopt-rec="${idx}"
              class="flex-1 min-w-[172px] h-11 px-3.5 rounded-xl text-[15px] font-bold inline-flex items-center justify-center gap-1 whitespace-nowrap active:scale-[0.98] transition ${
                item.adopted
                  ? 'bg-slate-200 dark:bg-slate-800 text-emerald-700 dark:text-emerald-400'
                  : 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-sm shadow-emerald-500/20'
              }">
              ${item.adopted ? '✓ 已加入今日紀錄' : '＋ 直接採用並加入紀錄'}
            </button>
          </div>
        </div>
      `
      )
      .join('');

    box.innerHTML = summaryHtml + cardsHtml;
  }

  async function runNextMealRecommend() {
    if (!ensureUserSelected()) return;
    if (!isGasConfigured()) {
      closeModal('recommendModal');
      showToast('請先至「設定」輸入專屬通關密語');
      switchTab('settings');
      const focusTarget = getGasUrl() ? 'inputPasscode' : 'inputGasUrl';
      document.getElementById(focusTarget).focus();
      return;
    }

    const btn = document.getElementById('btnRunRecommend');
    const resultsBox = document.getElementById('recommendResults');
    const note = (document.getElementById('recommendNoteInput').value || '').trim();
    const { remainingCalories, remainingProtein, mealType } = getCurrentBudgetSnapshot();

    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span>⏳</span><span>AI 挑選台灣常見選項中…</span>';

    try {
      const data = await callGasPost({
        action: 'recommend',
        remainingCalories,
        remainingProtein,
        mealType,
        scene: selectedRecScene,
        note,
        model: getGeminiModel()
      });

      const list = Array.isArray(data.recommendations) ? data.recommendations : [];
      if (!list.length) {
        throw new Error('未取得有效推薦清單，請再試一次');
      }

      latestRecommendations = list.map((item) => ({
        name: String(item.name || '均衡輕食餐').trim(),
        category: normalizeCategory(item.category || mealType),
        calories: Math.max(0, round1(item.calories)),
        protein: Math.max(0, round1(item.protein)),
        carbs: Math.max(0, round1(item.carbs)),
        fat: Math.max(0, round1(item.fat)),
        reason: String(item.reason || '').trim(),
        tip: String(item.tip || '').trim(),
        mapQuery: String(item.mapQuery || item.name || '').trim(),
        adopted: false
      }));

      latestRecommendSummary = data.summary || '';
      renderRecommendationResults(latestRecommendSummary, latestRecommendations);
      resultsBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) {
      console.error('Recommend meal error:', err);
      resultsBox.classList.remove('hidden');
      resultsBox.innerHTML = `
        <div class="rounded-xl p-3.5 text-sm leading-relaxed bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800">
          ❌ 推薦失敗：${escapeHtml(err.message)}<br/>
          <span class="opacity-85">提醒：若剛更新 Code.gs，請確認已在 Apps Script「管理部署作業」發佈新版本。</span>
        </div>
      `;
    } finally {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  }

  function addMealRecord(mealObj) {
    if (!ensureUserSelected()) return null;
    const nowTs = Date.now();
    const entry = {
      id: generateId('meal'),
      date: mealObj.date || selectedDate,
      time: mealObj.time || getCurrentTimeStr(),
      category: normalizeCategory(mealObj.category),
      name: String(mealObj.name || '未命名餐點').trim(),
      calories: Math.max(0, round1(mealObj.calories)),
      carbs: Math.max(0, round1(mealObj.carbs)),
      protein: Math.max(0, round1(mealObj.protein)),
      fat: Math.max(0, round1(mealObj.fat)),
      hiddenFatRisk: String(mealObj.hiddenFatRisk || '').trim(),
      weightGrams: normalizeWeightGrams(mealObj.weightGrams),
      createdAt: nowTs,
      updatedAt: nowTs,
      _unsynced: true
    };
    state.meals.push(entry);
    saveState();
    renderOverview();
    renderAiContextBar();

    // Background cloud sync to Google Sheet
    syncToSheet({ operation: 'upsert', meal: entry }, { silent: true });
    return entry;
  }

  function deleteMealById(id) {
    if (!ensureUserSelected()) return;
    const target = state.meals.find((m) => m.id === id);
    if (!target) return;
    if (!confirm(`確定要刪除「${target.name}（${target.calories} kcal）」嗎？`)) return;
    state.meals = state.meals.filter((m) => m.id !== id);
    saveState();
    renderOverview();
    renderAiContextBar();
    showToast('已刪除該筆餐點紀錄');

    syncToSheet({ operation: 'delete', mealId: id }, { silent: true });
  }

  // -------------------- Image Compression (Client-side Canvas) --------------------
  async function compressImageFile(file) {
    const originalKB = Math.round(file.size / 1024);

    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('無法讀取照片檔案'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('照片格式無法解析'));
        img.onload = () => {
          const maxDim = 1024;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          const compressedDataUrl = canvas.toDataURL('image/jpeg', 0.78);
          const base64 = compressedDataUrl.split(',')[1];
          const compressedKB = Math.max(1, Math.round((base64.length * 3) / 4 / 1024));

          const thumbMax = 220;
          let tw = width;
          let th = height;
          if (tw > thumbMax || th > thumbMax) {
            if (tw >= th) {
              th = Math.round((th * thumbMax) / tw);
              tw = thumbMax;
            } else {
              tw = Math.round((tw * thumbMax) / th);
              th = thumbMax;
            }
          }
          const tCanvas = document.createElement('canvas');
          tCanvas.width = tw;
          tCanvas.height = th;
          tCanvas.getContext('2d').drawImage(img, 0, 0, tw, th);
          const thumbDataUrl = tCanvas.toDataURL('image/jpeg', 0.65);

          const origLabel = originalKB >= 1024 ? `${(originalKB / 1024).toFixed(1)} MB` : `${originalKB} KB`;
          resolve({
            base64,
            mimeType: 'image/jpeg',
            previewUrl: compressedDataUrl,
            thumbUrl: thumbDataUrl,
            infoText: `已自動壓縮：${origLabel} → ${compressedKB} KB（${width}×${height}）`
          });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function handleImageSelected(file) {
    if (!file) return;
    try {
      showToast('正在壓縮照片…');
      pendingImage = await compressImageFile(file);
      document.getElementById('imagePreviewThumb').src = pendingImage.previewUrl;
      document.getElementById('imageCompressInfo').textContent = pendingImage.infoText;
      document.getElementById('imagePreviewBar').classList.remove('hidden');
      if (!chatMealTypeManuallySet) {
        selectedChatMealType = guessCategoryByTime();
      }
      renderChatMealTypeSelector();
      showToast(`照片已就緒（目前歸類：${selectedChatMealType}），可直接傳送或切換餐別`);
    } catch (err) {
      console.error(err);
      showToast('照片處理失敗，請重新選取');
    }
  }

  function clearPendingImage() {
    pendingImage = null;
    document.getElementById('imagePreviewBar').classList.add('hidden');
    document.getElementById('imagePreviewThumb').src = '';
    document.getElementById('cameraInput').value = '';
    document.getElementById('galleryInput').value = '';
  }

  // -------------------- AI Coach System Prompt & Structured JSON Parser --------------------
  function buildCoachSystemPrompt() {
    const p = state.profile;
    const totals = getDayTotals(selectedDate);
    const remaining = Math.round((Number(p.calorieLimit) || 1800) - totals.calories);
    const proteinLeft = Math.max(0, Number(((Number(p.proteinTarget) || 90) - totals.protein).toFixed(1)));
    const dayMeals = getMealsByDate(selectedDate);

    const eatenSummary = dayMeals.length
      ? dayMeals.map((m) => `- [${m.category}] ${m.name}：${m.calories} kcal（碳${m.carbs}g/蛋${m.protein}g/脂${m.fat}g）`).join('\n')
      : '（該日尚未有任何餐點紀錄）';

    const presetsSummary = state.presets.length
      ? state.presets
          .map((f) => `- ${f.name}（預設${f.category}）：${f.calories} kcal｜碳水${f.carbs}g｜蛋白${f.protein}g｜脂肪${f.fat}g`)
          .join('\n')
      : '（尚未建立）';

    return `你是「20天穩定減脂｜智慧飲食追蹤 App」的專屬營養與減脂防呆教練，請全程使用繁體中文（台灣慣用語）。

【使用者個人基準與目標】
- 基本資料：${p.gender} / ${p.age}歲 / ${p.height}cm / ${p.weight}kg
- 每日熱量上限：${p.calorieLimit} kcal
- 每日蛋白質目標：${p.proteinTarget} g
- 當前紀錄日期：${selectedDate}
- 該日目前已攝取：${Math.round(totals.calories)} kcal（剩餘額度：${remaining} kcal），蛋白質 ${totals.protein.toFixed(1)} g（距離目標還差 ${proteinLeft} g）
- 該日已記錄明細：
${eatenSummary}

【使用者個人常吃餐點基準庫（如提及請優先參照）】
${presetsSummary}

【核心教練規則（務必嚴格遵守）】
1. **防呆先問機制**：
   - 若使用者提供的照片或文字「無法明確判斷」烹調方式（水煮／清炒／油煎／油炸）、用油量、有無淋醬／滷汁／沙拉醬，或主食／肉類份量，**請先在回覆中反問 2～3 個簡短、容易回答的問題**，等待使用者回覆後再給出最終熱量數字。
   - ⚠️ 在反問釐清階段，**絕對不要**輸出 JSON 區塊。
   - 若使用者提供的是「清晰的營養標示表」、已回答完你的問題、或餐點份量與做法已十分明確（如超商標準品、個人常吃餐點庫項目），請直接給予最終估算與 JSON。
2. **隱形油脂提醒**：
   - 針對炒菜油、炸物裹粉、沙拉醬／胡麻醬、滷汁／勾芡、堅果、魚油或保健油膠囊等，務必明確點出隱形熱量風險與務實減油技巧。
3. **點心與額外進食原則**：
   - 非正餐食物（手搖飲、餅乾、水果過量、堅果、宵夜、甜點等）自動歸類為「點心」。
   - 全程保持**客觀、溫暖、零批判、不說教**的語氣，直接計算熱量，並告訴使用者「加上這份後的今日剩餘熱量額度」與「下一餐的具體微調建議」。
4. **結構化 JSON 輸出規範**：
   - 只有在「資訊充足、給予最終餐點估算」時，才在回覆的最尾端附上唯一一個 \`\`\`json ... \`\`\` 程式碼區塊，格式必須嚴格遵守：
\`\`\`json
{
  "meals": [
    {
      "name": "具體餐點名稱（含簡要份量）",
      "category": "早餐",
      "calories": 420,
      "carbs": 45,
      "protein": 26,
      "fat": 14,
      "hiddenFatRisk": "中等：便當配菜清炒約含 1 湯匙油，建議稍微瀝油"
    }
  ]
}
\`\`\`
   - \`category\` 只能是 \`"早餐"\`、\`"午餐"\`、\`"晚餐"\`、\`"點心"\` 四者之一。
   - \`calories\`、\`carbs\`、\`protein\`、\`fat\` 必須為純數字（不可含單位字串）。
   - 如果使用者只是詢問建議（例如「下一餐推薦吃什麼」），請不要輸出 JSON 區塊。`;
  }

  function extractStructuredMeals(rawText) {
    const codeBlockRegex = /```(?:json)?\s*([\s\S]*?)```/i;
    const match = rawText.match(codeBlockRegex);
    let parsedMeals = [];
    let cleanText = rawText;

    if (match) {
      try {
        const jsonObj = JSON.parse(match[1].trim());
        const list = Array.isArray(jsonObj)
          ? jsonObj
          : Array.isArray(jsonObj.meals)
          ? jsonObj.meals
          : jsonObj.name && jsonObj.calories !== undefined
          ? [jsonObj]
          : [];

        parsedMeals = list
          .filter((item) => item && item.name && !Number.isNaN(Number(item.calories)))
          .map((item) => ({
            uid: generateId('ai_m'),
            name: String(item.name).trim(),
            category: normalizeCategory(item.category),
            calories: Math.max(0, round1(item.calories)),
            carbs: Math.max(0, round1(item.carbs)),
            protein: Math.max(0, round1(item.protein)),
            fat: Math.max(0, round1(item.fat)),
            hiddenFatRisk: String(item.hiddenFatRisk || '').trim(),
            added: false
          }));

        if (parsedMeals.length > 0) {
          cleanText = rawText.replace(match[0], '').trim();
        }
      } catch (err) {
        console.warn('Could not parse JSON block from AI response:', err);
      }
    }

    return { cleanText, parsedMeals };
  }

  // -------------------- AI Chat UI & Logic --------------------
  function renderAiContextBar() {
    const configured = isGasConfigured();
    const dot = document.getElementById('aiApiStatusDot');
    const settingsBtn = document.getElementById('btnAiGoSettings');
    const budgetEl = document.getElementById('aiBudgetContext');

    dot.className = `w-2 h-2 rounded-full shrink-0 ${configured ? 'bg-emerald-500' : 'bg-amber-400'}`;
    settingsBtn.classList.toggle('hidden', configured);

    const totals = getDayTotals(selectedDate);
    const remaining = Math.round((Number(state.profile.calorieLimit) || 1800) - totals.calories);
    const remStr = remaining >= 0 ? `剩餘 ${formatNumber(remaining)} kcal` : `已超出 ${formatNumber(Math.abs(remaining))} kcal`;
    budgetEl.textContent = `記錄日：${formatShortDate(selectedDate)} · ${remStr} · 蛋白 ${formatNumber(totals.protein, 1)}/${state.profile.proteinTarget}g`;
  }

  function renderChatMessages() {
    const container = document.getElementById('chatMessages');
    if (!container) return;

    const welcomeHtml = `
      <div class="chat-bubble-ai p-4 space-y-2.5">
        <div class="flex items-center gap-2">
          <span class="w-8 h-8 rounded-full bg-emerald-100 dark:bg-emerald-900/60 flex items-center justify-center text-base">🥗</span>
          <span class="text-[15px] font-bold text-emerald-700 dark:text-emerald-300">20天減脂防呆教練（雲端安全連線）</span>
        </div>
        <div class="text-base leading-relaxed text-slate-700 dark:text-slate-200 space-y-2">
          <p>嗨！直接點下方 <strong>📸 拍照記錄</strong>（拍餐點）或 <strong>🖼️ 相簿選取</strong>（上傳營養標示），也可以直接打字告訴我你吃了什麼。</p>
          <p class="text-sm text-slate-500 dark:text-slate-400">✨ 若烹調方式、用油量或份量不明確，我會先問 2～3 個簡短問題再算精準數字，並標出隱形油脂讓您一鍵入帳！</p>
        </div>
      </div>
    `;

    const historyHtml = chatHistory
      .map((msg, msgIdx) => {
        if (msg.role === 'user') {
          return `
            <div class="flex justify-end">
              <div class="chat-bubble-user max-w-[88%] px-4 py-3 space-y-2 shadow-sm">
                ${
                  msg.imageThumb
                    ? `<img src="${msg.imageThumb}" alt="上傳餐點照" class="rounded-xl max-h-48 w-auto object-cover border border-white/25" />`
                    : ''
                }
                ${
                  msg.mealType || Number(msg.weightGrams) > 0
                    ? `<div class="flex items-center gap-1.5 flex-wrap">
                        ${msg.mealType ? `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/20 text-white text-sm font-bold">🍽️ ${escapeHtml(msg.mealType)}</span>` : ''}
                        ${Number(msg.weightGrams) > 0 ? `<span class="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/20 text-white text-sm font-bold tabular-nums">⚖️ 實秤 ${formatNumber(msg.weightGrams, 1)}g</span>` : ''}
                      </div>`
                    : ''
                }
                ${msg.text ? `<p class="text-base leading-relaxed whitespace-pre-wrap">${escapeHtml(msg.text)}</p>` : ''}
              </div>
            </div>
          `;
        }

        const mealCardsHtml =
          Array.isArray(msg.parsedMeals) && msg.parsedMeals.length
            ? `<div class="mt-3.5 pt-3.5 border-t border-slate-100 dark:border-slate-800 space-y-3">
                ${msg.parsedMeals
                  .map((m, mealIdx) => {
                    const optionsHtml = CATEGORIES.map(
                      (c) => `<option value="${c.id}" ${c.id === m.category ? 'selected' : ''}>${c.icon} ${c.label}</option>`
                    ).join('');
                    return `
                      <div class="rounded-xl bg-slate-50 dark:bg-[#0E151D] border border-slate-200/80 dark:border-slate-700/70 p-3.5 space-y-2.5">
                        <div class="flex items-start justify-between gap-2">
                          <div class="min-w-0">
                            <p class="text-base font-bold text-slate-900 dark:text-white leading-snug">${escapeHtml(m.name)}${Number(m.weightGrams) > 0 ? ` <span class="text-sm font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">(⚖️ ${formatNumber(m.weightGrams, 1)}g)</span>` : ''}</p>
                            <div class="flex items-center gap-1.5 flex-wrap mt-2">
                              <span class="text-[15px] font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap">將記錄至：</span>
                              <select data-ai-cat-msg="${msgIdx}" data-ai-cat-meal="${mealIdx}"
                                class="text-[16px] font-bold rounded-xl bg-white dark:bg-slate-800 border border-emerald-300/90 dark:border-emerald-700/80 px-2.5 py-1 text-emerald-700 dark:text-emerald-300">
                                ${optionsHtml}
                              </select>
                            </div>
                          </div>
                          <div class="text-right shrink-0">
                            <span class="text-xl font-extrabold tabular-nums text-emerald-600 dark:text-emerald-400 leading-tight">${formatNumber(m.calories)}</span>
                            <span class="block text-sm text-slate-400 leading-tight">kcal</span>
                          </div>
                        </div>

                        <div class="grid grid-cols-3 gap-1.5 text-center text-sm tabular-nums">
                          <div class="rounded-lg bg-amber-50/80 dark:bg-amber-950/40 py-1.5 text-amber-800 dark:text-amber-300 font-semibold">碳 ${formatNumber(m.carbs, 1)}g</div>
                          <div class="rounded-lg bg-blue-50/80 dark:bg-blue-950/40 py-1.5 text-blue-800 dark:text-blue-300 font-semibold">蛋 ${formatNumber(m.protein, 1)}g</div>
                          <div class="rounded-lg bg-rose-50/80 dark:bg-rose-950/40 py-1.5 text-rose-800 dark:text-rose-300 font-semibold">脂 ${formatNumber(m.fat, 1)}g</div>
                        </div>

                        ${
                          m.hiddenFatRisk
                            ? `<div class="rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200/70 dark:border-amber-900/50 px-3 py-2 text-sm text-amber-800 dark:text-amber-200 leading-relaxed">
                                 <strong>🫧 隱形油脂提醒：</strong>${escapeHtml(m.hiddenFatRisk)}
                               </div>`
                            : ''
                        }

                        <div class="flex items-center gap-2 pt-0.5">
                          <button type="button" data-add-ai-msg="${msgIdx}" data-add-ai-meal="${mealIdx}"
                            class="flex-1 h-11 rounded-xl text-[15px] font-bold inline-flex items-center justify-center gap-1 active:scale-[0.98] transition ${
                              m.added
                                ? 'bg-slate-200 dark:bg-slate-800 text-emerald-700 dark:text-emerald-400'
                                : 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-sm shadow-emerald-500/20'
                            }">
                            ${m.added ? `✓ 已加入「${escapeHtml(m.category)}」（再加一份）` : `＋ 加入「${escapeHtml(m.category)}」紀錄`}
                          </button>
                          <button type="button" data-save-preset-msg="${msgIdx}" data-save-preset-meal="${mealIdx}" title="存入常吃餐點基準庫"
                            class="h-11 px-3 rounded-xl bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 text-sm font-bold whitespace-nowrap active:scale-95 transition">
                            ⭐ 常吃
                          </button>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
            : '';

        return `
          <div class="flex justify-start">
            <div class="chat-bubble-ai max-w-[94%] p-4">
              <div class="text-base leading-relaxed text-slate-700 dark:text-slate-200 ai-prose">
                ${renderSafeMarkdown(msg.text)}
              </div>
              ${mealCardsHtml}
            </div>
          </div>
        `;
      })
      .join('');

    const loadingHtml = isAiLoading
      ? `
        <div class="flex justify-start">
          <div class="chat-bubble-ai px-4 py-3.5 flex items-center gap-2">
            <span class="typing-dot"></span>
            <span class="typing-dot"></span>
            <span class="typing-dot"></span>
            <span class="text-sm text-slate-400 ml-1">透過 GAS 中轉站分析中…</span>
          </div>
        </div>
      `
      : '';

    container.innerHTML = welcomeHtml + historyHtml + loadingHtml;
    requestAnimationFrame(() => {
      container.scrollTop = container.scrollHeight;
    });
  }

  async function sendChatMessage(overrideText = null) {
    if (isAiLoading) return;
    if (!ensureUserSelected()) return;

    if (!isGasConfigured()) {
      showToast('請先至「設定」輸入專屬通關密語');
      switchTab('settings');
      const focusTarget = getGasUrl() ? 'inputPasscode' : 'inputGasUrl';
      document.getElementById(focusTarget).focus();
      return;
    }

    const inputEl = document.getElementById('chatInput');
    const weightEl = document.getElementById('chatWeightInput');
    const userText = (overrideText !== null ? overrideText : inputEl.value).trim();
    const rawWeight = (weightEl?.value || '').trim();
    const weightGrams = rawWeight !== '' ? normalizeWeightGrams(rawWeight) : null;
    const imgPayload = pendingImage ? { ...pendingImage } : null;

    if (!userText && !imgPayload) {
      showToast('請輸入文字或先拍一張餐點照片');
      return;
    }

    const displayText = userText || '請幫我分析這張照片的餐點熱量、營養素與隱形油脂風險。';
    const mealType = selectedChatMealType || guessCategoryByTime();
    const promptMeta = [`【指定記錄餐別：${mealType}】（請將結構化 JSON 的 category 設為 "${mealType}"，除非使用者文字明確要求改成其他餐別）`];
    if (weightGrams) {
      promptMeta.push(`（實秤總重量：${weightGrams} 公克，請以此實際克數為基準精準換算熱量與蛋白質、碳水、脂肪。）`);
    }
    const rawPromptText = `${displayText}\n${promptMeta.join('\n')}`;

    chatHistory.push({
      role: 'user',
      text: displayText,
      rawText: rawPromptText,
      mealType,
      weightGrams,
      imageThumb: imgPayload ? imgPayload.thumbUrl : null,
      imageBase64: imgPayload ? imgPayload.base64 : null,
      imageMime: imgPayload ? imgPayload.mimeType : null,
      ts: Date.now()
    });

    if (overrideText === null) {
      inputEl.value = '';
      inputEl.style.height = 'auto';
    }
    if (weightEl) weightEl.value = '';
    clearPendingImage();

    isAiLoading = true;
    document.getElementById('btnSendChat').disabled = true;
    renderChatMessages();

    try {
      const recentTurns = chatHistory.slice(-10);
      const contents = recentTurns.map((m, idx) => {
        const parts = [];
        if (m.role === 'user' && m.imageBase64 && idx >= recentTurns.length - 2) {
          parts.push({
            inline_data: {
              mime_type: m.imageMime || 'image/jpeg',
              data: m.imageBase64
            }
          });
        }
        parts.push({ text: m.rawText || m.text || '（圖片）' });
        return {
          role: m.role === 'model' ? 'model' : 'user',
          parts
        };
      });

      const rawReply = await callGeminiViaGas({
        model: getGeminiModel(),
        systemPrompt: buildCoachSystemPrompt(),
        contents,
        mealType,
        weightGrams
      });

      const { cleanText, parsedMeals } = extractStructuredMeals(rawReply);

      // Carry forward selected mealType & weightGrams from current/recent turn
      let effectiveWeight = weightGrams;
      if (!effectiveWeight) {
        const recentUserWithWeight = [...chatHistory].reverse().slice(0, 4).find((h) => h.role === 'user' && Number(h.weightGrams) > 0);
        if (recentUserWithWeight) effectiveWeight = recentUserWithWeight.weightGrams;
      }
      if (effectiveWeight && parsedMeals.length === 1 && !parsedMeals[0].weightGrams) {
        parsedMeals[0].weightGrams = effectiveWeight;
      }
      parsedMeals.forEach((pm) => {
        if (chatMealTypeManuallySet || !pm.category) {
          pm.category = mealType;
        }
      });

      chatHistory.push({
        role: 'model',
        text: cleanText || '已為您分析完成，請確認下方餐點卡片：',
        rawText: rawReply,
        parsedMeals,
        ts: Date.now()
      });
      saveChatHistory();
    } catch (err) {
      console.error('GAS Gemini proxy error:', err);
      chatHistory.push({
        role: 'model',
        text: `⚠️ 雲端分析失敗：${err.message}\n\n請確認 GAS 網址、通關密語與 Google 端指令碼屬性（GEMINI_API_KEY）設定是否正確。`,
        parsedMeals: [],
        ts: Date.now()
      });
    } finally {
      isAiLoading = false;
      document.getElementById('btnSendChat').disabled = false;
      renderChatMessages();
    }
  }

  // -------------------- Analytics Dashboard (Chart.js) --------------------
  function getAnalyticsDateWindow(days) {
    const dates = [];
    if (days === 20 && state.profile.startDate) {
      const start = state.profile.startDate;
      for (let i = 0; i < 20; i++) {
        dates.push(addDays(start, i));
      }
      return dates;
    }
    const anchor = selectedDate;
    for (let i = days - 1; i >= 0; i--) {
      dates.push(addDays(anchor, -i));
    }
    return dates;
  }

  function renderAnalytics() {
    const dates = getAnalyticsDateWindow(analyticsRange);
    const limit = Number(state.profile.calorieLimit) || 1800;

    document.getElementById('chartLimitBadge').textContent = `上限 ${formatNumber(limit)}`;

    const dailyCalSeries = [];
    const loggedDates = [];
    let totalCarbs = 0;
    let totalProtein = 0;
    let totalFat = 0;
    let totalCaloriesLogged = 0;
    const catTotals = { 早餐: 0, 午餐: 0, 晚餐: 0, 點心: 0 };

    for (const d of dates) {
      const dayMeals = getMealsByDate(d);
      if (dayMeals.length === 0) {
        dailyCalSeries.push(null);
      } else {
        loggedDates.push(d);
        let dayCal = 0;
        for (const m of dayMeals) {
          const cal = Number(m.calories) || 0;
          dayCal += cal;
          totalCaloriesLogged += cal;
          totalCarbs += Number(m.carbs) || 0;
          totalProtein += Number(m.protein) || 0;
          totalFat += Number(m.fat) || 0;
          const c = normalizeCategory(m.category);
          catTotals[c] = (catTotals[c] || 0) + cal;
        }
        dailyCalSeries.push(Math.round(dayCal));
      }
    }

    const loggedCount = loggedDates.length;
    document.getElementById('statLoggedDays').textContent = `${loggedCount}/${dates.length}`;
    document.getElementById('statAvgCalories').textContent = loggedCount
      ? formatNumber(totalCaloriesLogged / loggedCount)
      : '--';
    document.getElementById('statAvgProtein').textContent = loggedCount
      ? `${formatNumber(totalProtein / loggedCount, 1)}g`
      : '--';

    // Weekly (past 7 days) Activity Bonus Summary — independent from diet calorie limits
    const weekDates = getAnalyticsDateWindow(7);
    const weekDateSet = new Set(weekDates);
    const weekActivities = (state.activities || []).filter((a) => weekDateSet.has(a.date));
    const activeDayCount = new Set(weekActivities.map((a) => a.date)).size;
    const weekBurnTotal = weekActivities.reduce((sum, a) => sum + (Number(a.calories) || 0), 0);
    const activeDaysEl = document.getElementById('statWeeklyActiveDays');
    const activeBurnEl = document.getElementById('statWeeklyActiveBurn');
    if (activeDaysEl) activeDaysEl.textContent = `${activeDayCount}/7 天`;
    if (activeBurnEl) activeBurnEl.textContent = `+${formatNumber(weekBurnTotal)} kcal`;

    const carbKcal = totalCarbs * 4;
    const protKcal = totalProtein * 4;
    const fatKcal = totalFat * 9;
    const macroSumKcal = carbKcal + protKcal + fatKcal;

    const pct = (val) => (macroSumKcal > 0 ? Math.round((val / macroSumKcal) * 100) : 0);
    const avgG = (g) => (loggedCount > 0 ? formatNumber(g / loggedCount, 1) : '0');

    document.getElementById('macroLegendDetails').innerHTML = `
      <div class="space-y-3">
        <div>
          <div class="flex items-center justify-between text-[15px]">
            <span class="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-200"><span class="w-3 h-3 rounded-full bg-amber-400 shrink-0"></span>碳水</span>
            <span class="tabular-nums font-extrabold text-slate-900 dark:text-white">${pct(carbKcal)}%</span>
          </div>
          <p class="text-sm text-slate-400 pl-4.5">日均 ${avgG(totalCarbs)}g</p>
        </div>

        <div>
          <div class="flex items-center justify-between text-[15px]">
            <span class="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-200"><span class="w-3 h-3 rounded-full bg-blue-500 shrink-0"></span>蛋白質</span>
            <span class="tabular-nums font-extrabold text-slate-900 dark:text-white">${pct(protKcal)}%</span>
          </div>
          <p class="text-sm text-slate-400 pl-4.5">日均 ${avgG(totalProtein)}g</p>
        </div>

        <div>
          <div class="flex items-center justify-between text-[15px]">
            <span class="flex items-center gap-1.5 font-bold text-slate-700 dark:text-slate-200"><span class="w-3 h-3 rounded-full bg-rose-500 shrink-0"></span>脂肪</span>
            <span class="tabular-nums font-extrabold text-slate-900 dark:text-white">${pct(fatKcal)}%</span>
          </div>
          <p class="text-sm text-slate-400 pl-4.5">日均 ${avgG(totalFat)}g</p>
        </div>
      </div>
    `;

    renderSavedReport();

    if (typeof window.Chart === 'undefined') {
      return;
    }

    const isDark = document.documentElement.classList.contains('dark');
    const textColor = isDark ? '#94A3B8' : '#64748B';
    const gridColor = isDark ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.06)';

    Object.values(charts).forEach((ch) => {
      if (ch) ch.destroy();
    });

    const labels = dates.map(formatShortDate);
    const barColors = dailyCalSeries.map((val) => {
      if (val === null) return 'transparent';
      if (val > limit * 1.05) return '#F43F5E';
      if (val > limit * 0.92) return '#F59E0B';
      return '#10B981';
    });

    charts.trend = new Chart(document.getElementById('calorieTrendChart'), {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            type: 'bar',
            label: '當日熱量 (kcal)',
            data: dailyCalSeries,
            backgroundColor: barColors,
            borderRadius: 6,
            maxBarThickness: 26,
            order: 2
          },
          {
            type: 'line',
            label: `每日上限 (${limit} kcal)`,
            data: dates.map(() => limit),
            borderColor: '#F43F5E',
            borderWidth: 2,
            borderDash: [6, 4],
            pointRadius: 0,
            fill: false,
            order: 1
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: {
            display: true,
            position: 'bottom',
            labels: { color: textColor, boxWidth: 14, font: { size: 13 } }
          },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                if (ctx.datasetIndex === 0) {
                  return ctx.raw === null ? '當日：未紀錄' : `攝取：${formatNumber(ctx.raw)} kcal`;
                }
                return `上限：${formatNumber(ctx.raw)} kcal`;
              }
            }
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: textColor, font: { size: 12 }, maxRotation: 0, autoSkip: true }
          },
          y: {
            beginAtZero: true,
            suggestedMax: Math.round(limit * 1.2),
            grid: { color: gridColor },
            ticks: { color: textColor, font: { size: 12 } }
          }
        }
      }
    });

    const hasMacros = macroSumKcal > 0;
    charts.macro = new Chart(document.getElementById('macroPieChart'), {
      type: 'doughnut',
      data: {
        labels: hasMacros ? ['碳水', '蛋白質', '脂肪'] : ['尚無紀錄'],
        datasets: [
          {
            data: hasMacros ? [Math.round(carbKcal), Math.round(protKcal), Math.round(fatKcal)] : [1],
            backgroundColor: hasMacros
              ? ['#FBBF24', '#3B82F6', '#F43F5E']
              : [isDark ? '#1E293B' : '#E2E8F0'],
            borderWidth: 0,
            hoverOffset: 4
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '64%',
        plugins: {
          legend: { display: false },
          tooltip: {
            enabled: hasMacros,
            callbacks: {
              label: (ctx) => `${ctx.label}：${formatNumber(ctx.raw)} kcal (${pct(ctx.raw)}%)`
            }
          }
        }
      }
    });

    const divisor = Math.max(1, loggedCount);
    const catData = CATEGORIES.map((c) => Math.round((catTotals[c.id] || 0) / divisor));

    charts.category = new Chart(document.getElementById('categoryChart'), {
      type: 'bar',
      data: {
        labels: CATEGORIES.map((c) => c.label),
        datasets: [
          {
            label: loggedCount > 1 ? '有紀錄日均熱量 (kcal)' : '熱量 (kcal)',
            data: catData,
            backgroundColor: CATEGORIES.map((c) => c.color),
            borderRadius: 8,
            maxBarThickness: 42
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => `${loggedCount > 1 ? '日均' : '總計'}：${formatNumber(ctx.raw)} kcal`
            }
          }
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { color: textColor, font: { size: 13, weight: '600' } }
          },
          y: {
            beginAtZero: true,
            grid: { color: gridColor },
            ticks: { color: textColor, font: { size: 12 } }
          }
        }
      }
    });
  }

  // -------------------- AI Daily Settlement & Weekly Report --------------------
  function renderSavedReport() {
    const box = document.getElementById('aiReportContainer');
    if (!state.lastReport) {
      box.classList.add('hidden');
      return;
    }
    box.classList.remove('hidden');
    document.getElementById('aiReportTitle').textContent = state.lastReport.title;
    document.getElementById('aiReportTime').textContent = state.lastReport.time;
    document.getElementById('aiReportContent').innerHTML = renderSafeMarkdown(state.lastReport.content);
  }

  async function generateAiReport(type) {
    if (!ensureUserSelected()) return;
    if (!isGasConfigured()) {
      showToast('請先至「設定」輸入 GAS 網址與通關密語');
      switchTab('settings');
      return;
    }

    const btn = type === 'daily' ? document.getElementById('btnDailyReport') : document.getElementById('btnWeeklyReport');
    const originalHtml = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML = '<span>⏳</span><span>分析產出中…</span>';

    try {
      const p = state.profile;
      let promptText = '';
      let reportTitle = '';

      if (type === 'daily') {
        const dayMeals = getMealsByDate(selectedDate);
        const totals = getDayTotals(selectedDate);
        reportTitle = `📊 每日結算（${selectedDate}）`;

        const detailLines = dayMeals.length
          ? dayMeals
              .map(
                (m) =>
                  `- [${m.category}] ${m.name}：${m.calories} kcal（碳${m.carbs}g / 蛋${m.protein}g / 脂${m.fat}g）${
                    m.hiddenFatRisk ? `｜油脂備註：${m.hiddenFatRisk}` : ''
                  }`
              )
              .join('\n')
          : '【今日完全無紀錄】';

        promptText = `請幫使用者做「每日飲食結算」，保持客觀、溫和、零批判語氣，繁體中文條列精簡好讀。

【個人基準】${p.gender} / ${p.age}歲 / ${p.height}cm / ${p.weight}kg｜每日上限 ${p.calorieLimit} kcal｜蛋白質目標 ${p.proteinTarget}g
【結算日期】${selectedDate}
【當日紀錄狀態】${dayMeals.length ? `已紀錄 ${dayMeals.length} 筆，總熱量 ${Math.round(totals.calories)} kcal（與上限差距 ${Math.round(p.calorieLimit - totals.calories)} kcal），碳水 ${totals.carbs.toFixed(1)}g、蛋白質 ${totals.protein.toFixed(1)}g、脂肪 ${totals.fat.toFixed(1)}g` : '【未紀錄】（請明確說明當日未紀錄，不可自行補齊任何數值）'}
【逐餐明細】
${detailLines}

請輸出：
1. **今日總評**（熱量達標度、蛋白質達成度、三大營養素與點心佔比觀察）
2. **隱形油脂檢視**（指出本日需留意的油脂來源）
3. **明日 3 個微調建議**（具體、容易做到的小行動）`;
      } else {
        const dates = getAnalyticsDateWindow(7);
        reportTitle = `📅 每週報表（${formatShortDate(dates[0])} ～ ${formatShortDate(dates[dates.length - 1])}）`;

        let loggedDays = 0;
        let sumCal = 0;
        let sumProt = 0;
        let sumSnackCal = 0;

        const daySummaries = dates
          .map((d) => {
            const list = getMealsByDate(d);
            if (!list.length) {
              return `- ${d}：【未紀錄】`;
            }
            loggedDays += 1;
            const t = getDayTotals(d);
            const snackCal = list
              .filter((m) => normalizeCategory(m.category) === '點心')
              .reduce((s, m) => s + (Number(m.calories) || 0), 0);
            sumCal += t.calories;
            sumProt += t.protein;
            sumSnackCal += snackCal;
            return `- ${d}：${Math.round(t.calories)} kcal｜碳${t.carbs.toFixed(0)}g / 蛋${t.protein.toFixed(0)}g / 脂${t.fat.toFixed(0)}g｜點心 ${Math.round(snackCal)} kcal（共${list.length}筆）`;
          })
          .join('\n');

        promptText = `請幫使用者做「每週減脂飲食報表」，保持客觀、鼓勵、零批判語氣，繁體中文輸出。

⚠️ 嚴格原則：下方標示為【未紀錄】的日期，請務必在報表中明確標示「未紀錄」，**絕對不可自行補齊、猜測或將未紀錄日當作 0 kcal 計入平均**！

【個人基準】${p.gender} / ${p.age}歲 / ${p.height}cm / ${p.weight}kg｜每日上限 ${p.calorieLimit} kcal｜蛋白質目標 ${p.proteinTarget}g
【7日彙整】實際有紀錄天數：${loggedDays} / 7 天${
          loggedDays > 0
            ? `｜有紀錄日均熱量：${Math.round(sumCal / loggedDays)} kcal｜有紀錄日均蛋白質：${(sumProt / loggedDays).toFixed(1)}g｜點心日均：${Math.round(sumSnackCal / loggedDays)} kcal`
            : '（本週尚未有任何紀錄）'
        }
【每日明細】
${daySummaries}

請輸出：
1. **本週紀錄與達標概況**（點出有紀錄天數與未紀錄天數）
2. **熱量、蛋白質與點心／隱形油脂趨勢分析**
3. **下週 3 個微調建議**（每點簡短明確、低門檻可立即執行）`;
      }

      const content = await callGeminiViaGas({
        model: getGeminiModel(),
        systemPrompt: '你是專業、客觀、零批判的減脂營養教練。絕不捏造或補齊未紀錄日期的數據。',
        contents: [{ role: 'user', parts: [{ text: promptText }] }],
        temperature: 0.35
      });

      state.lastReport = {
        type,
        title: reportTitle,
        time: `${formatShortDate(getLocalDateStr())} ${getCurrentTimeStr()}`,
        content
      };
      saveState();
      renderSavedReport();
      showToast(`${type === 'daily' ? '每日結算' : '每週報表'}已產出`);
    } catch (err) {
      console.error(err);
      showToast(`產出報表失敗：${err.message}`);
    } finally {
      btn.disabled = false;
      btn.innerHTML = originalHtml;
    }
  }

  // -------------------- Settings & Preset Library --------------------
  function updateUserIdPresetButtons(currentInputVal) {
    const clean = sanitizeUserId(currentInputVal);
    document.querySelectorAll('#userIdPresetGroup .uid-pill').forEach((btn) => {
      btn.classList.toggle('active-uid', btn.dataset.presetUid === clean);
    });
  }

  function renderSettings() {
    const gasUrl = getGasUrl();
    const passcode = getPasscode();
    const userId = getUserId();
    const hasValidUid = isValidUserId(userId);
    const userLabel = getUserDisplayLabel(userId);
    const model = getGeminiModel();
    const configured = Boolean(gasUrl && passcode && hasValidUid);

    document.getElementById('inputUserId').value = hasValidUid ? userId : '';
    updateUserIdPresetButtons(hasValidUid ? userId : '');
    document.getElementById('inputGasUrl').value = gasUrl;
    document.getElementById('inputPasscode').value = passcode;
    document.getElementById('selectGeminiModel').value = model;

    const badge = document.getElementById('settingsGasBadge');
    const unlockBtn = document.getElementById('btnUnlockGasSettings');
    const lockBtn = document.getElementById('btnLockGasSettings');
    const lockedStatus = document.getElementById('gasLockedStatus');
    const configFields = document.getElementById('gasConfigFields');
    const userHint = document.getElementById('gasLockedUserHint');
    const modelHint = document.getElementById('gasLockedModelHint');

    if (configured) {
      // Configured: collapse sensitive inputs & userId switcher by default unless user explicitly unlocked
      badge.classList.add('hidden');
      const isLocked = !isGasSettingsUnlocked;
      lockedStatus.classList.toggle('hidden', !isLocked);
      configFields.classList.toggle('hidden', isLocked);
      unlockBtn.classList.toggle('hidden', !isLocked);
      lockBtn.classList.toggle('hidden', isLocked);
      if (userHint) {
        userHint.textContent = `👤 目前分流：${userLabel}（${userId}）`;
      }
      if (modelHint) {
        modelHint.textContent = `工作表：Meals_${userId} · AI 模型：${model}`;
      }
    } else {
      // First-time / unconfigured or missing identity: always auto-expand inputs
      isGasSettingsUnlocked = false;
      lockedStatus.classList.add('hidden');
      configFields.classList.remove('hidden');
      unlockBtn.classList.add('hidden');
      lockBtn.classList.add('hidden');
      badge.classList.remove('hidden');

      if (!hasValidUid) {
        badge.textContent = '請選擇使用者身分';
        badge.className = 'text-sm font-semibold px-2.5 py-0.5 rounded-full bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 shrink-0';
      } else if (gasUrl) {
        badge.textContent = '請輸入通關密語';
        badge.className = 'text-sm font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 shrink-0';
      } else {
        badge.textContent = '未設定';
        badge.className = 'text-sm font-semibold px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 shrink-0';
      }
    }

    const p = state.profile;
    document.getElementById('profileGender').value = p.gender || '女';
    document.getElementById('profileAge').value = p.age ?? 49;
    document.getElementById('profileHeight').value = p.height ?? 155;
    document.getElementById('profileWeight').value = p.weight ?? 56;
    document.getElementById('profileCalorieLimit').value = p.calorieLimit ?? 1800;
    document.getElementById('profileProteinTarget').value = p.proteinTarget ?? 90;
    document.getElementById('profileStartDate').value = p.startDate || getLocalDateStr();

    applyTheme(getSavedTheme());
    renderPresetsList();
  }

  function renderPresetsList() {
    const listEl = document.getElementById('presetsList');
    if (!state.presets.length) {
      listEl.innerHTML = `<p class="text-sm text-slate-400 text-center py-4">尚未建立常吃餐點，點右上角「＋ 新增」建立專屬基準庫。</p>`;
      return;
    }

    listEl.innerHTML = state.presets
      .map(
        (p) => `
        <div class="rounded-xl bg-slate-50 dark:bg-[#0E151D] border border-slate-200/70 dark:border-slate-800 px-3.5 py-3 flex items-center justify-between gap-2">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-1.5 flex-wrap">
              <span class="text-sm px-2 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300 font-semibold">${escapeHtml(p.category)}</span>
              <p class="text-base font-bold text-slate-900 dark:text-white truncate">${escapeHtml(p.name)}</p>
              ${Number(p.weightGrams) > 0 ? `<span class="text-xs font-semibold px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800 text-slate-600 dark:text-slate-300 tabular-nums">⚖️ ${formatNumber(p.weightGrams, 1)}g</span>` : ''}
            </div>
            <p class="text-sm text-slate-500 dark:text-slate-400 tabular-nums mt-1">
              ${formatNumber(p.calories, 1)} kcal · 碳${formatNumber(p.carbs, 1)}g · 蛋${formatNumber(p.protein, 1)}g · 脂${formatNumber(p.fat, 1)}g
            </p>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" data-log-preset="${escapeHtml(p.id)}" title="加入當日紀錄"
              class="px-2.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-white text-sm font-bold whitespace-nowrap">＋記</button>
            <button type="button" data-edit-preset="${escapeHtml(p.id)}" aria-label="編輯"
              class="w-9 h-9 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-base flex items-center justify-center">✏️</button>
            <button type="button" data-delete-preset="${escapeHtml(p.id)}" aria-label="刪除"
              class="w-9 h-9 rounded-lg bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-base flex items-center justify-center">🗑️</button>
          </div>
        </div>
      `
      )
      .join('');
  }

  function openPresetModal(preset = null) {
    const isEdit = Boolean(preset);
    document.getElementById('presetModalTitle').textContent = isEdit ? '編輯常吃餐點' : '新增常吃餐點';
    document.getElementById('presetFormId').value = isEdit ? preset.id : '';
    document.getElementById('presetFormName').value = isEdit ? preset.name : '';
    document.getElementById('presetFormCategory').value = isEdit ? normalizeCategory(preset.category) : '早餐';
    const presetWeight = isEdit ? normalizeWeightGrams(preset.weightGrams) : null;
    const presetWeightEl = document.getElementById('presetFormWeight');
    if (presetWeightEl) presetWeightEl.value = presetWeight !== null ? presetWeight : '';
    document.getElementById('presetFormCalories').value = isEdit ? Math.max(0, round1(preset.calories)) : '';
    document.getElementById('presetFormProtein').value = isEdit ? Math.max(0, round1(preset.protein)) : 0;
    document.getElementById('presetFormCarbs').value = isEdit ? Math.max(0, round1(preset.carbs)) : 0;
    document.getElementById('presetFormFat').value = isEdit ? Math.max(0, round1(preset.fat)) : 0;
    document.getElementById('presetFormHiddenFat').value = isEdit ? preset.hiddenFatRisk || '' : '';
    openModal('presetModal');
  }

  async function testGasConnection() {
    const rawUserId = document.getElementById('inputUserId').value;
    const userId = sanitizeUserId(rawUserId);
    const gasUrl = document.getElementById('inputGasUrl').value.trim();
    const passcode = document.getElementById('inputPasscode').value.trim();
    const model = document.getElementById('selectGeminiModel').value;
    const resultEl = document.getElementById('gasTestResult');
    const btn = document.getElementById('btnTestGas');

    if (!isValidUserId(userId)) {
      resultEl.className = 'rounded-xl p-3.5 text-sm leading-relaxed bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800';
      resultEl.textContent = INVALID_USER_ID_MESSAGE;
      resultEl.classList.remove('hidden');
      showToast(INVALID_USER_ID_MESSAGE, 4500);
      alert(INVALID_USER_ID_MESSAGE);
      document.getElementById('inputUserId').focus();
      return;
    }

    if (!gasUrl || !passcode) {
      resultEl.className = 'rounded-xl p-3.5 text-sm leading-relaxed bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-800';
      resultEl.textContent = '請先輸入「GAS 網頁應用程式網址」與「專屬通關密語」再測試連線。';
      resultEl.classList.remove('hidden');
      return;
    }

    btn.disabled = true;
    btn.textContent = '連線測試中…';
    resultEl.classList.add('hidden');

    const startMs = performance.now();
    try {
      const data = await callGasPost(
        { action: 'ping', testGemini: true, model },
        { gasUrl, passcode, userId }
      );
      const latency = Math.round(performance.now() - startMs);

      const prevUserId = getUserId();
      localStorage.setItem(STORAGE_KEYS.USER_ID, userId);
      localStorage.setItem(STORAGE_KEYS.GAS_URL, gasUrl);
      localStorage.setItem(STORAGE_KEYS.PASSCODE, passcode);
      localStorage.setItem(STORAGE_KEYS.MODEL, model);

      if (prevUserId !== userId) {
        state = loadState(userId);
      }

      isGasSettingsUnlocked = false;
      document.getElementById('inputPasscode').type = 'password';
      renderSettings();
      renderOverview();
      renderAiContextBar();

      const sheetTag = data.mealsSheetName || `Meals_${userId}`;
      resultEl.className = 'rounded-xl p-3.5 text-sm leading-relaxed bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border border-emerald-200 dark:border-emerald-800';
      resultEl.textContent = `✅ 連線成功（${latency} ms）！分流帳號：${getUserDisplayLabel(userId)}（工作表 ${sheetTag}，現有 ${data.mealCount} 筆紀錄），後端 Gemini (${data.model || model}) 回覆：「${data.geminiReply || '正常'}」，已自動鎖定儲存。`;
      resultEl.classList.remove('hidden');

      // Pull latest sheet records right after verified connection
      lastCloudPullAt = 0;
      await pullFromSheet({ silent: true, force: true });
    } catch (err) {
      resultEl.className = 'rounded-xl p-3.5 text-sm leading-relaxed bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-200 border border-rose-200 dark:border-rose-800';
      resultEl.textContent = `❌ 連線失敗：${err.message}`;
      resultEl.classList.remove('hidden');
    } finally {
      btn.disabled = false;
      btn.textContent = '🔌 測試連線';
    }
  }

  // -------------------- Export / Import JSON Backup --------------------
  function exportBackupJson() {
    const payload = {
      app: '20天穩定減脂｜智慧飲食追蹤',
      version: 2,
      exportedAt: new Date().toISOString(),
      note: '不含 GAS 網址、通關密語與任何 API Key 以確保安全',
      data: state
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `slim20-backup-${getLocalDateStr()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('已匯出 JSON 備份檔');
  }

  function importBackupJson(file) {
    if (!file) return;
    if (!ensureUserSelected()) {
      document.getElementById('importJsonInput').value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(reader.result);
        const importedData = parsed.data || parsed;
        if (!importedData || !Array.isArray(importedData.meals)) {
          throw new Error('JSON 格式不符，找不到飲食紀錄資料');
        }
        if (!confirm(`偵測到 ${importedData.meals.length} 筆飲食紀錄，確定要覆蓋目前資料（並同步至試算表）嗎？`)) {
          return;
        }
        const defaults = getDefaultState();
        state = {
          profile: { ...defaults.profile, ...(importedData.profile || {}) },
          meals: importedData.meals,
          activities: Array.isArray(importedData.activities) ? importedData.activities : [],
          presets: Array.isArray(importedData.presets) ? importedData.presets : defaults.presets,
          lastReport: importedData.lastReport || null
        };
        saveState();
        renderOverview();
        renderSettings();
        showToast(`已匯入 ${state.meals.length} 筆飲食紀錄`);

        await syncToSheet(
          {
            operation: 'replace_all',
            meals: state.meals,
            activities: state.activities || [],
            profile: state.profile,
            presets: state.presets
          },
          { silent: true }
        );
      } catch (err) {
        alert(`匯入失敗：${err.message}`);
      } finally {
        document.getElementById('importJsonInput').value = '';
      }
    };
    reader.readAsText(file);
  }

  // -------------------- iOS Standalone Detection & Service Worker --------------------
  function checkIosInstallTip() {
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    const dismissed = localStorage.getItem(STORAGE_KEYS.IOS_BANNER) === '1';
    if (isIos && !isStandalone && !dismissed) {
      document.getElementById('iosInstallBanner').classList.remove('hidden');
    }
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const isLocalDev = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    if (isLocalDev) {
      // Avoid stale SW cache during local dev testing on localhost
      navigator.serviceWorker.getRegistrations().then((regs) => {
        regs.forEach((reg) => reg.unregister());
      }).catch(() => {});
      if ('caches' in window) {
        caches.keys().then((keys) => {
          keys.forEach((k) => caches.delete(k));
        }).catch(() => {});
      }
      return;
    }
    if (location.protocol === 'https:') {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('./sw.js').catch((err) => {
          console.warn('SW registration skipped:', err);
        });
      });
    }
  }

  // -------------------- Event Bindings --------------------
  function bindEvents() {
    // Bottom navigation
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });

    // Header actions
    document.getElementById('btnHeaderSync').addEventListener('click', () => pullFromSheet({ silent: false, force: true }));
    document.getElementById('headerSubtitle')?.addEventListener('click', () => pullFromSheet({ silent: false, force: true }));
    document.getElementById('headerUserBadge')?.addEventListener('click', () => {
      if (!isValidUserId(getUserId())) {
        isGasSettingsUnlocked = true;
        switchTab('settings');
      }
    });
    document.getElementById('btnThemeToggle').addEventListener('click', toggleQuickTheme);
    document.getElementById('btnQuickCamera').addEventListener('click', () => {
      switchTab('ai');
      document.getElementById('cameraInput').click();
    });

    // iOS tip dismiss
    document.getElementById('btnDismissIosBanner').addEventListener('click', () => {
      localStorage.setItem(STORAGE_KEYS.IOS_BANNER, '1');
      document.getElementById('iosInstallBanner').classList.add('hidden');
    });

    // Date navigation
    document.getElementById('btnPrevDate').addEventListener('click', () => {
      selectedDate = addDays(selectedDate, -1);
      renderOverview();
    });
    document.getElementById('btnNextDate').addEventListener('click', () => {
      selectedDate = addDays(selectedDate, 1);
      renderOverview();
    });
    document.getElementById('btnJumpToday').addEventListener('click', () => {
      selectedDate = getLocalDateStr();
      renderOverview();
    });
    document.getElementById('datePickerInput').addEventListener('change', (e) => {
      if (e.target.value) {
        selectedDate = e.target.value;
        renderOverview();
      }
    });

    // Overview buttons
    document.getElementById('btnOverviewAiLog').addEventListener('click', () => switchTab('ai'));
    document.getElementById('btnManualAddMeal').addEventListener('click', () => openMealModal(null));
    document.getElementById('btnGoManagePresets').addEventListener('click', () => switchTab('settings'));
    document.getElementById('btnOpenRecommend').addEventListener('click', openRecommendModal);

    // Daily Light Activity interactions
    document.getElementById('activityTypeGroup').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-activity-type]');
      if (!btn) return;
      const typeId = btn.dataset.activityType;
      pendingActivityType = pendingActivityType === typeId ? null : typeId;
      renderActivityDurationPanel();
    });
    document.getElementById('btnCancelActivity').addEventListener('click', () => {
      pendingActivityType = null;
      renderActivityDurationPanel();
    });
    document.getElementById('activityDurationButtons').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-activity-min]');
      if (!btn || !pendingActivityType) return;
      addActivityRecord(pendingActivityType, Number(btn.dataset.activityMin));
    });
    document.getElementById('todayActivityList').addEventListener('click', (e) => {
      const delBtn = e.target.closest('[data-delete-activity]');
      if (!delBtn) return;
      deleteActivityById(delBtn.dataset.deleteActivity);
    });

    // Recommend Modal interactions
    document.getElementById('recommendSceneGroup').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-rec-scene]');
      if (!btn) return;
      selectedRecScene = btn.dataset.recScene;
      document.querySelectorAll('#recommendSceneGroup .scene-pill').forEach((pill) => {
        pill.classList.toggle('active-scene', pill === btn);
      });
      refreshRecommendStatusUI();
    });
    document.getElementById('btnRunRecommend').addEventListener('click', runNextMealRecommend);
    document.getElementById('recommendResults').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-adopt-rec]');
      if (!btn) return;
      const idx = Number(btn.dataset.adoptRec);
      const item = latestRecommendations[idx];
      if (!item) return;

      const created = addMealRecord({
        date: selectedDate,
        category: item.category,
        name: item.name,
        calories: item.calories,
        carbs: item.carbs,
        protein: item.protein,
        fat: item.fat,
        hiddenFatRisk: item.tip
      });
      if (!created) return;
      item.adopted = true;
      renderRecommendationResults(latestRecommendSummary, latestRecommendations);
      refreshRecommendStatusUI();
      showToast(`已採用並加入紀錄：「${item.name}」`);
    });

    // Quick preset strip delegation
    document.getElementById('quickPresetsStrip').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-quick-preset]');
      if (!btn) return;
      const preset = state.presets.find((p) => p.id === btn.dataset.quickPreset);
      if (!preset) return;
      const category = guessCategoryByTime();
      const created = addMealRecord({
        date: selectedDate,
        category,
        name: preset.name,
        weightGrams: normalizeWeightGrams(preset.weightGrams),
        calories: preset.calories,
        carbs: preset.carbs,
        protein: preset.protein,
        fat: preset.fat,
        hiddenFatRisk: preset.hiddenFatRisk
      });
      if (!created) return;
      showToast(`已記錄「${preset.name}」至${category}`);
    });

    // Meals container delegation
    document.getElementById('mealsContainer').addEventListener('click', (e) => {
      const addBtn = e.target.closest('[data-add-cat]');
      if (addBtn) {
        openMealModal(null, addBtn.dataset.addCat);
        return;
      }
      const favBtn = e.target.closest('[data-fav-meal]');
      if (favBtn) {
        const meal = state.meals.find((m) => m.id === favBtn.dataset.favMeal);
        if (meal) addMealToPresets(meal);
        return;
      }
      const editBtn = e.target.closest('[data-edit-meal]');
      if (editBtn) {
        const meal = state.meals.find((m) => m.id === editBtn.dataset.editMeal);
        if (meal) openMealModal(meal);
        return;
      }
      const delBtn = e.target.closest('[data-delete-meal]');
      if (delBtn) {
        deleteMealById(delBtn.dataset.deleteMeal);
      }
    });

    // Meal modal: dual-mode tabs, single AI estimate, save-and-next, & whole-meal batch split
    document.getElementById('mealModeTabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-meal-mode]');
      if (!btn) return;
      setMealModalMode(btn.dataset.mealMode);
    });
    document.getElementById('mealFormCategory').addEventListener('change', () => {
      if (mealModalMode === 'batch' && pendingBatchItems.length > 0) {
        renderBatchPreviewList();
      }
    });
    document.getElementById('btnAiEstimateMeal').addEventListener('click', estimateMealWithAi);
    document.getElementById('btnMealTakePhoto')?.addEventListener('click', () => {
      document.getElementById('mealCameraInput')?.click();
    });
    document.getElementById('btnMealUploadPhotos')?.addEventListener('click', () => {
      document.getElementById('mealGalleryInput')?.click();
    });
    document.getElementById('mealCameraInput')?.addEventListener('change', async (e) => {
      await handleMealModalPhotoFiles(e.target.files);
      e.target.value = '';
    });
    document.getElementById('mealGalleryInput')?.addEventListener('change', async (e) => {
      await handleMealModalPhotoFiles(e.target.files);
      e.target.value = '';
    });
    document.getElementById('mealPhotoPreviewList')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove-meal-photo]');
      if (!btn) return;
      removeMealModalPhoto(Number(btn.dataset.removeMealPhoto));
    });
    document.getElementById('btnToggleNutritionFields').addEventListener('click', () => {
      const fieldsEl = document.getElementById('mealNutritionFields');
      const isHidden = fieldsEl.classList.contains('hidden');
      setMealNutritionFieldsVisible(isHidden);
      if (isHidden) {
        document.getElementById('mealFormCalories').focus();
      }
    });
    document.getElementById('btnSaveAndNext').addEventListener('click', () => {
      saveSingleMealFromForm({ keepOpenForNext: true });
    });
    document.getElementById('btnAddMealToPresets')?.addEventListener('click', () => {
      const rawCal = document.getElementById('mealFormCalories').value.trim();
      const nameVal = document.getElementById('mealFormName').value.trim();
      if (!nameVal) {
        showToast('請先輸入餐點名稱');
        document.getElementById('mealFormName').focus();
        return;
      }
      if (rawCal === '' || Number.isNaN(Number(rawCal))) {
        setMealNutritionFieldsVisible(true);
        showToast('請先輸入熱量數字再加入常吃快記');
        document.getElementById('mealFormCalories').focus();
        return;
      }
      addMealToPresets({
        name: nameVal,
        category: document.getElementById('mealFormCategory').value,
        weightGrams: document.getElementById('mealFormWeight')?.value,
        calories: rawCal,
        protein: document.getElementById('mealFormProtein').value,
        carbs: document.getElementById('mealFormCarbs').value,
        fat: document.getElementById('mealFormFat').value,
        hiddenFatRisk: document.getElementById('mealFormHiddenFat').value
      });
    });

    // Batch mode interactions
    document.getElementById('btnAiAnalyzeBatch').addEventListener('click', analyzeBatchMealWithAi);
    document.getElementById('mealBatchList').addEventListener('change', (e) => {
      const cb = e.target.closest('[data-batch-check]');
      if (!cb) return;
      const idx = Number(cb.dataset.batchCheck);
      if (pendingBatchItems[idx]) {
        pendingBatchItems[idx].checked = cb.checked;
        renderBatchPreviewList();
      }
    });
    document.getElementById('btnCommitBatchMeals').addEventListener('click', commitBatchMeals);

    // Meal modal form submit (Single mode Save)
    document.getElementById('mealForm').addEventListener('submit', (e) => {
      e.preventDefault();
      if (mealModalMode === 'batch') {
        if (pendingBatchItems.length > 0) {
          commitBatchMeals();
        } else {
          analyzeBatchMealWithAi();
        }
        return;
      }
      saveSingleMealFromForm({ keepOpenForNext: false });
    });

    // Close modals
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeModal(backdrop.id);
      });
    });

    // AI Tab: Camera & Gallery Upload
    document.getElementById('btnTakePhoto').addEventListener('click', () => {
      document.getElementById('cameraInput').click();
    });
    document.getElementById('btnPickGallery').addEventListener('click', () => {
      document.getElementById('galleryInput').click();
    });
    document.getElementById('cameraInput').addEventListener('change', (e) => {
      handleImageSelected(e.target.files?.[0]);
    });
    document.getElementById('galleryInput').addEventListener('change', (e) => {
      handleImageSelected(e.target.files?.[0]);
    });
    document.getElementById('btnRemoveImage').addEventListener('click', clearPendingImage);
    document.getElementById('chatMealTypeGroup').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-chat-meal-type]');
      if (!btn) return;
      selectedChatMealType = btn.dataset.chatMealType;
      chatMealTypeManuallySet = true;
      renderChatMealTypeSelector();
    });

    // AI Tab: Send & textarea auto-grow
    const chatInput = document.getElementById('chatInput');
    chatInput.addEventListener('input', () => {
      chatInput.style.height = 'auto';
      chatInput.style.height = `${Math.min(chatInput.scrollHeight, 112)}px`;
    });
    chatInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        sendChatMessage();
      }
    });
    document.getElementById('btnSendChat').addEventListener('click', () => sendChatMessage());
    document.getElementById('btnAiGoSettings').addEventListener('click', () => switchTab('settings'));
    document.getElementById('btnClearChat').addEventListener('click', () => {
      if (chatHistory.length && !confirm('確定要清除目前對話紀錄，開始新對話嗎？')) return;
      chatHistory = [];
      saveChatHistory();
      renderChatMessages();
      showToast('已開啟新對話');
    });

    // AI Quick chips
    document.getElementById('aiQuickChips').addEventListener('click', (e) => {
      const chip = e.target.closest('.ai-chip');
      if (!chip) return;
      const prompt = chip.dataset.prompt;
      if (pendingImage) {
        sendChatMessage(prompt);
      } else {
        chatInput.value = prompt;
        chatInput.focus();
      }
    });

    // AI Chat Messages Delegation
    document.getElementById('chatMessages').addEventListener('change', (e) => {
      const sel = e.target.closest('[data-ai-cat-msg]');
      if (!sel) return;
      const msgIdx = Number(sel.dataset.aiCatMsg);
      const mealIdx = Number(sel.dataset.aiCatMeal);
      if (chatHistory[msgIdx]?.parsedMeals?.[mealIdx]) {
        chatHistory[msgIdx].parsedMeals[mealIdx].category = sel.value;
        saveChatHistory();
        renderChatMessages();
      }
    });

    document.getElementById('chatMessages').addEventListener('click', (e) => {
      const addBtn = e.target.closest('[data-add-ai-msg]');
      if (addBtn) {
        const msgIdx = Number(addBtn.dataset.addAiMsg);
        const mealIdx = Number(addBtn.dataset.addAiMeal);
        const meal = chatHistory[msgIdx]?.parsedMeals?.[mealIdx];
        if (!meal) return;

        const created = addMealRecord({
          date: selectedDate,
          category: meal.category,
          name: meal.name,
          calories: meal.calories,
          carbs: meal.carbs,
          protein: meal.protein,
          fat: meal.fat,
          hiddenFatRisk: meal.hiddenFatRisk,
          weightGrams: meal.weightGrams || null
        });
        if (!created) return;
        meal.added = true;
        saveChatHistory();
        renderChatMessages();
        showToast(`已加入 ${formatShortDate(selectedDate)}「${meal.name}」`);
        return;
      }

      const presetBtn = e.target.closest('[data-save-preset-msg]');
      if (presetBtn) {
        const msgIdx = Number(presetBtn.dataset.savePresetMsg);
        const mealIdx = Number(presetBtn.dataset.savePresetMeal);
        const meal = chatHistory[msgIdx]?.parsedMeals?.[mealIdx];
        if (!meal) return;
        addMealToPresets(meal);
      }
    });

    // Analytics Tab
    document.querySelectorAll('.range-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        analyticsRange = Number(btn.dataset.range) || 7;
        document.querySelectorAll('.range-btn').forEach((b) => {
          b.classList.toggle('active-range', b === btn);
        });
        renderAnalytics();
      });
    });
    document.getElementById('btnDailyReport').addEventListener('click', () => generateAiReport('daily'));
    document.getElementById('btnWeeklyReport').addEventListener('click', () => generateAiReport('weekly'));
    document.getElementById('btnCopyReport').addEventListener('click', async () => {
      if (!state.lastReport?.content) return;
      try {
        await navigator.clipboard.writeText(`${state.lastReport.title}\n\n${state.lastReport.content}`);
        showToast('已複製報表內容');
      } catch {
        showToast('瀏覽器不支援自動複製，請手動選取');
      }
    });

    // Settings: GAS Proxy, User Partition & Cloud Sync
    document.getElementById('userIdPresetGroup').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-preset-uid]');
      if (!btn) return;
      const uid = btn.dataset.presetUid;
      document.getElementById('inputUserId').value = uid;
      updateUserIdPresetButtons(uid);
    });
    document.getElementById('inputUserId').addEventListener('input', (e) => {
      updateUserIdPresetButtons(e.target.value);
    });
    document.getElementById('btnUnlockGasSettings').addEventListener('click', () => {
      if (!confirm('確定要解鎖並修改連線設定與分流帳號嗎？')) return;
      isGasSettingsUnlocked = true;
      renderSettings();
    });
    document.getElementById('btnLockGasSettings').addEventListener('click', () => {
      isGasSettingsUnlocked = false;
      document.getElementById('inputPasscode').type = 'password';
      renderSettings();
    });
    document.getElementById('btnTogglePasscode').addEventListener('click', () => {
      const inp = document.getElementById('inputPasscode');
      inp.type = inp.type === 'password' ? 'text' : 'password';
    });
    document.getElementById('btnSaveGas').addEventListener('click', async () => {
      const prevUserId = getUserId();
      const userId = sanitizeUserId(document.getElementById('inputUserId').value);
      const gasUrl = document.getElementById('inputGasUrl').value.trim();
      const passcode = document.getElementById('inputPasscode').value.trim();
      const model = document.getElementById('selectGeminiModel').value;

      if (!isValidUserId(userId)) {
        showToast(INVALID_USER_ID_MESSAGE, 4500);
        alert(INVALID_USER_ID_MESSAGE);
        document.getElementById('inputUserId').focus();
        return;
      }

      localStorage.setItem(STORAGE_KEYS.USER_ID, userId);

      if (gasUrl) localStorage.setItem(STORAGE_KEYS.GAS_URL, gasUrl);
      else localStorage.removeItem(STORAGE_KEYS.GAS_URL);

      if (passcode) localStorage.setItem(STORAGE_KEYS.PASSCODE, passcode);
      else localStorage.removeItem(STORAGE_KEYS.PASSCODE);

      localStorage.setItem(STORAGE_KEYS.MODEL, model);

      if (prevUserId !== userId) {
        state = loadState(userId);
        lastCloudPullAt = 0;
      }

      isGasSettingsUnlocked = false;
      document.getElementById('inputPasscode').type = 'password';
      renderSettings();
      renderOverview();
      renderAiContextBar();
      showToast(`已儲存連線設定（目前分流：${getUserDisplayLabel(userId)}）`);

      const effectiveGasUrl = gasUrl || DEFAULT_GAS_URL;
      if (effectiveGasUrl && passcode) {
        await pullFromSheet({ silent: false, force: true });
      } else {
        updateSyncStatusUI('本機離線快取', '💾', false);
      }
    });
    document.getElementById('btnTestGas').addEventListener('click', testGasConnection);
    document.getElementById('btnPullCloud').addEventListener('click', () => pullFromSheet({ silent: false, force: true }));
    document.getElementById('btnPushCloud').addEventListener('click', async () => {
      if (!ensureUserSelected()) return;
      if (!isGasConfigured()) {
        showToast('請先設定 GAS 網址與通關密語');
        return;
      }
      const uid = getUserId();
      if (!confirm(`確定要以本機「${getUserDisplayLabel(uid)}」的 ${state.meals.length} 筆餐點與 ${(state.activities || []).length} 筆運動紀錄，覆寫試算表分頁 Meals_${uid} 嗎？`)) return;
      await syncToSheet(
        {
          operation: 'replace_all',
          meals: state.meals,
          activities: state.activities || [],
          profile: state.profile,
          presets: state.presets
        },
        { silent: false }
      );
    });

    // Settings: Profile
    document.getElementById('btnSaveProfile').addEventListener('click', () => {
      if (!ensureUserSelected()) return;
      state.profile = {
        gender: document.getElementById('profileGender').value,
        age: Math.max(10, Number(document.getElementById('profileAge').value) || 49),
        height: Math.max(100, Number(document.getElementById('profileHeight').value) || 155),
        weight: Math.max(30, Number(document.getElementById('profileWeight').value) || 56),
        calorieLimit: Math.max(800, Math.round(Number(document.getElementById('profileCalorieLimit').value) || 1800)),
        proteinTarget: Math.max(30, Math.round(Number(document.getElementById('profileProteinTarget').value) || 90)),
        startDate: document.getElementById('profileStartDate').value || getLocalDateStr()
      };
      saveState();
      renderOverview();
      renderAiContextBar();
      syncToSheet({ operation: 'config_only', profile: state.profile }, { silent: true });
      showToast('已更新個人基準與每日目標');
    });

    // Settings: Presets
    document.getElementById('btnAddPreset').addEventListener('click', () => openPresetModal(null));
    document.getElementById('presetsList').addEventListener('click', (e) => {
      const logBtn = e.target.closest('[data-log-preset]');
      if (logBtn) {
        const preset = state.presets.find((p) => p.id === logBtn.dataset.logPreset);
        if (!preset) return;
        const category = guessCategoryByTime();
        const created = addMealRecord({
          date: selectedDate,
          category,
          name: preset.name,
          weightGrams: normalizeWeightGrams(preset.weightGrams),
          calories: preset.calories,
          carbs: preset.carbs,
          protein: preset.protein,
          fat: preset.fat,
          hiddenFatRisk: preset.hiddenFatRisk
        });
        if (!created) return;
        showToast(`已加入 ${formatShortDate(selectedDate)} ${category}「${preset.name}」`);
        return;
      }
      const editBtn = e.target.closest('[data-edit-preset]');
      if (editBtn) {
        const preset = state.presets.find((p) => p.id === editBtn.dataset.editPreset);
        if (preset) openPresetModal(preset);
        return;
      }
      const delBtn = e.target.closest('[data-delete-preset]');
      if (delBtn) {
        if (!ensureUserSelected()) return;
        const preset = state.presets.find((p) => p.id === delBtn.dataset.deletePreset);
        if (!preset) return;
        if (!confirm(`確定要從基準庫刪除「${preset.name}」嗎？`)) return;
        state.presets = state.presets.filter((p) => p.id !== preset.id);
        saveState();
        renderPresetsList();
        renderOverview();
        syncToSheet({ operation: 'config_only', presets: state.presets }, { silent: true });
        showToast('已刪除常吃餐點');
      }
    });

    document.getElementById('presetForm').addEventListener('submit', (e) => {
      e.preventDefault();
      if (!ensureUserSelected()) return;
      const id = document.getElementById('presetFormId').value;
      const nameVal = document.getElementById('presetFormName').value.trim();
      const rawCal = document.getElementById('presetFormCalories').value.trim();
      if (!nameVal) {
        showToast('請輸入常吃餐點名稱');
        document.getElementById('presetFormName').focus();
        return;
      }
      if (rawCal === '' || Number.isNaN(Number(rawCal))) {
        showToast('請輸入熱量數字');
        document.getElementById('presetFormCalories').focus();
        return;
      }
      const rawWeight = (document.getElementById('presetFormWeight')?.value || '').trim();
      const rawProtein = document.getElementById('presetFormProtein').value;
      const rawCarbs = document.getElementById('presetFormCarbs').value;
      const rawFat = document.getElementById('presetFormFat').value;
      const wasRounded = hasAnyValueRoundedTo1([rawWeight, rawCal, rawProtein, rawCarbs, rawFat]);
      const roundNote = wasRounded ? '（數值已四捨五入調整至小數點後 1 位）' : '';
      const payload = {
        name: nameVal,
        category: document.getElementById('presetFormCategory').value,
        weightGrams: rawWeight !== '' ? normalizeWeightGrams(rawWeight) : null,
        calories: Math.max(0, round1(rawCal)),
        protein: Math.max(0, round1(rawProtein)),
        carbs: Math.max(0, round1(rawCarbs)),
        fat: Math.max(0, round1(rawFat)),
        hiddenFatRisk: document.getElementById('presetFormHiddenFat').value.trim()
      };
      if (id) {
        const idx = state.presets.findIndex((p) => p.id === id);
        if (idx !== -1) state.presets[idx] = { ...state.presets[idx], ...payload };
        showToast(`已更新常吃餐點${roundNote}`, wasRounded ? 3800 : 2800);
      } else {
        state.presets.unshift({ id: generateId('preset'), ...payload });
        showToast(`已新增常吃餐點${roundNote}`, wasRounded ? 3800 : 2800);
      }
      saveState();
      renderPresetsList();
      renderOverview();
      syncToSheet({ operation: 'config_only', presets: state.presets }, { silent: true });
      closeModal('presetModal');
    });

    // Settings: Theme
    document.querySelectorAll('.theme-choice-btn').forEach((btn) => {
      btn.addEventListener('click', () => applyTheme(btn.dataset.themeChoice));
    });
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (getSavedTheme() === 'system') applyTheme('system');
    });

    // Settings: Backup & Reset
    document.getElementById('btnExportJson').addEventListener('click', exportBackupJson);
    document.getElementById('btnImportJson').addEventListener('click', () => {
      document.getElementById('importJsonInput').click();
    });
    document.getElementById('importJsonInput').addEventListener('change', (e) => {
      importBackupJson(e.target.files?.[0]);
    });
    document.getElementById('btnResetMeals').addEventListener('click', async () => {
      if (!ensureUserSelected()) return;
      const uid = getUserId();
      if (!confirm(`確定要清空目前分流「${getUserDisplayLabel(uid)}」（Meals_${uid}）的所有飲食紀錄嗎？建議先匯出 JSON 備份。`)) return;
      state.meals = [];
      state.lastReport = null;
      saveState();
      renderOverview();
      showToast('已清空所有飲食紀錄');
      await syncToSheet({ operation: 'replace_all', meals: [] }, { silent: true });
    });

    // Cross-device sync: auto-pull when tab returns to foreground / window regains focus (30s cooldown)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        triggerAutoPullIfEligible();
      }
    });
    window.addEventListener('focus', () => {
      triggerAutoPullIfEligible();
    });
  }

  // -------------------- Bootstrap --------------------
  function init() {
    // Clean up any legacy direct API key from older versions
    try {
      localStorage.removeItem(STORAGE_KEYS.LEGACY_API_KEY);
    } catch {}

    selectedChatMealType = guessCategoryByTime();
    applyTheme(getSavedTheme());
    bindEvents();
    checkIosInstallTip();
    registerServiceWorker();
    renderOverview();
    renderChatMealTypeSelector();
    renderAiContextBar();

    if (!isValidUserId(getUserId())) {
      updateSyncStatusUI('未選擇身分', '⚠️', false);
    } else if (isGasConfigured()) {
      pullFromSheet({ silent: true, force: true });
    } else {
      updateSyncStatusUI('本機離線快取', '💾', false);
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
