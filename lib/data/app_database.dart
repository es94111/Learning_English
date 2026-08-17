import 'dart:convert';

import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

import 'models.dart';

class AppDatabase {
  AppDatabase._();

  static final AppDatabase instance = AppDatabase._();
  static const int schemaVersion = 6;
  Database? _database;

  Future<Database> get database async {
    if (_database != null) return _database!;
    final path = p.join(await getDatabasesPath(), 'shaoloop.db');
    _database = await openDatabase(
      path,
      version: schemaVersion,
      onCreate: (db, version) async {
        await db.execute('''
          CREATE TABLE app_settings(
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
          )
        ''');
        await db.execute('''
          CREATE TABLE learning_items(
            id TEXT PRIMARY KEY,
            term TEXT NOT NULL,
            item_type TEXT NOT NULL,
            part_of_speech TEXT NOT NULL,
            translation TEXT NOT NULL,
            definition_en TEXT NOT NULL,
            example TEXT NOT NULL,
            example_translation TEXT NOT NULL,
            blanked_example TEXT NOT NULL,
            acceptable_answers TEXT NOT NULL,
            difficulty INTEGER NOT NULL,
            tags TEXT NOT NULL,
            source TEXT NOT NULL,
            license TEXT NOT NULL,
            chunks TEXT NOT NULL,
            content_version INTEGER NOT NULL,
            examples TEXT NOT NULL DEFAULT '[]'
          )
        ''');
        await db.execute('''
          CREATE TABLE review_states(
            item_id TEXT NOT NULL,
            category TEXT NOT NULL DEFAULT 'vocabulary',
            status TEXT NOT NULL,
            difficulty REAL NOT NULL,
            stability REAL NOT NULL,
            due_at TEXT NOT NULL,
            last_reviewed_at TEXT,
            reason TEXT NOT NULL,
            PRIMARY KEY(item_id, category),
            FOREIGN KEY(item_id) REFERENCES learning_items(id)
          )
        ''');
        await db.execute('''
          CREATE TABLE review_logs(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            item_id TEXT NOT NULL,
            exercise_type TEXT NOT NULL,
            first_answer TEXT NOT NULL,
            final_answer TEXT NOT NULL,
            independent_correct INTEGER NOT NULL,
            hint_count INTEGER NOT NULL,
            revealed_answer INTEGER NOT NULL,
            duration_ms INTEGER NOT NULL,
            scheduled_due TEXT NOT NULL,
            content_version INTEGER NOT NULL,
            created_at TEXT NOT NULL,
            local_date TEXT NOT NULL
          )
        ''');
        await db.execute('''
          CREATE TABLE wordbook(
            item_id TEXT PRIMARY KEY,
            saved_at TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            tags TEXT NOT NULL DEFAULT '[]'
          )
        ''');
        await db.execute('''
          CREATE TABLE mistakes(
            item_id TEXT PRIMARY KEY,
            error_type TEXT NOT NULL,
            first_answer TEXT NOT NULL,
            correct_answer TEXT NOT NULL,
            count INTEGER NOT NULL,
            last_mistake_at TEXT NOT NULL,
            consecutive_correct INTEGER NOT NULL DEFAULT 0,
            is_active INTEGER NOT NULL DEFAULT 1
          )
        ''');
        await db.execute('''
          CREATE TABLE study_sessions(
            id TEXT PRIMARY KEY,
            local_date TEXT NOT NULL,
            item_ids TEXT NOT NULL,
            current_index INTEGER NOT NULL,
            started_at TEXT NOT NULL,
            draft TEXT NOT NULL DEFAULT '',
            is_completed INTEGER NOT NULL DEFAULT 0,
            category TEXT NOT NULL DEFAULT 'vocabulary',
            passed_ids TEXT NOT NULL DEFAULT '[]'
          )
        ''');
        await db.execute('''
          CREATE TABLE dialogue_progress(
            lesson_id TEXT PRIMARY KEY,
            current_turn INTEGER NOT NULL DEFAULT 0,
            completed_turns INTEGER NOT NULL DEFAULT 0,
            last_answer TEXT NOT NULL DEFAULT '',
            updated_at TEXT
          )
        ''');
        await db.execute(
          'CREATE INDEX idx_review_due ON review_states(category, due_at)',
        );
        await db.execute(
          'CREATE INDEX idx_logs_local_date ON review_logs(local_date)',
        );
      },
      onUpgrade: (db, oldVersion, newVersion) async {
        if (oldVersion < 2) {
          // v2: study_sessions 新增 passed_ids，記錄本次練習中已首次答對的題目，
          // 用於「錯題重練直到正確、全對才算完成」的進度判定。
          await db.execute(
            "ALTER TABLE study_sessions ADD COLUMN passed_ids TEXT NOT NULL DEFAULT '[]'",
          );
        }
        if (oldVersion < 3) {
          // v3: learning_items 新增 examples，收錄同一個字/片語的多句例句
          // （JSON 陣列）；缺省為 '[]'，沿用舊的單句 example 欄位回退顯示。
          await db.execute(
            "ALTER TABLE learning_items ADD COLUMN examples TEXT NOT NULL DEFAULT '[]'",
          );
        }
        if (oldVersion < 4) {
          // v4: study_sessions 新增 category，記錄這次練習屬於單字／文法／聽力
          // 哪一種模式，讓三種練習各自累積進度、不互相混題。
          await db.execute(
            "ALTER TABLE study_sessions ADD COLUMN category TEXT NOT NULL DEFAULT 'vocabulary'",
          );
        }
        if (oldVersion < 5) {
          // v5: review_states 改用 (item_id, category) 複合主鍵，讓單字／文法／
          // 聽力各自維護獨立的到期時間與穩定度，不再共用同一份 SRS 排程。
          // SQLite 無法直接改主鍵，改用建新表＋搬資料＋換名的方式migrate；
          // 既有的單筆複習紀錄複製成三個模式的起點，避免使用者原本的進度消失。
          await db.execute('''
            CREATE TABLE review_states_v5(
              item_id TEXT NOT NULL,
              category TEXT NOT NULL DEFAULT 'vocabulary',
              status TEXT NOT NULL,
              difficulty REAL NOT NULL,
              stability REAL NOT NULL,
              due_at TEXT NOT NULL,
              last_reviewed_at TEXT,
              reason TEXT NOT NULL,
              PRIMARY KEY(item_id, category),
              FOREIGN KEY(item_id) REFERENCES learning_items(id)
            )
          ''');
          for (final category in ['vocabulary', 'grammar', 'listening']) {
            await db.execute(
              '''
              INSERT INTO review_states_v5
                (item_id, category, status, difficulty, stability, due_at, last_reviewed_at, reason)
              SELECT item_id, ?, status, difficulty, stability, due_at, last_reviewed_at, reason
              FROM review_states
              ''',
              [category],
            );
          }
          await db.execute('DROP TABLE review_states');
          await db.execute(
            'ALTER TABLE review_states_v5 RENAME TO review_states',
          );
          await db.execute(
            'CREATE INDEX idx_review_due ON review_states(category, due_at)',
          );
        }
        if (oldVersion < 6) {
          // v6: 新增情境式實戰對話的可續學進度，不與題庫的複習排程混用。
          await db.execute('''
            CREATE TABLE dialogue_progress(
              lesson_id TEXT PRIMARY KEY,
              current_turn INTEGER NOT NULL DEFAULT 0,
              completed_turns INTEGER NOT NULL DEFAULT 0,
              last_answer TEXT NOT NULL DEFAULT '',
              updated_at TEXT
            )
          ''');
        }
      },
    );
    return _database!;
  }

