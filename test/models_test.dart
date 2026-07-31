import 'package:flutter_test/flutter_test.dart';
import 'package:learning_english/data/models.dart';

LearningItem _legacyItem() => const LearningItem(
  id: 'give-up',
  term: 'give up',
  itemType: 'word',
  partOfSpeech: 'phr.',
  translation: '放棄',
  definitionEn: 'to stop trying',
  example: "Don't give up on your dream.",
  exampleTranslation: '不要放棄你的夢想。',
  blankedExample: "Don't ____ ____ on your dream.",
  acceptableAnswers: ['give up'],
  difficulty: 2,
  tags: ['motivation'],
  source: 'RecallLoop 原創示範題庫',
  license: '專案原創內容；可隨 App 使用與修改',
  chunks: ["Don't", 'give up', 'on your dream.'],
);

void main() {
  group('LearningItem.examples', () {
    test('falls back to a single example built from legacy fields', () {
      final item = _legacyItem();

      expect(item.examples, hasLength(1));
      expect(item.examples.single.text, item.example);
      expect(item.examples.single.translation, item.exampleTranslation);
      expect(item.examples.single.blanked, item.blankedExample);
      expect(item.examples.single.chunks, item.chunks);
    });

    test('fromExamples derives legacy fields from the first example', () {
      final item = LearningItem.fromExamples(
        id: 'give-up',
        term: 'give up',
        itemType: 'word',
        partOfSpeech: 'phr.',
        translation: '放棄',
        definitionEn: 'to stop trying',
        examples: const [
          ExampleSentence(
            text: "Don't give up on your dream.",
            translation: '不要放棄你的夢想。',
            blanked: "Don't ____ ____ on your dream.",
            chunks: ["Don't", 'give up', 'on your dream.'],
          ),
          ExampleSentence(
            text: 'She refused to give up.',
            translation: '她拒絕放棄。',
            blanked: 'She refused to ____ ____.',
            chunks: ['She refused to', 'give up.'],
          ),
        ],
        acceptableAnswers: const ['give up'],
        difficulty: 2,
        tags: const ['motivation'],
        source: 'RecallLoop editorial',
        license: 'Original',
      );

      expect(item.example, "Don't give up on your dream.");
      expect(item.exampleTranslation, '不要放棄你的夢想。');
      expect(item.blankedExample, "Don't ____ ____ on your dream.");
      expect(item.chunks, ["Don't", 'give up', 'on your dream.']);
      expect(item.examples, hasLength(2));
      expect(item.examples.last.text, 'She refused to give up.');
    });

    test('toMap/fromMap round-trips the full examples list', () {
      final original = LearningItem.fromExamples(
        id: 'give-up',
        term: 'give up',
        itemType: 'word',
        partOfSpeech: 'phr.',
        translation: '放棄',
        definitionEn: 'to stop trying',
        examples: const [
          ExampleSentence(
            text: "Don't give up on your dream.",
            translation: '不要放棄你的夢想。',
            blanked: "Don't ____ ____ on your dream.",
            chunks: ["Don't", 'give up', 'on your dream.'],
          ),
          ExampleSentence(
            text: 'She refused to give up.',
            translation: '她拒絕放棄。',
            blanked: 'She refused to ____ ____.',
            chunks: ['She refused to', 'give up.'],
          ),
        ],
        acceptableAnswers: const ['give up'],
        difficulty: 2,
        tags: const ['motivation'],
        source: 'RecallLoop editorial',
        license: 'Original',
      );

      final restored = LearningItem.fromMap(original.toMap());

      expect(restored.examples, hasLength(2));
      expect(restored.examples.first.text, original.examples.first.text);
      expect(restored.examples.last.translation, '她拒絕放棄。');
      expect(restored.example, original.example);
    });

    test('fromMap without a stored examples column falls back to legacy fields', () {
      final map = _legacyItem().toMap()..remove('examples');

      final restored = LearningItem.fromMap(map);

      expect(restored.examples, hasLength(1));
      expect(restored.examples.single.text, restored.example);
    });
  });
}
