# RecallLoop 英語練習

依據專案內需求文件實作的 Flutter Android App。需要先登入或建立帳號才能
使用，登入後核心學習功能仍採離線優先；進入 App 時自動下載最新學習資料，完成
或離開練習時自動將進度同步到 Server。
Docker Server 同時提供公開首頁、隱私權政策、管理後台、內容 API、
Open English WordNet 查詢，以及保存於 S3 相容空間的 AI 合成音訊。

## 已完成

- 3 頁首次導覽、程度與每日目標設定
- 首頁今日任務、到期／新詞、完成率、連續天數與近 7 日摘要
- 到期複習、待加強、新詞依序建立的每日學習佇列
- 填空、拼字與句子排序三種題型
- 答案正規化與 Damerau–Levenshtein 拼字差異提示
- 依首次正確、提示、耗時、難度與穩定度調整的自適應複習排程
- 每題草稿、首次答案、最終答案、提示、耗時與內容版本的本機保存
- S3 AI 音訊下載、SHA-256 驗證、本機快取，以及裝置英文 TTS 離線備援
- 可自行設定 OpenAI、Anthropic Claude、Google Gemini 或 OpenAI 相容 API，並在單字詳情使用 AI 文法／語意問答
- 單字本、搜尋、內容詳情、來源與授權欄位
- 錯題累積與重練；連續兩次獨立答對後移出待加強
- 個人正確率、保留率、題型弱點與近 7 日統計
- JSON 完整備份、系統分享、匯入前自動備份、交易式還原與清除資料
- 使用者註冊／登入（App 需登入才能使用）、權杖安全儲存，以及登入時自動下載、練習完成或離開時自動上傳學習進度
- Server 管理員登入、使用者停權、撤銷工作階段、註冊／登入全域開關
- 單字、文法、句子管理與發布；可從 OEWN 2025 開源資料帶入內容
- 管理後台可勾選多筆內容或使用者，批次設定發布狀態或停權狀態
- App 會自動同步管理後台已發布的學習內容，並為新內容產生練習題
- 響應式公開首頁、管理後台與隱私權政策頁
- 24 筆 A2–B1 原創示範內容，片語以完整學習單位保存

## 開發環境

- Flutter 3.44.1 / Dart 3.12.1
- Riverpod 2
- SQLite (`sqflite`)
- Content Server：Node.js 24 / Fastify / PostgreSQL 17
- Object Storage：任意 S3 相容服務；Docker Compose 內建 MinIO
- 開源字典：Open English WordNet 2025（CC BY 4.0）
- Android Gradle Plugin 8.11.1
- Gradle 8.14
- Kotlin 2.2.21 / Java 17

## 執行

```powershell
flutter pub get
flutter run
```

## AI 助教與自備金鑰

在 App 的「設定 → AI 助教」可選擇：

- OpenAI（Responses API）
- Anthropic Claude（Messages API）
- Google Gemini（GenerateContent API）
- OpenAI 相容／自架服務（Chat Completions API）

每個提供者都能自訂 API Base URL 與 model ID，並可先測試連線。API
金鑰使用作業系統安全儲存，不會寫入 SQLite、APK、Content Server 或
JSON 備份。只有使用者在單字詳情主動送出問題時，當前字詞、解釋、例句、
翻譯和問題才會傳給所選提供者；核心練習不需要 AI，也不受網路失敗影響。

若要使用 Docker Content Server，請見 [server/README.md](server/README.md)。本機 Android emulator 可使用：

```powershell
docker compose up -d --build
flutter run --dart-define=CONTENT_API_URL=http://10.0.2.2:8080
```

啟動後可開啟：

- 公開首頁：`http://localhost:8080/`
- 隱私權政策：`http://localhost:8080/privacy`
- 管理後台：`http://localhost:8080/admin`

本機管理員帳密由 `.env` 的 `ADMIN_EMAIL`、`ADMIN_PASSWORD` 設定。
若未設定 `ADMIN_PASSWORD`，Server 會為相容舊環境暫時使用
`ADMIN_API_KEY`；正式環境務必分別設定兩組高強度 secrets。

## 驗證

```powershell
flutter analyze
flutter test
flutter build apk --debug
```

APK 輸出：

- Debug：`build/app/outputs/flutter-apk/app-debug.apk`
- Release 測試版：`build/app/outputs/flutter-apk/app-release.apk`

若專案位於 Synology Drive 且檔案使用隨選同步，Gradle/CMake 可能把
Synology reparse point 判定為「不是一般檔案」。請將專案標記為永遠保留
在本機，或複製到本機 NTFS 暫存目錄建置，再把 APK 複製回來。本次已用
後者成功產生 `artifacts/recallloop-content-server-debug.apk`。

