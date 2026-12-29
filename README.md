# 20天穩定減脂｜智慧飲食追蹤 PWA（安全中轉站＋雲端同步版）

支援 iPhone 全螢幕獨立安裝（PWA）的智慧飲食追蹤 App，採用 **「GitHub Pages 前端 + Google Apps Script (GAS) 中轉站 + Google 試算表同步」** 架構：

- **金鑰零暴露**：`GEMINI_API_KEY` 只存在 Google Apps Script 後端指令碼屬性，前端網頁與程式碼完全不接觸金鑰。
- **跨裝置同步**：飲食紀錄與個人目標自動同步至您專屬的 Google 試算表，同時保留本機 `localStorage` 作為離線快取。
- **iPhone 單手優化**：一鍵開啟後鏡頭拍照壓縮上傳、防呆反問教練、隱形油脂提醒、點心／加餐獨立追蹤、Chart.js 趨勢圖表與每日／每週 AI 報表。

---

## 極簡設定步驟（Google 試算表 + Apps Script 中轉站）

### 步驟 1：建立試算表並貼入 `Code.gs`
1. 開啟 [Google 試算表](https://sheets.google.com)，新增一份空白試算表（例如命名為 `20天穩定減脂紀錄`）。
2. 點選上方選單 **擴充功能 → Apps Script**。
3. 刪除編輯器中原本的 `myFunction`，將本專案 [Code.gs](./Code.gs) 的全部內容完整貼入，按 `Ctrl + S`（或 `Cmd + S`）儲存。

### 步驟 2：設定兩個指令碼屬性（保護金鑰與通關密語）
1. 在 Apps Script 左側選單點選齒輪圖示 **專案設定（Project Settings）**。
2. 滑到最下方 **指令碼屬性（Script Properties）**，點選 **新增指令碼屬性**，新增以下 2 組：
   | 屬性名稱 | 填入內容 |
   |---|---|
   | `GEMINI_API_KEY` | 您的 Google AI Studio Gemini API Key（例如 `AIza...`） |
   | `APP_PASSCODE` | 您自訂的專屬通關密語（例如 `slim20-mysecret`，用來防止網址外流被任意呼叫） |
3. 點選 **儲存指令碼屬性**。

### 步驟 3：部署為網頁應用程式
1. 點選右上角 **部署 → 新增部署作業**。
2. 類型選擇齒輪 → **網頁應用程式（Web app）**。
3. 依下列設定填寫：
   - **說明**：`v1 GAS Proxy & Sync`
   - **執行身分**：選擇 **我（您的 Google 帳號）**
   - **誰可以存取**：選擇 **任何人（Anyone）**（放心，程式內部會強制驗證 `APP_PASSCODE`）
4. 點選 **部署** → 依提示完成 Google 帳號授權（若跳出「Google 尚未驗證這個應用程式」，點選 **進階 → 前往……（不安全）→ 允許**）。
5. 複製產出的 **網頁應用程式網址**（結尾為 `/exec`）。

> **日後若修改 `Code.gs`**：請點選 **部署 → 管理部署作業 → 編輯（鉛筆）→ 版本改選「建立新版本」→ 部署**，網址會維持不變。

---

## 開始使用（iPhone / 電腦）

1. 開啟您的 GitHub Pages 網址（或本地測試網址）。
2. 切至底部 **設定** 分頁：
   - 貼上剛複製的 **GAS 網頁應用程式網址（`/exec`）**
   - 輸入您在步驟 2 設定的 **專屬通關密語（`APP_PASSCODE`）**
   - 點擊 **「🔌 測試連線」**，顯示試算表名稱與 Gemini 回應即完成綁定並自動同步！
3. **加入 iPhone 主畫面**：使用 iPhone **Safari** 開啟網址 → 點擊底部「分享」→ 選擇「**加入主畫面**」→ 點擊「新增」。

---

## 本地測試

```bash
python -m http.server 8080
# 開啟 http://localhost:8080
```
