import 'dart:convert';
import 'dart:math' as math;

import 'package:flutter_riverpod/legacy.dart'
    show StateNotifier, StateNotifierProvider;

import '../core/answer_utils.dart';
import '../data/learning_repository.dart';
import '../data/models.dart';
import 'app_providers.dart';

enum StudyPhase { asking, retry, feedback, completed }

class StudyState {
  const StudyState({
    this.isLoading = true,
    this.session,
    this.item,
    this.activeExample,
    this.reviewState,
    this.exerciseType = ExerciseType.fill,
    this.phase = StudyPhase.asking,
    this.answer = '',
    this.selectedChunks = const [],
    this.remainingChunks = const [],
    this.firstAnswer = '',
    this.hintCount = 0,
    this.hintText,
    this.feedbackText,
    this.spellDiff,
    this.spellInput,
    this.finalCorrect = false,
    this.revealedAnswer = false,
    this.nextDue,
    this.isFavorite = false,
    this.correctCount = 0,
    this.needsReviewCount = 0,
    this.isReview = false,
    this.error,
  });

  final bool isLoading;
  final StudySession? session;
  final LearningItem? item;
  final ExampleSentence? activeExample;
  final ReviewState? reviewState;
  final ExerciseType exerciseType;
  final StudyPhase phase;
  final String answer;
  final List<String> selectedChunks;
  final List<String> remainingChunks;
  final String firstAnswer;
  final int hintCount;
  final String? hintText;
  final String? feedbackText;
  final List<SpellDiff>? spellDiff;
  final String? spellInput;
  final bool finalCorrect;
  final bool revealedAnswer;
  final DateTime? nextDue;
  final bool isFavorite;
  final int correctCount;
  final int needsReviewCount;
  final bool isReview;
  final Object? error;

  // X / Y 題號：X = 已過關題數（完成數字），Y = 不重複總題數。
  int get passedCount => session?.passedIds.length ?? 0;
  int get uniqueTotal => session?.itemIds.toSet().length ?? 0;
  int get questionNumber => passedCount;
  int get totalQuestions => uniqueTotal;

  StudyState copyWith({
    bool? isLoading,
    StudySession? session,
    LearningItem? item,
    ExampleSentence? activeExample,
    ReviewState? reviewState,
    ExerciseType? exerciseType,
    StudyPhase? phase,
    String? answer,
    List<String>? selectedChunks,
    List<String>? remainingChunks,
    String? firstAnswer,
    int? hintCount,
    String? hintText,
    String? feedbackText,
    List<SpellDiff>? spellDiff,
    String? spellInput,
    bool? finalCorrect,
    bool? revealedAnswer,
    DateTime? nextDue,
    bool? isFavorite,
    int? correctCount,
    int? needsReviewCount,
    bool? isReview,
    Object? error,
    bool clearHint = false,
    bool clearFeedback = false,
    bool clearSpell = false,
    bool clearError = false,
  }) => StudyState(
    isLoading: isLoading ?? this.isLoading,
    session: session ?? this.session,
    item: item ?? this.item,
    activeExample: activeExample ?? this.activeExample,
    reviewState: reviewState ?? this.reviewState,
    exerciseType: exerciseType ?? this.exerciseType,
    phase: phase ?? this.phase,
    answer: answer ?? this.answer,
    selectedChunks: selectedChunks ?? this.selectedChunks,
    remainingChunks: remainingChunks ?? this.remainingChunks,
    firstAnswer: firstAnswer ?? this.firstAnswer,
    hintCount: hintCount ?? this.hintCount,
    hintText: clearHint ? null : hintText ?? this.hintText,
    feedbackText: clearFeedback ? null : feedbackText ?? this.feedbackText,
    spellDiff: clearHint || clearSpell ? null : spellDiff ?? this.spellDiff,
    spellInput: clearHint || clearSpell ? null : spellInput ?? this.spellInput,
    finalCorrect: finalCorrect ?? this.finalCorrect,
    revealedAnswer: revealedAnswer ?? this.revealedAnswer,
    nextDue: nextDue ?? this.nextDue,
    isFavorite: isFavorite ?? this.isFavorite,
    correctCount: correctCount ?? this.correctCount,
    needsReviewCount: needsReviewCount ?? this.needsReviewCount,
    isReview: isReview ?? this.isReview,
    error: clearError ? null : error ?? this.error,
  );
}

