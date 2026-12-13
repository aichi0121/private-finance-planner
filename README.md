# 我的財務排班簿

由原版單頁 HTML 延伸。支援本機瀏覽器儲存、v1 JSON 備份、MOZE CSV、跨月統計和手動跨裝置同步。一般操作與匯入先保存在本機。使用「上傳本機版本」才會把整份資料存進 Cloudflare D1。

## 本機驗證

安裝 Node.js、Python 3、Google Chrome，執行 `npm ci` 與 `npm test`。測試使用程式內的合成資料，Worker 測試的 D1 和本機簽發的測試 ID token 也只在本機使用。

MOZE 支援 UTF-8 逗號分隔檔，有日期、類型及金額欄。匯入預覽會標示待付、未來支出與轉帳，顯示重複及略過筆數。外幣不進入新臺幣統計。排班簿與 MOZE 的月報各自小計。

## GitHub Pages 與 Google 登入

前端發布在 GitHub Pages（`https://aichi0121.github.io/private-finance-planner/`），由 `.github/workflows/pages.yml` 在 `main` 的 `public/` 變更時自動部署。網頁本身公開，但不含個人資料；一般操作與匯入只存本機瀏覽器。

跨裝置同步需要 Google 登入：前端用 Google Identity Services 取得 ID token（只放 sessionStorage），同步 API 在 Cloudflare Worker，Worker 驗證 token 的簽章（Google JWKS）、`aud`（`GOOGLE_CLIENT_ID`）與信箱白名單（`ALLOWED_EMAIL`）後才讀寫 D1。Client ID 是公開識別碼，沒有 Client Secret。

## Cloudflare

Worker 使用單一 D1 資料庫，先用 `npx wrangler d1 migrations apply DB --remote` 套用 migration，再用 `npx wrangler deploy` 部署。Worker 同時供應一份 HTML 當備援。保留 `preview_urls: false`。

跨裝置同步使用明確的上傳與載入動作。舊版本上傳會被拒絕。遇到版本衝突時可先匯出本機 JSON，再載入雲端版本。儲存範圍包含排班、休紅、記帳及匯入紀錄。私人資料和憑證只應出現在使用者裝置或受保護的部署設定與資料庫。
