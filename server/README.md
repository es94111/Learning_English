# RecallLoop Content Server

此服務負責以下需要網路的功能：

1. 將 AI 合成音訊保存到 S3 相容空間，並以 PostgreSQL 保存索引、SHA-256、聲音、模型和狀態。
2. 將 Open English WordNet（OEWN）的詞義、詞性、同義詞、例句及 syntactic frames 匯入 PostgreSQL。
3. 提供公開首頁、隱私權政策與管理後台。
4. 管理單字、文法、句子及發布狀態，並從 OEWN 開源資料帶入候選內容。
5. 提供使用者註冊／登入（App 需登入才能使用內容與語音功能），以及學習備份上傳與還原。

App 的學習進度以本機 SQLite 為主要來源；登入或重新開啟 App 時會自動下載
伺服器上的最新備份，完成或離開練習時會自動上傳最新進度。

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
- 在「語音設定」頁指定使用哪個 TTS 供應商，並直接設定 API key、模型與
  音色（Kokoro 與「相容 OpenAI API」另含 base URL）。儲存後立即生效、不需
  重啟伺服器；未在網頁儲存的欄位沿用環境變數，API key 在後台只顯示遮罩
  提示、不回傳完整金鑰。
- 查看使用者、已發布內容及雲端備份摘要。

管理後台使用 12 小時的 HttpOnly、SameSite=Strict cookie；密碼不寫入
資料庫。App 使用者密碼採加鹽 scrypt 雜湊，登入權杖只保存 SHA-256
摘要，原始權杖保存在裝置安全儲存區。

## 使用者備份

App 需要登入才能使用，個人資料同步會在使用流程中自動完成：

- 建立帳號或登入。
- 登入或重新開啟 App 時下載伺服器最新版備份。
- 完成或離開練習時，以目前本機資料更新伺服器備份。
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

相同文字、供應商、模型、查詢用 voice slot、實際 provider voice（若與 slot 不同）、instructions、格式（以及非預設值的 speed）會得到相同內容 ID；重跑不會重複呼叫 TTS。失敗工作可重試，卡住超過 10 分鐘的工作也可重新取得。

> 調整 `OPENAI_TTS_VOICE`／`OPENAI_TTS_INSTRUCTIONS` 之後，內容 ID 會改變，需重新執行
> 「批次產生語音」（或刪除舊語音後再產生），App 端才會拿到新語音。孤立單字建議使用
> 語調平穩的音色（例如 `alloy`、`nova`、`echo`），`marin` 等表現力較強的音色在單獨念
> 單字時容易聽起來過於戲劇化。

OpenAI 的語音端點為 `/v1/audio/speech`，本服務使用 MP3。官方文件也要求向使用者揭露聲音由 AI 生成；App 已在播放區和內容詳情顯示揭露：