目前 Release build 仍使用 Flutter 範本的 debug signing config，適合內部安裝測試；上架 Google Play 前需建立正式 keystore、調整 application ID、App icon 與商店素材。

## 專案結構

- `lib/data`：SQLite、資料模型、題庫與 Repository
- `lib/core`：主題、答案判分、自適應複習排程
- `lib/providers`：Riverpod 全域狀態與學習題組控制器
- `lib/screens`：導覽、首頁、學習、單字本、錯題、統計、設定
- `lib/services`：TTS 與匯出／還原
- `server`：公開網站、管理後台、帳號／同步、內容與字典 API、AI TTS、
  S3 音訊索引、OEWN 匯入器與測試
- `docker-compose.yml`：API、PostgreSQL、MinIO 與可選字典匯入工作
- `test`：判分、拼字距離、排程與內容完整性測試

## CI/CD

- **套件更新**：`.github/dependabot.yml` 每週檢查 `server`（npm）、`server/importer`（pip）、專案根目錄（pub / Flutter）、兩個 Dockerfile 的 base image，以及 workflow 本身用到的 GitHub Actions，並開 PR。
- **版本與 Release**：`.github/workflows/release.yml` 使用 [release-please](https://github.com/googleapis/release-please) 依 [Conventional Commits](https://www.conventionalcommits.org/)（`feat:`、`fix:` 等）分析 push 到 `main` 的 commit，自動維護一個 Release PR；合併該 PR 後會自動打 tag、產生 CHANGELOG 並建立 GitHub Release。
- **Docker Image 發布**：Release 建立成功後，同一個 workflow 會建置 `server/Dockerfile` 並推送到 Docker Hub 的 `es94111/shaoloop-server`，同時標記 `latest` 與該次 release 的版本號（如 `v0.2.0`）。需先在 repo 的 *Settings → Secrets and variables → Actions* 設定 `DOCKERHUB_USERNAME` 與 `DOCKERHUB_TOKEN`（Docker Hub 存取權杖，而非帳號密碼）。
- **使用者導向更新日誌**：`changelog.json` 是給一般使用者看的版本紀錄（純繁體中文、不含技術細節），每次發版前手動維護，與 release-please 依 commit 訊息自動產生的技術向 `CHANGELOG.md` 用途不同、互不覆蓋。
- **Google Play 自動發布**：Release 建立成功時，`play-publish` job 會建置簽署過的 App Bundle 並上傳到 Google Play 的 **internal（內部測試）**軌道。**這個 job 需要以下前置作業，且在完成之前會自動跳過（不會讓 release workflow 失敗）：**
  1. **正式簽署金鑰**：本機執行一次，產生你自己保管的 upload keystore（絕對不要把 `.jks` 或密碼交給任何人，包含我）：
     ```powershell
     keytool -genkey -v -keystore upload-keystore.jks -storetype JKS -keyalg RSA -keysize 2048 -validity 10000 -alias upload
     ```
     接著複製 `android/key.properties.example` 為 `android/key.properties`（已在 `.gitignore` 排除）並填入實際密碼，本機 `flutter build appbundle --release` 才會用正式金鑰簽署。
  2. **Play Console 建立 App 並手動上傳第一個版本**：Google Play Developer API 無法建立全新 App、也無法完成第一次上傳，必須先到 [Play Console](https://play.google.com/console) 建立這個 App（package name `one.shao.learning_english`），並手動上傳一次用上述 keystore 簽署的 `.aab` 到任一測試軌道，Play 才會接受後續 API 上傳。
  3. **建立 Play Console 服務帳戶**：在 Play Console *設定 → API 存取* 建立／連結 Google Cloud 服務帳戶，下載其 JSON 金鑰，並在 Play Console 授予該帳戶「管理版本」權限（至少 internal 軌道）。
  4. 在 repo 的 *Settings → Secrets and variables → Actions* 設定：
     - `ANDROID_KEYSTORE_BASE64`：`.jks` 檔案的純 base64。Windows PowerShell 請使用 `[Convert]::ToBase64String([IO.File]::ReadAllBytes((Resolve-Path "upload-keystore.jks"))) | Set-Content -NoNewline tmp.b64`；Linux 可使用 `base64 -w0 upload-keystore.jks > tmp.b64`。請勿使用 `certutil -encode`，其輸出包含標頭與結尾，無法由 workflow 的 `base64 -d` 直接解碼。
     - `ANDROID_KEYSTORE_PASSWORD`、`ANDROID_KEY_ALIAS`、`ANDROID_KEY_PASSWORD`
     - `PLAY_SERVICE_ACCOUNT_JSON`：步驟 3 下載的服務帳戶 JSON 完整內容
  - App Bundle 的版本號取自 release tag（如 `v0.2.0` → versionName `0.2.0`），versionCode 用 GitHub Actions 的 run number，確保每次上傳都遞增。
