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

  group('AnswerUtils.diffSpelling', () {
    test('flags a perfect match as all correct', () {
      final diffs = AnswerUtils.diffSpelling('apple', 'apple');
      expect(diffs.map((d) => d.type), everyElement(SpellDiffType.correct));
      expect(diffs.map((d) => d.char).join(), 'apple');
    });

    test('marks a replaced letter as wrong', () {
      final diffs = AnswerUtils.diffSpelling('abble', 'apple');
      final wrong = diffs.where((d) => d.type == SpellDiffType.wrong).toList();
      expect(wrong.length, 2);
      expect(wrong.map((d) => d.char).join(), 'bb');
    });

    test('marks a missing letter as missing (placeholder, not the answer char)', () {
      final diffs = AnswerUtils.diffSpelling('appl', 'apple');
      final missing = diffs.where((d) => d.type == SpellDiffType.missing).toList();
      expect(missing.length, 1);
      expect(missing.single.char, '＿');
      expect(diffs.where((d) => d.type == SpellDiffType.wrong), isEmpty);
    });

    test('marks an inserted extra letter as wrong instead of skipping it', () {
      final diffs = AnswerUtils.diffSpelling('applee', 'apple');
      final wrong = diffs.where((d) => d.type == SpellDiffType.wrong).toList();
      expect(wrong.length, 1);
      expect(wrong.single.char, 'e');
      expect(diffs.where((d) => d.type == SpellDiffType.missing), isEmpty);
    });

    test('treats transposition as two wrong letters (shows the input letters)', () {
      final diffs = AnswerUtils.diffSpelling('aplpe', 'apple');
      final wrong = diffs.where((d) => d.type == SpellDiffType.wrong).toList();
      expect(wrong.length, 2);
      expect(wrong.map((d) => d.char).join(), 'lp');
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
