import 'dart:math' as math;

import '../data/models.dart';

class ReviewResult {
  const ReviewResult({required this.state, required this.interval});

  final ReviewState state;
  final Duration interval;
}

class ReviewScheduler {
  const ReviewScheduler._();

  static ReviewResult schedule({
    required String itemId,
    required String category,
    required ReviewState? previous,
    required bool independentCorrect,
    required int hintCount,
    required Duration elapsed,
    DateTime? now,
  }) {
    final timestamp = now ?? DateTime.now();
    final speedPenalty = elapsed.inSeconds > 45 ? 0.86 : 1.0;
    final hintPenalty = math.max(0.55, 1 - hintCount * 0.16);
    var difficulty = previous?.difficulty ?? 5.0;
    var stability = previous?.stability ?? 0.45;
    late String status;
    late String reason;
    late Duration interval;

    if (!independentCorrect) {
      difficulty = math.min(10, difficulty + 0.75);
      stability = math.max(0.12, stability * 0.34);
      status = previous == null ? '學習中' : '重學';
      final minutes = math.max(5, (stability * 55).round());
      interval = Duration(minutes: minutes);
      reason = '首次作答未獨立答對，降低穩定度並安排短間隔重學';
    } else {
      difficulty = math.max(1, difficulty - (hintCount == 0 ? 0.18 : 0.05));
      final lastReview = previous?.lastReviewedAt;
      final elapsedDays = lastReview == null
          ? 0.0
          : timestamp.difference(lastReview).inMinutes / 1440;
      final retrievability = previous == null
          ? 0.6
          : math.exp(-elapsedDays / math.max(0.1, stability));
      final growth =
          1 +
          (1.65 - difficulty * 0.07) *
              (1.1 - retrievability * 0.38) *
              speedPenalty *
              hintPenalty;
      stability = previous == null
          ? 0.85 * hintPenalty
          : math.max(0.5, stability * growth);
      final hours = math.max(8, (stability * 24).round());
      interval = Duration(hours: hours);
      status = stability >= 3.5 ? '複習' : '學習中';
      reason = hintCount == 0 ? '獨立答對，依穩定度與回想速度延長間隔' : '答對但使用提示，溫和延長複習間隔';
    }

    return ReviewResult(
      interval: interval,
      state: ReviewState(
        itemId: itemId,
        category: category,
        status: status,
        difficulty: difficulty,
        stability: stability,
        dueAt: timestamp.add(interval),
        lastReviewedAt: timestamp,
        reason: reason,
      ),
    );
  }
}
