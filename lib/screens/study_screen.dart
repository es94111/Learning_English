import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../core/app_theme.dart';
import '../core/answer_utils.dart';
import '../data/models.dart';
import '../providers/app_providers.dart';
import '../providers/study_controller.dart';
import '../widgets/ai_assistant_sheet.dart';
import '../widgets/common_widgets.dart';
import 'settings_screen.dart';

class StudyScreen extends ConsumerStatefulWidget {
  const StudyScreen({super.key, required this.category, this.preferredItemIds});

  final PracticeCategory category;
  final List<String>? preferredItemIds;

  @override
  ConsumerState<StudyScreen> createState() => _StudyScreenState();
}

class _StudyScreenState extends ConsumerState<StudyScreen> {
  final _textController = TextEditingController();
  final _focusNode = FocusNode();
  final _questionScrollController = ScrollController();
  String? _loadedItemId;
  String? _autoPlayedItemId;
  bool _isLeaving = false;
  bool _completionSyncScheduled = false;
  bool _progressUploaded = false;
  Future<bool>? _uploadFuture;

  StudyRequest get _studyRequest => (
    category: widget.category,
    preferredItemIds: widget.preferredItemIds,
  );

  @override
  void dispose() {
    _textController.dispose();
    _focusNode.dispose();
    _questionScrollController.dispose();
    ref.read(ttsServiceProvider).stop();
    super.dispose();
  }

