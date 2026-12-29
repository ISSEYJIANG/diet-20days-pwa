/**
 * =========================================================================
 * 20天穩定減脂｜智慧飲食追蹤 PWA — Google Apps Script 後端中轉站 (Code.gs)
 * =========================================================================
 * 功能：
 * 1. 安全保護 GEMINI_API_KEY（僅存於指令碼屬性，前端完全不接觸）
 * 2. 簡易通關密語驗證（APP_PASSCODE，由指令碼屬性讀取）
 * 3. doPost(e):
 *    - action: 'analyze' -> 接收文字與 Base64 圖片，代為呼叫 Gemini API 分析餐點／產出報表
 *    - action: 'sync'    -> 將新增、更新或刪除的飲食紀錄與設定同步至綁定的 Google 試算表
 *    - action: 'ping'    -> 測試網址、通關密語、試算表權限與 Gemini Key 設定狀態
 * 4. doGet(e):
 *    - 驗證通關密語後，讀取 Google 試算表中的歷史飲食紀錄與個人基準回傳 JSON
 *
 * 【必要設定：指令碼屬性 (Script Properties)】
 * - GEMINI_API_KEY : 您的 Google AI Studio Gemini API Key
 * - APP_PASSCODE   : 您自訂的專屬通關密語（例如：slim20-2026）
 */

const SHEET_MEALS = 'Meals';
const SHEET_CONFIG = 'Config';
const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';

const ALLOWED_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-2.5-pro',
  'gemini-2.0-flash'
];

const MEAL_HEADERS = [
  'id',
  'date',
  'time',
  'category',
  'name',
  'calories',
  'carbs',
  'protein',
  'fat',
  'hiddenFatRisk',
  'createdAt',
  'updatedAt'
];

// -------------------- HTTP Entry Points --------------------

/**
 * GET: 讀取 Google 試算表歷史飲食紀錄（或 ping 測試連線）
 * 範例：GET <GAS_URL>?passcode=<APP_PASSCODE>&action=records
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const auth = verifyPasscode_(params.passcode);
    if (!auth.ok) {
      return jsonResponse_({ ok: false, error: auth.error });
    }

    const action = (params.action || 'records').toLowerCase();
    if (action === 'ping') {
      return jsonResponse_(buildPingStatus_());
    }

    const data = readAllDataFromSheet_();
    return jsonResponse_({
      ok: true,
      meals: data.meals,
      profile: data.profile,
      presets: data.presets,
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: 'GET 處理失敗：' + err.message });
  }
}

/**
 * POST: 處理 AI 分析 (analyze)、試算表同步 (sync) 與連線測試 (ping)
 * 前端請使用 Content-Type: text/plain;charset=utf-8 送出 JSON 字串以避開 CORS preflight
 */
function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      return jsonResponse_({ ok: false, error: '未收到有效的 POST 內容' });
    }

    let payload;
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (parseErr) {
      return jsonResponse_({ ok: false, error: 'JSON 格式解析失敗' });
    }

    const auth = verifyPasscode_(payload.passcode);
    if (!auth.ok) {
      return jsonResponse_({ ok: false, error: auth.error });
    }

    const action = String(payload.action || '').toLowerCase();

    if (action === 'ping') {
      const status = buildPingStatus_();
      if (payload.testGemini) {
        const testRes = callGeminiProxy_({
          model: payload.model,
          contents: [{ role: 'user', parts: [{ text: '請只回覆「連線成功」四個字。' }] }],
          temperature: 0
        });
        status.geminiTestOk = true;
        status.geminiReply = testRes.text.slice(0, 30);
        status.model = testRes.model;
      }
      return jsonResponse_(status);
    }

    if (action === 'analyze') {
      const result = callGeminiProxy_(payload);
      return jsonResponse_({
        ok: true,
        text: result.text,
        model: result.model
      });
    }

    if (action === 'sync') {
      const syncResult = handleSheetSync_(payload);
      return jsonResponse_({
        ok: true,
        ...syncResult,
        serverTime: new Date().toISOString()
      });
    }

    return jsonResponse_({ ok: false, error: '不支援的 action：' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message || String(err) });
  }
}

