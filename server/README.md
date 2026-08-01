# RecallLoop Content Server

此服務負責以下需要網路的功能：

1. 將 AI 合成音訊保存到 S3 相容空間，並以 PostgreSQL 保存索引、SHA-256、聲音、模型和狀態。
2. 將 Open English WordNet（OEWN）的詞義、詞性、同義詞、例句及 syntactic frames 匯入 PostgreSQL。
3. 提供公開首頁、隱私權政策與管理後台。
4. 管理單字、文法、句子及發布狀態，並從 OEWN 開源資料帶入候選內容。
5. 提供使用者註冊／登入（App 需登入才能使用內容與語音功能），以及學習備份上傳與還原。

App 的學習進度以本機 SQLite 為主要來源；只有使用者在 App 內主動選擇
「上傳學習備份」時，完整 JSON 備份才會保存到伺服器。

## 架構

```text
Flutter App
  ├─ GET /v1/audio/resolve ── Content API ── PostgreSQL
  │                                  └────── S3 / MinIO
  ├─ POST /v1/auth/login ───── Account API ── PostgreSQL
  ├─ PUT/GET /v1/sync ──────── User backup ── PostgreSQL
  └─ 遠端失敗 ──────────────────────── 裝置 TTS

Browser
  ├─ /、/privacy ─────────────── 公開網站
  └─ /admin、/admin/* ───────── 管理後台（各區塊各自獨立路徑）

內容管理
  ├─ OEWN importer ─────────── PostgreSQL
  ├─ Admin Content API ─────── PostgreSQL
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

## 管理後台

啟動後開啟 `http://localhost:8080/admin`。管理員帳密只來自 Server 環境：

```dotenv
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=<至少 12 字元的高強度隨機密碼>
ADMIN_API_KEY=<至少 32 字元、供自動化腳本使用的獨立金鑰>
```

設定 `TURNSTILE_SECRET`（對應 Cloudflare 主控台已建立的 Turnstile widget）後，
`/admin` 登入表單會先驗證 Turnstile token 才檢查帳密；留空則不驗證。

管理員可：

- 新增、編輯、發布、封存或刪除單字、文法與句子。
- 上傳 JSON 檔案批次新增內容，可選擇「新增」（略過標題重複的既有內容）或
  「新增或更新」模式（依內容類型＋標題比對，覆蓋既有內容），並回報格式錯誤的項目。
- 依目前搜尋與篩選條件，將學習內容清單下載為 JSON 檔（可用於備份或再次批次匯入）。
- 從已匯入的 OEWN 2025 搜尋並帶入定義、例句、同義詞與授權署名。
- 搜尋使用者、停權／恢復或刪除帳號、撤銷所有登入工作階段。
- 分別開關新帳號註冊與現有帳號登入。
- 查看使用者、已發布內容及雲端備份摘要。

管理後台使用 12 小時的 HttpOnly、SameSite=Strict cookie；密碼不寫入
資料庫。App 使用者密碼採加鹽 scrypt 雜湊，登入權杖只保存 SHA-256
摘要，原始權杖保存在裝置安全儲存區。

## 使用者備份

App 需要登入才能使用，但備份同步仍是手動觸發、不會自動上傳。使用者可在「設定 → 帳號與同步」：

- 建立帳號或登入。
- 以目前本機資料覆蓋伺服器最新版備份。
- 下載伺服器備份；還原前 App 會先建立本機 JSON 備份。
- 登出帳號但保留本機學習資料。

每個帳號保存一份最新版備份，包含版本、大小、SHA-256 校驗值與更新時間；
單份上限為 5 MB。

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

相同文字、供應商、模型、voice、instructions、格式（以及非預設值的 speed）會得到相同內容 ID；重跑不會重複呼叫 TTS。失敗工作可重試，卡住超過 10 分鐘的工作也可重新取得。

OpenAI 的語音端點為 `/v1/audio/speech`，本服務使用 MP3。官方文件也要求向使用者揭露聲音由 AI 生成；App 已在播放區和內容詳情顯示揭露：

