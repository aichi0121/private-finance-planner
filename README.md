# 我的財務排班簿

由原版單頁 HTML 延伸。支援本機瀏覽器儲存、v1 JSON 備份、MOZE CSV、跨月統計和手動跨裝置同步。一般操作與匯入先保存在本機。使用「上傳本機版本」才會把整份資料存進 Cloudflare D1。

## 本機驗證

安裝 Node.js、Python 3、Google Chrome，執行 `npm ci` 與 `npm test`。測試使用程式內的合成資料，Worker 測試的 D1 和模擬 Access 身分也只在本機使用。

MOZE 支援 UTF-8 逗號分隔檔，有日期、類型及金額欄。匯入預覽會標示待付、未來支出與轉帳，顯示重複及略過筆數。外幣不進入新臺幣統計。排班簿與 MOZE 的月報各自小計。

## Cloudflare

Worker 使用單一 D1 資料庫，先用 `npx wrangler d1 migrations apply DB --remote` 套用 migration，再用 `npx wrangler deploy` 部署。透過 Worker 層級的 Cloudflare Access 政策，限制正式與預覽部署的身分。將 Access 應用程式 Audience Tag 和白名單電子郵件分別存入 Worker secrets `ACCESS_AUD` 和 `ACCESS_EMAIL`。Worker 會檢查 Access 驗證過的 Audience 和電子郵件，再回傳網頁或資料。登入政策與 Worker 設定完成後，才能開放正式路由。保留 `preview_urls: false`。

跨裝置同步使用明確的上傳與載入動作。舊版本上傳會被拒絕。遇到版本衝突時可先匯出本機 JSON，再載入雲端版本。儲存範圍包含排班、休紅、記帳及匯入紀錄。私人資料和憑證只應出現在使用者裝置或受保護的部署設定與資料庫。