class StudyController extends StateNotifier<StudyState> {
  StudyController(
    this._repository,
    this._settings, {
    required this.category,
    this.preferredItemIds,
  }) : super(const StudyState()) {
    initialize();
  }

  final LearningRepository _repository;
  final AppSettings _settings;
  final PracticeCategory category;
  final List<String>? preferredItemIds;
  final math.Random _random = math.Random();
  DateTime _questionStartedAt = DateTime.now();
  int _activeExampleIndex = 0;

  Future<void> initialize() async {
    try {
      final session = await _repository.getOrCreateTodaySession(
        _settings.sessionSizeFor(category),
        newWordsPerSession: _settings.newWordsPerSession,
        preferredItemIds: preferredItemIds,
        category: category,
      );
      await _loadQuestion(session);
    } catch (error) {
      state = state.copyWith(isLoading: false, error: error);
    }
  }

  Future<void> _loadQuestion(StudySession session) async {
    if (session.currentIndex >= session.itemIds.length || session.isCompleted) {
      state = state.copyWith(
        isLoading: false,
        session: session,
        phase: StudyPhase.completed,
      );
      return;
    }
    final itemId = session.itemIds[session.currentIndex];
    // 重練題：同一 itemId 在 currentIndex 之前已出現過，代表這題之前答錯被排回重練。
    final isReview = session.itemIds
        .sublist(0, session.currentIndex)
        .contains(itemId);
    final item = await _repository.getItem(itemId);
    final review = await _repository.getReviewState(item.id, category);
    final favorite = await _repository.isFavorite(item.id);
    var answer = '';
    var selected = <String>[];
    var firstAnswer = '';
    var hintCount = 0;
    var phase = StudyPhase.asking;
    String? hintText;
    int? draftExampleIndex;
    if (session.draft.isNotEmpty) {
      try {
        final draft = jsonDecode(session.draft) as Map<String, dynamic>;
        answer = draft['answer'] as String? ?? '';
        selected = List<String>.from(draft['selected'] as List? ?? const []);
        firstAnswer = draft['firstAnswer'] as String? ?? '';
        hintCount = draft['hintCount'] as int? ?? 0;
        hintText = draft['hintText'] as String?;
        draftExampleIndex = draft['exampleIndex'] as int?;
        if (draft['phase'] == 'retry') phase = StudyPhase.retry;
      } catch (_) {
        answer = session.draft;
      }
    }
    // 同一題（含答錯重試、或 App 重啟後續作）要固定用同一句例句，否則挖空文字、
    // 排序詞塊會跟使用者已輸入/已選的內容對不上；只有全新題目（無 draft）才
    // 重新隨機挑一句例句出題。
    final examples = item.examples;
    final exampleIndex =
        draftExampleIndex != null &&
            draftExampleIndex >= 0 &&
            draftExampleIndex < examples.length
        ? draftExampleIndex
        : _random.nextInt(examples.length);
    final activeExample = examples[exampleIndex];
    final remaining = [...activeExample.chunks]..shuffle(_random);
    for (final chunk in selected) {
      remaining.remove(chunk);
    }
    _questionStartedAt = DateTime.now();
    _activeExampleIndex = exampleIndex;
    state = StudyState(
      isLoading: false,
      session: session,
      item: item,
      activeExample: activeExample,
      reviewState: review,
      exerciseType: _repository.exerciseTypeFor(session),
      phase: phase,
      answer: answer,
      selectedChunks: selected,
      remainingChunks: remaining,
      firstAnswer: firstAnswer,
      hintCount: hintCount,
      hintText: hintText,
      isFavorite: favorite,
      correctCount: state.correctCount,
      needsReviewCount: state.needsReviewCount,
      isReview: isReview,
    );
  }

  Future<void> _persistDraft() {
    final session = state.session;
    if (session == null) return Future.value();
    return _repository.saveDraft(
      session,
      jsonEncode({
        'answer': state.answer,
        'selected': state.selectedChunks,
        'firstAnswer': state.firstAnswer,
        'hintCount': state.hintCount,
        'hintText': state.hintText,
        'phase': state.phase == StudyPhase.retry ? 'retry' : 'asking',
        'exampleIndex': _activeExampleIndex,
      }),
    );
  }

