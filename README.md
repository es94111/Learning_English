# LinguaLoop 英語練習

依據專案內四份需求文件實作的 Flutter Android MVP。App 採單機、單一使用者、離線優先設計，不需要登入，也沒有好友、排名、訂閱或付費牆。可選的 Docker Content Server 提供 Open English WordNet 查詢，以及保存於 S3 相容空間的 AI 合成音訊。

## 已完成

- 3 頁首次導覽、程度與每日目標設定
- 首頁今日任務、到期／新詞、完成率、連續天數與近 7 日摘要
- 到期複習、待加強、新詞依序建立的每日學習佇列
- 填空、拼字與句子排序三種題型
- 答案正規化與 Damerau–Levenshtein 拼字差異提示
- 依首次正確、提示、耗時、難度與穩定度調整的自適應複習排程
- 每題草稿、首次答案、最終答案、提示、耗時與內容版本的本機保存
- S3 AI 音訊下載、SHA-256 驗證、本機快取，以及裝置英文 TTS 離線備援
- 單字本、搜尋、內容詳情、來源與授權欄位
- 錯題累積與重練；連續兩次獨立答對後移出待加強
- 個人正確率、保留率、題型弱點與近 7 日統計
- JSON 完整備份、系統分享、匯入前自動備份、交易式還原與清除資料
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

若要使用 Docker Content Server，請見 [server/README.md](server/README.md)。本機 Android emulator 可使用：

```powershell
docker compose up -d --build
flutter run --dart-define=CONTENT_API_URL=http://10.0.2.2:8080
```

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
後者成功產生 `artifacts/lingualoop-content-server-debug.apk`。

目前 Release build 仍使用 Flutter 範本的 debug signing config，適合內部安裝測試；上架 Google Play 前需建立正式 keystore、調整 application ID、App icon 與商店素材。

## 專案結構

- `lib/data`：SQLite、資料模型、題庫與 Repository
- `lib/core`：主題、答案判分、自適應複習排程
- `lib/providers`：Riverpod 全域狀態與學習題組控制器
- `lib/screens`：導覽、首頁、學習、單字本、錯題、統計、設定
- `lib/services`：TTS 與匯出／還原
- `server`：字典 API、AI TTS、S3 音訊索引、OEWN 匯入器與測試
- `docker-compose.yml`：API、PostgreSQL、MinIO 與可選字典匯入工作
- `test`：判分、拼字距離、排程與內容完整性測試
