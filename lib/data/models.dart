import 'dart:convert';

enum ExerciseType { fill, spelling, ordering, listening }

extension ExerciseTypeX on ExerciseType {
  String get value => name;

  String get label => switch (this) {
    ExerciseType.fill => '句子填空',
    ExerciseType.spelling => '拼字練習',
    ExerciseType.ordering => '句子排序',
    ExerciseType.listening => '聽力寫作',
  };

  /// 這個題型答錯時，記錄到錯題本的錯誤類型標籤。
  String get mistakeErrorType => switch (this) {
    ExerciseType.spelling => '拼字錯誤',
    ExerciseType.ordering => '語序錯誤',
    ExerciseType.listening => '聽力錯誤',
    ExerciseType.fill => '回想錯誤',
  };

  static ExerciseType fromValue(String value) {
    return ExerciseType.values.firstWhere(
      (type) => type.name == value,
      orElse: () => ExerciseType.fill,
    );
  }
}

/// 練習模式：對應影片教材常見的三種獨立練習分類，彼此不混題。
enum PracticeCategory { vocabulary, grammar, listening }

extension PracticeCategoryX on PracticeCategory {
  String get value => name;

  String get label => switch (this) {
    PracticeCategory.vocabulary => '單字',
    PracticeCategory.grammar => '文法',
    PracticeCategory.listening => '聽力',
  };

  String get description => switch (this) {
    PracticeCategory.vocabulary => '看中文與詞性，拼出正確單字',
    PracticeCategory.grammar => '填空與句子排序，練習文法結構',
    PracticeCategory.listening => '聽音檔，寫出你聽到的句子',
  };

  /// 這個模式會用到的題型；同一次練習只會在這個清單內輪流出題。
  List<ExerciseType> get exerciseTypes => switch (this) {
    PracticeCategory.vocabulary => const [ExerciseType.spelling],
    PracticeCategory.grammar => const [
      ExerciseType.fill,
      ExerciseType.ordering,
    ],
    PracticeCategory.listening => const [ExerciseType.listening],
  };

  /// 這個模式對應的錯題本錯誤類型；用來把「到期複習＋錯題優先」的排隊邏輯
  /// 限定在同一個模式內，讓三種練習的複習進度真正互不影響。
  List<String> get mistakeErrorTypes =>
      exerciseTypes.map((type) => type.mistakeErrorType).toList();

  static PracticeCategory fromValue(String? value) {
    return PracticeCategory.values.firstWhere(
      (category) => category.name == value,
      orElse: () => PracticeCategory.vocabulary,
    );
  }
}

enum AiProvider { openAi, anthropic, gemini, openAiCompatible }

extension AiProviderX on AiProvider {
  String get value => switch (this) {
    AiProvider.openAi => 'openai',
    AiProvider.anthropic => 'anthropic',
    AiProvider.gemini => 'gemini',
    AiProvider.openAiCompatible => 'openai_compatible',
  };

  String get label => switch (this) {
    AiProvider.openAi => 'OpenAI',
    AiProvider.anthropic => 'Anthropic Claude',
    AiProvider.gemini => 'Google Gemini',
    AiProvider.openAiCompatible => 'OpenAI 相容／自架服務',
  };

  String get defaultBaseUrl => switch (this) {
    AiProvider.openAi => 'https://api.openai.com/v1',
    AiProvider.anthropic => 'https://api.anthropic.com/v1',
    AiProvider.gemini => 'https://generativelanguage.googleapis.com/v1beta',
    AiProvider.openAiCompatible => '',
  };

  String get defaultModel => switch (this) {
    AiProvider.openAi => 'gpt-5.6-luna',
    AiProvider.anthropic => 'claude-haiku-4-5-20251001',
    AiProvider.gemini => 'gemini-3.5-flash',
    AiProvider.openAiCompatible => '',
  };

  static AiProvider fromValue(String? value) {
    return AiProvider.values.firstWhere(
      (provider) => provider.value == value,
      orElse: () => AiProvider.openAi,
    );
  }
}