  /// Flush the current answer before the screen is closed. Feedback and
  /// completed states already persist their session changes in the repository.
  Future<void> persistCurrentProgress() {
    if (state.phase != StudyPhase.asking && state.phase != StudyPhase.retry) {
      return Future.value();
    }
    return _persistDraft();
  }

  Future<void> updateAnswer(String value) async {
    if (state.phase != StudyPhase.asking && state.phase != StudyPhase.retry) {
      return;
    }
    // 重試階段即時重算拼字提示，讓提示永遠對齊「目前輸入」，而不是停留在
    // 第一次答錯的舊內容；一旦輸入正確就清空提示，避免洩漏答案。
    if (state.phase == StudyPhase.retry &&
        state.exerciseType == ExerciseType.spelling) {
      final item = state.item!;
      final correct = _isCorrect(value);
      state = state.copyWith(
        answer: value,
        clearError: true,
        clearSpell: correct,
        spellDiff: correct
            ? null
            : AnswerUtils.diffSpelling(
                value,
                AnswerUtils.closestMatch(value, item.acceptableAnswers),
              ),
        spellInput: correct ? null : value,
      );
    } else {
      state = state.copyWith(answer: value, clearError: true);
    }
    await _persistDraft();
  }

  Future<void> selectChunk(String chunk) async {
    if (state.phase != StudyPhase.asking && state.phase != StudyPhase.retry) {
      return;
    }
    final remaining = [...state.remainingChunks]..remove(chunk);
    state = state.copyWith(
      selectedChunks: [...state.selectedChunks, chunk],
      remainingChunks: remaining,
      clearError: true,
    );
    await _persistDraft();
  }

  Future<void> removeChunkAt(int index) async {
    if (state.phase != StudyPhase.asking && state.phase != StudyPhase.retry) {
      return;
    }
    final selected = [...state.selectedChunks];
    final chunk = selected.removeAt(index);
    state = state.copyWith(
      selectedChunks: selected,
      remainingChunks: [...state.remainingChunks, chunk],
      clearError: true,
    );
    await _persistDraft();
  }

  String get _currentAnswer {
    if (state.exerciseType == ExerciseType.ordering) {
      return state.selectedChunks.join(' ');
    }
    return state.answer.trim();
  }

  bool _isCorrect(String answer) {
    final item = state.item!;
    return switch (state.exerciseType) {
      ExerciseType.fill => AnswerUtils.matches(answer, item.acceptableAnswers),
      ExerciseType.spelling => AnswerUtils.matches(
        answer,
        item.acceptableAnswers,
      ),
      ExerciseType.ordering ||
      ExerciseType.listening => AnswerUtils.normalize(answer) ==
          AnswerUtils.normalize(state.activeExample!.text),
    };
  }

  Future<void> checkAnswer() async {
    final answer = _currentAnswer;
    if (answer.isEmpty) {
      state = state.copyWith(error: '請先輸入或排列答案');
      return;
    }
    final correct = _isCorrect(answer);
    if (state.phase == StudyPhase.asking && !correct) {
      final item = state.item!;
      final hint = switch (state.exerciseType) {
        ExerciseType.spelling => AnswerUtils.differenceHint(
          answer,
          AnswerUtils.closestMatch(answer, item.acceptableAnswers),
        ),
        ExerciseType.ordering => '語序還不正確。點選已排詞塊可撤回，再重新排列。',
        ExerciseType.listening => '聽起來還有落差，請重新播放音檔，留意每個單字與空格。',
        ExerciseType.fill => '答案還差一點。請留意片語的每個單字與空格。',
      };
      state = state.copyWith(
        phase: StudyPhase.retry,
        firstAnswer: answer,
        hintText: hint,
        spellDiff: state.exerciseType == ExerciseType.spelling
            ? AnswerUtils.diffSpelling(
                answer,
                AnswerUtils.closestMatch(answer, item.acceptableAnswers),
              )
            : null,
        spellInput: state.exerciseType == ExerciseType.spelling ? answer : null,
        feedbackText: '第一次答案已保留，修正後再確認一次。',
      );
      await _persistDraft();
      return;
    }
    final independentCorrect =
        state.phase == StudyPhase.asking && correct && state.hintCount == 0;
    await _finalize(
      firstAnswer: state.firstAnswer.isEmpty ? answer : state.firstAnswer,
      finalAnswer: answer,
      independentCorrect: independentCorrect,
      finalCorrect: correct,
      revealed: false,
    );
  }

