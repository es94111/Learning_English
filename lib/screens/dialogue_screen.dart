import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../core/answer_utils.dart';
import '../core/app_theme.dart';
import '../data/dialogue_content.dart';
import '../data/models.dart';
import '../providers/app_providers.dart';
import '../services/speech_service.dart';
import '../widgets/common_widgets.dart';

enum _DialogueStage { catalog, lesson, completed }

class DialogueScreen extends ConsumerStatefulWidget {
  const DialogueScreen({super.key});

  @override
  ConsumerState<DialogueScreen> createState() => _DialogueScreenState();
}

class _DialogueScreenState extends ConsumerState<DialogueScreen> {
  final _answerController = TextEditingController();
  final _focusNode = FocusNode();
  final _scrollController = ScrollController();
  final _lesson = primaryDialogueLesson;

  DialogueProgress? _progress;
  StreamSubscription<SpeechEvent>? _speechSubscription;
  _DialogueStage _stage = _DialogueStage.catalog;
  int _turnIndex = 0;
  bool _keyboardMode = true;
  bool _isListening = false;
  bool _isLoading = true;
  bool _isChecking = false;
  bool _showHint = false;
  bool _showAnswer = false;
  bool _isCorrect = false;
  String? _feedback;

  DialogueTurn get _turn => _lesson.turns[_turnIndex];

  @override
  void initState() {
    super.initState();
    _loadProgress();
  }