enum TtsSource { cloud, device }

extension TtsSourceX on TtsSource {
  String get value => name;

  String get label => switch (this) {
    TtsSource.cloud => '雲端 AI 語音',
    TtsSource.device => '裝置語音',
  };

  static TtsSource fromValue(String? value) {
    return TtsSource.values.firstWhere(
      (source) => source.name == value,
      orElse: () => TtsSource.cloud,
    );
  }
}

class ExampleSentence {
  const ExampleSentence({
    required this.text,
    required this.translation,
    required this.blanked,
    required this.chunks,
  });

  final String text;
  final String translation;
  final String blanked;
  final List<String> chunks;

  Map<String, Object?> toJson() => {
    'text': text,
    'translation': translation,
    'blanked': blanked,
    'chunks': chunks,
  };

  factory ExampleSentence.fromJson(Map<String, Object?> json) =>
      ExampleSentence(
        text: json['text'] as String? ?? '',
        translation: json['translation'] as String? ?? '',
        blanked: json['blanked'] as String? ?? '',
        chunks: List<String>.from(json['chunks'] as List? ?? const []),
      );
}

class LearningItem {
  const LearningItem({
    required this.id,
    required this.term,
    required this.itemType,
    required this.partOfSpeech,
    required this.translation,
    required this.definitionEn,
    required this.example,
    required this.exampleTranslation,
    required this.blankedExample,
    required this.acceptableAnswers,
    required this.difficulty,
    required this.tags,
    required this.source,
    required this.license,
    required this.chunks,
    this.contentVersion = 1,
    List<ExampleSentence> examples = const [],
  }) : _examples = examples;

  final String id;
  final String term;
  final String itemType;
  final String partOfSpeech;
  final String translation;
  final String definitionEn;
  final String example;
  final String exampleTranslation;
  final String blankedExample;
  final List<String> acceptableAnswers;
  final int difficulty;
  final List<String> tags;
  final String source;
  final String license;
  final List<String> chunks;
  final int contentVersion;
  final List<ExampleSentence> _examples;

  /// 這個字/片語收錄的所有例句；至少會有一句。內容尚未收錄多例句時（例如舊資料
  /// 或內建題庫），回退為只用 [example]／[exampleTranslation] 組成的單句清單。
  List<ExampleSentence> get examples => _examples.isNotEmpty
      ? _examples
      : [
          ExampleSentence(
            text: example,
            translation: exampleTranslation,
            blanked: blankedExample,
            chunks: chunks,
          ),
        ];

  /// 由一份完整例句清單建立學習項目；[example]／[blankedExample]／[chunks]
  /// 等舊欄位會自動取用第一句（主要例句），讓既有畫面與練習邏輯無需改動即可運作。
  factory LearningItem.fromExamples({
    required String id,
    required String term,
    required String itemType,
    required String partOfSpeech,
    required String translation,
    required String definitionEn,
    required List<ExampleSentence> examples,
    required List<String> acceptableAnswers,
    required int difficulty,
    required List<String> tags,
    required String source,
    required String license,
    int contentVersion = 1,
  }) {
    final primary = examples.first;
    return LearningItem(
      id: id,
      term: term,
      itemType: itemType,
      partOfSpeech: partOfSpeech,
      translation: translation,
      definitionEn: definitionEn,
      example: primary.text,
      exampleTranslation: primary.translation,
      blankedExample: primary.blanked,
      acceptableAnswers: acceptableAnswers,
      difficulty: difficulty,
      tags: tags,
      source: source,
      license: license,
      chunks: primary.chunks,
      contentVersion: contentVersion,
      examples: examples,
    );
  }

