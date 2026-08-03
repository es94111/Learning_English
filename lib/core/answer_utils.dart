class AnswerUtils {
  const AnswerUtils._();

  static String normalize(String value, {bool ignoreEndPunctuation = true}) {
    var result = value
        .replaceAll('’', "'")
        .replaceAll('‘', "'")
        .replaceAll('“', '"')
        .replaceAll('”', '"')
        .replaceAll('\u00a0', ' ')
        .trim()
        .toLowerCase()
        .replaceAll(RegExp(r'\s+'), ' ');
    if (ignoreEndPunctuation) {
      result = result.replaceAll(RegExp(r'''[.!?。！？]+$'''), '').trim();
    }
    return result;
  }

  static bool matches(String input, List<String> acceptableAnswers) {
    final normalized = normalize(input);
    return acceptableAnswers.any((answer) => normalize(answer) == normalized);
  }

  /// 從多個可接受答案（例如美英拼法差異）中，找出跟使用者輸入編輯距離最短的
  /// 一個，讓拼字提示／差異說明可以對齊使用者真正想拼的那個答案。
  static String closestMatch(String input, List<String> candidates) {
    if (candidates.isEmpty) return input;
    var best = candidates.first;
    var bestDistance = damerauLevenshtein(input, best);
    for (final candidate in candidates.skip(1)) {
      final distance = damerauLevenshtein(input, candidate);
      if (distance < bestDistance) {
        best = candidate;
        bestDistance = distance;
      }
    }
    return best;
  }

  static int damerauLevenshtein(String source, String target) {
    final a = normalize(source, ignoreEndPunctuation: false);
    final b = normalize(target, ignoreEndPunctuation: false);
    final matrix = List.generate(
      a.length + 1,
      (_) => List<int>.filled(b.length + 1, 0),
    );
    for (var i = 0; i <= a.length; i++) {
      matrix[i][0] = i;
    }
    for (var j = 0; j <= b.length; j++) {
      matrix[0][j] = j;
    }
    for (var i = 1; i <= a.length; i++) {
      for (var j = 1; j <= b.length; j++) {
        final cost = a[i - 1] == b[j - 1] ? 0 : 1;
        matrix[i][j] = [
          matrix[i - 1][j] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j - 1] + cost,
        ].reduce((left, right) => left < right ? left : right);
        if (i > 1 && j > 1 && a[i - 1] == b[j - 2] && a[i - 2] == b[j - 1]) {
          final transposition = matrix[i - 2][j - 2] + 1;
          if (transposition < matrix[i][j]) {
            matrix[i][j] = transposition;
          }
        }
      }
    }
    return matrix[a.length][b.length];
  }

  static String differenceHint(String input, String answer) {
    final distance = damerauLevenshtein(input, answer);
    if (distance == 0) return '拼字正確';
    final normalizedInput = normalize(input, ignoreEndPunctuation: false);
    final normalizedAnswer = normalize(answer, ignoreEndPunctuation: false);
    var firstDifference = 0;
    final commonLength = normalizedInput.length < normalizedAnswer.length
        ? normalizedInput.length
        : normalizedAnswer.length;
    while (firstDifference < commonLength &&
        normalizedInput[firstDifference] == normalizedAnswer[firstDifference]) {
      firstDifference++;
    }
    final location = firstDifference >= commonLength
        ? '字尾'
        : '第 ${firstDifference + 1} 個字母附近';
    return '相差 $distance 個編輯步驟，請檢查$location。';
  }
}
