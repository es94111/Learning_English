import 'package:flutter_test/flutter_test.dart';
import 'package:learning_english/core/answer_utils.dart';

void main() {
  group('AnswerUtils.normalize', () {
    test(
      'ignores case, extra spaces, smart apostrophes and end punctuation',
      () {
        expect(AnswerUtils.normalize('  I\u2019m   READY!  '), "i'm ready");
      },
    );

    test('matches an accepted phrase answer', () {
      expect(
        AnswerUtils.matches(' Come   Up With. ', ['come up with']),
        isTrue,
      );
    });
  });

  group('AnswerUtils.closestMatch', () {
    test('picks the accepted spelling variant nearest to the input', () {
      expect(
        AnswerUtils.closestMatch('colour', ['color', 'colour']),
        'colour',
      );
      expect(
        AnswerUtils.closestMatch('colr', ['color', 'colour']),
        'color',
      );
    });
  });

  group('Damerau-Levenshtein', () {
    test('detects insertion', () {
      expect(AnswerUtils.damerauLevenshtein('reliablee', 'reliable'), 1);
    });

    test('detects deletion', () {
      expect(AnswerUtils.damerauLevenshtein('reliabl', 'reliable'), 1);
    });

    test('detects replacement', () {
      expect(AnswerUtils.damerauLevenshtein('reliabxe', 'reliable'), 1);
    });

    test('detects adjacent transposition', () {
      expect(AnswerUtils.damerauLevenshtein('reliaable', 'reliable'), 1);
      expect(AnswerUtils.damerauLevenshtein('avialable', 'available'), 1);
    });
  });
}
