import 'package:flutter_test/flutter_test.dart';
import 'package:learning_english/data/content_sync_mapper.dart';

Map<String, dynamic> _content({
  String id = 'abc-123',
  String contentType = 'word',
  String english = 'give up',
  String chinese = '放棄',
  String partOfSpeech = 'phr.',
  String definition = 'to stop trying',
  String exampleSentence = "Don't give up on your dream.",
  String exampleTranslation = '不要放棄你的夢想。',
  Object? additionalExamples,
  Object? difficulty = 'A2-B1',
  Object? tags = const ['motivation'],
  String sourceName = 'RecallLoop editorial',
  String licenseId = 'Original',
}) => {
  'id': id,
  'contentType': contentType,
  'english': english,
  'chinese': chinese,
  'partOfSpeech': partOfSpeech,
  'definition': definition,
  'exampleSentence': exampleSentence,
  'exampleTranslation': exampleTranslation,
  if (additionalExamples != null) 'additionalExamples': additionalExamples,
  'difficulty': difficulty,
  'tags': tags,
  'sourceName': sourceName,
  'licenseId': licenseId,
};

void main() {
  group('mapContentToLearningItem', () {
    test('maps straightforward fields and derives exercise fields', () {
      final item = mapContentToLearningItem(_content());

      expect(item.id, 'abc-123');
      expect(item.term, 'give up');
      expect(item.itemType, 'word');
      expect(item.partOfSpeech, 'phr.');
      expect(item.translation, '放棄');
      expect(item.definitionEn, 'to stop trying');
      expect(item.example, "Don't give up on your dream.");
      expect(item.exampleTranslation, '不要放棄你的夢想。');
      expect(item.tags, ['motivation']);
      expect(item.source, 'RecallLoop editorial');
      expect(item.license, 'Original');
      expect(item.acceptableAnswers, ['give up']);
    });

    test('blanks out the term inside the example, case-insensitively', () {
      final item = mapContentToLearningItem(
        _content(english: 'Give Up', exampleSentence: "Don't give up on your dream."),
      );

      expect(item.blankedExample, "Don't ____ on your dream.");
    });

    test('blanks every occurrence of a repeated term, not just the first', () {
      final item = mapContentToLearningItem(
        _content(
          english: 'up',
          exampleSentence: 'When you are up, stay up and keep going.',
        ),
      );

      expect(
        item.blankedExample,
        'When you are ____, stay ____ and keep going.',
      );
    });

    test('falls back to a bare blank when the term is not in the example', () {
      final item = mapContentToLearningItem(
        _content(english: 'give up', exampleSentence: 'She kept trying every day.'),
      );

      expect(item.blankedExample, '____.');
    });

    test('falls back to the term itself when exampleSentence is empty', () {
      final item = mapContentToLearningItem(
        _content(english: 'neighbor', exampleSentence: ''),
      );

      expect(item.example, 'neighbor');
      expect(item.chunks, ['neighbor']);
      expect(item.blankedExample, '____');
    });

    test('keeps a multi-word phrase term as one chunk when splitting the example', () {
      final item = mapContentToLearningItem(
        _content(english: 'give up', exampleSentence: "Don't give up on your dream."),
      );

      expect(item.chunks, [
        "Don't",
        'give up',
        'on',
        'your',
        'dream.',
      ]);
    });

    test('splits into individual word chunks when the term is a single word', () {
      final item = mapContentToLearningItem(
        _content(english: 'dream', exampleSentence: "Don't give up on your dream."),
      );

      expect(item.chunks, [
        "Don't",
        'give',
        'up',
        'on',
        'your',
        'dream.',
      ]);
    });

    test('maps known difficulty buckets to their ordinal scale', () {
      expect(mapContentToLearningItem(_content(difficulty: 'A1-A2')).difficulty, 1);
      expect(mapContentToLearningItem(_content(difficulty: 'A2-B1')).difficulty, 2);
      expect(mapContentToLearningItem(_content(difficulty: 'B1-B2')).difficulty, 3);
      expect(mapContentToLearningItem(_content(difficulty: 'B2-C1')).difficulty, 4);
    });

    test('falls back to difficulty 2 for an unknown bucket', () {
      expect(mapContentToLearningItem(_content(difficulty: 'unknown')).difficulty, 2);
      expect(mapContentToLearningItem(_content(difficulty: null)).difficulty, 2);
    });

    test('defaults tags to an empty list when missing or malformed', () {
      expect(mapContentToLearningItem(_content(tags: null)).tags, isEmpty);
      expect(mapContentToLearningItem(_content(tags: 'not-a-list')).tags, isEmpty);
    });

    test('examples only contains the primary example when additionalExamples is absent', () {
      final item = mapContentToLearningItem(_content());

      expect(item.examples, hasLength(1));
      expect(item.examples.single.text, item.example);
      expect(item.examples.single.translation, item.exampleTranslation);
    });

    test('appends additionalExamples after the primary example, each with its own blank/chunks', () {
      final item = mapContentToLearningItem(
        _content(
          english: 'give up',
          exampleSentence: "Don't give up on your dream.",
          additionalExamples: [
            {'text': 'She refused to give up.', 'translation': '她拒絕放棄。'},
            {'text': 'Never give up on your dreams.'},
          ],
        ),
      );

      expect(item.examples, hasLength(3));
      expect(item.examples[0].text, "Don't give up on your dream.");
      expect(item.examples[1].text, 'She refused to give up.');
      expect(item.examples[1].translation, '她拒絕放棄。');
      expect(item.examples[1].blanked, 'She refused to ____.');
      expect(item.examples[1].chunks, [
        'She',
        'refused',
        'to',
        'give up.',
      ]);
      expect(item.examples[2].text, 'Never give up on your dreams.');
      expect(item.examples[2].translation, '');
    });

    test('drops additionalExamples entries with blank or missing text', () {
      final item = mapContentToLearningItem(
        _content(
          additionalExamples: [
            {'text': '   '},
            {'translation': 'no english text'},
            'not a map',
          ],
        ),
      );

      expect(item.examples, hasLength(1));
    });

    test('ignores additionalExamples when it is not a list', () {
      final item = mapContentToLearningItem(
        _content(additionalExamples: 'not a list'),
      );

      expect(item.examples, hasLength(1));
    });
  });
}
