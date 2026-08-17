import 'dart:convert';
import 'dart:math' as math;

import 'package:intl/intl.dart';
import 'package:sqflite/sqflite.dart';

import '../core/review_scheduler.dart';
import 'app_database.dart';
import 'models.dart';

class LearningRepository {
  LearningRepository(this._appDatabase);

  final AppDatabase _appDatabase;
  final DateFormat _dateFormat = DateFormat('yyyy-MM-dd');

  Future<void> initialize() => _appDatabase.initialize();

  Future<int> syncPublishedContent(List<LearningItem> items) =>
      _appDatabase.upsertItems(items);

  Future<AppSettings> loadSettings() => _appDatabase.loadSettings();

  Future<void> saveSettings(AppSettings settings) =>
      _appDatabase.saveSettings(settings);

  Future<DialogueProgress> loadDialogueProgress(String lessonId) async {
    final db = await _appDatabase.database;
    final rows = await db.query(
      'dialogue_progress',
      where: 'lesson_id = ?',
      whereArgs: [lessonId],
      limit: 1,
    );
    return rows.isEmpty
        ? DialogueProgress(lessonId: lessonId)
        : DialogueProgress.fromMap(rows.first);
  }

  Future<void> saveDialogueProgress(DialogueProgress progress) async {
    final db = await _appDatabase.database;
    await db.insert(
      'dialogue_progress',
      progress
          .copyWith(updatedAt: progress.updatedAt ?? DateTime.now())
          .toMap(),
      conflictAlgorithm: ConflictAlgorithm.replace,
    );
  }

  Future<List<LearningItem>> getAllItems({String query = ''}) async {
    final db = await _appDatabase.database;
    final normalized = query.trim();
    final rows = await db.query(
      'learning_items',
      where: normalized.isEmpty
          ? null
          : '(term LIKE ? OR translation LIKE ? OR tags LIKE ?)',
      whereArgs: normalized.isEmpty
          ? null
          : ['%$normalized%', '%$normalized%', '%$normalized%'],
      orderBy: 'difficulty ASC, term COLLATE NOCASE ASC',
    );
    return rows.map(LearningItem.fromMap).toList();
  }

  Future<LearningItem> getItem(String id) async {
    final db = await _appDatabase.database;
    final rows = await db.query(
      'learning_items',
      where: 'id = ?',
      whereArgs: [id],
      limit: 1,
    );
    if (rows.isEmpty) throw StateError('找不到學習項目 $id');
    return LearningItem.fromMap(rows.first);
  }

  Future<ReviewState?> getReviewState(
    String itemId,
    PracticeCategory category,
  ) async {
    final db = await _appDatabase.database;
    final rows = await db.query(
      'review_states',
      where: 'item_id = ? AND category = ?',
      whereArgs: [itemId, category.value],
      limit: 1,
    );
    return rows.isEmpty ? null : ReviewState.fromMap(rows.first);
  }

  /// 單一學習項目在三種練習模式下「各自」的複習狀態；用於單字詳情頁一次顯示
  /// 單字／文法／聽力三條各自獨立的複習排程。
  Future<Map<String, ReviewState>> getReviewStates(String itemId) async {
    final db = await _appDatabase.database;
    final rows = await db.query(
      'review_states',
      where: 'item_id = ?',
      whereArgs: [itemId],
    );
    return {
      for (final row in rows)
        (row['category'] as String? ?? PracticeCategory.vocabulary.value):
            ReviewState.fromMap(row),
    };
  }

  Future<StudySession?> getActiveSession({PracticeCategory? category}) async {
    final db = await _appDatabase.database;
    final rows = await db.query(
      'study_sessions',
      where: category == null
          ? 'is_completed = 0'
          : 'is_completed = 0 AND category = ?',
      whereArgs: category == null ? null : [category.value],
      orderBy: 'started_at DESC',
      limit: 1,
    );
    return rows.isEmpty ? null : StudySession.fromMap(rows.first);
  }

