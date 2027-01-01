# OpenMovies

**[繁體中文](README.md) | [English](README.en.md)**

**免費、無廣告**觀看電影及電視劇。OpenMovies 是
[OpenMusic](https://openmusic.lol) 的電影版姊妹產品，由 [Dawn Studio](https://dawnstudio.app) 製作。

**線上版本：** https://openmovies.dawnstudio.app

- 觀看無須帳戶。免費帳戶（以電郵收取 6 位數驗證碼，無
  密碼、無須付款）**只**為你的個人資料而設：已看、
  喜歡、「繼續觀看」進度，以及待看清單。
- Metadata 來自 TMDB（須設定 key；否則附帶一份已標明的 demo
  目錄）。播放內容由可切換的第三方
  servers 嵌入；OpenMovies 不存放任何影片。
- 為搬家而建：免費網站總會被下架，因此永久的地址
  簿是 Dawn Studio gateway hub。你的清單跟隨帳戶，而非
  domain。本產品沒有官方 Discord。
- 你的資料只用於產品分析。**絕不出售。**

## 開發

```bash
npm install
npm run dev     # http://localhost:4322
npm test        # vitest — unit + API mock-auth e2e
npm run check   # svelte-check
npm run build   # static SPA -> build/
```

Env（build-time）：`PUBLIC_TMDB_API_KEY`、`PUBLIC_OPENSUBTITLES_API_KEY`
（選填），以及 `PUBLIC_API_BASE`，即 openmovies-api Worker 的 origin
（見 `worker/`）。`PUBLIC_API_BASE` 在程式碼中**沒有**預設值：build 時若沒有
設定，bundle 便會在沒有 API 的狀態下運行（沒有電郵登入，沒有 Worker resolver cache）。
`.github/workflows/deploy.yml` 會設定它，並由同名 repo secret 讀取
`PUBLIC_TMDB_API_KEY`；若建置好的 bundle 欠缺任何一項，
`.github/deploy/bundle-check.mjs` 便令該次 run 失敗（`scripts/deploy-web.py`
有相同檢查）。切勿人手 deploy。

## 結構

- `src/lib/tmdb.ts`：TMDB adapter + demo fallback
- `src/lib/providers.ts`：播放 provider registry（在此更換 providers）
- `src/lib/resolve.ts`：client resolver memo（session + localStorage，6h）
- `src/tokens.css`：深色與淺色 theme 之全部顏色（唯一一份；`src/hooks.server.ts` 內嵌至 `<head>`，首次開啟為深色，已儲存的選擇優先）
- `src/lib/personal.ts`：已看／喜歡／續播／待看清單邏輯（pure，已有 tests）
- `worker/`：驗證碼 + 按用戶 sync + 匿名 analytics API（D1）

## 版權下架

`src/lib/takedowns.json` 是因版權通知（DMCA 512(c)）而移除之作品的唯一清單。
由此：目錄清單會剔除該作品，`/watch` 及
`/title` 會導向 `/unavailable`，API Worker 對 `/resolve` 回應 451，
而 `npm run build` 會把 Pages edge redirects 寫入 `build/_redirects`
（`scripts/takedown-redirects.mjs`）。新通知 = 加一個 entry + push；收到
counter-notice 後還原 = 移除該 entry + push。每個 seam 均由 `src/lib/takedown.test.ts`
把關。

## API Worker deploy

Push 至 `main` 會在同一次 run 內 deploy API Worker 及網站
（`.github/workflows/deploy.yml`）。`.github/deploy/deploy-worker.mjs` 會補上
缺少的 D1 columns（`worker/add-columns.json`；token 須具 D1:Edit，
否則略過 `optional` 的 columns 並發出警告），上載一個繼承
線上 bindings 的 version，轉移 traffic，然後檢查線上 API（每個下架作品為 451，
一個對照作品為 200）；若檢查失敗，便把 traffic 移回。新的 tables、bindings
或 secrets 仍須使用 `scripts/deploy-api.py`。`--check` 為唯讀。

## Resolver caching（Cloudflare Cache API，做法與 OpenMusic 一致）

播放 resolution 在兩層 cache，令重播即時開始：

- **Edge（API Worker，`caches.default`）**：`GET /resolve` payloads 為 6h；
  `GET /providers/health` 探測輪次為 5 min，若有 provider
  失敗則只有 2 min（negative caching：絕不反覆衝擊已失效的 server，而已 cache 的
  「down」答案可讓播放器即時 failover）；`GET /tmdb/:type/:id`
  metadata 為 24h，upstream 失敗時的 negative entries 為 2 min。Cache keys
  是帶版本的合成 own-origin URLs，只由匿名
  resolver params 組成，不含 secrets，亦不含任何用戶資料。Responses 帶有
  `x-om-cache: HIT | MISS | NEG`。
- **Client**：`resolve.ts` 在 session 內及 localStorage 作 memoize，
  同樣為 6h；API 一旦失敗，即 fallback 至本機 provider registry，
  因此觀看從不依賴 API。
- `src/routes/gateway`：「為搬家而建」的存續頁面

## 授權

PolyForm Noncommercial License 1.0.0：本程式碼永遠屬
非商業性質，任何人不得用以牟利。商業用途須取得
Dawn Studio 確認。