  void _resetQuestionScrollPosition() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted || !_questionScrollController.hasClients) return;
      _questionScrollController.jumpTo(0);
    });
  }

  Future<void> _speak(String text, double speed) async {
    final settings = ref.read(appControllerProvider).settings;
    try {
      await ref
          .read(ttsServiceProvider)
          .speak(
            text,
            speed: speed,
            preferDevice: settings.ttsSource == TtsSource.device,
          );
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('目前無法播放。請確認裝置已安裝英文語音。')));
    }
  }

  Future<void> _showWordInfo(String word) async {
    final match = await ref.read(repositoryProvider).findItemByTerm(word);
    if (!mounted) return;
    await showWordLookupSheet(
      context,
      word: word,
      match: match,
      onSpeak: (speed) => _speak(word, speed),
    );
  }

  Future<void> _openAiAssistant(StudyState state) async {
    final item = state.item;
    final example = state.activeExample;
    if (item == null || example == null) return;
    await showAiAssistantSheet(context, item: item, example: example);
  }

  Future<void> _openAiSettings() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(builder: (context) => const SettingsScreen()),
    );
  }

  Future<void> _requestExit(StudyState state) async {
    if (state.phase == StudyPhase.completed ||
        state.phase == StudyPhase.feedback ||
        (state.answer.isEmpty && state.selectedChunks.isEmpty)) {
      await _syncProgressAndLeave();
      return;
    }
    final leave = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('暫停這次練習？'),
        content: const Text('目前答案與題號已保存在本機，下次可從同一題繼續。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('繼續作答'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('暫停離開'),
          ),
        ],
      ),
    );
    if (leave == true) await _syncProgressAndLeave();
  }

  Future<bool> _syncProgressToServer() {
    final existing = _uploadFuture;
    if (existing != null) return existing;
    final future = _performProgressUpload();
    _uploadFuture = future;
    future.whenComplete(() {
      if (identical(_uploadFuture, future)) _uploadFuture = null;
    });
    return future;
  }

  Future<bool> _persistCurrentProgress() async {
    try {
      await ref
          .read(studyControllerProvider(_studyRequest).notifier)
          .persistCurrentProgress();
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('進度保存失敗，已保留本機資料：$error')));
      }
      return false;
    }
    return true;
  }

  Future<bool> _performProgressUpload() async {
    if (!ref.read(accountControllerProvider).isSignedIn) return true;
    try {
      await ref.read(accountControllerProvider.notifier).uploadBackup();
      _progressUploaded = true;
      return true;
    } catch (error) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(SnackBar(content: Text('進度上傳失敗，已保留本機資料：$error')));
      }
      return false;
    }
  }

  Future<void> _syncProgressAndLeave() async {
    if (_isLeaving) return;
    _isLeaving = true;
    var localProgressSaved = false;
    try {
      // 本機保存要在離開前完成，避免剛輸入的答案還沒寫入資料庫就離開。
      localProgressSaved = await _persistCurrentProgress();
    } finally {
      if (mounted) {
        // 雲端同步不能阻塞返回；即使網路中斷，使用者仍可立即回到首頁，
        // 下一次同步再補上傳即可。
        if (localProgressSaved && !_progressUploaded) {
          unawaited(
            _syncProgressToServer().catchError((error) {
              debugPrint('背景同步失敗: $error');
              return false;
            }),
          );
        }
        Navigator.of(context).pop();
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final provider = studyControllerProvider(_studyRequest);
    final state = ref.watch(provider);
    final controller = ref.read(provider.notifier);
    final appState = ref.watch(appControllerProvider);
    final settings = appState.settings;
    final aiReady = settings.aiEnabled && appState.hasAiApiKey;

    if (state.phase == StudyPhase.completed && !_completionSyncScheduled) {
      _completionSyncScheduled = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) _syncProgressToServer();
      });
    }

    if (state.item != null && _loadedItemId != state.item!.id) {
      _loadedItemId = state.item!.id;
      _textController.text = state.answer;
      _textController.selection = TextSelection.collapsed(
        offset: _textController.text.length,
      );
      _resetQuestionScrollPosition();
    }
    if ((settings.autoPlay || state.exerciseType == ExerciseType.listening) &&
        state.item != null &&
        _autoPlayedItemId != state.item!.id) {
      _autoPlayedItemId = state.item!.id;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        _speak(state.activeExample!.text, settings.examplePlaybackSpeed);
      });
    }

    final content = state.isLoading && state.item == null
        ? const LoadingPane()
        : state.error != null && state.item == null
        ? ErrorPane(error: state.error!, onRetry: controller.initialize)
        : state.phase == StudyPhase.completed
        ? _SessionComplete(
            total: state.totalQuestions,
            correct: state.correctCount,
            needsReview: state.needsReviewCount,
            onDone: () {
              _syncProgressAndLeave();
            },
          )
        : _QuestionBody(
            state: state,
            category: widget.category,
            controller: controller,
            textController: _textController,
            focusNode: _focusNode,
            scrollController: _questionScrollController,
            settings: settings,
            onSpeak: _speak,
            onWordInfo: _showWordInfo,
          );

    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, result) {
        if (!didPop) _requestExit(state);
      },
      child: Scaffold(
        resizeToAvoidBottomInset: true,
        appBar: AppBar(
          leading: IconButton(
            tooltip: '暫停並返回',
            onPressed: () => _requestExit(state),
            icon: const Icon(Icons.close_rounded),
          ),
          title: state.phase == StudyPhase.completed
              ? const Text('本次完成')
              : Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Text(
                      widget.category.label.toUpperCase(),
                      style: const TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w900,
                        letterSpacing: 1.4,
                        color: AppTheme.muted,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      '${state.passedCount} / ${state.uniqueTotal}',
                      style: const TextStyle(
                        color: AppTheme.ink,
                        fontSize: 16,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                  ],
                ),
          actions: [
            if (state.item != null && state.activeExample != null)
              IconButton(
                tooltip: aiReady ? '詢問 AI 助教' : '設定 AI 助教',
                onPressed: aiReady
                    ? () => _openAiAssistant(state)
                    : _openAiSettings,
                icon: Icon(
                  aiReady
                      ? Icons.auto_awesome_rounded
                      : Icons.auto_awesome_outlined,
                ),
              ),
            if (state.item != null)
              IconButton(
                tooltip: state.isFavorite ? '取消收藏' : '加入單字本',
                onPressed: controller.toggleFavorite,
                icon: Icon(
                  state.isFavorite
                      ? Icons.bookmark_rounded
                      : Icons.bookmark_border_rounded,
                  color: state.isFavorite ? AppTheme.gold : null,
                ),
              ),
          ],
          bottom: state.uniqueTotal > 0 && state.phase != StudyPhase.completed
              ? PreferredSize(
                  preferredSize: const Size.fromHeight(6),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: ClipRRect(
                      borderRadius: BorderRadius.circular(8),
                      child: LinearProgressIndicator(
                        value: state.passedCount / state.uniqueTotal,
                        minHeight: 5,
                        backgroundColor: AppTheme.surfaceSoft,
                        color: AppTheme.blue,
                      ),
                    ),
                  ),
                )
              : null,
        ),
        body: Column(
          children: [
            Expanded(child: content),
            if (state.item != null && state.phase != StudyPhase.completed)
              _StudyActions(
                state: state,
                settings: settings,
                onHint: controller.useHint,
                onShowAnswer: controller.showAnswer,
                onCheck: controller.checkAnswer,
                onNext: controller.nextQuestion,
              ),
          ],
        ),
      ),
    );
  }
}

