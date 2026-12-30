# 雙分支開發與上線標準作業流程（Deploy Workflow）

本專案採用 **`dev`（開發測試） / `main`（正式上線）** 雙分支工作流，並搭配 App 內建的 **「測試區 (`test`)」** 試算表分流機制，確保改版測試與正式資料完全隔離。

---

## 分支定位

| 分支 | 用途 | 備註 |
|---|---|---|
| `dev` | 日常改版、功能開發與測試 | 工作區平時固定停留於此分支 |
| `main` | 正式上線版本 | GitHub 預設分支，綁定 GitHub Pages（`https://isseyjiang.github.io/diet-20days-pwa/`），**切勿直接在此開發** |

---

## 1. 日常改版（一律在 `dev`）

1. 開始修改前確認位於 `dev` 分支：
   ```bash
   git branch --show-current   # 應顯示 dev
   ```
2. 所有修改、提交與遠端備份皆在 `dev` 分支進行：
   ```bash
   git add -A
   git commit -m "描述本次修改"
   git push origin dev
   ```
   > 直接使用 `D:\AI Projects\收工備份_push_all.bat` 與 `開工同步_pull_all.bat` 亦可，批次檔僅會針對目前所在的 `dev` 分支進行 `pull` / `push`，不會誤動 `main`。

---

## 2. 本機測試（務必切換至「測試區」）

1. 於專案根目錄啟動本機靜態伺服器進行測試：
   ```bash
   python -m http.server 8080
   # 瀏覽器開啟 http://localhost:8080
   ```
2. 進入 App 的 **「設定」** 分頁，將使用者代號切換為 **「測試區 (`test`)」**：
   - 測試資料只會寫入 `Meals_test`（以及 `Workouts_test`、`Config_test`）分頁。
   - 完全隔離正式分頁（如 `Meals_octavio`、`Meals_wife`、`Meals_default`），避免測試時弄髒正式紀錄。

---

## 3. 後端防呆（合併前檢查 `Code.gs`）

在準備合併 `dev` 至 `main` 前，先檢查本次改版是否有修改 `Code.gs`：

```bash
git diff main..dev -- Code.gs
```

- **若有異動 `Code.gs`**：合併前務必先前往 Google Apps Script 編輯器更新 `Code.gs`，並執行：
  > **部署 → 管理部署作業 → 編輯（鉛筆）→ 版本改選「建立新版本」→ 部署**
  （網頁應用程式 `/exec` 網址會維持不變，確保正式前端上線時後端 API 已同步就位。）

---

## 4. 驗收上線（僅在確認測試 OK 後執行）

確認本機「測試區 (`test`)」驗收無誤，且（若有異動）`Code.gs` 已完成 GAS 新版本部署後，依序執行：

1. **切至 `main` 並合併 `dev`**：
   ```bash
   git checkout main
   git pull origin main
   git merge dev
   ```
2. **遞增 `sw.js` 快取版本號**：
   開啟 `sw.js`，將第 1 行的 `CACHE_NAME` 版本號遞增（例如 `slim20-pwa-v2.0.11` → `slim20-pwa-v2.0.12`），讓 iPhone / PWA 用戶端自動刷新快取，並提交：
   ```bash
   git add sw.js
   git commit -m "chore: bump sw cache version"
   ```
3. **推送至 `main` 觸發正式部署**：
   ```bash
   git push origin main
   ```
4. **立刻切回 `dev` 保持隔離**（並將更新後的 `sw.js` 同步回 `dev`，避免下次合併衝突）：
   ```bash
   git checkout dev
   git merge main
   git push origin dev
   ```

---

## 5. 跨電腦同步備忘（如切換至 Y530）

- 若另一台電腦目前仍停留在 `main` 分支，首次同步請先執行 `開工同步_pull_all.bat`（或 `git fetch origin`），再執行一次：
  ```bash
  git checkout dev
  ```
- 切換完成後，後續執行 `開工同步_pull_all.bat` 與 `收工備份_push_all.bat` 即會自動與 `origin/dev` 雙向同步，全程不觸碰 `main`。