  Future<StudySession> getOrCreateTodaySession(
    int sessionSize, {
    int newWordsPerSession = 0,
    List<String>? preferredItemIds,
    required PracticeCategory category,
  }) async {
    final active = await getActiveSession(category: category);
    if (active != null) return active;
    final db = await _appDatabase.database;
    final now = DateTime.now();
    // 到期複習／新詞都只看「這個模式自己的」review_states 紀錄，讓單字／文法／
    // 聽力各自累積獨立進度：同一個項目在別的模式已複習過，這裡仍算新詞。
    final dueRows = await db.rawQuery(
      '''
      SELECT learning_items.id
      FROM learning_items
      JOIN review_states
        ON review_states.item_id = learning_items.id
        AND review_states.category = ?
      WHERE review_states.due_at <= ?
      ORDER BY review_states.due_at ASC
    ''',
      [category.value, now.toIso8601String()],
    );
    final mistakeErrorTypes = category.mistakeErrorTypes;
    final mistakePlaceholders = List.filled(
      mistakeErrorTypes.length,
      '?',
    ).join(',');
    final mistakeRows = await db.rawQuery('''
      SELECT item_id AS id
      FROM mistakes
      WHERE is_active = 1 AND error_type IN ($mistakePlaceholders)
      ORDER BY last_mistake_at DESC
    ''', mistakeErrorTypes);
    final newRows = await db.rawQuery(
      '''
      SELECT learning_items.id
      FROM learning_items
      LEFT JOIN review_states
        ON review_states.item_id = learning_items.id
        AND review_states.category = ?
      WHERE review_states.item_id IS NULL
      ORDER BY learning_items.difficulty ASC, learning_items.id ASC
    ''',
      [category.value],
    );

    final queue = <String>[];
    // 指定練習（從單字本／錯題本起練）時，直接用指定清單，不套用新詞額度。
    if (preferredItemIds != null && preferredItemIds.isNotEmpty) {
      for (final id in preferredItemIds) {
        if (queue.length >= sessionSize) break;
        if (!queue.contains(id)) queue.add(id);
      }
    } else {
      final newIds = newRows.map((row) => row['id']! as String).toList();
      // 保留新詞額度：到期＋錯題最多隻能吃 reviewBudget，其餘留給新詞。
      final newQuota = newWordsPerSession.clamp(0, sessionSize);
      final reviewBudget = sessionSize - newQuota;
      for (final id in dueRows.map((row) => row['id']! as String)) {
        if (queue.length >= reviewBudget) break;
        if (!queue.contains(id)) queue.add(id);
      }
      for (final id in mistakeRows.map((row) => row['id']! as String)) {
        if (queue.length >= reviewBudget) break;
        if (!queue.contains(id)) queue.add(id);
      }
      // 新詞（保證額度）
      for (final id in newIds) {
        if (queue.length >= sessionSize) break;
        if (!queue.contains(id)) queue.add(id);
      }
      // 仍不足 → 用剩餘新詞補；再不足則隨機 fallback。
      if (queue.length < sessionSize) {
        for (final id in newIds) {
          if (queue.length >= sessionSize) break;
          if (!queue.contains(id)) queue.add(id);
        }
      }
    }
    if (queue.isEmpty) {
      final fallback = await db.query(
        'learning_items',
        columns: ['id'],
        orderBy: 'RANDOM()',
        limit: math.max(1, sessionSize),
      );
      for (final row in fallback) {
        if (queue.length >= sessionSize) break;
        final id = row['id']! as String;
        if (!queue.contains(id)) queue.add(id);
      }
    }
    if (queue.isEmpty) {
      // 內容全部來自伺服器；尚未同步成功前本機沒有題目可練，此時不建立
      // 空白 session（否則會卡住一筆 itemIds 為空、永遠不會標記完成的紀錄）。
      throw StateError('尚未有可學習的內容，請確認網路連線後再試一次');
    }
    final session = StudySession(
      id: now.microsecondsSinceEpoch.toString(),
      localDate: _dateFormat.format(now),
      itemIds: queue,
      currentIndex: 0,
      startedAt: now,
      draft: '',
      isCompleted: false,
      category: category.value,
      passedIds: const [],
    );
    await db.insert('study_sessions', session.toMap());
    return session;
  }