  Map<String, Object?> toMap() => {
    'id': id,
    'term': term,
    'item_type': itemType,
    'part_of_speech': partOfSpeech,
    'translation': translation,
    'definition_en': definitionEn,
    'example': example,
    'example_translation': exampleTranslation,
    'blanked_example': blankedExample,
    'acceptable_answers': jsonEncode(acceptableAnswers),
    'difficulty': difficulty,
    'tags': jsonEncode(tags),
    'source': source,
    'license': license,
    'chunks': jsonEncode(chunks),
    'content_version': contentVersion,
    'examples': jsonEncode(_examples.map((item) => item.toJson()).toList()),
  };

  factory LearningItem.fromMap(Map<String, Object?> map) {
    final rawExamples = map['examples'] as String?;
    final decoded = rawExamples == null || rawExamples.isEmpty
        ? const []
        : jsonDecode(rawExamples) as List;
    return LearningItem(
      id: map['id']! as String,
      term: map['term']! as String,
      itemType: map['item_type']! as String,
      partOfSpeech: map['part_of_speech']! as String,
      translation: map['translation']! as String,
      definitionEn: map['definition_en']! as String,
      example: map['example']! as String,
      exampleTranslation: map['example_translation']! as String,
      blankedExample: map['blanked_example']! as String,
      acceptableAnswers: List<String>.from(
        jsonDecode(map['acceptable_answers']! as String),
      ),
      difficulty: map['difficulty']! as int,
      tags: List<String>.from(jsonDecode(map['tags']! as String)),
      source: map['source']! as String,
      license: map['license']! as String,
      chunks: List<String>.from(jsonDecode(map['chunks']! as String)),
      contentVersion: map['content_version']! as int,
      examples: decoded
          .map(
            (entry) => ExampleSentence.fromJson(
              Map<String, Object?>.from(entry as Map),
            ),
          )
          .toList(),
    );
  }
}

class AppSettings {
  const AppSettings({
    this.onboardingDone = false,
    this.level = 'A2–B1',
    this.dailyGoal = 20,
    this.vocabularySessionSize = 20,
    this.grammarSessionSize = 20,
    this.listeningSessionSize = 20,
    this.newWordsPerSession = 4,
    this.playbackSpeed = 1.0,
    this.examplePlaybackSpeed = 1.0,
    this.autoPlay = false,
    this.ttsSource = TtsSource.cloud,
    this.hintsEnabled = true,
    this.aiEnabled = false,
    this.aiProvider = AiProvider.openAi,
    this.aiBaseUrl = 'https://api.openai.com/v1',
    this.aiModel = 'gpt-5.6-luna',
  });

  final bool onboardingDone;
  final String level;
  final int dailyGoal;
  final int vocabularySessionSize;
  final int grammarSessionSize;
  final int listeningSessionSize;
  final int newWordsPerSession;
  final double playbackSpeed;
  final double examplePlaybackSpeed;
  final bool autoPlay;
  final TtsSource ttsSource;
  final bool hintsEnabled;
  final bool aiEnabled;
  final AiProvider aiProvider;
  final String aiBaseUrl;
  final String aiModel;

  /// 單字／文法／聽力三種練習模式各自的「一次練習題數」。
  int sessionSizeFor(PracticeCategory category) => switch (category) {
    PracticeCategory.vocabulary => vocabularySessionSize,
    PracticeCategory.grammar => grammarSessionSize,
    PracticeCategory.listening => listeningSessionSize,
  };

  AppSettings copyWithSessionSize(PracticeCategory category, int size) =>
      switch (category) {
        PracticeCategory.vocabulary => copyWith(vocabularySessionSize: size),
        PracticeCategory.grammar => copyWith(grammarSessionSize: size),
        PracticeCategory.listening => copyWith(listeningSessionSize: size),
      };