// -------------------- Auth & Health Check --------------------

function verifyPasscode_(incomingPasscode) {
  const props = PropertiesService.getScriptProperties();
  const expected = (props.getProperty('APP_PASSCODE') || '').trim();
  if (!expected) {
    return {
      ok: false,
      error: '後端尚未設定 APP_PASSCODE，請於 Apps Script「專案設定 → 指令碼屬性」新增。'
    };
  }
  const actual = String(incomingPasscode || '').trim();
  if (!actual || actual !== expected) {
    return { ok: false, error: '通關密語錯誤，請檢查設定頁輸入是否正確。' };
  }
  return { ok: true };
}

function buildPingStatus_() {
  const props = PropertiesService.getScriptProperties();
  const hasGeminiKey = Boolean((props.getProperty('GEMINI_API_KEY') || '').trim());
  const ss = getBoundSpreadsheet_();
  const mealsSheet = ensureMealsSheet_(ss);
  const mealCount = Math.max(0, mealsSheet.getLastRow() - 1);
  return {
    ok: true,
    hasGeminiKey: hasGeminiKey,
    spreadsheetName: ss.getName(),
    mealCount: mealCount,
    serverTime: new Date().toISOString()
  };
}

// -------------------- Gemini API Proxy --------------------

function callGeminiProxy_(payload) {
  const props = PropertiesService.getScriptProperties();
  const apiKey = (props.getProperty('GEMINI_API_KEY') || '').trim();
  if (!apiKey) {
    throw new Error('後端尚未設定 GEMINI_API_KEY，請於 Apps Script 指令碼屬性中新增。');
  }

  const requestedModel = String(payload.model || DEFAULT_GEMINI_MODEL).trim();
  const model = ALLOWED_MODELS.indexOf(requestedModel) !== -1 ? requestedModel : DEFAULT_GEMINI_MODEL;

  // 支援前端傳送完整多輪 contents，或簡易單輪 text + imageBase64
  let contents = Array.isArray(payload.contents) && payload.contents.length ? payload.contents : null;
  if (!contents) {
    const parts = [];
    if (payload.imageBase64) {
      parts.push({
        inline_data: {
          mime_type: payload.imageMime || 'image/jpeg',
          data: payload.imageBase64
        }
      });
    }
    const text = String(payload.text || '請分析這張餐點照片的熱量與三大營養素。').trim();
    parts.push({ text: text });
    contents = [{ role: 'user', parts: parts }];
  }

  const systemPrompt = payload.systemPrompt || getFallbackSystemPrompt_();
  const temperature = typeof payload.temperature === 'number' ? payload.temperature : 0.35;

  const requestBody = {
    contents: contents,
    generationConfig: {
      temperature: temperature,
      maxOutputTokens: 2048
    }
  };

  if (systemPrompt) {
    requestBody.system_instruction = {
      parts: [{ text: systemPrompt }]
    };
  }

  const endpoint =
    'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model) +
    ':generateContent?key=' +
    encodeURIComponent(apiKey);

  const response = UrlFetchApp.fetch(endpoint, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify(requestBody),
    muteHttpExceptions: true
  });

  const statusCode = response.getResponseCode();
  const rawBody = response.getContentText();
  let data = {};
  try {
    data = JSON.parse(rawBody);
  } catch (e) {}

  if (statusCode < 200 || statusCode >= 300) {
    const msg = (data && data.error && data.error.message) || ('Gemini HTTP ' + statusCode);
    throw new Error('Gemini API 錯誤：' + msg);
  }

  const parts =
    (data &&
      data.candidates &&
      data.candidates[0] &&
      data.candidates[0].content &&
      data.candidates[0].content.parts) ||
    [];

  const text = parts
    .map(function (p) {
      return p.text || '';
    })
    .join('\n')
    .trim();

  if (!text) {
    throw new Error('Gemini 回傳內容為空，請稍後再試');
  }

  return { text: text, model: model };
}

