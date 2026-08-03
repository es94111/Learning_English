import 'package:flutter_test/flutter_test.dart';
import 'package:learning_english/core/review_scheduler.dart';
import 'package:learning_english/data/models.dart';

void main() {
  final now = DateTime(2026, 7, 27, 9);

  test('wrong answer creates a short relearning interval', () {
    final result = ReviewScheduler.schedule(
      itemId: 'test',
      category: 'vocabulary',
      previous: null,
      independentCorrect: false,
      hintCount: 0,
      elapsed: const Duration(seconds: 12),
      now: now,
    );

    expect(result.state.status, '學習中');
    expect(result.interval, lessThan(const Duration(hours: 1)));
    expect(result.state.dueAt, now.add(result.interval));
  });

  test('stable correct answers extend the adaptive interval', () {
    final previous = ReviewState(
      itemId: 'test',
      category: 'vocabulary',
      status: '學習中',
      difficulty: 5,
      stability: 2,
      dueAt: now,
      lastReviewedAt: now.subtract(const Duration(days: 2)),
      reason: 'test',
    );
    final result = ReviewScheduler.schedule(
      itemId: 'test',
      category: 'vocabulary',
      previous: previous,
      independentCorrect: true,
      hintCount: 0,
      elapsed: const Duration(seconds: 8),
      now: now,
    );

    expect(result.state.stability, greaterThan(previous.stability));
    expect(result.interval, greaterThan(const Duration(days: 2)));
  });

  test('hints produce a shorter interval than independent recall', () {
    final previous = ReviewState(
      itemId: 'test',
      category: 'vocabulary',
      status: '學習中',
      difficulty: 5,
      stability: 1.5,
      dueAt: now,
      lastReviewedAt: now.subtract(const Duration(days: 1)),
      reason: 'test',
    );
    final independent = ReviewScheduler.schedule(
      itemId: 'test',
      category: 'vocabulary',
      previous: previous,
      independentCorrect: true,
      hintCount: 0,
      elapsed: const Duration(seconds: 10),
      now: now,
    );
    final hinted = ReviewScheduler.schedule(
      itemId: 'test',
      category: 'vocabulary',
      previous: previous,
      independentCorrect: true,
      hintCount: 2,
      elapsed: const Duration(seconds: 10),
      now: now,
    );

    expect(hinted.interval, lessThan(independent.interval));
  });
}