  AppSettings copyWith({
    bool? onboardingDone,
    String? level,
    int? dailyGoal,
    int? vocabularySessionSize,
    int? grammarSessionSize,
    int? listeningSessionSize,
    int? newWordsPerSession,
    double? playbackSpeed,
    double? examplePlaybackSpeed,
    bool? autoPlay,
    TtsSource? ttsSource,
    bool? hintsEnabled,
    bool? aiEnabled,
    AiProvider? aiProvider,
    String? aiBaseUrl,
    String? aiModel,
  }) => AppSettings(
    onboardingDone: onboardingDone ?? this.onboardingDone,
    level: level ?? this.level,
    dailyGoal: dailyGoal ?? this.dailyGoal,
    vocabularySessionSize: vocabularySessionSize ?? this.vocabularySessionSize,
    grammarSessionSize: grammarSessionSize ?? this.grammarSessionSize,
    listeningSessionSize: listeningSessionSize ?? this.listeningSessionSize,
    newWordsPerSession: newWordsPerSession ?? this.newWordsPerSession,
    playbackSpeed: playbackSpeed ?? this.playbackSpeed,
    examplePlaybackSpeed: examplePlaybackSpeed ?? this.examplePlaybackSpeed,
    autoPlay: autoPlay ?? this.autoPlay,
    ttsSource: ttsSource ?? this.ttsSource,
    hintsEnabled: hintsEnabled ?? this.hintsEnabled,
    aiEnabled: aiEnabled ?? this.aiEnabled,
    aiProvider: aiProvider ?? this.aiProvider,
    aiBaseUrl: aiBaseUrl ?? this.aiBaseUrl,
    aiModel: aiModel ?? this.aiModel,
  );

  Map<String, Object?> toJson() => {
    'onboardingDone': onboardingDone,
    'level': level,
    'dailyGoal': dailyGoal,
    'vocabularySessionSize': vocabularySessionSize,
    'grammarSessionSize': grammarSessionSize,
    'listeningSessionSize': listeningSessionSize,
    'newWordsPerSession': newWordsPerSession,
    'playbackSpeed': playbackSpeed,
    'examplePlaybackSpeed': examplePlaybackSpeed,
    'autoPlay': autoPlay,
    'ttsSource': ttsSource.value,
    'hintsEnabled': hintsEnabled,
    'aiEnabled': aiEnabled,
    'aiProvider': aiProvider.value,
    'aiBaseUrl': aiBaseUrl,
    'aiModel': aiModel,
  };

  factory AppSettings.fromJson(Map<String, Object?> json) {
    final provider = AiProviderX.fromValue(json['aiProvider'] as String?);
    // 舊版只有單一 sessionSize；沒有新欄位時沿用舊值，避免既有使用者設定被重設。
    final legacySessionSize = json['sessionSize'] as int? ?? 20;
    return AppSettings(
      onboardingDone: json['onboardingDone'] as bool? ?? false,
      level: json['level'] as String? ?? 'A2–B1',
      dailyGoal: json['dailyGoal'] as int? ?? 20,
      vocabularySessionSize:
          json['vocabularySessionSize'] as int? ?? legacySessionSize,
      grammarSessionSize:
          json['grammarSessionSize'] as int? ?? legacySessionSize,
      listeningSessionSize:
          json['listeningSessionSize'] as int? ?? legacySessionSize,
      newWordsPerSession: json['newWordsPerSession'] as int? ?? 4,
      playbackSpeed: (json['playbackSpeed'] as num?)?.toDouble() ?? 1.0,
      // 舊版沒有例句專屬速度時，沿用單字速度，避免既有使用者設定被重設。
      examplePlaybackSpeed:
          (json['examplePlaybackSpeed'] as num?)?.toDouble() ??
          (json['playbackSpeed'] as num?)?.toDouble() ??
          1.0,
      autoPlay: json['autoPlay'] as bool? ?? false,
      ttsSource: TtsSourceX.fromValue(json['ttsSource'] as String?),
      hintsEnabled: json['hintsEnabled'] as bool? ?? true,
      aiEnabled: json['aiEnabled'] as bool? ?? false,
      aiProvider: provider,
      aiBaseUrl: json['aiBaseUrl'] as String? ?? provider.defaultBaseUrl,
      aiModel: json['aiModel'] as String? ?? provider.defaultModel,
    );
  }
}