class _QuestionBody extends StatelessWidget {
  const _QuestionBody({
    required this.state,
    required this.category,
    required this.controller,
    required this.textController,
    required this.focusNode,
    required this.scrollController,
    required this.settings,
    required this.onSpeak,
    required this.onWordInfo,
  });

  final StudyState state;
  final PracticeCategory category;
  final StudyController controller;
  final TextEditingController textController;
  final FocusNode focusNode;
  final ScrollController scrollController;
  final AppSettings settings;
  final Future<void> Function(String, double) onSpeak;
  final Future<void> Function(String word) onWordInfo;

  @override
  Widget build(BuildContext context) {
    final item = state.item!;
    final example = state.activeExample!;
    final canEdit = state.phase != StudyPhase.feedback;
    final isListening = state.exerciseType == ExerciseType.listening;
    final accent = _categoryAccent(category);
    return SingleChildScrollView(
      controller: scrollController,
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      padding: const EdgeInsets.fromLTRB(18, 14, 18, 24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Container(
            padding: const EdgeInsets.fromLTRB(17, 15, 17, 18),
            decoration: BoxDecoration(
              color: AppTheme.surface,
              borderRadius: BorderRadius.circular(23),
              border: Border.all(color: accent.withValues(alpha: 0.25)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    _ModePill(
                      icon: practiceCategoryIcon(category),
                      label: category.label,
                      color: accent,
                    ),
                    const Spacer(),
                    Text(
                      state.reviewState?.status ?? '新學',
                      style: const TextStyle(
                        color: AppTheme.muted,
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 17),
                Text(
                  _instructionFor(state.exerciseType),
                  style: TextStyle(
                    color: accent,
                    fontSize: 14,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                const SizedBox(height: 9),
                // 聽力題不先秀出中文翻譯，答完才在回饋卡顯示，避免變相洩題。
                isListening
                    ? const Text(
                        '仔細聽幾次音檔，再寫下你聽到的完整句子。',
                        style: TextStyle(color: AppTheme.muted, height: 1.45),
                      )
                    : Text(
                        example.translation,
                        style: Theme.of(context).textTheme.headlineMedium,
                      ),
                if (state.isReview) ...[
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      const Icon(
                        Icons.replay_rounded,
                        size: 16,
                        color: AppTheme.gold,
                      ),
                      const SizedBox(width: 6),
                      Text(
                        '這是一題再次練習，先回想再看提示',
                        style: TextStyle(
                          color: AppTheme.gold.withValues(alpha: 0.9),
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 13),
          Row(
            children: [
              Expanded(
                child: OutlinedButton.icon(
                  onPressed: () =>
                      onSpeak(example.text, settings.examplePlaybackSpeed),
                  icon: const Icon(Icons.volume_up_rounded),
                  label: Text('播放例句 ${settings.examplePlaybackSpeed}×'),
                ),
              ),
              const SizedBox(width: 8),
              IconButton.filledTonal(
                tooltip: '慢速播放例句',
                onPressed: () => onSpeak(example.text, 0.75),
                icon: const Icon(Icons.slow_motion_video_rounded),
              ),
            ],
          ),
          const SizedBox(height: 13),
          Card(
            color: AppTheme.surfaceRaised,
            child: Padding(
              padding: const EdgeInsets.all(17),
              child: switch (state.exerciseType) {
                ExerciseType.fill => _TextExercise(
                  prompt: example.blanked,
                  hint: '輸入缺少的單字或片語',
                  controller: textController,
                  focusNode: focusNode,
                  enabled: canEdit,
                  onChanged: controller.updateAnswer,
                  onWordTap: onWordInfo,
                ),
                ExerciseType.spelling => _SpellingExercise(
                  item: item,
                  example: example,
                  wordSpeed: settings.playbackSpeed,
                  exampleSpeed: settings.examplePlaybackSpeed,
                  controller: textController,
                  focusNode: focusNode,
                  enabled: canEdit,
                  onChanged: controller.updateAnswer,
                  onSpeak: onSpeak,
                  onWordInfo: onWordInfo,
                ),
                ExerciseType.ordering => _OrderingExercise(
                  state: state,
                  enabled: canEdit,
                  onSelect: controller.selectChunk,
                  onRemove: controller.removeChunkAt,
                ),
                ExerciseType.listening => _ListeningExercise(
                  controller: textController,
                  focusNode: focusNode,
                  enabled: canEdit,
                  onChanged: controller.updateAnswer,
                ),
              },
            ),
          ),
          if (state.error != null) ...[
            const SizedBox(height: 12),
            _Notice(
              icon: Icons.info_outline_rounded,
              text: '${state.error}',
              color: AppTheme.coral,
            ),
          ],
          if (state.hintText != null) ...[
            const SizedBox(height: 12),
            _Notice(
              icon: Icons.lightbulb_outline_rounded,
              text: state.hintText!,
              color: AppTheme.gold,
            ),
          ],
          if (state.spellDiff != null &&
              state.spellDiff!.isNotEmpty) ...[
            const SizedBox(height: 12),
            _SpellDiffNotice(
              diffs: state.spellDiff!,
              input: state.spellInput ?? state.answer,
            ),
          ],
          if (state.phase == StudyPhase.retry &&
              state.feedbackText != null) ...[
            const SizedBox(height: 10),
            _Notice(
              icon: Icons.refresh_rounded,
              text: state.feedbackText!,
              color: AppTheme.gold,
            ),
          ],
          if (state.phase == StudyPhase.feedback) ...[
            const SizedBox(height: 18),
            _FeedbackCard(
              state: state,
              onSpeak: onSpeak,
              wordSpeed: settings.playbackSpeed,
              exampleSpeed: settings.examplePlaybackSpeed,
              onWordInfo: onWordInfo,
            ),
          ],
        ],
      ),
    );
  }

  String _instructionFor(ExerciseType type) => switch (type) {
    ExerciseType.fill => '依照中文提示，完成英文句子',
    ExerciseType.spelling => '看提示，拼出單字或片語',
    ExerciseType.ordering => '點選詞塊，排成自然的英文句子',
    ExerciseType.listening => '播放例句音檔，寫出你聽到的完整句子',
  };
}

Color _categoryAccent(PracticeCategory category) => switch (category) {
  PracticeCategory.vocabulary => AppTheme.blue,
  PracticeCategory.grammar => AppTheme.purple,
  PracticeCategory.listening => AppTheme.coral,
};

class _ModePill extends StatelessWidget {
  const _ModePill({
    required this.icon,
    required this.label,
    required this.color,
  });

  final IconData icon;
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.13),
        borderRadius: BorderRadius.circular(11),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 16, color: color),
          const SizedBox(width: 6),
          Text(
            label,
            style: TextStyle(
              color: color,
              fontSize: 12,
              fontWeight: FontWeight.w900,
            ),
          ),
        ],
      ),
    );
  }
}

class _TextExercise extends StatelessWidget {
  const _TextExercise({
    required this.prompt,
    required this.hint,
    required this.controller,
    required this.focusNode,
    required this.enabled,
    required this.onChanged,
    this.onWordTap,
  });

