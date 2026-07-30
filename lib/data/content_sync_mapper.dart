import 'models.dart';

const String _blank = '____';

int _mapDifficulty(Object? bucket) {
  return switch (bucket) {
    'A1-A2' => 1,
    'A2-B1' => 2,
    'B1-B2' => 3,
    'B2-C1' => 4,
    _ => 2,
  };
}

String _asString(Object? value) => value is String ? value.trim() : '';

List<String> _asStringList(Object? value) {
  if (value is! List) return const [];
  return value.whereType<String>().toList();
}

List<String> _deriveChunks(String example) {
  final chunks = example
      .split(RegExp(r'\s+'))
      .map((chunk) => chunk.trim())
      .where((chunk) => chunk.isNotEmpty)
      .toList();
  return chunks;
}

String _deriveBlankedExample(String example, String term) {
  if (term.isEmpty) return example;
  final index = example.toLowerCase().indexOf(term.toLowerCase());
  if (index < 0) return '$_blank.';
  return example.replaceRange(index, index + term.length, _blank);
}

/// Maps a single raw JSON item from `GET /v1/content` into a [LearningItem].
///
/// Server content has no authored fields for the fill-blank/spelling/ordering
/// exercises, so [blankedExample], [acceptableAnswers], and [chunks] are
/// derived heuristically from [example] and [term].
LearningItem mapContentToLearningItem(Map<String, dynamic> json) {
  final term = _asString(json['english']);
  final rawExample = _asString(json['exampleSentence']);
  final example = rawExample.isEmpty ? term : rawExample;
  final chunks = _deriveChunks(example);
  return LearningItem(
    id: _asString(json['id']),
    term: term,
    itemType: _asString(json['contentType']),
    partOfSpeech: _asString(json['partOfSpeech']),
    translation: _asString(json['chinese']),
    definitionEn: _asString(json['definition']),
    example: example,
    exampleTranslation: _asString(json['exampleTranslation']),
    blankedExample: _deriveBlankedExample(example, term),
    acceptableAnswers: [term],
    difficulty: _mapDifficulty(json['difficulty']),
    tags: _asStringList(json['tags']),
    source: _asString(json['sourceName']),
    license: _asString(json['licenseId']),
    chunks: chunks.isEmpty ? [term] : chunks,
  );
}
