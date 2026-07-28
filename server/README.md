# LinguaLoop Content Server

此服務負責兩類「可更新、需要網路」的內容：

1. 將 AI 合成音訊保存到 S3 相容空間，並以 PostgreSQL 保存索引、SHA-256、聲音、模型和狀態。
2. 將 Open English WordNet（OEWN）的詞義、詞性、同義詞、例句及 syntactic frames 匯入 PostgreSQL。

App 的學習進度仍保存在本機 SQLite。伺服器不保存使用者帳號或作答紀錄。

## 架構

```text
Flutter App
  ├─ GET /v1/audio/resolve ── Content API ── PostgreSQL
  │                                  └────── S3 / MinIO
  └─ 遠端失敗 ──────────────────────── 裝置 TTS

內容管理工作
  ├─ OEWN importer ─────────── PostgreSQL
  └─ AI TTS pre-generator ─── Content API ── S3 / MinIO
```

公開 App 只能讀取已完成的音訊。會產生 AI 成本的
`POST /v1/admin/audio/synthesize` 必須提供 `X-Admin-Key`，金鑰不得放進 APK。

## 本機啟動

在專案根目錄執行：

```powershell
Copy-Item .env.example .env
docker compose up -d --build
Invoke-RestMethod http://localhost:8080/readyz
```

預設 `TTS_PROVIDER=fake`，會產生短靜音 WAV，適合驗證 S3、快取和 App 播放流程，不會呼叫付費 API。

MinIO 管理介面預設為 `http://localhost:9001`。本機帳密來自根目錄 `.env`。

## 匯入開源英文字典

先以 100 筆做 smoke test：

```powershell
docker compose --profile import run --rm dictionary-importer --limit 100
```

確認查詢：

```powershell
Invoke-RestMethod "http://localhost:8080/v1/dictionary/search?q=learn&pos=v"
```

再匯入完整 OEWN 2025：

```powershell
docker compose --profile import run --rm dictionary-importer
```

WordNet 資料下載到 `wordnet-data` volume，後續重跑不需重新下載。每個 sense 獨立一筆，避免不同詞義的例句或文法框架混在一起。

預設 `OEWN_DATA_URL` 指向 OEWN 官方 GitHub release asset；這是
`en-word.net` 暫時回傳 5xx 時的官方備援。若清空此變數，匯入器會改用
Wn project index 的下載位址。下載失敗會自動重試三次。

資料來源與授權：

- [Open English WordNet downloads](https://en-word.net/downloads)：OEWN 2025，CC BY 4.0。
- [OEWN repository](https://github.com/globalwordnet/english-wordnet)：官方 repository、格式及 attribution。
- [Wn Python library](https://wn.readthedocs.io/en/latest/)：下載與讀取 WN-LMF 資料。

OEWN 提供 lexical／syntactic 資訊，不等於完整的教學文法課程。若要加入中文文法教學，應另建「人工編寫、人工審核、可追溯來源」的內容層。

## 產生 AI 音訊

將根目錄 `.env` 改為：

```dotenv
TTS_PROVIDER=openai
OPENAI_API_KEY=sk-...
OPENAI_TTS_MODEL=gpt-4o-mini-tts
OPENAI_TTS_VOICE=marin
ADMIN_API_KEY=<至少 32 字元的隨機值>
```

重建 API：

```powershell
docker compose up -d --build api
```

單筆合成：

```powershell
$headers = @{ "X-Admin-Key" = $env:ADMIN_API_KEY }
$body = @{ text = "Daily practice can improve your listening skills." } |
  ConvertTo-Json
Invoke-RestMethod `
  -Method Post `
  -Uri http://localhost:8080/v1/admin/audio/synthesize `
  -Headers $headers `
  -ContentType "application/json" `
  -Body $body
```

批次預產生：

```powershell
$env:ADMIN_API_KEY = "<與伺服器相同的管理金鑰>"
node server/scripts/pregenerate.mjs server/examples/audio-texts.json
```

相同文字、供應商、模型、voice、instructions 和格式會得到相同內容 ID；重跑不會重複呼叫 TTS。失敗工作可重試，卡住超過 10 分鐘的工作也可重新取得。

OpenAI 的語音端點為 `/v1/audio/speech`，本服務使用 MP3。官方文件也要求向使用者揭露聲音由 AI 生成；App 已在播放區和內容詳情顯示揭露：

- [OpenAI speech generation guide](https://developers.openai.com/api/docs/guides/text-to-speech)
- [GPT-4o mini TTS model](https://developers.openai.com/api/docs/models/gpt-4o-mini-tts)

## S3 相容空間

內建 MinIO 適合本機／自架。改用 Cloudflare R2、AWS S3、Backblaze B2 或其他 S3 相容供應商時，對 API container 設定：

```dotenv
S3_ENDPOINT=https://<provider-endpoint>
S3_REGION=<provider-region>
S3_BUCKET=lingualoop-audio
S3_ACCESS_KEY_ID=<secret>
S3_SECRET_ACCESS_KEY=<secret>
S3_FORCE_PATH_STYLE=true
```

預設 `AUDIO_DELIVERY_MODE=proxy`，App 透過 Content API 下載，S3 不必公開。大型流量可改為：

```dotenv
AUDIO_DELIVERY_MODE=presigned
S3_PUBLIC_ENDPOINT=https://<client-visible-s3-or-cdn-endpoint>
```

`S3_PUBLIC_ENDPOINT` 必須是手機可連線且簽章 Host 一致的位址。正式環境應使用 HTTPS、私有 bucket、最小權限的 access key，以及 bucket lifecycle／備份政策。

## App 連線

Android emulator 本機測試：

```powershell
flutter run --dart-define=CONTENT_API_URL=http://10.0.2.2:8080
```

實機或正式版：

```powershell
flutter build apk --release `
  --dart-define=CONTENT_API_URL=https://api.example.com `
  --dart-define=CONTENT_AUDIO_VOICE=marin
```

Release 應只使用 HTTPS。音訊會下載到 App support directory，以伺服器提供的 SHA-256 驗證後快取；解析、下載或校驗失敗時自動回退裝置英文 TTS。

## API 摘要

| Method | Path | 權限 | 用途 |
|---|---|---|---|
| GET | `/healthz` | 公開 | liveness |
| GET | `/readyz` | 公開 | PostgreSQL + S3 readiness |
| GET | `/v1/sources` | 公開 | 資料來源與授權 |
| GET | `/v1/dictionary/search?q=...` | 公開 | OEWN prefix search |
| GET | `/v1/dictionary/:id` | 公開 | 單一 sense |
| GET | `/v1/audio/resolve?text=...&voice=...` | 公開 | 解析已合成音訊 |
| GET | `/v1/audio/:id/file` | 公開 | proxy 下載 |
| POST | `/v1/admin/audio/synthesize` | `X-Admin-Key` | 合成、去重並寫入 S3 |

## 驗證

```powershell
Set-Location server
npm test
node --check src/index.js
Set-Location ..
docker compose config --quiet
flutter analyze
flutter test
```

正式部署建議將 API 放在反向代理後，設定 `PUBLIC_BASE_URL`、`TRUST_PROXY=true`、精確的 `CORS_ORIGINS`，並把所有密碼交給 Docker secrets 或雲端 secret manager；不要提交 `.env`。