  final String prompt;
  final String hint;
  final TextEditingController controller;
  final FocusNode focusNode;
  final bool enabled;
  final ValueChanged<String> onChanged;
  final Future<void> Function(String word)? onWordTap;

  @override
  Widget build(BuildContext context) {
    const promptStyle = TextStyle(
      color: AppTheme.ink,
      fontSize: 22,
      height: 1.4,
      fontWeight: FontWeight.w800,
      letterSpacing: 0.2,
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        onWordTap == null
            ? Text(prompt, style: promptStyle)
            : TappableSentenceText(
                text: prompt,
                style: promptStyle,
                onWordTap: onWordTap!,
              ),
        const SizedBox(height: 20),
        TextField(
          controller: controller,
          focusNode: focusNode,
          enabled: enabled,
          autocorrect: false,
          enableSuggestions: false,
          textCapitalization: TextCapitalization.none,
          keyboardType: TextInputType.visiblePassword,
          onChanged: onChanged,
          onSubmitted: (_) => FocusManager.instance.primaryFocus?.unfocus(),
          decoration: InputDecoration(
            labelText: hint,
            prefixIcon: const Icon(Icons.keyboard_rounded),
            suffixIcon: enabled
                ? const Icon(Icons.edit_rounded, size: 19)
                : null,
          ),
        ),
      ],
    );
  }
}

