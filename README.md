# LinguaLoop 英語練習

依據專案內四份需求文件實作的 Flutter Android MVP。App 採單機、單一使用者、離線優先設計，不需要登入，也沒有好友、排名、訂閱或付費牆。

## 已完成

- 3 頁首次導覽、程度與每日目標設定
- 首頁今日任務、到期／新詞、完成率、連續天數與近 7 日摘要
- 到期複習、待加強、新詞依序建立的每日學習佇列
- 填空、拼字與句子排序三種題型
- 答案正規化與 Damerau–Levenshtein 拼字差異提示
- 依首次正確、提示、耗時、難度與穩定度調整的自適應複習排程
- 每題草稿、首次答案、最終答案、提示、耗時與內容版本的本機保存
- 裝置英文 TTS、慢速／正常／實際速度與自動播放
- 單字本、搜尋、內容詳情、來源與授權欄位
- 錯題累積與重練；連續兩次獨立答對後移出待加強
- 個人正確率、保留率、題型弱點與近 7 日統計
- JSON 完整備份、系統分享、匯入前自動備份、交易式還原與清除資料
- 24 筆 A2–B1 原創示範內容，片語以完整學習單位保存

## 開發環境

- Flutter 3.44.1 / Dart 3.12.1
- Riverpod 2
- SQLite (`sqflite`)
- Android Gradle Plugin 8.11.1
- Gradle 8.14
- Kotlin 2.2.21 / Java 17

## 執行

```powershell
flutter pub get
flutter run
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

目前 Release build 仍使用 Flutter 範本的 debug signing config，適合內部安裝測試；上架 Google Play 前需建立正式 keystore、調整 application ID、App icon 與商店素材。

## 專案結構

- `lib/data`：SQLite、資料模型、題庫與 Repository
- `lib/core`：主題、答案判分、自適應複習排程
- `lib/providers`：Riverpod 全域狀態與學習題組控制器
- `lib/screens`：導覽、首頁、學習、單字本、錯題、統計、設定
- `lib/services`：TTS 與匯出／還原
- `test`：判分、拼字距離、排程與內容完整性測試