- [OpenAI speech generation guide](https://developers.openai.com/api/docs/guides/text-to-speech)
- [GPT-4o mini TTS model](https://developers.openai.com/api/docs/models/gpt-4o-mini-tts)

### ElevenLabs

改用 ElevenLabs 只需切換 `TTS_PROVIDER` 並提供 ElevenLabs 的金鑰與 voice_id（注意 ElevenLabs 以 voice_id 識別語音，例如 `JBFqnCBsd6RMkjVDRZzb`，需從 Voice Library 取得，不是名稱）：

```dotenv
TTS_PROVIDER=elevenlabs
ELEVENLABS_API_KEY=...
ELEVENLABS_VOICE_ID=JBFqnCBsd6RMkjVDRZzb
# 可選:語音風格 JSON
ELEVENLABS_VOICE_SETTINGS={"stability":0.5,"similarity_boost":0.75,"speed":1.0}
```

ElevenLabs 端點為 `POST /v1/text-to-speech/{voice_id}?output_format=mp3_44100_128`，使用 `xi-api-key` 標頭驗證，回應為 MP3。`instructions` 欄位在 ElevenLabs 沒有直接對應，故僅在明確設定 `ELEVENLABS_VOICE_SETTINGS` 時傳遞 `voice_settings`。

- [ElevenLabs API quickstart](https://elevenlabs.io/docs/eleven-api/quickstart)
- [ElevenLabs text-to-speech reference](https://elevenlabs.io/docs/api-reference/text-to-speech/convert)

### Kokoro-FastAPI（自架）

不想依賴付費 API 時，可自架 [Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI)：

```powershell
docker run -d -p 8880:8880 ghcr.io/remsky/kokoro-fastapi-cpu:latest
```

`GET http://localhost:8880/v1/audio/voices` 可查詢可用音色（例如 `af_bella`、`af_heart`），也支援混合語法（`af_bella+af_sky`、`af_bella(2)+af_sky(1)`）。設定：

```dotenv
TTS_PROVIDER=kokoro
KOKORO_BASE_URL=http://localhost:8880/v1
KOKORO_VOICE=af_bella
KOKORO_SPEED=1.0
```

Kokoro 端點為與 OpenAI 相容的 `POST /v1/audio/speech`，本服務會帶入 `model`、`voice`、`input`、`response_format`、`speed`。自架服務預設不需要驗證；若架在會檢查 `Authorization` 的反向代理後方，才需要另外設定 `KOKORO_API_KEY`。`/v1/admin/audio/synthesize` 也接受請求內帶入 `speed`（0.25–4.0）覆寫單次合成的語速，未帶入時使用 `KOKORO_SPEED`。

#### Kokoro 架在私有網路（Tailscale）後方

若 Kokoro 架在家用 NAS／主機上、只能透過 Tailscale 這類私有網路連線的位址（例如
`http://100.x.x.x:8880/v1`），部署本服務的平台（Zeabur、Fly.io、Render…）本身通常沒有
Tailscale 連線能力，會連線逾時（`ConnectTimeoutError`）。解法是另外跑一個 Tailscale
userspace-networking 的 SOCKS5/HTTP proxy，讓本服務只把「連往 Kokoro 的這一個請求」轉發
過去，其他對外連線（S3、OpenAI、ElevenLabs）不受影響：

1. 另外部署官方 [`tailscale/tailscale`](https://hub.docker.com/r/tailscale/tailscale) image
   作為一個獨立服務（例如同一個 Zeabur 專案內的另一個服務），設定：
   - `TS_AUTHKEY`：從 [Tailscale 管理後台](https://login.tailscale.com/admin/settings/keys)
     產生的 auth key
   - `TS_USERSPACE=true`（沒有 TUN 裝置權限的容器環境必須用這個模式）
   - `TS_OUTBOUND_HTTP_PROXY_LISTEN=:1055`
   - `TS_STATE_DIR=/var/lib/tailscale`，並掛一個持久化 volume，否則每次重啟都會在
     Tailscale 後台變成新節點
2. 確認該服務的 1055 port 有開放給同專案內部連線（Zeabur 為 Private Networking／
   `<服務名>.zeabur.internal:1055`）。
3. 本服務設定：

```dotenv
KOKORO_BASE_URL=http://100.x.x.x:8880/v1
KOKORO_PROXY_URL=http://<tailscale 服務內部位址>:1055
```

`KOKORO_PROXY_URL` 留空（預設）時完全不影響現有行為，直接連線 `KOKORO_BASE_URL`。

### 切換供應商後讓舊語音繼續被找到

`GET /v1/audio/resolve`、`GET /v1/audio/voice` 用來判斷「這段文字是否已經產生過語音」的鍵是
`config.tts.defaultVoice`（一個查詢/快取用的 voice slot），預設值會跟著目前生效的
`OPENAI_TTS_VOICE` / `ELEVENLABS_VOICE_ID` / `KOKORO_VOICE` 走。因此若只是切換
`TTS_PROVIDER`（例如 openai → kokoro）而不做任何額外設定，這個鍵通常也會跟著換掉，導致
`/v1/audio/resolve` 對所有既有文字都回 404，App／管理後台會顯示「尚未產生」——舊音檔本身
沒有被刪除，只是查不到而已。

要避免這個情況、讓切換後舊語音仍能被找到（過渡期間播放的會是舊供應商產生的聲音，等該文字用
新供應商重新產生後才會自動換成新的），在切換前先用 `GET /v1/audio/voice` 記下目前的有效值，
改 `TTS_PROVIDER` 時一併設定：

```dotenv
TTS_PROVIDER=kokoro
KOKORO_VOICE=af_bella
TTS_VOICE_SLOT=marin   # 沿用切換前 /v1/audio/voice 回傳的舊值
```

`TTS_VOICE_SLOT` 只影響查詢/快取身分，不會傳給任何 TTS 供應商，實際合成仍使用
`KOKORO_VOICE`／`OPENAI_TTS_VOICE`／`ELEVENLABS_VOICE_ID`。留空（預設）時行為與過去相同。

如果想讓多個 provider（例如 Kokoro 和 ElevenLabs）已產生的語音**同時**都能被找到，而不是只能
擇一，用 `TTS_VOICE_SLOT_ALIASES` 補上其他想繼續可見的舊 voice slot（逗號分隔）：

```dotenv
TTS_PROVIDER=elevenlabs
ELEVENLABS_VOICE_ID=pFZP5JQG7iQjIQuC4Bku
TTS_VOICE_SLOT_ALIASES=af_heart   # Kokoro 那批舊語音使用的 voice slot，一併列入查詢
```

`/v1/audio/resolve` 與管理後台內容列表會同時比對 `TTS_VOICE_SLOT`（或未設定時的預設值）與
`TTS_VOICE_SLOT_ALIASES` 列出的每一個值，取最新產生的那筆 ready 音檔回傳；新產生的語音仍只會
標記單一個 voice slot（`TTS_VOICE_SLOT` 或預設值），`TTS_VOICE_SLOT_ALIASES` 只影響查詢範圍。

## S3 相容空間

內建 MinIO 適合本機／自架。改用 Cloudflare R2、AWS S3、Backblaze B2 或其他 S3 相容供應商時，對 API container 設定：

```dotenv
S3_ENDPOINT=https://<provider-endpoint>
S3_REGION=<provider-region>
S3_BUCKET=recallloop-audio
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
  --dart-define=CONTENT_API_URL=https://api.example.com
```

App 會在解析音訊前先呼叫 `GET /v1/audio/voice` 取得伺服器目前實際使用的
voice，不需在編譯時手動指定；只有想強制覆蓋時才需要
`--dart-define=CONTENT_AUDIO_VOICE=<voice>`。切換 `TTS_PROVIDER`（例如
openai → elevenlabs）後，App 下次連線會自動改用新 voice 解析音訊，前提是
該 voice 已用 `pregenerate.mjs` 或 `/v1/admin/audio/synthesize` 預先合成過，
否則會依「設定 → 音訊 → 語音來源」自動或手動回退裝置 TTS——除非切換時有設定
`TTS_VOICE_SLOT` 讓查詢鍵維持不變（見〈切換供應商後讓舊語音繼續被找到〉），
這種情況下舊語音會直接被找到，不會回退裝置 TTS。

Release 應只使用 HTTPS。音訊會下載到 App support directory，以伺服器提供的 SHA-256 驗證後快取；解析、下載或校驗失敗時自動回退裝置英文 TTS。使用者可在
「設定 → 音訊」選擇一律使用裝置語音，略過雲端解析。

## API 摘要

| Method | Path | 權限 | 用途 |
|---|---|---|---|
| GET | `/healthz` | 公開 | liveness |
| GET | `/readyz` | 公開 | PostgreSQL + S3 readiness |
| GET | `/v1/sources` | Bearer token／管理員 | 資料來源與授權 |
| GET | `/v1/app/config` | 公開 | 註冊、登入與同步開放狀態 |
| POST | `/v1/auth/register` | 公開／可關閉 | 建立使用者帳號 |
| POST | `/v1/auth/login` | 公開／可關閉 | 使用者登入 |
| POST | `/v1/auth/logout` | Bearer token | 使用者登出 |
| GET/PATCH | `/v1/account` | Bearer token | 取得／更新帳號 |
| GET/PUT | `/v1/sync` | Bearer token | 下載／上傳學習備份 |
| GET | `/v1/content` | Bearer token／管理員 | 讀取已發布內容 |
| GET | `/v1/dictionary/search?q=...` | Bearer token／管理員 | OEWN prefix search |
| GET | `/v1/dictionary/:id` | Bearer token／管理員 | 單一 sense |
| GET | `/v1/audio/voice` | Bearer token／管理員 | 目前使用的 TTS 供應商與 voice |
| GET | `/v1/audio/resolve?text=...&voice=...` | Bearer token／管理員 | 解析已合成音訊 |
| GET | `/v1/audio/:id` | Bearer token／管理員 | 取音訊 metadata |
| GET | `/v1/audio/:id/file` | Bearer token／管理員 | proxy 下載 |
| POST | `/v1/admin/audio/synthesize` | `X-Admin-Key` | 合成、去重並寫入 S3 |
| POST | `/v1/admin/auth/login` | 管理員帳密 | 建立管理工作階段 |
| GET/POST/PUT/DELETE | `/v1/admin/content...` | 管理員 | 管理學習內容 |
| GET/PATCH | `/v1/admin/users...` | 管理員 | 管理使用者與工作階段 |
| GET/PATCH | `/v1/admin/settings` | 管理員 | 控制使用者註冊與登入 |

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
