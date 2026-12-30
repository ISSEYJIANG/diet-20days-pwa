/**
 * =========================================================================
 * 20天穩定減脂｜智慧飲食追蹤 PWA — Google Apps Script 後端中轉站 (Code.gs)
 * =========================================================================
 * 功能：
 * 1. 安全保護 GEMINI_API_KEY（僅存於指令碼屬性，前端完全不接觸）
 * 2. 簡易通關密語驗證（APP_PASSCODE，由指令碼屬性讀取）
 * 3. doPost(e):
 *    - action: 'analyze' -> 接收文字與單張／多張 Base64 圖片，代為呼叫 Gemini API 分析餐點／產出報表
 *    - action: 'sync'    -> 將新增、更新或刪除的飲食紀錄與設定同步至綁定的 Google 試算表
 *    - action: 'ping'    -> 測試網址、通關密語、試算表權限與 Gemini Key 設定狀態
 * 4. doGet(e):
 *    - 驗證通關密語後，讀取 Google 試算表中的歷史飲食紀錄與個人基準回傳 JSON
 *
 * 【必要設定：指令碼屬性 (Script Properties)】
 * - GEMINI_API_KEY : 您的 Google AI Studio Gemini API Key
 * - APP_PASSCODE   : 您自訂的專屬通關密語（例如：slim20-2026）
 */

const SHEET_MEALS_PREFIX = 'Meals_';
const SHEET_WORKOUTS_PREFIX = 'Workouts_';
const SHEET_CONFIG_PREFIX = 'Config_';
const DEFAULT_USER_ID = 'default';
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
  'updatedAt',
  'weightGrams'
];

const WORKOUT_HEADERS = [
  'id',
  'date',
  'time',
  'type',
  'label',
  'icon',
  'minutes',
  'calories',
  'createdAt',
  'updatedAt'
];

function cleanUserId_(rawUserId) {
  return String(rawUserId || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 32);
}

function requireValidUserId_(rawUserId) {
  const cleaned = cleanUserId_(rawUserId);
  if (!cleaned || cleaned === DEFAULT_USER_ID) {
    throw new Error(
      '尚未選擇有效的使用者身分（代號不可為空值或 default），已拒絕自動建立或寫入 Meals_default／Workouts_default 分頁。請先到設定頁點選「OCTAVIO」、「老婆」或「測試區」。'
    );
  }
  return cleaned;
}

function sanitizeUserId_(rawUserId) {
  return cleanUserId_(rawUserId);
}

function round1_(val) {
  const n = Number(val);
  if (!isFinite(n)) return 0;
  const sign = n < 0 ? -1 : 1;
  return (sign * Math.round((Math.abs(n) + 1e-12) * 10)) / 10;
}

// -------------------- HTTP Entry Points --------------------

/**
 * GET: 讀取指定 userId 的歷史飲食與運動紀錄（或 ping 測試連線）
 * 範例：GET <GAS_URL>?passcode=<APP_PASSCODE>&userId=wife&action=records
 */
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const auth = verifyPasscode_(params.passcode);
    if (!auth.ok) {
      return jsonResponse_({ ok: false, error: auth.error });
    }

    const userId = requireValidUserId_(params.userId);
    const action = (params.action || 'records').toLowerCase();
    if (action === 'ping') {
      return jsonResponse_(buildPingStatus_(userId));
    }

    const data = readAllDataFromSheet_(userId);
    return jsonResponse_({
      ok: true,
      userId: userId,
      meals: data.meals,
      activities: data.activities,
      profile: data.profile,
      presets: data.presets,
      serverTime: new Date().toISOString()
    });
  } catch (err) {
    return jsonResponse_({ ok: false, error: 'GET 處理失敗：' + err.message });
  }
}