  @override
  void dispose() {
    _speechSubscription?.cancel();
    unawaited(ref.read(speechServiceProvider).stopListening());
    _answerController.dispose();
    _focusNode.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  Future<void> _loadProgress() async {
    final progress = await ref
        .read(repositoryProvider)
        .loadDialogueProgress(_lesson.id);
    if (!mounted) return;
    setState(() {
      _progress = progress;
      _turnIndex = progress.currentTurn
          .clamp(0, _lesson.turns.length - 1)
          .toInt();
      _isLoading = false;
    });
  }

  Future<void> _saveProgress({
    required int currentTurn,
    required int completedTurns,
    String lastAnswer = '',
  }) async {
    final progress = DialogueProgress(
      lessonId: _lesson.id,
      currentTurn: currentTurn.clamp(0, _lesson.turns.length).toInt(),
      completedTurns: completedTurns.clamp(0, _lesson.turns.length).toInt(),
      lastAnswer: lastAnswer,
      updatedAt: DateTime.now(),
    );
    await ref.read(repositoryProvider).saveDialogueProgress(progress);
    if (mounted) setState(() => _progress = progress);
  }

  void _startLesson() {
    final progress = _progress ?? DialogueProgress(lessonId: _lesson.id);
    if (progress.completedTurns >= _lesson.turns.length) {
      setState(() => _stage = _DialogueStage.completed);
      return;
    }
    setState(() {
      _stage = _DialogueStage.lesson;
      _turnIndex = progress.currentTurn
          .clamp(0, _lesson.turns.length - 1)
          .toInt();
      _clearTurnState();
    });
    _resetScroll();
  }

  Future<void> _restartLesson() async {
    await _saveProgress(currentTurn: 0, completedTurns: 0);
    if (!mounted) return;
    setState(() {
      _stage = _DialogueStage.lesson;
      _turnIndex = 0;
      _clearTurnState();
    });
    _resetScroll();
  }

  void _clearTurnState() {
    _answerController.clear();
    _showHint = false;
    _showAnswer = false;
    _isCorrect = false;
    _feedback = null;
    _isChecking = false;
    _isListening = false;
  }

  void _resetScroll() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && _scrollController.hasClients) {
        _scrollController.jumpTo(0);
      }
    });
  }

  Future<void> _speak(String text, {double speed = 1.0}) async {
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
      ).showSnackBar(const SnackBar(content: Text('目前無法播放，請確認裝置已安裝英文語音。')));
    }
  }

  Future<void> _showWordInfo(String word) async {
    final match = await ref.read(repositoryProvider).findItemByTerm(word);
    if (!mounted) return;
    await showWordLookupSheet(
      context,
      word: word,
      match: match,
      onSpeak: (speed) => _speak(word, speed: speed),
    );
  }

  void _updateAnswer(String value) {
    _answerController.value = TextEditingValue(
      text: value,
      selection: TextSelection.collapsed(offset: value.length),
    );
    if (_feedback != null || _showAnswer) {
      setState(() {
        _feedback = null;
        _showAnswer = false;
      });
    } else {
      setState(() {});
    }
  }

  void _ensureSpeechSubscription() {
    if (_speechSubscription != null) return;
    _speechSubscription = ref
        .read(speechServiceProvider)
        .events
        .listen(
          _handleSpeechEvent,
          onError: (Object error) {
            if (mounted) _showSpeechError('語音辨識服務暫時無法使用');
          },
        );
  }

  void _handleSpeechEvent(SpeechEvent event) {
    if (!mounted) return;
    switch (event.type) {
      case 'started':
      case 'ready':
      case 'speaking':
        setState(() => _isListening = true);
        break;
      case 'partial':
        if (event.text != null && event.text!.isNotEmpty) {
          _updateAnswer(event.text!);
        }
        break;
      case 'result':
        _isListening = false;
        if (event.text != null && event.text!.isNotEmpty) {
          _updateAnswer(event.text!);
        }
        setState(() {});
        break;
      case 'ended':
        setState(() => _isListening = false);
        break;
      case 'error':
        _isListening = false;
        _showSpeechError(event.message ?? '語音辨識沒有聽清楚，請再試一次。');
        break;
      default:
        break;
    }
  }

  void _showSpeechError(String message) {
    if (!mounted) return;
    setState(() => _isListening = false);
    ScaffoldMessenger.of(
      context,
    ).showSnackBar(SnackBar(content: Text(message)));
  }

  Future<void> _toggleListening() async {
    if (_isListening) {
      await ref.read(speechServiceProvider).stopListening();
      if (mounted) setState(() => _isListening = false);
      return;
    }
    _ensureSpeechSubscription();
    try {
      await ref.read(speechServiceProvider).startListening();
      if (mounted) setState(() => _isListening = true);
    } on PlatformException catch (error) {
      if (!mounted) return;
      if (error.code == 'permission') {
        _showSpeechError('請允許麥克風權限；允許後再按一次即可開始口說練習。');
      } else {
        _showSpeechError(error.message ?? '語音辨識目前無法使用，請改用鍵盤模式。');
      }
    }
  }

  Future<void> _submitAnswer() async {
    if (_isChecking || _isCorrect) return;
    final answer = _answerController.text.trim();
    if (answer.isEmpty) {
      setState(() => _feedback = '請先用英文回答，或切換到口說模式。');
      return;
    }
    setState(() => _isChecking = true);
    final correct = AnswerUtils.matches(answer, _turn.acceptableAnswers);
    if (correct) {
      HapticFeedback.lightImpact();
      final previousCompletedTurns = _progress?.completedTurns ?? 0;
      final completedTurns = previousCompletedTurns > _turnIndex + 1
          ? previousCompletedTurns
          : _turnIndex + 1;
      await _saveProgress(
        currentTurn: _turnIndex + 1,
        completedTurns: completedTurns,
        lastAnswer: answer,
      );
      if (!mounted) return;
      setState(() {
        _isChecking = false;
        _isCorrect = true;
        _showAnswer = true;
        _feedback = '答對了！把這句再說一遍，會更容易在真實情境中用出來。';
      });
    } else {
      HapticFeedback.heavyImpact();
      if (!mounted) return;
      setState(() {
        _isChecking = false;
        _feedback = '還差一點，先檢查句型與每個單字，再試一次。';
      });
    }
  }

  void _nextTurn() {
    if (!_isCorrect) return;
    if (_turnIndex + 1 >= _lesson.turns.length) {
      setState(() => _stage = _DialogueStage.completed);
      return;
    }
    setState(() {
      _turnIndex++;
      _clearTurnState();
    });
    _resetScroll();
  }

  Future<void> _leave() async {
    if (_isListening) await ref.read(speechServiceProvider).stopListening();
    if (mounted) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final body = _isLoading
        ? const LoadingPane()
        : switch (_stage) {
            _DialogueStage.catalog => _buildCatalog(),
            _DialogueStage.lesson => _buildLesson(),
            _DialogueStage.completed => _buildCompleted(),
          };
    return Scaffold(
      appBar: AppBar(
        leading: IconButton(
          tooltip: '離開對話',
          onPressed: _leave,
          icon: const Icon(Icons.arrow_back_rounded),
        ),
        title: Row(
          children: [
            const Flexible(child: Text('實戰對話學習')),
            const SizedBox(width: 8),
            Chip(
              label: Text(
                _stage == _DialogueStage.lesson ? _lesson.level : '學習',
              ),
              visualDensity: VisualDensity.compact,
              padding: EdgeInsets.zero,
            ),
          ],
        ),
        actions: [
          if (_stage == _DialogueStage.lesson)
            Padding(
              padding: const EdgeInsets.only(right: 16),
              child: Center(
                child: Text(
                  '${_turnIndex + 1}/${_lesson.turns.length}',
                  style: const TextStyle(
                    color: AppTheme.muted,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ),
            ),
        ],
      ),
      body: SafeArea(child: body),
    );
  }

  Widget _buildCatalog() {
    final progress = _progress ?? DialogueProgress(lessonId: _lesson.id);
    final total = _lesson.turns.length;
    final completed = progress.completedTurns.clamp(0, total).toInt();
    final ratio = total == 0 ? 0.0 : (completed / total).toDouble();
    final actionLabel = completed == 0
        ? '開始學習'
        : completed >= total
        ? '查看完成結果'
        : '繼續學習';
    return ListView(
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
      children: [
        Container(
          padding: const EdgeInsets.fromLTRB(20, 22, 20, 20),
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              colors: [Color(0xFF34235E), Color(0xFF17382C)],
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
            ),
            borderRadius: BorderRadius.circular(26),
            border: Border.all(color: AppTheme.purple.withValues(alpha: 0.42)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.all(13),
                    decoration: BoxDecoration(
                      color: AppTheme.purple.withValues(alpha: 0.32),
                      shape: BoxShape.circle,
                    ),
                    child: const Icon(
                      Icons.forum_rounded,
                      color: AppTheme.ink,
                      size: 26,
                    ),
                  ),
                  const SizedBox(width: 12),
                  const Text(
                    '情境學習',
                    style: TextStyle(
                      color: AppTheme.ink,
                      fontSize: 13,
                      fontWeight: FontWeight.w900,
                      letterSpacing: 1.2,
                    ),
                  ),
                  const Spacer(),
                  Chip(label: Text(_lesson.level)),
                ],
              ),
              const SizedBox(height: 18),
              Text(
                _lesson.title,
                style: const TextStyle(
                  color: AppTheme.ink,
                  fontSize: 28,
                  fontWeight: FontWeight.w900,
                  letterSpacing: -0.5,
                ),
              ),
              const SizedBox(height: 8),
              Text(
                _lesson.subtitle,
                style: const TextStyle(
                  color: AppTheme.muted,
                  fontSize: 15,
                  height: 1.45,
                ),
              ),
              const SizedBox(height: 20),
              ClipRRect(
                borderRadius: BorderRadius.circular(5),
                child: LinearProgressIndicator(
                  value: ratio,
                  minHeight: 7,
                  backgroundColor: AppTheme.surfaceSoft,
                  color: AppTheme.cyan,
                ),
              ),
              const SizedBox(height: 9),
              Text(
                '$completed / $total 回合完成',
                style: const TextStyle(
                  color: AppTheme.cyan,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 18),
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  onPressed: _startLesson,
                  icon: Icon(
                    completed >= total
                        ? Icons.emoji_events_rounded
                        : Icons.play_arrow_rounded,
                  ),
                  label: Text(actionLabel),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 24),
        const SectionHeader(title: '這一課會練習', subtitle: '把單字放進可以直接說出口的句子'),
        const SizedBox(height: 12),
        Card(
          child: Padding(
            padding: const EdgeInsets.all(17),
            child: Column(
              children: [
                _LearningPoint(
                  icon: Icons.restaurant_rounded,
                  title: '外出用餐',
                  message: _lesson.description,
                ),
                const Divider(height: 26),
                _LearningPoint(
                  icon: Icons.record_voice_over_rounded,
                  title: '${_lesson.turns.length} 個對話回合',
                  message: '可用鍵盤輸入，也可以開啟口說模式練習發音。',
                ),
                const Divider(height: 26),
                const _LearningPoint(
                  icon: Icons.touch_app_rounded,
                  title: '點字查詢',
                  message: '完成後點擊英文單字，可查看題庫中的中文意思並播放發音。',
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildLesson() {
    final progress = ((_turnIndex) / _lesson.turns.length)
        .clamp(0.0, 1.0)
        .toDouble();
    return ListView(
      controller: _scrollController,
      padding: const EdgeInsets.fromLTRB(16, 8, 16, 30),
      children: [
        Row(
          children: [
            Expanded(
              child: ClipRRect(
                borderRadius: BorderRadius.circular(5),
                child: LinearProgressIndicator(
                  value: progress,
                  minHeight: 8,
                  backgroundColor: AppTheme.surfaceSoft,
                  color: AppTheme.cyan,
                ),
              ),
            ),
            const SizedBox(width: 12),
            Text(
              '第 ${_turnIndex + 1} 回合',
              style: const TextStyle(
                color: AppTheme.muted,
                fontWeight: FontWeight.w800,
              ),
            ),
          ],
        ),
        const SizedBox(height: 18),
        Card(
          color: const Color(0xFF1A2421),
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 20, 20, 22),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    const Text(
                      '情境提示',
                      style: TextStyle(
                        color: AppTheme.cyan,
                        fontWeight: FontWeight.w900,
                        letterSpacing: 0.5,
                      ),
                    ),
                    const Spacer(),
                    Chip(
                      avatar: const Icon(Icons.school_rounded, size: 16),
                      label: Text(_turn.focus),
                    ),
                  ],
                ),
                const SizedBox(height: 20),
                Text(
                  _turn.prompt,
                  style: const TextStyle(
                    color: AppTheme.ink,
                    fontSize: 29,
                    height: 1.25,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                const SizedBox(height: 10),
                const Text(
                  '請用英文回答這句話',
                  style: TextStyle(color: AppTheme.muted, fontSize: 14),
                ),
                if (_showAnswer) ...[
                  const Divider(height: 30),
                  const Text(
                    '英文表達',
                    style: TextStyle(
                      color: AppTheme.forest,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                  const SizedBox(height: 8),
                  TappableSentenceText(
                    text: _turn.answer,
                    onWordTap: _showWordInfo,
                    style: const TextStyle(
                      color: AppTheme.ink,
                      fontSize: 20,
                      height: 1.45,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: 12),
                  OutlinedButton.icon(
                    onPressed: () => _speak(_turn.answer),
                    icon: const Icon(Icons.volume_up_rounded),
                    label: const Text('播放示範'),
                  ),
                ],
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),
        if (_keyboardMode)
          TextField(
            controller: _answerController,
            focusNode: _focusNode,
            textInputAction: TextInputAction.done,
            onChanged: (value) {
              if (_feedback != null || _showAnswer) {
                setState(() {
                  _feedback = null;
                  _showAnswer = false;
                });
              }
            },
            onSubmitted: (_) => _submitAnswer(),
            minLines: 1,
            maxLines: 3,
            decoration: const InputDecoration(
              prefixIcon: Icon(Icons.keyboard_rounded),
              hintText: '輸入英文回答',
              suffixIcon: Icon(Icons.edit_rounded),
            ),
          )
        else
          _SpeechInputCard(
            answer: _answerController.text,
            isListening: _isListening,
            onTap: _toggleListening,
          ),
        const SizedBox(height: 12),
        Row(
          children: [
            Expanded(
              child: OutlinedButton.icon(
                onPressed: () => setState(() => _showHint = !_showHint),
                icon: Icon(
                  _showHint
                      ? Icons.lightbulb_rounded
                      : Icons.lightbulb_outline_rounded,
                ),
                label: Text(_showHint ? '收起提示' : '查看提示'),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: OutlinedButton.icon(
                onPressed: () => setState(() => _showAnswer = !_showAnswer),
                icon: Icon(
                  _showAnswer
                      ? Icons.visibility_off_rounded
                      : Icons.visibility_rounded,
                ),
                label: Text(_showAnswer ? '隱藏答案' : '查看答案'),
              ),
            ),
          ],
        ),
        if (_showHint) ...[
          const SizedBox(height: 10),
          _InfoBanner(
            icon: Icons.lightbulb_rounded,
            color: AppTheme.gold,
            message: _turn.hint,
          ),
        ],
        if (_feedback != null) ...[
          const SizedBox(height: 10),
          _InfoBanner(
            icon: _isCorrect
                ? Icons.check_circle_rounded
                : Icons.refresh_rounded,
            color: _isCorrect ? AppTheme.forest : AppTheme.coral,
            message: _feedback!,
          ),
        ],
        const SizedBox(height: 16),
        OutlinedButton.icon(
          onPressed: () {
            setState(() => _keyboardMode = !_keyboardMode);
            if (_keyboardMode) _focusNode.requestFocus();
          },
          icon: Icon(
            _keyboardMode ? Icons.mic_rounded : Icons.keyboard_rounded,
          ),
          label: Text(_keyboardMode ? '切換口說模式' : '切換鍵盤模式'),
        ),
        const SizedBox(height: 12),
        SizedBox(
          width: double.infinity,
          child: FilledButton.icon(
            onPressed: _isChecking
                ? null
                : (_isCorrect ? _nextTurn : _submitAnswer),
            icon: Icon(
              _isCorrect
                  ? (_turnIndex + 1 >= _lesson.turns.length
                        ? Icons.emoji_events_rounded
                        : Icons.arrow_forward_rounded)
                  : Icons.check_rounded,
            ),
            label: Text(
              _isCorrect
                  ? (_turnIndex + 1 >= _lesson.turns.length ? '完成對話' : '下一回合')
                  : '確認回答',
            ),
          ),
        ),
      ],
    );
  }

  Widget _buildCompleted() {
    return Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: Card(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(24, 30, 24, 26),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const DecoratedBox(
                  decoration: BoxDecoration(
                    color: AppTheme.purpleDeep,
                    shape: BoxShape.circle,
                  ),
                  child: Padding(
                    padding: EdgeInsets.all(20),
                    child: Icon(
                      Icons.emoji_events_rounded,
                      color: AppTheme.gold,
                      size: 48,
                    ),
                  ),
                ),
                const SizedBox(height: 20),
                const Text(
                  '情境課程完成！',
                  style: TextStyle(
                    color: AppTheme.ink,
                    fontSize: 27,
                    fontWeight: FontWeight.w900,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  '${_lesson.title}\n已完成 ${_lesson.turns.length} 個對話回合',
                  textAlign: TextAlign.center,
                  style: const TextStyle(
                    color: AppTheme.muted,
                    fontSize: 15,
                    height: 1.5,
                  ),
                ),
                const SizedBox(height: 24),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton.icon(
                    onPressed: _restartLesson,
                    icon: const Icon(Icons.refresh_rounded),
                    label: const Text('重新練習'),
                  ),
                ),
                const SizedBox(height: 10),
                SizedBox(
                  width: double.infinity,
                  child: OutlinedButton(
                    onPressed: _leave,
                    child: const Text('回到首頁'),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _LearningPoint extends StatelessWidget {
  const _LearningPoint({
    required this.icon,
    required this.title,
    required this.message,
  });

  final IconData icon;
  final String title;
  final String message;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Icon(icon, color: AppTheme.cyan),
        const SizedBox(width: 13),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                title,
                style: const TextStyle(
                  color: AppTheme.ink,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                message,
                style: const TextStyle(color: AppTheme.muted, height: 1.4),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _InfoBanner extends StatelessWidget {
  const _InfoBanner({
    required this.icon,
    required this.color,
    required this.message,
  });

  final IconData icon;
  final Color color;
  final String message;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.11),
        borderRadius: BorderRadius.circular(15),
        border: Border.all(color: color.withValues(alpha: 0.28)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: color, size: 21),
          const SizedBox(width: 10),
          Expanded(
            child: Text(
              message,
              style: const TextStyle(color: AppTheme.ink, height: 1.45),
            ),
          ),
        ],
      ),
    );
  }
}

class _SpeechInputCard extends StatelessWidget {
  const _SpeechInputCard({
    required this.answer,
    required this.isListening,
    required this.onTap,
  });

  final String answer;
  final bool isListening;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Card(
      color: isListening ? AppTheme.purpleDeep : AppTheme.surfaceRaised,
      child: Padding(
        padding: const EdgeInsets.fromLTRB(16, 18, 16, 16),
        child: Column(
          children: [
            Text(
              answer.isEmpty
                  ? (isListening ? '正在聆聽，請說出英文句子…' : '按下麥克風開始口說練習')
                  : answer,
              textAlign: TextAlign.center,
              style: TextStyle(
                color: answer.isEmpty ? AppTheme.muted : AppTheme.ink,
                fontSize: 17,
                height: 1.4,
                fontWeight: FontWeight.w700,
              ),
            ),
            const SizedBox(height: 14),
            IconButton.filled(
              onPressed: onTap,
              iconSize: 34,
              style: IconButton.styleFrom(
                backgroundColor: isListening ? AppTheme.coral : AppTheme.purple,
                foregroundColor: AppTheme.ink,
                padding: const EdgeInsets.all(16),
              ),
              icon: Icon(isListening ? Icons.stop_rounded : Icons.mic_rounded),
            ),
          ],
        ),
      ),
    );
  }
}