  ExerciseType exerciseTypeFor(StudySession session) {
    // 只在該練習模式允許的題型內輪流出題，單字／文法／聽力彼此不混題。
    final types = PracticeCategoryX.fromValue(session.category).exerciseTypes;
    return types[session.currentIndex % types.length];
  }

  /// 依例句中點擊的單字查字典：先精準比對，找不到再嘗試去除常見字尾
  /// （複數、過去式、進行式等）比對，取本機題庫（[learning_items]）裡的
  /// 中文翻譯與詞性；找不到就回傳 null，畫面只提供發音。
  Future<LearningItem?> findItemByTerm(String word) async {
    final normalized = word.trim().toLowerCase();
    if (normalized.isEmpty) return null;
    final db = await _appDatabase.database;
    final candidates = <String>{normalized};
    for (final suffix in const ["'s", 'ies', 'es', 'ed', 'ing', 's']) {
      if (normalized.length > suffix.length + 1 &&
          normalized.endsWith(suffix)) {
        candidates.add(
          normalized.substring(0, normalized.length - suffix.length),
        );
      }
    }
    if (normalized.endsWith('ies') && normalized.length > 4) {
      candidates.add('${normalized.substring(0, normalized.length - 3)}y');
    }
    for (final candidate in candidates) {
      final rows = await db.query(
        'learning_items',
        where: 'lower(term) = ?',
        whereArgs: [candidate],
        limit: 1,
      );
      if (rows.isNotEmpty) return LearningItem.fromMap(rows.first);
    }
    return null;
  }

  Future<void> saveDraft(StudySession session, String draft) async {
    final db = await _appDatabase.database;
    await db.update(
      'study_sessions',
      {'draft': draft},
      where: 'id = ?',
      whereArgs: [session.id],
    );
  }

