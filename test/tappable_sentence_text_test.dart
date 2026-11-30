import 'package:flutter/rendering.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:learning_english/widgets/common_widgets.dart';
import 'package:material_ui/material_ui.dart';

void main() {
  testWidgets('tapping a word calls onWordTap with the clean word', (
    tester,
  ) async {
    final tapped = <String>[];
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: TappableSentenceText(
            text: "She can't believe it, really.",
            onWordTap: (word) async {
              tapped.add(word);
            },
          ),
        ),
      ),
    );

    const text = "She can't believe it, really.";
    final start = text.indexOf("can't");
    final paragraph = tester.renderObject<RenderParagraph>(
      find.byType(RichText),
    );
    final box = paragraph
        .getBoxesForSelection(
          TextSelection(baseOffset: start, extentOffset: start + 5),
        )
        .first;
    final localCenter = Offset(
      (box.left + box.right) / 2,
      (box.top + box.bottom) / 2,
    );
    await tester.tapAt(paragraph.localToGlobal(localCenter));
    await tester.pump();

    expect(tapped, ["can't"]);
  });

  testWidgets('renders the full sentence text as one block', (tester) async {
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: TappableSentenceText(
            text: 'Hello, world!',
            onWordTap: (_) async {},
          ),
        ),
      ),
    );

    expect(find.byType(Text), findsOneWidget);
    final text = tester.widget<Text>(find.byType(Text));
    expect(text.textSpan!.toPlainText(), 'Hello, world!');
  });
}
