import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/gestures.dart';
import 'package:material_ui/material_ui.dart';

import '../core/app_theme.dart';
import '../data/models.dart';

class SectionHeader extends StatelessWidget {
  const SectionHeader({
    super.key,
    required this.title,
    this.subtitle,
    this.trailing,
  });

  final String title;
  final String? subtitle;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(title, style: Theme.of(context).textTheme.titleLarge),
              if (subtitle != null) ...[
                const SizedBox(height: 3),
                Text(subtitle!, style: Theme.of(context).textTheme.bodySmall),
              ],
            ],
          ),
        ),
        ?trailing,
      ],
    );
  }
}

class MetricCard extends StatelessWidget {
  const MetricCard({
    super.key,
    required this.icon,
    required this.value,
    required this.label,
    this.color = AppTheme.forest,
  });

  final IconData icon;
  final String value;
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            DecoratedBox(
              decoration: BoxDecoration(
                color: color.withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(12),
              ),
              child: Padding(
                padding: const EdgeInsets.all(9),
                child: Icon(icon, color: color, size: 22),
              ),
            ),
            const Spacer(),
            Text(
              value,
              style: const TextStyle(
                color: AppTheme.ink,
                fontSize: 24,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: 2),
            Text(label, style: Theme.of(context).textTheme.bodySmall),
          ],
        ),
      ),
    );
  }
}

class WeeklyBars extends StatelessWidget {
  const WeeklyBars({
    super.key,
    required this.values,
    this.goal,
    this.height = 120,
  });

  final List<int> values;
  final int? goal;
  final double height;

  static const labels = ['一', '二', '三', '四', '五', '六', '日'];

  @override
  Widget build(BuildContext context) {
    final safeValues = values.length == 7 ? values : List<int>.filled(7, 0);
    final maxValue = math.max(
      1,
      math.max(goal ?? 1, safeValues.reduce(math.max)),
    );
    final weekday = DateTime.now().weekday;
    final orderedLabels = List.generate(
      7,
      (index) => labels[(weekday - 1 - (6 - index)) % 7],
    );
    return Semantics(
      label: '近七日完成量：${safeValues.join('、')}',
      child: SizedBox(
        height: height,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.end,
          children: List.generate(7, (index) {
            final value = safeValues[index];
            final isToday = index == 6;
            return Expanded(
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 4),
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.end,
                  children: [
                    Text(
                      value == 0 ? '' : '$value',
                      style: const TextStyle(
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                    const SizedBox(height: 4),
                    AnimatedContainer(
                      duration: const Duration(milliseconds: 350),
                      height: math.max(5, (height - 42) * value / maxValue),
                      decoration: BoxDecoration(
                        color: isToday ? AppTheme.forest : AppTheme.mint,
                        borderRadius: BorderRadius.circular(8),
                        border: Border.all(
                          color: isToday
                              ? AppTheme.forest
                              : AppTheme.forest.withValues(alpha: 0.16),
                        ),
                      ),
                    ),
                    const SizedBox(height: 5),
                    Text(
                      orderedLabels[index],
                      style: TextStyle(
                        fontSize: 11,
                        fontWeight: isToday ? FontWeight.w800 : FontWeight.w500,
                        color: isToday ? AppTheme.forest : null,
                      ),
                    ),
                  ],
                ),
              ),
            );
          }),
        ),
      ),
    );
  }
}

class EmptyState extends StatelessWidget {
  const EmptyState({
    super.key,
    required this.icon,
    required this.title,
    required this.message,
    this.action,
  });

  final IconData icon;
  final String title;
  final String message;
  final Widget? action;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 32, vertical: 56),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            DecoratedBox(
              decoration: const BoxDecoration(
                color: AppTheme.mint,
                shape: BoxShape.circle,
              ),
              child: Padding(
                padding: const EdgeInsets.all(18),
                child: Icon(icon, size: 36, color: AppTheme.forest),
              ),
            ),
            const SizedBox(height: 18),
            Text(
              title,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.titleLarge,
            ),
            const SizedBox(height: 8),
            Text(
              message,
              textAlign: TextAlign.center,
              style: Theme.of(context).textTheme.bodyMedium,
            ),
            if (action != null) ...[const SizedBox(height: 22), action!],
          ],
        ),
      ),
    );
  }
}

/// 例句文字，每個英文單字皆可點擊並單獨發音。
///
/// 標點與空白維持原樣顯示、不可點擊；只有 [_wordPattern] 判定的英文單字部分
/// 才附上 [TapGestureRecognizer]，點擊時把「乾淨」的單字（不含標點）交給
/// [onWordTap] 去發音。
class TappableSentenceText extends StatefulWidget {
  const TappableSentenceText({
    super.key,
    required this.text,
    required this.onWordTap,
    this.style,
  });

  final String text;
  final Future<void> Function(String word) onWordTap;
  final TextStyle? style;

  @override
  State<TappableSentenceText> createState() => _TappableSentenceTextState();
}

class _TappableSentenceTextState extends State<TappableSentenceText> {
  static final _wordPattern = RegExp(r"[A-Za-z]+(?:['’][A-Za-z]+)*");

  final List<TapGestureRecognizer> _recognizers = [];
  int? _activeStart;
  Timer? _highlightTimer;

  @override
  void dispose() {
    _highlightTimer?.cancel();
    for (final recognizer in _recognizers) {
      recognizer.dispose();
    }
    super.dispose();
  }

  void _handleTap(int start, String word) {
    _highlightTimer?.cancel();
    setState(() => _activeStart = start);
    widget.onWordTap(word);
    _highlightTimer = Timer(const Duration(milliseconds: 500), () {
      if (mounted) setState(() => _activeStart = null);
    });
  }