  Future<({ReviewResult result, StudySession session})> recordResult({
    required StudySession session,
    required LearningItem item,
    required ExerciseType exerciseType,
    required String firstAnswer,
    required String finalAnswer,
    required bool independentCorrect,
    required bool passed,
    required int hintCount,
    required bool revealedAnswer,
    required Duration elapsed,
  }) async {
    final db = await _appDatabase.database;
    final now = DateTime.now();
    final category = PracticeCategoryX.fromValue(session.category);
    final previous = await getReviewState(item.id, category);
    final result = ReviewScheduler.schedule(
      itemId: item.id,
      category: category.value,
      previous: previous,
      independentCorrect: independentCorrect,
      hintCount: hintCount,
      elapsed: elapsed,
      now: now,
    );
    // 過關判定：首次答對才過關，排入 passedIds；未過關則把這題 append 到題序末端重練。
    final passedIds = [...session.passedIds];
    final itemIds = [...session.itemIds];
    if (passed && !passedIds.contains(item.id)) {
      passedIds.add(item.id);
    } else if (!passed) {
      // 只在「後段尚未排入同一題」時才 append，避免同一題重複佔多個重練槽。
      final alreadyQueued = itemIds
          .skip(session.currentIndex + 1)
          .contains(item.id);
      if (!alreadyQueued) itemIds.add(item.id);
    }
    final updatedSession = session.copyWith(
      itemIds: itemIds,
      passedIds: passedIds,
    );
    await db.transaction((txn) async {
      await txn.insert(
        'review_states',
        result.state.toMap(),
        conflictAlgorithm: ConflictAlgorithm.replace,
      );
      await txn.insert('review_logs', {
        'item_id': item.id,
        'exercise_type': exerciseType.value,
        'first_answer': firstAnswer,
        'final_answer': finalAnswer,
        'independent_correct': independentCorrect ? 1 : 0,
        'hint_count': hintCount,
        'revealed_answer': revealedAnswer ? 1 : 0,
        'duration_ms': elapsed.inMilliseconds,
        'scheduled_due': result.state.dueAt.toIso8601String(),
        'content_version': item.contentVersion,
        'created_at': now.toIso8601String(),
        'local_date': _dateFormat.format(now),
      });
      final existingMistake = await txn.query(
        'mistakes',
        where: 'item_id = ?',
        whereArgs: [item.id],
        limit: 1,
      );
      if (!independentCorrect) {
        await txn.insert('mistakes', {
          'item_id': item.id,
          'error_type': exerciseType.mistakeErrorType,
          'first_answer': firstAnswer,
          'correct_answer': item.acceptableAnswers.first,
          'count': existingMistake.isEmpty
              ? 1
              : (existingMistake.first['count']! as int) + 1,
          'last_mistake_at': now.toIso8601String(),
          'consecutive_correct': 0,
          'is_active': 1,
        }, conflictAlgorithm: ConflictAlgorithm.replace);
      } else if (existingMistake.isNotEmpty) {
        final correct =
            (existingMistake.first['consecutive_correct']! as int) + 1;
        await txn.update(
          'mistakes',
          {'consecutive_correct': correct, 'is_active': correct >= 2 ? 0 : 1},
          where: 'item_id = ?',
          whereArgs: [item.id],
        );
      }
      await txn.update(
        'study_sessions',
        {
          'draft': '',
          'item_ids': jsonEncode(itemIds),
          'passed_ids': jsonEncode(passedIds),
        },
        where: 'id = ?',
        whereArgs: [session.id],
      );
    });
    return (result: result, session: updatedSession);
  }

  Future<StudySession> moveNext(StudySession session) async {
    final nextIndex = session.currentIndex + 1;
    // 完成＝走完題序末端，且最後一題本身已過關（已入 passedIds）。
    // 因每個未過關題都會被 append 到末端，只要還有未過關題，itemIds 會持續
    // 增長直到它被首次答對；走完末端且末端題已過關，即代表全部都曾首次答對。
    final lastItemPassed = session.passedIds.contains(
      session.itemIds[session.currentIndex],
    );
    final complete = nextIndex >= session.itemIds.length && lastItemPassed;
    final updated = session.copyWith(
      currentIndex: nextIndex,
      draft: '',
      isCompleted: complete,
    );
    final db = await _appDatabase.database;
    await db.update(
      'study_sessions',
      {
        'current_index': updated.currentIndex,
        'draft': '',
        'is_completed': complete ? 1 : 0,
      },
      where: 'id = ?',
      whereArgs: [session.id],
    );
    return updated;
  }

  Future<bool> isFavorite(String itemId) async {
    final db = await _appDatabase.database;
    final result =
        Sqflite.firstIntValue(
          await db.rawQuery('SELECT COUNT(*) FROM wordbook WHERE item_id = ?', [
            itemId,
          ]),
        ) ??
        0;
    return result > 0;
  }

  Future<bool> toggleFavorite(String itemId) async {
    final db = await _appDatabase.database;
    if (await isFavorite(itemId)) {
      await db.delete('wordbook', where: 'item_id = ?', whereArgs: [itemId]);
      return false;
    }
    await db.insert('wordbook', {
      'item_id': itemId,
      'saved_at': DateTime.now().toIso8601String(),
      'note': '',
      'tags': '[]',
    });
    return true;
  }

