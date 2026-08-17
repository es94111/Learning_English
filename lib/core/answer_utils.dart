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

  /// 比對輸入與答案，回傳「使用者輸入」逐字元的標註序列，供拼字提示用。
  /// 標註以輸入的字元為主，避免直接洩漏正確答案：
  /// - [SpellDiffType.correct]：正確的字母（顯示輸入字元）
  /// - [SpellDiffType.wrong]：拼錯或多打的字母（顯示輸入字元，紅色）
  /// - [SpellDiffType.missing]：漏寫的字母（顯示佔位符 ＿，紅色底線，不洩漏答案字母）
  static List<SpellDiff> diffSpelling(String input, String answer) {
    final a = normalize(input, ignoreEndPunctuation: false);
    final b = normalize(answer, ignoreEndPunctuation: false);
    final n = a.length;
    final m = b.length;

    // dp[i][j] = 把 a[0..i) 轉成 b[0..j) 的最小編輯數
    final dp = List.generate(
      n + 1,
      (_) => List<int>.filled(m + 1, 0),
    );
    for (var i = 0; i <= n; i++) {
      dp[i][0] = i;
    }
    for (var j = 0; j <= m; j++) {
      dp[0][j] = j;
    }
    for (var i = 1; i <= n; i++) {
      for (var j = 1; j <= m; j++) {
        final cost = a[i - 1] == b[j - 1] ? 0 : 1;
        dp[i][j] = [
          dp[i - 1][j] + 1,
          dp[i][j - 1] + 1,
          dp[i - 1][j - 1] + cost,
        ].reduce((left, right) => left < right ? left : right);
      }
    }

    // 由右下角回溯對齊。優先取「替換」而非「插入＋刪除」，讓拼錯的字母
    // 直接標成紅色，漏寫的字母標成紅色底線，避免把一個錯誤拆成兩個。
    final result = <SpellDiff>[];
    var i = n;
    var j = m;
    while (i > 0 || j > 0) {
      if (i > 0 && j > 0 && a[i - 1] == b[j - 1]) {
        result.add(SpellDiff(a[i - 1], SpellDiffType.correct));
        i--;
        j--;
      } else if (i > 0 &&
          j > 0 &&
          dp[i - 1][j - 1] <= dp[i - 1][j] &&
          dp[i - 1][j - 1] <= dp[i][j - 1]) {
        // 拼錯：以替換處理，顯示輸入的錯字
        result.add(SpellDiff(a[i - 1], SpellDiffType.wrong));
        i--;
        j--;
      } else if (j > 0 && (i == 0 || dp[i][j - 1] < dp[i - 1][j])) {
        // 漏寫：答案有、輸入沒有，用佔位符表示，不洩漏答案字母
        result.add(SpellDiff('＿', SpellDiffType.missing));
        j--;
      } else {
        // 輸入多打的字元，答案中無對應，標為錯字
        result.add(SpellDiff(a[i - 1], SpellDiffType.wrong));
        i--;
      }
    }
    return result.reversed.toList();
  }
}

enum SpellDiffType { correct, wrong, missing }

class SpellDiff {
  final String char;
  final SpellDiffType type;
  const SpellDiff(this.char, this.type);
}