  Future<void> showAnswer() async {
    if (state.phase == StudyPhase.feedback) return;
    final answer = _currentAnswer;
    await _finalize(
      firstAnswer: state.firstAnswer.isEmpty ? answer : state.firstAnswer,
      finalAnswer: answer,
      independentCorrect: false,
      finalCorrect: false,
      revealed: true,
    );
  }

  Future<void> _finalize({
    required String firstAnswer,
    required String finalAnswer,
    required bool independentCorrect,
    required bool finalCorrect,
    required bool revealed,
  }) async {
    final session = state.session!;
    final item = state.item!;
    state = state.copyWith(isLoading: true, clearError: true);
    try {
      // 過關＝最終答對且沒有查看答案。提示會影響 independentCorrect，
      // 但依此 PR 的規則，不阻止使用者修正後過關。
      final passed = finalCorrect && !revealed;
      final outcome = await _repository.recordResult(
        session: session,
        item: item,
        exerciseType: state.exerciseType,
        firstAnswer: firstAnswer,
        finalAnswer: finalAnswer,
        independentCorrect: independentCorrect,
        passed: passed,
        hintCount: state.hintCount,
        revealedAnswer: revealed,
        elapsed: DateTime.now().difference(_questionStartedAt),
      );
      final feedback = independentCorrect
          ? (state.isReview ? '重練過關！這次首次就答對。' : '獨立答對，做得很好。')
          : finalCorrect
          ? '修正成功，這題已過關。'
          : revealed
          ? '已顯示答案，這題稍後會再練一次。'
          : '這題稍後會再練一次，直到答對才算過關。';
      state = state.copyWith(
        isLoading: false,
        session: outcome.session,
        phase: StudyPhase.feedback,
        finalCorrect: finalCorrect,
        revealedAnswer: revealed || !finalCorrect,
        feedbackText: feedback,
        nextDue: outcome.result.state.dueAt,
        reviewState: outcome.result.state,
        correctCount: state.correctCount + (independentCorrect ? 1 : 0),
        needsReviewCount: state.needsReviewCount + (independentCorrect ? 0 : 1),
      );
    } catch (error) {
      state = state.copyWith(isLoading: false, error: error);
    }
  }

  Future<void> useHint() async {
    final item = state.item;
    if (item == null || state.phase == StudyPhase.feedback) return;
    final hint = switch (state.exerciseType) {
      ExerciseType.fill =>
        '提示：${item.acceptableAnswers.first.split(' ').map((word) => '${word[0]}${'＿' * (word.length - 1)}').join(' ')}',
      ExerciseType.spelling =>
        '提示：共 ${item.term.replaceAll(' ', '').length} 個字母，以「${item.term[0].toUpperCase()}」開頭。',
      ExerciseType.ordering =>
        '提示：句子以「${state.activeExample!.chunks.first}」開頭；片語詞塊不需拆開。',
      ExerciseType.listening =>
        '提示：句子共 ${state.activeExample!.chunks.length} 個字，以「${state.activeExample!.chunks.first}」開頭。',
    };
    state = state.copyWith(
      hintCount: state.hintCount + 1,
      hintText: hint,
      clearSpell: true,
    );
    await _persistDraft();
  }

  Future<void> toggleFavorite() async {
    final item = state.item;
    if (item == null) return;
    final favorite = await _repository.toggleFavorite(item.id);
    state = state.copyWith(isFavorite: favorite);
  }

  Future<void> nextQuestion() async {
    final session = state.session;
    if (session == null || state.phase != StudyPhase.feedback) return;
    state = state.copyWith(isLoading: true);
    final updated = await _repository.moveNext(session);
    await _loadQuestion(updated);
  }
}

/// [studyControllerProvider] 的 family 參數：練習模式（必填，決定題型）與
/// 指定練習的題目清單（選填，來自單字本／錯題本起練）。
typedef StudyRequest = ({PracticeCategory category, List<String>? preferredItemIds});

final studyControllerProvider = StateNotifierProvider.autoDispose
    .family<StudyController, StudyState, StudyRequest>(
      (ref, request) => StudyController(
        ref.watch(repositoryProvider),
        ref.watch(appControllerProvider).settings,
        category: request.category,
        preferredItemIds: request.preferredItemIds,
      ),
    );