/**
 * POST: 處理 AI 分析 (analyze / analyzeBatch / recommend)、分流同步 (sync) 與連線測試 (ping)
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

    const rawUserId = payload.userId;
    const action = String(payload.action || '').toLowerCase();

    if (action === 'ping') {
      const userId = requireValidUserId_(rawUserId);
      const status = buildPingStatus_(userId);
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

    if (action === 'analyzebatch') {
      const batchRes = handleAnalyzeBatch_(payload);
      return jsonResponse_({
        ok: true,
        summary: batchRes.summary,
        items: batchRes.items,
        mealType: batchRes.mealType,
        model: batchRes.model
      });
    }

    if (action === 'recommend') {
      const recResult = handleRecommendMeal_(payload);
      return jsonResponse_({
        ok: true,
        summary: recResult.summary,
        recommendations: recResult.recommendations,
        mealType: recResult.mealType,
        scene: recResult.scene,
        model: recResult.model
      });
    }

    if (action === 'sync') {
      const userId = requireValidUserId_(rawUserId);
      const syncResult = handleSheetSync_(payload, userId);
      return jsonResponse_({
        ok: true,
        userId: userId,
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

function buildPingStatus_(userId) {
  const uid = requireValidUserId_(userId);
  const props = PropertiesService.getScriptProperties();
  const hasGeminiKey = Boolean((props.getProperty('GEMINI_API_KEY') || '').trim());
  const ss = getBoundSpreadsheet_();
  const mealsSheet = ensureMealsSheet_(ss, uid);
  const workoutsSheet = ensureWorkoutsSheet_(ss, uid);
  const mealCount = Math.max(0, mealsSheet.getLastRow() - 1);
  const workoutCount = Math.max(0, workoutsSheet.getLastRow() - 1);
  return {
    ok: true,
    userId: uid,
    mealsSheetName: SHEET_MEALS_PREFIX + uid,
    workoutsSheetName: SHEET_WORKOUTS_PREFIX + uid,
    hasGeminiKey: hasGeminiKey,
    spreadsheetName: ss.getName(),
    mealCount: mealCount,
    workoutCount: workoutCount,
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

  // 支援前端傳送完整多輪 contents，或簡易單輪 text + images 陣列／單張 imageBase64（向下相容）
  let contents = Array.isArray(payload.contents) && payload.contents.length ? payload.contents : null;
  if (!contents) {
    const parts = [];
    if (Array.isArray(payload.images) && payload.images.length) {
      for (let i = 0; i < payload.images.length; i++) {
        const img = payload.images[i];
        if (!img) continue;
        const rawData =
          typeof img === 'string'
            ? img.trim()
            : String(img.base64 || img.data || img.imageBase64 || '').trim();
        const base64Data = rawData.replace(/^data:[^;]+;base64,/, '');
        if (!base64Data) continue;
        const dataUrlMimeMatch = rawData.match(/^data:([^;]+);base64,/);
        const mimeType =
          (typeof img === 'object' &&
            String(img.mimeType || img.mime_type || img.imageMime || '').trim()) ||
          (dataUrlMimeMatch && dataUrlMimeMatch[1]) ||
          'image/jpeg';
        parts.push({
          inline_data: {
            mime_type: mimeType,
            data: base64Data
          }
        });
      }
    } else if (payload.imageBase64) {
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

  const weightGrams = Number(payload.weightGrams) > 0 ? round1_(payload.weightGrams) : 0;
  let systemPrompt = payload.systemPrompt || getFallbackSystemPrompt_();
  if (weightGrams > 0) {
    systemPrompt =
      (systemPrompt ? systemPrompt + '\n\n' : '') +
      '【重要秤重依據】使用者已實際秤重，本份餐點／食材實際食用重量為 ' +
      weightGrams +
      ' 公克。請務必以這個實際克數為基準（若附圖含「每 100 公克」或「每一份量」營養標示，請優先直接抄錄標示並依實際克數按比例精準換算），切勿忽略重量自行臆測份量。';
  }
  const temperature = typeof payload.temperature === 'number' ? payload.temperature : 0.35;

  const requestBody = {
    contents: contents,
    generationConfig: {
      temperature: temperature,
      maxOutputTokens: 2048
    }
  };

  if (payload.responseMimeType) {
    requestBody.generationConfig.responseMimeType = payload.responseMimeType;
  }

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

function handleRecommendMeal_(payload) {
  const remainingCalories = Math.round(Number(payload.remainingCalories) || 0);
  const remainingProtein = Math.max(0, Number((Number(payload.remainingProtein) || 0).toFixed(1)));
  const mealType = String(payload.mealType || '午餐').trim();
  const scene = String(payload.scene || '超商外食').trim();
  const note = String(payload.note || '').trim();

  const sceneGuideMap = {
    超商外食: '台灣 7-11、全家便利商店、健康餐盒、自助餐、滷味、麵店或早餐店等隨手買得到的具體品項組合',
    家常快煮: '台灣家庭常見食材（雞蛋、豆腐、雞胸、魚片、燙青菜、地瓜、燕麥、毛豆、味噌湯等）在 15 分鐘內可快速完成的料理',
    低卡點心: '台灣超商或超市容易取得的低卡、無負擔、高飽足感或補蛋白解饞點心（如無糖豆漿、茶葉蛋、希臘優格、毛豆、無糖愛玉／仙草、小份水果等）'
  };
  const sceneGuide = sceneGuideMap[scene] || sceneGuideMap['超商外食'];

  const budgetNote =
    remainingCalories > 0
      ? '今日剩餘熱量額度約 ' + remainingCalories + ' kcal（請盡量控制在剩餘額度內，若剩餘額度較大則安排合理單餐份量，不要塞爆一餐）。'
      : '今日熱量已達上限（剩餘 ' + remainingCalories + ' kcal），請保持客觀零批判語氣，推薦超輕量、低熱量、高飽足感或補蛋白的微調選擇（約 100～250 kcal）。';

  const systemPrompt = [
    '你是熟悉台灣外食、便利商店與家常料理的減脂營養教練。',
    '請全程使用繁體中文（台灣慣用語），保持客觀、務實、零批判語氣。',
    '請嚴格只輸出合法 JSON（不可加上多餘說明文字），格式如下：',
    '{',
    '  "summary": "一句簡短溫和的搭配重點（25字以內）",',
    '  "recommendations": [',
    '    {',
    '      "name": "具體餐點組合名稱（含清楚份量）",',
    '      "category": "早餐 或 午餐 或 晚餐 或 點心",',
    '      "calories": 420,',
    '      "protein": 32,',
    '      "carbs": 38,',
    '      "fat": 12,',
    '      "reason": "推薦理由（精簡1～2句，說明為何適合目前熱量與蛋白質缺口）",',
    '      "tip": "避雷提醒（如：去皮、醬料減半、飯減半、不喝滷汁或少油技巧）",',
    '      "mapQuery": "適合在 Google 地圖搜尋附近店家的簡短關鍵字（如：健康餐盒、超商 7-11、自助餐、麵店 小吃、鹹水雞、咖啡廳 輕食、全聯 超市）"',
    '    }',
    '  ]',
    '}',
    '規則：',
    '1. recommendations 陣列必須剛好有 3 個彼此不同、具體且容易在台灣買到或快速製作的選項。',
    '2. calories、protein、carbs、fat 必須為純數字。',
    '3. 若場景為「低卡點心」，category 固定填 "點心"；否則依指定餐別填寫。',
    '4. mapQuery 請保持簡短精準（2～8字，不含份量或克數），方便使用者直接一鍵在 Google 地圖找到附近買得到的店家或超市。'
  ].join('\n');

  const userPrompt = [
    '【目前飲食狀態】',
    '- 系統判斷餐別：' + mealType,
    '- 熱量狀況：' + budgetNote,
    '- 剩餘蛋白質缺口：' + (remainingProtein > 0 ? remainingProtein + ' g（優先協助補足蛋白質）' : '已達標，維持均衡即可'),
    '- 指定場景：' + scene + '（參考方向：' + sceneGuide + '）',
    note ? '- 使用者補充需求：' + note : '- 使用者補充需求：無特別限制',
    '',
    '請立刻回傳 3 個台灣常見的具體推薦選項 JSON。'
  ].join('\n');

  const res = callGeminiProxy_({
    model: payload.model,
    systemPrompt: systemPrompt,
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    temperature: 0.45,
    responseMimeType: 'application/json'
  });

  // 容錯解析 JSON（處理可能附帶的 markdown code fence）
  let rawJson = res.text.trim();
  const fenceMatch = rawJson.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    rawJson = fenceMatch[1].trim();
  }

  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new Error('AI 推薦格式解析失敗，請再試一次');
  }

  const rawList = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.recommendations)
    ? parsed.recommendations
    : [];

  if (!rawList.length) {
    throw new Error('AI 未回傳有效推薦選項，請稍後再試');
  }

  const defaultCat = scene === '低卡點心' ? '點心' : mealType;
  const recommendations = rawList.slice(0, 3).map(function (item) {
    return {
      name: String(item.name || '均衡輕食餐').trim(),
      category: String(item.category || defaultCat).trim(),
      calories: Math.max(0, round1_(item.calories)),
      protein: Math.max(0, round1_(item.protein)),
      carbs: Math.max(0, round1_(item.carbs)),
      fat: Math.max(0, round1_(item.fat)),
      reason: String(item.reason || '').trim(),
      tip: String(item.tip || '').trim(),
      mapQuery: String(item.mapQuery || item.name || '健康餐盒').trim()
    };
  });

  return {
    summary: String(parsed.summary || '').trim(),
    recommendations: recommendations,
    mealType: defaultCat,
    scene: scene,
    model: res.model
  };
}

function handleAnalyzeBatch_(payload) {
  const rawText = String(payload.text || '').trim();
  if (!rawText) {
    throw new Error('請輸入整餐餐點內容再進行拆解');
  }

  const mealType = String(payload.mealType || '午餐').trim();
  const presetsHint = String(payload.presetsHint || '').trim();

  const systemPrompt = [
    '你是熟悉台灣外食、便當、便利商店與家常飲食份量的減脂營養師（繁體中文）。',
    '使用者會輸入一段包含多種食物的中文敘述，請自動拆解成多個「獨立食物項目」，並為每一項精準估算熱量與三大營養素。',
    '請嚴格只輸出合法 JSON（不可加上多餘說明文字），格式如下：',
    '{',
    '  "summary": "一句簡短溫和的整餐總評或微調小提醒（35字內，零批判語氣）",',
    '  "items": [',
    '    {',
    '      "name": "具體食物名稱（含份量描述，例如：去皮炸排骨 1片、白飯 半碗、無糖豆漿 1杯）",',
    '      "calories": 260,',
    '      "protein": 24,',
    '      "carbs": 8,',
    '      "fat": 14,',
    '      "tip": "簡短營養亮點或隱形油脂提醒（15～25字內）"',
    '    }',
    '  ]',
    '}',
    '規則：',
    '1. 遇到便當或組合餐時，請合理拆分為好管理的細項（例如主菜、飯量、炒配菜、飲品、加點品項各自獨立），讓使用者能單獨勾選、編輯或刪除。',
    '2. calories、protein、carbs、fat 必須為純數字。',
    '3. 若敘述中提及去皮、飯一半、無糖、少油等條件，務必反映在估算數值與 tip 中。'
  ].join('\n');

  const userPromptParts = [
    '【餐別】' + mealType,
    '【整餐內容敘述】' + rawText
  ];
  if (presetsHint) {
    userPromptParts.push('【使用者常吃餐點基準庫參考】\n' + presetsHint);
  }
  userPromptParts.push('請立刻拆解並回傳結構化 JSON。');

  const res = callGeminiProxy_({
    model: payload.model,
    systemPrompt: systemPrompt,
    contents: [{ role: 'user', parts: [{ text: userPromptParts.join('\n\n') }] }],
    temperature: 0.25,
    responseMimeType: 'application/json'
  });

  let cleanJson = res.text.trim();
  const fenceMatch = cleanJson.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    cleanJson = fenceMatch[1].trim();
  }

  let parsed;
  try {
    parsed = JSON.parse(cleanJson);
  } catch (err) {
    const objMatch = cleanJson.match(/\{[\s\S]*\}/);
    if (!objMatch) {
      throw new Error('AI 整餐拆解格式解析失敗，請再試一次');
    }
    parsed = JSON.parse(objMatch[0]);
  }

  const rawItems = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.items)
    ? parsed.items
    : Array.isArray(parsed.meals)
    ? parsed.meals
    : [];

  if (!rawItems.length) {
    throw new Error('AI 未能拆解出食物項目，請補充更具體的餐點名稱再試');
  }

  const items = rawItems
    .filter(function (it) {
      return it && it.name;
    })
    .map(function (it) {
      return {
        name: String(it.name || '未命名食物').trim(),
        calories: Math.max(0, round1_(it.calories)),
        protein: Math.max(0, round1_(it.protein)),
        carbs: Math.max(0, round1_(it.carbs)),
        fat: Math.max(0, round1_(it.fat)),
        tip: String(it.tip || it.hiddenFatRisk || '').trim()
      };
    });

  return {
    summary: String(parsed.summary || '').trim(),
    items: items,
    mealType: mealType,
    model: res.model
  };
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

function ensureSheetWithHeaders_(ss, sheetName, headers) {
  let sheet = ss.getSheetByName(sheetName);
  if (!sheet) {
    sheet = ss.insertSheet(sheetName);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.setFrozenRows(1);
  } else if (sheet.getLastColumn() < headers.length) {
    const missingCount = headers.length - sheet.getLastColumn();
    const missingHeaders = headers.slice(sheet.getLastColumn());
    sheet.getRange(1, sheet.getLastColumn() + 1, 1, missingCount).setValues([missingHeaders]);
  }
  return sheet;
}

function ensureMealsSheet_(ss, userId) {
  const uid = requireValidUserId_(userId);
  return ensureSheetWithHeaders_(ss, SHEET_MEALS_PREFIX + uid, MEAL_HEADERS);
}

function ensureWorkoutsSheet_(ss, userId) {
  const uid = requireValidUserId_(userId);
  return ensureSheetWithHeaders_(ss, SHEET_WORKOUTS_PREFIX + uid, WORKOUT_HEADERS);
}

function ensureConfigSheet_(ss, userId) {
  const uid = requireValidUserId_(userId);
  return ensureSheetWithHeaders_(ss, SHEET_CONFIG_PREFIX + uid, ['key', 'value', 'updatedAt']);
}

function formatCellDate_(val) {
  if (val instanceof Date) {
    return Utilities.formatDate(val, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  }
  return String(val || '').trim();
}

function mealToRow_(meal) {
  const nowIso = new Date().toISOString();
  const weightVal = Number(meal.weightGrams) > 0 ? round1_(meal.weightGrams) : '';
  return [
    String(meal.id || ''),
    String(meal.date || ''),
    String(meal.time || ''),
    String(meal.category || '點心'),
    String(meal.name || ''),
    Math.max(0, round1_(meal.calories)),
    Math.max(0, round1_(meal.carbs)),
    Math.max(0, round1_(meal.protein)),
    Math.max(0, round1_(meal.fat)),
    String(meal.hiddenFatRisk || ''),
    Number(meal.createdAt) || Date.now(),
    nowIso,
    weightVal
  ];
}

function workoutToRow_(act) {
  const nowIso = new Date().toISOString();
  return [
    String(act.id || ''),
    String(act.date || ''),
    String(act.time || ''),
    String(act.type || 'other'),
    String(act.label || '其他運動'),
    String(act.icon || '🏃'),
    Number(act.minutes) || 0,
    Number(act.calories) || 0,
    Number(act.createdAt) || Date.now(),
    nowIso
  ];
}

function readAllDataFromSheet_(userId) {
  const uid = requireValidUserId_(userId);
  const ss = getBoundSpreadsheet_();
  const mealsSheet = ensureMealsSheet_(ss, uid);
  const workoutsSheet = ensureWorkoutsSheet_(ss, uid);
  const configSheet = ensureConfigSheet_(ss, uid);

  const meals = [];
  const lastMealRow = mealsSheet.getLastRow();
  if (lastMealRow > 1) {
    const rows = mealsSheet.getRange(2, 1, lastMealRow - 1, MEAL_HEADERS.length).getValues();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      if (!r[0] && !r[4]) continue;
      const w = Number(r[12]) > 0 ? round1_(r[12]) : null;
      const updatedTs = r[11] ? new Date(r[11]).getTime() || 0 : 0;
      meals.push({
        id: String(r[0]),
        date: formatCellDate_(r[1]),
        time: String(r[2] || ''),
        category: String(r[3] || '點心'),
        name: String(r[4] || ''),
        calories: Math.max(0, round1_(r[5])),
        carbs: Math.max(0, round1_(r[6])),
        protein: Math.max(0, round1_(r[7])),
        fat: Math.max(0, round1_(r[8])),
        hiddenFatRisk: String(r[9] || ''),
        createdAt: Number(r[10]) || Date.now(),
        updatedAt: updatedTs,
        weightGrams: w
      });
    }
  }

  const activities = [];
  const lastWorkoutRow = workoutsSheet.getLastRow();
  if (lastWorkoutRow > 1) {
    const wRows = workoutsSheet.getRange(2, 1, lastWorkoutRow - 1, WORKOUT_HEADERS.length).getValues();
    for (let i = 0; i < wRows.length; i++) {
      const r = wRows[i];
      if (!r[0] && !r[4]) continue;
      const updatedTs = r[9] ? new Date(r[9]).getTime() || 0 : 0;
      activities.push({
        id: String(r[0]),
        date: formatCellDate_(r[1]),
        time: String(r[2] || ''),
        type: String(r[3] || 'other'),
        label: String(r[4] || '其他運動'),
        icon: String(r[5] || '🏃'),
        minutes: Number(r[6]) || 0,
        calories: Number(r[7]) || 0,
        createdAt: Number(r[8]) || Date.now(),
        updatedAt: updatedTs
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

  return { meals: meals, activities: activities, profile: profile, presets: presets };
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

function handleSheetSync_(payload, userId) {
  const uid = requireValidUserId_(userId);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const ss = getBoundSpreadsheet_();
    const mealsSheet = ensureMealsSheet_(ss, uid);
    const workoutsSheet = ensureWorkoutsSheet_(ss, uid);
    const configSheet = ensureConfigSheet_(ss, uid);

    const operation = String(payload.operation || 'upsert').toLowerCase();

    // 同步該使用者的個人目標與常吃基準庫（如有帶入）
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
      return { operation: 'delete', deletedId: targetId, sheet: SHEET_MEALS_PREFIX + uid };
    }

    // 2. 新增或更新單筆運動紀錄
    if (operation === 'upsert_workout' && payload.activity && payload.activity.id) {
      const act = payload.activity;
      const rowValues = workoutToRow_(act);
      const lastRow = workoutsSheet.getLastRow();
      let updated = false;
      if (lastRow > 1) {
        const ids = workoutsSheet.getRange(2, 1, lastRow - 1, 1).getValues();
        for (let i = 0; i < ids.length; i++) {
          if (String(ids[i][0]).trim() === String(act.id)) {
            workoutsSheet.getRange(i + 2, 1, 1, WORKOUT_HEADERS.length).setValues([rowValues]);
            updated = true;
            break;
          }
        }
      }
      if (!updated) {
        workoutsSheet.appendRow(rowValues);
      }
      return { operation: 'upsert_workout', syncedCount: 1, sheet: SHEET_WORKOUTS_PREFIX + uid };
    }

    // 3. 刪除單筆運動紀錄
    if (operation === 'delete_workout' && payload.activityId) {
      const targetId = String(payload.activityId);
      const lastRow = workoutsSheet.getLastRow();
      if (lastRow > 1) {
        const ids = workoutsSheet.getRange(2, 1, lastRow - 1, 1).getValues();
        for (let i = ids.length - 1; i >= 0; i--) {
          if (String(ids[i][0]) === targetId) {
            workoutsSheet.deleteRow(i + 2);
            break;
          }
        }
      }
      return { operation: 'delete_workout', deletedId: targetId, sheet: SHEET_WORKOUTS_PREFIX + uid };
    }

    // 4. 整批覆寫（用於 JSON 匯入、清空紀錄或將本機紀錄全量推送至該分流分頁）
    if (operation === 'replace_all' && Array.isArray(payload.meals)) {
      const lastRow = mealsSheet.getLastRow();
      if (lastRow > 1) {
        mealsSheet.getRange(2, 1, lastRow - 1, MEAL_HEADERS.length).clearContent();
      }
      if (payload.meals.length > 0) {
        const rows = payload.meals.map(mealToRow_);
        mealsSheet.getRange(2, 1, rows.length, MEAL_HEADERS.length).setValues(rows);
      }
      if (Array.isArray(payload.activities)) {
        const lastWRow = workoutsSheet.getLastRow();
        if (lastWRow > 1) {
          workoutsSheet.getRange(2, 1, lastWRow - 1, WORKOUT_HEADERS.length).clearContent();
        }
        if (payload.activities.length > 0) {
          const wRows = payload.activities.map(workoutToRow_);
          workoutsSheet.getRange(2, 1, wRows.length, WORKOUT_HEADERS.length).setValues(wRows);
        }
      }
      return {
        operation: 'replace_all',
        syncedCount: payload.meals.length,
        sheet: SHEET_MEALS_PREFIX + uid
      };
    }

    // 5. 僅更新設定（profile / presets）
    if (operation === 'config_only') {
      return { operation: 'config_only', sheet: SHEET_CONFIG_PREFIX + uid };
    }

    // 6. 預設：新增或更新單筆／多筆餐點（upsert）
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

    return { operation: 'upsert', syncedCount: incomingMeals.length, sheet: SHEET_MEALS_PREFIX + uid };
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