class _SpellingExercise extends StatelessWidget {
  const _SpellingExercise({
    required this.item,
    required this.example,
    required this.wordSpeed,
    required this.exampleSpeed,
    required this.controller,
    required this.focusNode,
    required this.enabled,
    required this.onChanged,
    required this.onSpeak,
    required this.onWordInfo,
  });

  final LearningItem item;
  final ExampleSentence example;
  final double wordSpeed;
  final double exampleSpeed;
  final TextEditingController controller;
  final FocusNode focusNode;
  final bool enabled;
  final ValueChanged<String> onChanged;
  final Future<void> Function(String, double) onSpeak;
  final Future<void> Function(String word) onWordInfo;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        // 單字中文 + TTS 播放按鈕
        Row(
          crossAxisAlignment: CrossAxisAlignment.center,
          children: [
            Expanded(
              child: Text(
                item.translation,
                style: const TextStyle(
                  color: AppTheme.ink,
                  fontSize: 22,
                  height: 1.4,
                  fontWeight: FontWeight.w800,
                  letterSpacing: 0.2,
                ),
              ),
            ),
            const SizedBox(width: 10),
            IconButton.filled(
              tooltip: '播放單字發音',
              onPressed: () => onSpeak(item.term, wordSpeed),
              icon: const Icon(Icons.volume_up_rounded),
            ),
          ],
        ),
        // 單字詞性
        if (item.partOfSpeech.isNotEmpty) ...[
          const SizedBox(height: 10),
          Text(
            item.partOfSpeech,
            style: Theme.of(context).textTheme.bodyLarge?.copyWith(
              color: AppTheme.blue,
              fontWeight: FontWeight.w800,
            ),
          ),
        ],
        const Divider(height: 28),
        // 中文例句
        Text(
          example.translation,
          style: const TextStyle(
            color: AppTheme.ink,
            fontSize: 18,
            height: 1.5,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 8),
        // 英文例句（測驗單字留空格）
        Row(
          children: [
            IconButton.filledTonal(
              tooltip: '播放例句',
              onPressed: () => onSpeak(example.text, exampleSpeed),
              icon: const Icon(Icons.volume_up_rounded, size: 20),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: TappableSentenceText(
                text: example.blanked,
                style: const TextStyle(
                  color: AppTheme.ink,
                  fontSize: 20,
                  height: 1.5,
                  fontWeight: FontWeight.w700,
                ),
                onWordTap: onWordInfo,
              ),
            ),
          ],
        ),
        const SizedBox(height: 20),
        TextField(
          controller: controller,
          focusNode: focusNode,
          enabled: enabled,
          autocorrect: false,
          enableSuggestions: false,
          textCapitalization: TextCapitalization.none,
          keyboardType: TextInputType.visiblePassword,
          onChanged: onChanged,
          onSubmitted: (_) => FocusManager.instance.primaryFocus?.unfocus(),
          decoration: InputDecoration(
            labelText: '拼出英文答案',
            prefixIcon: const Icon(Icons.keyboard_rounded),
            suffixIcon: enabled ? const Icon(Icons.edit_rounded, size: 19) : null,
          ),
        ),
      ],
    );
  }
}

class _OrderingExercise extends StatelessWidget {
  const _OrderingExercise({
    required this.state,
    required this.enabled,
    required this.onSelect,
    required this.onRemove,
  });

