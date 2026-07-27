import 'package:flutter_test/flutter_test.dart';
import 'package:learning_english/data/seed_data.dart';

void main() {
  test('seed content has unique ids and complete source metadata', () {
    expect(seedItems.length, greaterThanOrEqualTo(20));
    expect(seedItems.map((item) => item.id).toSet().length, seedItems.length);
    for (final item in seedItems) {
      expect(item.term, isNotEmpty);
      expect(item.acceptableAnswers, isNotEmpty);
      expect(item.chunks, isNotEmpty);
      expect(item.source, isNotEmpty);
      expect(item.license, isNotEmpty);
    }
  });

  test('phrases stay intact in at least one ordering chunk', () {
    final phrases = seedItems.where((item) => item.itemType == 'phrase');
    for (final item in phrases) {
      expect(
        item.chunks.any(
          (chunk) =>
              chunk.toLowerCase().contains(item.term.toLowerCase()) ||
              item.acceptableAnswers.any(
                (answer) => chunk.toLowerCase().contains(answer.toLowerCase()),
              ),
        ),
        isTrue,
        reason: '${item.term} should remain an intact chunk',
      );
    }
  });
}