  Future<List<LearningItem>> getFavorites({String query = ''}) async {
    final db = await _appDatabase.database;
    final normalized = query.trim();
    final rows = await db.rawQuery('''
      SELECT learning_items.*
      FROM learning_items
      JOIN wordbook ON wordbook.item_id = learning_items.id
      ${normalized.isEmpty ? '' : 'WHERE learning_items.term LIKE ? OR learning_items.translation LIKE ?'}
      ORDER BY wordbook.saved_at DESC
    ''', normalized.isEmpty ? [] : ['%$normalized%', '%$normalized%']);
    return rows.map(LearningItem.fromMap).toList();
  }

  Future<List<MistakeEntry>> getMistakes() async {
    final db = await _appDatabase.database;
    final rows = await db.rawQuery('''
      SELECT learning_items.*, mistakes.error_type, mistakes.first_answer,
             mistakes.correct_answer, mistakes.count, mistakes.last_mistake_at,
             mistakes.consecutive_correct
      FROM mistakes
      JOIN learning_items ON learning_items.id = mistakes.item_id
      WHERE mistakes.is_active = 1
      ORDER BY mistakes.last_mistake_at DESC
    ''');
    return rows
        .map(
          (row) => MistakeEntry(
            item: LearningItem.fromMap(row),
            errorType: row['error_type']! as String,
            firstAnswer: row['first_answer']! as String,
            correctAnswer: row['correct_answer']! as String,
            count: row['count']! as int,
            lastMistakeAt: DateTime.parse(row['last_mistake_at']! as String),
            consecutiveCorrect: row['consecutive_correct']! as int,
          ),
        )
        .toList();
  }

  Future<HomeSnapshot> getHomeSnapshot() async {
    final db = await _appDatabase.database;
    final now = DateTime.now();
    final today = _dateFormat.format(now);
    final todayRows = await db.rawQuery(
      '''
      SELECT COUNT(*) AS total,
             COALESCE(SUM(independent_correct), 0) AS correct
      FROM review_logs WHERE local_date = ?
    ''',
      [today],
    );
    // 單字／文法／聽力各自獨立的到期複習／可學新詞數量；三種模式各有各的
    // review_states 紀錄，不能只查一次全域數字，否則會誤以為三者共用進度。
    final categoryProgress = <String, CategoryProgress>{};
    for (final category in PracticeCategory.values) {
      final dueCount =
          Sqflite.firstIntValue(
            await db.rawQuery(
              'SELECT COUNT(*) FROM review_states WHERE category = ? AND due_at <= ?',
              [category.value, now.toIso8601String()],
            ),
          ) ??
          0;
      final newCount =
          Sqflite.firstIntValue(
            await db.rawQuery(
              '''
            SELECT COUNT(*) FROM learning_items
            LEFT JOIN review_states
              ON review_states.item_id = learning_items.id
              AND review_states.category = ?
            WHERE review_states.item_id IS NULL
          ''',
              [category.value],
            ),
          ) ??
          0;
      final retryPlaceholders = List.filled(
        category.mistakeErrorTypes.length,
        '?',
      ).join(',');
      final retryCount =
          Sqflite.firstIntValue(
            await db.rawQuery(
              'SELECT COUNT(*) FROM mistakes WHERE is_active = 1 AND error_type IN ($retryPlaceholders)',
              category.mistakeErrorTypes,
            ),
          ) ??
          0;
      categoryProgress[category.value] = CategoryProgress(
        dueCount: dueCount,
        newCount: newCount,
        retryCount: retryCount,
      );
    }
    final totalLearned =
        Sqflite.firstIntValue(
          await db.rawQuery(
            'SELECT COUNT(DISTINCT item_id) FROM review_states',
          ),
        ) ??
        0;
    final favorites =
        Sqflite.firstIntValue(
          await db.rawQuery('SELECT COUNT(*) FROM wordbook'),
        ) ??
        0;
    final mistakes =
        Sqflite.firstIntValue(
          await db.rawQuery(
            'SELECT COUNT(*) FROM mistakes WHERE is_active = 1',
          ),
        ) ??
        0;
    final activeSessionRows = await db.query(
      'study_sessions',
      columns: ['category'],
      where: 'is_completed = 0',
    );
    final activeCategories = activeSessionRows
        .map(
          (row) =>
              (row['category'] as String?) ?? PracticeCategory.vocabulary.value,
        )
        .toSet();
    return HomeSnapshot(
      todayCompleted: todayRows.first['total']! as int,
      todayCorrect: todayRows.first['correct']! as int,
      categoryProgress: categoryProgress,
      streak: await _calculateStreak(db, now),
      totalLearned: totalLearned,
      favoriteCount: favorites,
      mistakeCount: mistakes,
      weeklyCounts: await _weeklyCounts(db, now),
      activeCategories: activeCategories,
    );
  }