  final StudyState state;
  final bool enabled;
  final ValueChanged<String> onSelect;
  final ValueChanged<int> onRemove;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Container(
          constraints: const BoxConstraints(minHeight: 98),
          padding: const EdgeInsets.all(13),
          decoration: BoxDecoration(
            color: AppTheme.surface,
            borderRadius: BorderRadius.circular(16),
            border: Border.all(
              color: state.selectedChunks.isEmpty
                  ? AppTheme.line
                  : AppTheme.purple.withValues(alpha: 0.65),
            ),
          ),
          child: state.selectedChunks.isEmpty
              ? const Center(
                  child: Text(
                    '依序點選下方詞塊',
                    style: TextStyle(color: AppTheme.muted),
                  ),
                )
              : Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: List.generate(
                    state.selectedChunks.length,
                    (index) => InputChip(
                      label: Text(state.selectedChunks[index]),
                      backgroundColor: AppTheme.purpleDeep,
                      side: BorderSide(
                        color: AppTheme.purple.withValues(alpha: 0.55),
                      ),
                      onDeleted: enabled ? () => onRemove(index) : null,
                      deleteIcon: const Icon(
                        Icons.undo_rounded,
                        size: 17,
                        color: AppTheme.muted,
                      ),
                    ),
                  ),
                ),
        ),
        const SizedBox(height: 18),
        Wrap(
          spacing: 8,
          runSpacing: 9,
          children: state.remainingChunks
              .map(
                (chunk) => ActionChip(
                  label: Text(chunk),
                  onPressed: enabled ? () => onSelect(chunk) : null,
                  backgroundColor: AppTheme.surfaceSoft,
                  side: const BorderSide(color: AppTheme.line),
                ),
              )
              .toList(),
        ),
      ],
    );
  }
}

class _ListeningExercise extends StatelessWidget {
  const _ListeningExercise({
    required this.controller,
    required this.focusNode,
    required this.enabled,
    required this.onChanged,
  });

  final TextEditingController controller;
  final FocusNode focusNode;
  final bool enabled;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    return TextField(
      controller: controller,
      focusNode: focusNode,
      enabled: enabled,
      autocorrect: false,
      enableSuggestions: false,
      minLines: 2,
      maxLines: 4,
      textCapitalization: TextCapitalization.sentences,
      keyboardType: TextInputType.visiblePassword,
      onChanged: onChanged,
      onSubmitted: (_) => FocusManager.instance.primaryFocus?.unfocus(),
      decoration: const InputDecoration(
        labelText: '寫出你聽到的完整句子',
        prefixIcon: Icon(Icons.hearing_rounded),
      ),
    );
  }
}

class _SpellDiffNotice extends StatelessWidget {
  const _SpellDiffNotice({required this.diffs, required this.input});

  final List<SpellDiff> diffs;
  final String input;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppTheme.coral.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: AppTheme.coral.withValues(alpha: 0.4)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(Icons.priority_high_rounded, color: AppTheme.coral, size: 21),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  '你輸入：$input',
                  style: const TextStyle(
                    fontWeight: FontWeight.w600,
                    color: AppTheme.muted,
                  ),
                ),
                const SizedBox(height: 6),
                Text.rich(
                  TextSpan(
                    children: [
                      for (final diff in diffs)
                        TextSpan(
                          text: diff.char,
                          style: _styleFor(diff.type),
                        ),
                    ],
                  ),
                ),
                const SizedBox(height: 6),
                const Text(
                  '紅字＝拼錯或多打的字母；紅字底線＿＝漏寫的字母。',
                  style: TextStyle(
                    color: AppTheme.muted,
                    fontSize: 12,
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  TextStyle _styleFor(SpellDiffType type) => switch (type) {
    SpellDiffType.correct => const TextStyle(
      color: AppTheme.ink,
      fontWeight: FontWeight.w700,
      fontSize: 18,
    ),
    SpellDiffType.wrong => const TextStyle(
      color: AppTheme.coral,
      fontWeight: FontWeight.w800,
      fontSize: 18,
    ),
    SpellDiffType.missing => const TextStyle(
      color: AppTheme.coral,
      fontWeight: FontWeight.w800,
      fontSize: 18,
      decoration: TextDecoration.underline,
      decorationColor: AppTheme.coral,
    ),
  };
}

class _Notice extends StatelessWidget {
  const _Notice({required this.icon, required this.text, required this.color});

  final IconData icon;
  final String text;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: color.withValues(alpha: 0.4)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: color, size: 21),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              text,
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
          ),
        ],
      ),
    );
  }
}

