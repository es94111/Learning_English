import '../data/models.dart';

/// 從一句完整例句推導練習用素材（挖空版本、排序詞塊）。
///
/// 內容來源（無論是伺服器同步或本機題庫）都沒有另外authored 這些欄位，因此一律
/// 用 [term] 在 [text] 中的位置做啟發式推導。
class ExampleUtils {
  const ExampleUtils._();

  static const String blankToken = '____';

  /// 依空白字元切詞；若 [term] 是多字片語，片語本身（含緊貼的標點）維持同一個
  /// 詞塊，其餘部分才逐字切開，避免句子排序題把片語拆成互不相關的單字。
  static List<String> deriveChunks(String example, {String? term}) {
    final trimmedTerm = term?.trim() ?? '';
    if (trimmedTerm.isEmpty || !trimmedTerm.contains(RegExp(r'\s'))) {
      return _splitWords(example);
    }
    final index = example.toLowerCase().indexOf(trimmedTerm.toLowerCase());
    if (index < 0) return _splitWords(example);
    var start = index;
    var end = index + trimmedTerm.length;
    while (start > 0 && example[start - 1].trim().isNotEmpty) {
      start--;
    }
    while (end < example.length && example[end].trim().isNotEmpty) {
      end++;
    }
    return [
      ..._splitWords(example.substring(0, start)),
      example.substring(start, end),
      ..._splitWords(example.substring(end)),
    ].where((chunk) => chunk.isNotEmpty).toList();
  }

  static List<String> _splitWords(String text) => text
      .split(RegExp(r'\s+'))
      .map((chunk) => chunk.trim())
      .where((chunk) => chunk.isNotEmpty)
      .toList();

  /// 挖空 [term] 在 [example] 中「每一次」出現的位置；同一詞在句中重複出現時會
  /// 產生多個空格，避免只挖第一次、答案卻直接留在第二次出現處外洩。
  static String deriveBlankedExample(String example, String term) {
    if (term.isEmpty) return example;
    final pattern = RegExp(RegExp.escape(term), caseSensitive: false);
    if (!pattern.hasMatch(example)) return '$blankToken.';
    return example.replaceAll(pattern, blankToken);
  }

  static ExampleSentence build({
    required String text,
    required String translation,
    required String term,
  }) {
    final chunks = deriveChunks(text, term: term);
    return ExampleSentence(
      text: text,
      translation: translation,
      blanked: deriveBlankedExample(text, term),
      chunks: chunks.isEmpty ? [term] : chunks,
    );
  }
}