  @override
  Widget build(BuildContext context) {
    for (final recognizer in _recognizers) {
      recognizer.dispose();
    }
    _recognizers.clear();

    final baseStyle = widget.style ?? DefaultTextStyle.of(context).style;
    final spans = <InlineSpan>[];
    var cursor = 0;
    for (final match in _wordPattern.allMatches(widget.text)) {
      if (match.start > cursor) {
        spans.add(TextSpan(text: widget.text.substring(cursor, match.start)));
      }
      final word = match.group(0)!;
      final start = match.start;
      final recognizer = TapGestureRecognizer()
        ..onTap = () => _handleTap(start, word);
      _recognizers.add(recognizer);
      final active = _activeStart == start;
      spans.add(
        TextSpan(
          text: word,
          recognizer: recognizer,
          style: TextStyle(
            color: active ? AppTheme.gold : AppTheme.forest,
            fontWeight: active ? FontWeight.w900 : baseStyle.fontWeight,
            decoration: TextDecoration.underline,
            decorationStyle: TextDecorationStyle.dotted,
            decorationColor: AppTheme.forest.withValues(alpha: 0.5),
          ),
        ),
      );
      cursor = match.end;
    }
    if (cursor < widget.text.length) {
      spans.add(TextSpan(text: widget.text.substring(cursor)));
    }

    return Text.rich(TextSpan(style: baseStyle, children: spans));
  }
}

class LoadingPane extends StatelessWidget {
  const LoadingPane({super.key});

  @override
  Widget build(BuildContext context) {
    return const Center(child: CircularProgressIndicator());
  }
}

class ErrorPane extends StatelessWidget {
  const ErrorPane({super.key, required this.error, this.onRetry});

  final Object error;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context) {
    return EmptyState(
      icon: Icons.error_outline_rounded,
      title: '暫時無法載入',
      message: '$error',
      action: onRetry == null
          ? null
          : OutlinedButton.icon(
              onPressed: onRetry,
              icon: const Icon(Icons.refresh_rounded),
              label: const Text('再試一次'),
            ),
    );
  }
}

IconData practiceCategoryIcon(PracticeCategory category) => switch (category) {
  PracticeCategory.vocabulary => Icons.spellcheck_rounded,
  PracticeCategory.grammar => Icons.rule_rounded,
  PracticeCategory.listening => Icons.headphones_rounded,
};

/// 顯示「選擇練習模式」彈窗；使用者選擇後回傳該 [PracticeCategory]，取消則回傳 null。
/// 給沒有三張獨立入口卡片、只有單一「開始練習」按鈕的畫面（例如錯題本）使用。
Future<PracticeCategory?> showPracticeCategoryPicker(BuildContext context) {
  return showModalBottomSheet<PracticeCategory>(
    context: context,
    useSafeArea: true,
    builder: (context) => SafeArea(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          const Padding(
            padding: EdgeInsets.fromLTRB(20, 20, 20, 4),
            child: Text(
              '選擇練習模式',
              style: TextStyle(
                color: AppTheme.ink,
                fontSize: 19,
                fontWeight: FontWeight.w900,
              ),
            ),
          ),
          for (final category in PracticeCategory.values)
            ListTile(
              leading: Icon(
                practiceCategoryIcon(category),
                color: AppTheme.forest,
              ),
              title: Text(category.label),
              subtitle: Text(category.description),
              onTap: () => Navigator.pop(context, category),
            ),
          const SizedBox(height: 8),
        ],
      ),
    ),
  );
}

/// 開啟點擊例句單字時的資訊卡：中文意思、詞性，以及可重播的 TTS 發音。
Future<void> showWordLookupSheet(
  BuildContext context, {
  required String word,
  required LearningItem? match,
  required Future<void> Function(double speed) onSpeak,
}) {
  return showModalBottomSheet<void>(
    context: context,
    useSafeArea: true,
    builder: (context) => WordLookupSheet(word: word, match: match, onSpeak: onSpeak),
  );
}

class WordLookupSheet extends StatelessWidget {
  const WordLookupSheet({
    super.key,
    required this.word,
    required this.match,
    required this.onSpeak,
  });

  final String word;
  final LearningItem? match;
  final Future<void> Function(double speed) onSpeak;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(22, 22, 22, 28),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Expanded(
                  child: Text(
                    word,
                    style: const TextStyle(
                      color: AppTheme.ink,
                      fontSize: 26,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                ),
                IconButton.filled(
                  tooltip: '播放發音',
                  onPressed: () => onSpeak(1.0),
                  icon: const Icon(Icons.volume_up_rounded),
                ),
                const SizedBox(width: 6),
                IconButton.filledTonal(
                  tooltip: '慢速播放',
                  onPressed: () => onSpeak(0.75),
                  icon: const Icon(Icons.slow_motion_video_rounded),
                ),
              ],
            ),
            const SizedBox(height: 14),
            if (match != null) ...[
              if (match!.partOfSpeech.isNotEmpty) ...[
                Chip(label: Text(match!.partOfSpeech)),
                const SizedBox(height: 10),
              ],
              Text(
                match!.translation,
                style: const TextStyle(
                  color: AppTheme.forest,
                  fontSize: 20,
                  fontWeight: FontWeight.w800,
                ),
              ),
              if (match!.definitionEn.isNotEmpty) ...[
                const SizedBox(height: 8),
                Text(
                  match!.definitionEn,
                  style: Theme.of(context).textTheme.bodyMedium,
                ),
              ],
            ] else
              Text(
                '字典中查無這個字的中文解釋，僅提供發音。',
                style: Theme.of(context).textTheme.bodyMedium,
              ),
          ],
        ),
      ),
    );
  }
}