- [OpenAI speech generation guide](https://developers.openai.com/api/docs/guides/text-to-speech)
- [GPT-4o mini TTS model](https://developers.openai.com/api/docs/models/gpt-4o-mini-tts)

### 相容 OpenAI API

任何實作 OpenAI Audio API 協定（`POST {baseUrl}/audio/speech`）的第三方服務都可
直接沿用，只要把 `TTS_PROVIDER` 設為 `openai-compatible` 並提供金鑰；`baseUrl`
也可以在管理後台「語音設定」頁直接設定，不需要動環境變數：

```dotenv
TTS_PROVIDER=openai-compatible
OPENAI_COMPAT_BASE_URL=https://api.openai.com/v1
OPENAI_COMPAT_API_KEY=...
OPENAI_COMPAT_TTS_MODEL=gpt-4o-mini-tts
OPENAI_COMPAT_TTS_VOICE=marin
```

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

Kokoro 端點為與 OpenAI 相容的 `POST /v1/audio/speech`，本服務會帶入 `model`、`voice`、`input`、`response_format`、`speed`，並使用與 Kokoro Web UI 相同的串流請求參數。自架服務預設不需要驗證；若架在會檢查 `Authorization` 的反向代理後方，才需要另外設定 `KOKORO_API_KEY`。`/v1/admin/audio/synthesize` 也接受請求內帶入 `speed`（0.25–4.0）覆寫單次合成的語速，未帶入時依文字是否含空白自動套用 `KOKORO_WORD_SPEED`（單字）或 `KOKORO_EXAMPLE_SPEED`（例句），兩者留空則回退 `KOKORO_SPEED`。管理後台的 Kokoro 設定卡片可個別覆寫這兩個語速，同樣留空即沿用共用的語速倍率。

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

### Google Cloud Text-to-Speech

改用 [Google Cloud Text-to-Speech](https://cloud.google.com/text-to-speech)（Text-to-Speech AI）時，
以 API key 呼叫 `text:synthesize`。`GOOGLE_TTS_VOICE` 為完整語音名稱（模型已內含在
名稱中，例如 `en-US-Chirp3-HD-Aoede`），必填；`GOOGLE_TTS_MODEL` 選填（傳入
`voiceConfig.model`，例如 Gemini-TTS 語音需要 `gemini-tts`）；`GOOGLE_TTS_LANGUAGE_CODE`
預設 `en-US`：

```dotenv
TTS_PROVIDER=google
GOOGLE_TTS_API_KEY=...
GOOGLE_TTS_VOICE=en-US-Chirp3-HD-Aoede
GOOGLE_TTS_MODEL=
GOOGLE_TTS_LANGUAGE_CODE=en-US
```

### Gemini TTS（生成文字轉語音）

改用 [Gemini API 的 TTS 生成](https://ai.google.dev/gemini-api/docs/speech-generation)時，
本服務呼叫 `v1beta/interactions` 端點，以 `speech_config.voice` 指定預設的 30 個語音
之一（例如 `Kore`、`Puck`、`Aoede`）。回傳的 raw PCM 會自動包成 WAV 音檔：

```dotenv
TTS_PROVIDER=gemini
GEMINI_API_KEY=...
GEMINI_TTS_MODEL=gemini-3.1-flash-tts-preview
GEMINI_TTS_VOICE=Kore
GEMINI_TTS_INSTRUCTIONS=Speak clear, natural American English for a language learner. When the input is a single word or short phrase, read it like a neutral dictionary entry: standard American-English pronunciation, flat even pitch, no emphasis, no question intonation, no dramatic or exclamatory reading.
```

`GEMINI_TTS_INSTRUCTIONS` 會作為提示前綴控制語氣與風格；單字/短句類內容建議維持
語調平穩的讀法（預設值即為此用途設計）。

### 切換供應商不影響既有語音的查詢

`GET /v1/audio/resolve`、`POST /v1/audio/resolve-batch` 與管理後台內容列表判斷「這段文字是否
已經產生過語音」時不比對 voice，只要該文字有任一筆狀態為 `ready` 的音檔就會回傳最新一筆。因此
不管怎麼調整 `TTS_PROVIDER` / `OPENAI_TTS_VOICE` / `OPENAI_COMPAT_TTS_VOICE` /
`ELEVENLABS_VOICE_ID` / `KOKORO_VOICE` / `GOOGLE_TTS_VOICE` / `GEMINI_TTS_VOICE` 等
環境變數，既有音檔都不會在查詢端消失；只有等該文字用新設定重新產生語音後，才會換成新的一筆。

`TTS_VOICE_SLOT` 只是新產生語音時記錄在 `audio_assets.voice` 的標籤，供 `GET /v1/audio/voice`
與後台內容列表顯示用，不影響查詢，也不會傳給任何 TTS 供應商——實際合成仍使用
`KOKORO_VOICE`／`OPENAI_TTS_VOICE`／`ELEVENLABS_VOICE_ID`。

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

App 呼叫 `GET /v1/audio/resolve` 解析音訊時不帶 voice 篩選，伺服器端不管
`TTS_PROVIDER` / `OPENAI_TTS_VOICE` / `ELEVENLABS_VOICE_ID` / `KOKORO_VOICE`
怎麼設定都會回傳該文字最新一筆已完成的語音，因此切換供應商不會讓 App 突然
回退裝置 TTS；只有等該文字用新供應商重新產生（`pregenerate.mjs` 或
`/v1/admin/audio/synthesize`）後才會換成新的聲音。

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
| GET/PATCH | `/v1/admin/tts-settings` | 管理員 | 指定 TTS 供應商、API key、模型與音色 |

## MCP（Model Context Protocol）

設定 `PUBLIC_BASE_URL` 後，Server 會額外提供一個遠端 MCP endpoint（`/mcp`），
讓 Claude Desktop、Claude Code 等 MCP 用戶端可以直接連線查詢字典/學習內容，
或（管理員身分）執行內容發布、使用者管理等操作。未設定 `PUBLIC_BASE_URL`
時這些路由完全不會註冊，其餘功能不受影響。

### 授權方式

採用 OAuth 2.1 + PKCE（S256 強制）+ Client ID Metadata Document（CIMD），
不支援已淘汰的 Dynamic Client Registration。登入畫面沿用既有的兩種帳號，並要求
使用者用一個「登入身分」選項明確宣告要以哪個身分登入（`login_as=user` 或
`login_as=admin`，預設 `user`）：

- 選「一般使用者」+ 使用者 Email/密碼 → 取得 `content:read` 與 `progress:read` 兩個 scope。
- 選「網站管理員」+ 管理員 Email/密碼 → 取得 `content:read` 與 `content:admin` 兩個 scope。

只有宣告的那個身分的帳密會被驗證，不會像早期版本那樣依序嘗試管理員、失敗才
退回查一般使用者。這是刻意設計：若管理員帳號與某個一般使用者帳號剛好用同一
組 Email/密碼，光看帳密本身無法判斷登入者想要哪個身分，所以改由使用者在畫
面上明確選擇，選錯身分／密碼打錯時也只會顯示對應身分的錯誤訊息，不會意外
切換成另一個身分登入。

| Method | Path | 用途 |
|---|---|---|
| GET | `/.well-known/oauth-protected-resource` | RFC 9728 |
| GET | `/.well-known/oauth-authorization-server` | RFC 8414 |
| GET/POST | `/oauth/authorize` | 登入＋同意畫面 |
| POST | `/oauth/token` | 換發／刷新 access token |
| POST | `/mcp` | MCP Streamable HTTP endpoint（stateless） |

### 連線到 Claude Desktop / Claude Code

在 Claude 的 MCP 連接器設定中新增一個遠端 MCP server，網址填
`https://<PUBLIC_BASE_URL>/mcp`；Claude 會自動走上表的 OAuth discovery 流程，
彈出瀏覽器登入頁。

### 提供的工具

- `content:read`：`search_dictionary`、`get_dictionary_entry`、
  `list_content`、`get_sources`。
- `content:admin`：`admin_list_content`、`admin_create_content`、
  `admin_update_content`、`admin_export_content`、`admin_import_content`、
  `admin_set_content_status`、`admin_delete_content`（不可復原）、
  `admin_list_users`、`admin_set_user_status`、`admin_dashboard`。
- `progress:read`：`get_my_learning_summary`——回傳目前登入使用者自己的學習
  進度摘要（待複習項目、常錯項目、正確率、每日練習量），資料來源是該帳號
  最後一次同步到伺服器的 App 備份（`/v1/sync`），未同步過則回傳
  `hasBackup: false`。只有一般使用者登入才會拿到這個 scope，管理員沒有個人
  學習資料。

一個 access token 只會拿到它 scope 允許的工具，`tools/list` 不會列出沒有權限的工具。

### 手動測試（MCP Inspector）

```powershell
docker compose up -d --build
npx @modelcontextprotocol/inspector
```

Inspector 開啟後選擇 Streamable HTTP，網址填
`http://localhost:8080/mcp`，會自動導向瀏覽器完成 OAuth 登入；成功後即可在
Inspector 內呼叫 `tools/list`、`tools/call` 驗證。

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