class ReviewState {
  const ReviewState({
    required this.itemId,
    required this.category,
    required this.status,
    required this.difficulty,
    required this.stability,
    required this.dueAt,
    this.lastReviewedAt,
    required this.reason,
  });

  final String itemId;
  // 單字／文法／聽力各自的複習排程；同一個學習項目在三種模式下各有一筆
  // 獨立的到期時間與穩定度，彼此不共用同一個 SRS 時鐘。
  final String category;
  final String status;
  final double difficulty;
  final double stability;
  final DateTime dueAt;
  final DateTime? lastReviewedAt;
  final String reason;

  Map<String, Object?> toMap() => {
    'item_id': itemId,
    'category': category,
    'status': status,
    'difficulty': difficulty,
    'stability': stability,
    'due_at': dueAt.toIso8601String(),
    'last_reviewed_at': lastReviewedAt?.toIso8601String(),
    'reason': reason,
  };

  factory ReviewState.fromMap(Map<String, Object?> map) => ReviewState(
    itemId: map['item_id']! as String,
    category: (map['category'] as String?) ?? PracticeCategory.vocabulary.value,
    status: map['status']! as String,
    difficulty: (map['difficulty']! as num).toDouble(),
    stability: (map['stability']! as num).toDouble(),
    dueAt: DateTime.parse(map['due_at']! as String),
    lastReviewedAt: map['last_reviewed_at'] == null
        ? null
        : DateTime.parse(map['last_reviewed_at']! as String),
    reason: map['reason']! as String,
  );
}

class StudySession {
  const StudySession({
    required this.id,
    required this.localDate,
    required this.itemIds,
    required this.currentIndex,
    required this.startedAt,
    required this.draft,
    required this.isCompleted,
    required this.category,
    this.passedIds = const [],
  });

  final String id;
  final String localDate;
  final List<String> itemIds;
  final int currentIndex;
  final DateTime startedAt;
  final String draft;
  final bool isCompleted;
  final String category;
  final List<String> passedIds;

  StudySession copyWith({
    List<String>? itemIds,
    int? currentIndex,
    String? draft,
    bool? isCompleted,
    List<String>? passedIds,
  }) => StudySession(
    id: id,
    localDate: localDate,
    itemIds: itemIds ?? this.itemIds,
    currentIndex: currentIndex ?? this.currentIndex,
    startedAt: startedAt,
    draft: draft ?? this.draft,
    isCompleted: isCompleted ?? this.isCompleted,
    category: category,
    passedIds: passedIds ?? this.passedIds,
  );

  Map<String, Object?> toMap() => {
    'id': id,
    'local_date': localDate,
    'item_ids': jsonEncode(itemIds),
    'current_index': currentIndex,
    'started_at': startedAt.toIso8601String(),
    'draft': draft,
    'is_completed': isCompleted ? 1 : 0,
    'category': category,
    'passed_ids': jsonEncode(passedIds),
  };

  factory StudySession.fromMap(Map<String, Object?> map) => StudySession(
    id: map['id']! as String,
    localDate: map['local_date']! as String,
    itemIds: List<String>.from(jsonDecode(map['item_ids']! as String)),
    currentIndex: map['current_index']! as int,
    startedAt: DateTime.parse(map['started_at']! as String),
    draft: map['draft']! as String,
    isCompleted: (map['is_completed']! as int) == 1,
    category: (map['category'] as String?) ?? PracticeCategory.vocabulary.value,
    passedIds: map['passed_ids'] == null
        ? const []
        : List<String>.from(jsonDecode(map['passed_ids']! as String)),
  );
}

/// 情境式實戰對話的本機進度；與單字／文法／聽力的題目排程分開保存。
class DialogueProgress {
  const DialogueProgress({
    required this.lessonId,
    this.currentTurn = 0,
    this.completedTurns = 0,
    this.lastAnswer = '',
    this.updatedAt,
  });