class _FeedbackCard extends StatelessWidget {
  const _FeedbackCard({
    required this.state,
    required this.onSpeak,
    required this.wordSpeed,
    required this.exampleSpeed,
    required this.onWordInfo,
  });

  final StudyState state;
  final Future<void> Function(String, double) onSpeak;
  final double wordSpeed;
  final double exampleSpeed;
  final Future<void> Function(String word) onWordInfo;

  @override
  Widget build(BuildContext context) {
    final item = state.item!;
    final example = state.activeExample!;
    final independent =
        state.finalCorrect &&
        state.firstAnswer.isEmpty &&
        state.hintCount == 0 &&
        !state.revealedAnswer;
    final color = independent ? AppTheme.forest : AppTheme.coral;
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.09),
        borderRadius: BorderRadius.circular(22),
        border: Border.all(color: color.withValues(alpha: 0.5), width: 1.5),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                independent
                    ? Icons.check_circle_rounded
                    : Icons.refresh_rounded,
                color: color,
              ),
              const SizedBox(width: 9),
              Text(
                independent ? '獨立答對' : '需要再複習',
                style: TextStyle(
                  color: color,
                  fontSize: 19,
                  fontWeight: FontWeight.w900,
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          if (state.feedbackText != null) Text(state.feedbackText!),
          const SizedBox(height: 16),
          const Text('正確答案', style: TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          Text(
            switch (state.exerciseType) {
              ExerciseType.ordering || ExerciseType.listening => example.text,
              ExerciseType.spelling => item.term,
              ExerciseType.fill => item.acceptableAnswers.first,
            },
            style: const TextStyle(
              color: AppTheme.ink,
              fontSize: 24,
              fontWeight: FontWeight.w900,
            ),
          ),
          if (state.exerciseType == ExerciseType.listening) ...[
            const SizedBox(height: 6),
            Text(
              example.translation,
              style: Theme.of(context).textTheme.bodyMedium,
            ),
          ],
          const SizedBox(height: 10),
          TappableSentenceText(text: example.text, onWordTap: onWordInfo),
          const SizedBox(height: 14),
          Wrap(
            spacing: 8,
            children: [
              OutlinedButton.icon(
                onPressed: () => onSpeak(item.term, wordSpeed),
                icon: const Icon(Icons.volume_up_rounded),
                label: const Text('聽字詞'),
              ),
              OutlinedButton.icon(
                onPressed: () => onSpeak(example.text, exampleSpeed),
                icon: const Icon(Icons.replay_rounded),
                label: const Text('重聽例句'),
              ),
            ],
          ),
          const Divider(height: 28),
          Row(
            children: [
              const Icon(
                Icons.event_repeat_rounded,
                size: 20,
                color: AppTheme.forest,
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  '下次複習：${_formatDue(state.nextDue)}',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
              ),
            ],
          ),
          const SizedBox(height: 5),
          Text(
            state.reviewState?.reason ?? '',
            style: Theme.of(context).textTheme.bodySmall,
          ),
          const Divider(height: 28),
          Text(
            '來源：${item.source}｜${item.license}',
            style: Theme.of(context).textTheme.bodySmall,
          ),
        ],
      ),
    );
  }

  static String _formatDue(DateTime? due) {
    if (due == null) return '計算中';
    final difference = due.difference(DateTime.now());
    final relative = difference.inHours < 1
        ? '約 ${difference.inMinutes.clamp(1, 59)} 分鐘後'
        : difference.inHours < 24
        ? '約 ${difference.inHours} 小時後'
        : '約 ${difference.inDays} 天後';
    return '$relative（${DateFormat('M/d HH:mm').format(due)}）';
  }
}

class _StudyActions extends StatelessWidget {
  const _StudyActions({
    required this.state,
    required this.settings,
    required this.onHint,
    required this.onShowAnswer,
    required this.onCheck,
    required this.onNext,
  });

  final StudyState state;
  final AppSettings settings;
  final VoidCallback onHint;
  final VoidCallback onShowAnswer;
  final VoidCallback onCheck;
  final VoidCallback onNext;