  Future<int> _calculateStreak(Database db, DateTime now) async {
    final rows = await db.rawQuery(
      'SELECT DISTINCT local_date FROM review_logs ORDER BY local_date DESC',
    );
    final learnedDates = rows
        .map((row) => row['local_date']! as String)
        .toSet();
    var cursor = DateTime(now.year, now.month, now.day);
    if (!learnedDates.contains(_dateFormat.format(cursor))) {
      cursor = cursor.subtract(const Duration(days: 1));
    }
    var streak = 0;
    while (learnedDates.contains(_dateFormat.format(cursor))) {
      streak++;
      cursor = cursor.subtract(const Duration(days: 1));
    }
    return streak;
  }

  Future<List<int>> _weeklyCounts(Database db, DateTime now) async {
    final counts = <int>[];
    for (var offset = 6; offset >= 0; offset--) {
      final date = _dateFormat.format(now.subtract(Duration(days: offset)));
      counts.add(
        Sqflite.firstIntValue(
              await db.rawQuery(
                'SELECT COUNT(*) FROM review_logs WHERE local_date = ?',
                [date],
              ),
            ) ??
            0,
      );
    }
    return counts;
  }

  Future<StatsSnapshot> getStats() async {
    final db = await _appDatabase.database;
    final now = DateTime.now();
    final totals = (await db.rawQuery('''
      SELECT COUNT(*) AS total,
             COALESCE(SUM(independent_correct), 0) AS correct
      FROM review_logs
    ''')).first;
    final total = totals['total']! as int;
    final correct = totals['correct']! as int;
    final reviewed =
        Sqflite.firstIntValue(
          await db.rawQuery('''
          SELECT COUNT(*) FROM review_states
          WHERE status = '複習'
        '''),
        ) ??
        0;
    final learned =
        Sqflite.firstIntValue(
          await db.rawQuery('SELECT COUNT(*) FROM review_states'),
        ) ??
        0;
    final weakRows = await db.rawQuery('''
      SELECT exercise_type, AVG(independent_correct) AS accuracy
      FROM review_logs
      GROUP BY exercise_type
      ORDER BY accuracy ASC
      LIMIT 1
    ''');
    final weakest = weakRows.isEmpty
        ? '尚無資料'
        : ExerciseTypeX.fromValue(
            weakRows.first['exercise_type']! as String,
          ).label;
    final dialogueTurnsCompleted =
        Sqflite.firstIntValue(
          await db.rawQuery(
            'SELECT COALESCE(SUM(completed_turns), 0) FROM dialogue_progress',
          ),
        ) ??
        0;
    return StatsSnapshot(
      weeklyCounts: await _weeklyCounts(db, now),
      totalAnswers: total,
      accuracy: total == 0 ? 0 : correct / total,
      retention: learned == 0 ? 0 : reviewed / learned,
      weakestType: weakest,
      dialogueTurnsCompleted: dialogueTurnsCompleted,
    );
  }

  Future<Map<String, Object?>> exportData() => _appDatabase.exportData();

  Future<void> importData(Map<String, Object?> data) =>
      _appDatabase.importData(data);

  Future<void> clearUserData() => _appDatabase.clearUserData();
}