  final String lessonId;
  final int currentTurn;
  final int completedTurns;
  final String lastAnswer;
  final DateTime? updatedAt;

  DialogueProgress copyWith({
    int? currentTurn,
    int? completedTurns,
    String? lastAnswer,
    DateTime? updatedAt,
  }) => DialogueProgress(
    lessonId: lessonId,
    currentTurn: currentTurn ?? this.currentTurn,
    completedTurns: completedTurns ?? this.completedTurns,
    lastAnswer: lastAnswer ?? this.lastAnswer,
    updatedAt: updatedAt ?? this.updatedAt,
  );

  Map<String, Object?> toMap() => {
    'lesson_id': lessonId,
    'current_turn': currentTurn,
    'completed_turns': completedTurns,
    'last_answer': lastAnswer,
    'updated_at': updatedAt?.toIso8601String(),
  };

  factory DialogueProgress.fromMap(Map<String, Object?> map) =>
      DialogueProgress(
        lessonId: map['lesson_id']! as String,
        currentTurn: (map['current_turn'] as int?) ?? 0,
        completedTurns: (map['completed_turns'] as int?) ?? 0,
        lastAnswer: (map['last_answer'] as String?) ?? '',
        updatedAt: map['updated_at'] == null
            ? null
            : DateTime.tryParse(map['updated_at']! as String),
      );
}

/// 單一練習模式（單字／文法／聽力）各自的到期複習／可學新詞數量。
class CategoryProgress {
  const CategoryProgress({
    this.dueCount = 0,
    this.newCount = 0,
    this.retryCount = 0,
  });

  final int dueCount;
  final int newCount;
  final int retryCount;
}

class HomeSnapshot {
  const HomeSnapshot({
    this.todayCompleted = 0,
    this.todayCorrect = 0,
    this.categoryProgress = const <String, CategoryProgress>{},
    this.streak = 0,
    this.totalLearned = 0,
    this.favoriteCount = 0,
    this.mistakeCount = 0,
    this.weeklyCounts = const <int>[],
    this.activeCategories = const <String>{},
  });

  final int todayCompleted;
  final int todayCorrect;
  // 三種練習模式各自的到期／新詞數量；彼此獨立，不共用同一份複習排程。
  final Map<String, CategoryProgress> categoryProgress;
  final int streak;
  final int totalLearned;
  final int favoriteCount;
  final int mistakeCount;
  final List<int> weeklyCounts;
  final Set<String> activeCategories;

  CategoryProgress progressFor(PracticeCategory category) =>
      categoryProgress[category.value] ?? const CategoryProgress();

  /// 三種模式加總的到期複習數，給首頁整體提示使用。
  int get dueCount =>
      categoryProgress.values.fold(0, (sum, p) => sum + p.dueCount);

  /// 三種模式加總的可學新詞數，給首頁整體提示使用。
  int get newCount =>
      categoryProgress.values.fold(0, (sum, p) => sum + p.newCount);

  double dailyProgressFor(int goal) =>
      goal == 0 ? 0 : (todayCorrect / goal).clamp(0, 1);
}

class StatsSnapshot {
  const StatsSnapshot({
    required this.weeklyCounts,
    required this.totalAnswers,
    required this.accuracy,
    required this.retention,
    required this.weakestType,
    this.dialogueTurnsCompleted = 0,
  });

  final List<int> weeklyCounts;
  final int totalAnswers;
  final double accuracy;
  final double retention;
  final String weakestType;
  final int dialogueTurnsCompleted;
}

class MistakeEntry {
  const MistakeEntry({
    required this.item,
    required this.errorType,
    required this.firstAnswer,
    required this.correctAnswer,
    required this.count,
    required this.lastMistakeAt,
    required this.consecutiveCorrect,
  });

  final LearningItem item;
  final String errorType;
  final String firstAnswer;
  final String correctAnswer;
  final int count;
  final DateTime lastMistakeAt;
  final int consecutiveCorrect;
}