  Future<void> initialize() async {
    final db = await database;
    final settings = await db.query(
      'app_settings',
      where: 'key = ?',
      whereArgs: ['settings'],
      limit: 1,
    );
    if (settings.isEmpty) {
      await saveSettings(const AppSettings());
    }
  }

  Future<int> upsertItems(List<LearningItem> items) async {
    final db = await database;
    final existing = await db.query('learning_items', columns: ['id']);
    final existingIds = existing.map((row) => row['id'] as String).toSet();
    final batch = db.batch();
    for (final item in items) {
      batch.insert(
        'learning_items',
        item.toMap(),
        conflictAlgorithm: ConflictAlgorithm.replace,
      );
    }
    await batch.commit(noResult: true);
    return items.where((item) => !existingIds.contains(item.id)).length;
  }

  Future<AppSettings> loadSettings() async {
    final db = await database;
    final rows = await db.query(
      'app_settings',
      where: 'key = ?',
      whereArgs: ['settings'],
      limit: 1,
    );
    if (rows.isEmpty) return const AppSettings();
    return AppSettings.fromJson(
      Map<String, Object?>.from(
        jsonDecode(rows.first['value']! as String) as Map,
      ),
    );
  }

  Future<void> saveSettings(AppSettings settings) async {
    final db = await database;
    await db.insert('app_settings', {
      'key': 'settings',
      'value': jsonEncode(settings.toJson()),
    }, conflictAlgorithm: ConflictAlgorithm.replace);
  }