function getFallbackSystemPrompt_() {
  return [
    '你是「20天穩定減脂｜智慧飲食追蹤」專屬營養與防呆教練（繁體中文）。',
    '預設基準：女 / 49歲 / 155cm / 56kg、每日熱量上限 1,800 kcal、蛋白質目標 90g。',
    '1. 防呆先問：若無法判斷烹調方式、用油量、淋醬或主食份量，先反問 2～3 個簡短問題，反問時不要輸出 JSON。',
    '2. 隱形油脂提醒：針對炒菜油、炸物裹粉、沙拉醬、滷汁、堅果或魚油標示熱量風險。',
    '3. 點心與額外進食：非正餐自動歸類為「點心」，保持客觀零批判語氣並給下餐微調建議。',
    '4. 資訊充足時，於回覆尾端附上 ```json {"meals":[{"name":"","category":"早餐|午餐|晚餐|點心","calories":0,"carbs":0,"protein":0,"fat":0,"hiddenFatRisk":""}]} ```。'
  ].join('\n');
}

// -------------------- Google Sheets Sync Engine --------------------

function getBoundSpreadsheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error('找不到綁定的 Google 試算表，請從 Google 試算表的「擴充功能 → Apps Script」建立此腳本。');
  }
  return ss;
}

function ensureMealsSheet_(ss) {
  let sheet = ss.getSheetByName(SHEET_MEALS);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_MEALS);
    sheet.getRange(1, 1, 1, MEAL_HEADERS.length).setValues([MEAL_HEADERS]);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, MEAL_HEADERS.length).setValues([MEAL_HEADERS]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function ensureConfigSheet_(ss) {
  let sheet = ss.getSheetByName(SHEET_CONFIG);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_CONFIG);
    sheet.getRange(1, 1, 1, 3).setValues([['key', 'value', 'updatedAt']]);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, 3).setValues([['key', 'value', 'updatedAt']]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function formatCellDate_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return String(val || '').trim();
}

function mealToRow_(meal) {
  const nowIso = new Date().toISOString();
  return [
    String(meal.id || ''),
    String(meal.date || ''),
    String(meal.time || ''),
    String(meal.category || '點心'),
    String(meal.name || ''),
    Number(meal.calories) || 0,
    Number(meal.carbs) || 0,
    Number(meal.protein) || 0,
    Number(meal.fat) || 0,
    String(meal.hiddenFatRisk || ''),
    Number(meal.createdAt) || Date.now(),
    nowIso
  ];
}

function readAllDataFromSheet_() {
  const ss = getBoundSpreadsheet_();
  const mealsSheet = ensureMealsSheet_(ss);
  const configSheet = ensureConfigSheet_(ss);

  const meals = [];
  const lastMealRow = mealsSheet.getLastRow();
  if (lastMealRow > 1) {
    const rows = mealsSheet.getRange(2, 1, lastMealRow - 1, MEAL_HEADERS.length).getValues();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r[0] && !r[4]) continue;
      meals.push({
        id: String(r[0]),
        date: formatCellDate_(r[1]),
        time: String(r[2] || ''),
        category: String(r[3] || '點心'),
        name: String(r[4] || ''),
        calories: Number(r[5]) || 0,
        carbs: Number(r[6]) || 0,
        protein: Number(r[7]) || 0,
        fat: Number(r[8]) || 0,
        hiddenFatRisk: String(r[9] || ''),
        createdAt: Number(r[10]) || Date.now()
      });
    }
  }

  let profile = null;
  let presets = null;
  const lastCfgRow = configSheet.getLastRow();
  if (lastCfgRow > 1) {
    const cfgRows = configSheet.getRange(2, 1, lastCfgRow - 1, 2).getValues();
    for (let i = 0; i < cfgRows.length; i++) {
      const key = String(cfgRows[i][0] || '').trim();
      const rawVal = cfgRows[i][1];
      if (!key || !rawVal) continue;
      try {
        if (key === 'profile') profile = JSON.parse(rawVal);
        if (key === 'presets') presets = JSON.parse(rawVal);
      } catch (e) {}
    }
  }

  return { meals: meals, profile: profile, presets: presets };
}