  @override
  Widget build(BuildContext context) {
    final feedback = state.phase == StudyPhase.feedback;
    return SafeArea(
      top: false,
      child: Material(
        color: AppTheme.surface,
        elevation: 16,
        shadowColor: Colors.black,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(14, 10, 14, 12),
          child: feedback
              ? SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: state.isLoading ? null : onNext,
                    icon: state.isLoading
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Icon(Icons.arrow_forward_rounded),
                    label: Text(
                      (state.session?.currentIndex ?? 0) + 1 >=
                              (state.session?.itemIds.length ?? 0)
                          ? '查看本次結果'
                          : '下一題',
                    ),
                  ),
                )
              : Column(
                  children: [
                    Row(
                      children: [
                        if (settings.hintsEnabled)
                          Expanded(
                            child: _FooterTool(
                              icon: Icons.lightbulb_outline_rounded,
                              label: '提示',
                              onPressed: state.isLoading ? null : onHint,
                            ),
                          ),
                        Expanded(
                          child: _FooterTool(
                            icon: Icons.visibility_outlined,
                            label: '查看答案',
                            onPressed: state.isLoading ? null : onShowAnswer,
                          ),
                        ),
                        Expanded(
                          child: _FooterTool(
                            icon: Icons.keyboard_hide_rounded,
                            label: '收起鍵盤',
                            onPressed: state.isLoading
                                ? null
                                : () => FocusManager.instance.primaryFocus
                                      ?.unfocus(),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 7),
                    SizedBox(
                      width: double.infinity,
                      child: FilledButton.icon(
                        onPressed: state.isLoading ? null : onCheck,
                        icon: const Icon(Icons.check_rounded),
                        label: Text(
                          state.phase == StudyPhase.retry ? '再次確認' : '確認答案',
                        ),
                      ),
                    ),
                  ],
                ),
        ),
      ),
    );
  }
}

class _FooterTool extends StatelessWidget {
  const _FooterTool({
    required this.icon,
    required this.label,
    required this.onPressed,
  });

  final IconData icon;
  final String label;
  final VoidCallback? onPressed;

  @override
  Widget build(BuildContext context) {
    return TextButton(
      onPressed: onPressed,
      style: TextButton.styleFrom(
        foregroundColor: AppTheme.muted,
        padding: const EdgeInsets.symmetric(vertical: 3),
        minimumSize: const Size(44, 42),
      ),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 20),
          const SizedBox(height: 3),
          Text(label, style: const TextStyle(fontSize: 11)),
        ],
      ),
    );
  }
}

class _SessionComplete extends StatelessWidget {
  const _SessionComplete({
    required this.total,
    required this.correct,
    required this.needsReview,
    required this.onDone,
  });

  final int total;
  final int correct;
  final int needsReview;
  final VoidCallback onDone;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Column(
          children: [
            const SizedBox(height: 34),
            Container(
              width: 126,
              height: 126,
              decoration: const BoxDecoration(
                color: AppTheme.mint,
                shape: BoxShape.circle,
              ),
              child: const Icon(
                Icons.celebration_rounded,
                color: AppTheme.forest,
                size: 62,
              ),
            ),
            const SizedBox(height: 24),
            Text('完成這次練習！', style: Theme.of(context).textTheme.headlineLarge),
            const SizedBox(height: 8),
            const Text('每一次主動回想，都在讓記憶更穩固。'),
            const SizedBox(height: 28),
            Row(
              children: [
                Expanded(
                  child: MetricCard(
                    icon: Icons.check_circle_rounded,
                    value: '$correct',
                    label: '獨立答對',
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: MetricCard(
                    icon: Icons.refresh_rounded,
                    value: '$needsReview',
                    label: '安排重學',
                    color: AppTheme.coral,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 18),
            Card(
              child: ListTile(
                leading: const Icon(
                  Icons.fact_check_rounded,
                  color: AppTheme.forest,
                ),
                title: Text('共完成 $total 題'),
                subtitle: const Text('下次到期時間已依這次表現自動更新'),
              ),
            ),
            const SizedBox(height: 26),
            FilledButton.icon(
              onPressed: onDone,
              icon: const Icon(Icons.home_rounded),
              label: const Text('回到首頁'),
            ),
          ],
        ),
      ),
    );
  }
}