  Future<Map<String, Object?>> exportData() async {
    final db = await database;
    const tables = [
      'app_settings',
      'learning_items',
      'review_states',
      'review_logs',
      'wordbook',
      'mistakes',
      'study_sessions',
      'dialogue_progress',
    ];
    final data = <String, Object?>{
      'format': 'recallloop-backup',
      'schemaVersion': schemaVersion,
      'exportedAt': DateTime.now().toUtc().toIso8601String(),
    };
    for (final table in tables) {
      data[table] = await db.query(table);
    }
    return data;
  }

  Future<void> importData(Map<String, Object?> data) async {
    // Accept the pre-rebrand format tag too, so backups exported before the
    // ShaoLoop → RecallLoop rename still restore.
    const validFormats = {'recallloop-backup', 'shaoloop-backup'};
    if (!validFormats.contains(data['format'])) {
      throw const FormatException('不是有效的 RecallLoop 備份檔');
    }
    final version = data['schemaVersion'] as int?;
    if (version == null || version > schemaVersion) {
      throw const FormatException('備份版本比目前 App 新，無法還原');
    }
    // v1 備份的 study_sessions 沒有 passed_ids 欄位；importData 逐列 insert 時，
    // StudySession.fromMap 對缺欄容錯為 []，舊未完成 session 會被當作全未過關，
    // 但既存舊 session 多已完成，影響極小。
    final db = await database;
    const requiredTables = [
      'app_settings',
      'learning_items',
      'review_states',
      'review_logs',
      'wordbook',
      'mistakes',
      'study_sessions',
    ];
    for (final table in requiredTables) {
      if (data[table] is! List) {
        throw FormatException('備份缺少資料表：$table');
      }
    }
    await db.transaction((txn) async {
      for (final table in [...requiredTables, 'dialogue_progress'].reversed) {
        await txn.delete(table);
      }
      for (final table in requiredTables) {
        for (final row in data[table]! as List) {
          await txn.insert(table, Map<String, Object?>.from(row as Map));
        }
      }
      // 舊版備份沒有對話進度，視為尚未開始即可。
      if (data['dialogue_progress'] is List) {
        for (final row in data['dialogue_progress']! as List) {
          await txn.insert(
            'dialogue_progress',
            Map<String, Object?>.from(row as Map),
          );
        }
      }
    });
  }

  Future<void> clearUserData() async {
    final db = await database;
    await db.transaction((txn) async {
      await txn.delete('review_logs');
      await txn.delete('review_states');
      await txn.delete('wordbook');
      await txn.delete('mistakes');
      await txn.delete('study_sessions');
      await txn.delete('dialogue_progress');
      await txn.delete('app_settings');
    });
    await saveSettings(const AppSettings());
  }
}