function upsertConfigKey_(configSheet, key, objValue) {
  const jsonStr = JSON.stringify(objValue);
  const nowIso = new Date().toISOString();
  const lastRow = configSheet.getLastRow();
  if (lastRow > 1) {
    const keys = configSheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < keys.length; i++) {
      if (String(keys[i][0]).trim() === key) {
        configSheet.getRange(i + 2, 2, 1, 2).setValues([[jsonStr, nowIso]]);
        return;
      }
    }
  }
  configSheet.appendRow([key, jsonStr, nowIso]);
}

function handleSheetSync_(payload) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getBoundSpreadsheet_();
    const mealsSheet = ensureMealsSheet_(ss);
    const configSheet = ensureConfigSheet_(ss);

    const operation = String(payload.operation || 'upsert').toLowerCase();

    // 同步個人目標與常吃基準庫（如有帶入）
    if (payload.profile && typeof payload.profile === 'object') {
      upsertConfigKey_(configSheet, 'profile', payload.profile);
    }
    if (Array.isArray(payload.presets)) {
      upsertConfigKey_(configSheet, 'presets', payload.presets);
    }

    // 1. 刪除單筆餐點
    if (operation === 'delete' && payload.mealId) {
      const targetId = String(payload.mealId);
      const lastRow = mealsSheet.getLastRow();
      if (lastRow > 1) {
        const ids = mealsSheet.getRange(2, 1, lastRow - 1, 1).getValues();
        for (let i = ids.length - 1; i >= 0; i--) {
          if (String(ids[i][0]) === targetId) {
            mealsSheet.deleteRow(i + 2);
            break;
          }
        }
      }
      return { operation: 'delete', deletedId: targetId };
    }

    // 2. 整批覆寫（用於 JSON 匯入、清空紀錄或初次將本機紀錄全量推送至雲端）
    if (operation === 'replace_all' && Array.isArray(payload.meals)) {
      const lastRow = mealsSheet.getLastRow();
      if (lastRow > 1) {
        mealsSheet.getRange(2, 1, lastRow - 1, MEAL_HEADERS.length).clearContent();
      }
      if (payload.meals.length > 0) {
        const rows = payload.meals.map(mealToRow_);
        mealsSheet.getRange(2, 1, rows.length, MEAL_HEADERS.length).setValues(rows);
      }
      return { operation: 'replace_all', syncedCount: payload.meals.length };
    }

    // 3. 僅更新設定（profile / presets）
    if (operation === 'config_only') {
      return { operation: 'config_only' };
    }

    // 4. 預設：新增或更新單筆／多筆餐點（upsert）
    const incomingMeals = Array.isArray(payload.meals)
      ? payload.meals
      : payload.meal
      ? [payload.meal]
      : [];

    if (incomingMeals.length > 0) {
      const lastRow = mealsSheet.getLastRow();
      const idToRowIndex = {};
      if (lastRow > 1) {
        const existingIds = mealsSheet.getRange(2, 1, lastRow - 1, 1).getValues();
        for (let i = 0; i < existingIds.length; i++) {
          const idStr = String(existingIds[i][0] || '').trim();
          if (idStr) idToRowIndex[idStr] = i + 2;
        }
      }

      const toAppend = [];
      for (let i = 0; i < incomingMeals.length; i++) {
        const m = incomingMeals[i];
        if (!m || !m.id) continue;
        const rowValues = mealToRow_(m);
        const existingRowIdx = idToRowIndex[String(m.id)];
        if (existingRowIdx) {
          mealsSheet.getRange(existingRowIdx, 1, 1, MEAL_HEADERS.length).setValues([rowValues]);
        } else {
          toAppend.push(rowValues);
        }
      }

      if (toAppend.length > 0) {
        const startRow = mealsSheet.getLastRow() + 1;
        mealsSheet.getRange(startRow, 1, toAppend.length, MEAL_HEADERS.length).setValues(toAppend);
      }
    }

    return { operation: 'upsert', syncedCount: incomingMeals.length };
  } finally {
    lock.releaseLock();
  }
}

// -------------------- JSON Output Helper --------------------

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON
  );
}
