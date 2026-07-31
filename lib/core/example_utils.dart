import '../data/models.dart';

/// 從一句完整例句推導練習用素材（挖空版本、排序詞塊）。
///
/// 內容來源（無論是伺服器同步或本機題庫）都沒有另外authored 這些欄位，因此一律
/// 用 [term] 在 [text] 中的位置做啟發式推導。
class ExampleUtils {
  const ExampleUtils._();

  static const String blankToken = '____';

  static List<String> deriveChunks(String example) {
    return example
        .split(RegExp(r'\s+'))
        .map((chunk) => chunk.trim())
        .where((chunk) => chunk.isNotEmpty)
        .toList();
  }

  static String deriveBlankedExample(String example, String term) {
    if (term.isEmpty) return example;
    final index = example.toLowerCase().indexOf(term.toLowerCase());
    if (index < 0) return '$blankToken.';
    return example.replaceRange(index, index + term.length, blankToken);
  }

  static ExampleSentence build({
    required String text,
    required String translation,
    required String term,
  }) {
    final chunks = deriveChunks(text);
    return ExampleSentence(
      text: text,
      translation: translation,
      blanked: deriveBlankedExample(text, term),
      chunks: chunks.isEmpty ? [term] : chunks,
    );
  }
}
