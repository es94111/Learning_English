import '../core/example_utils.dart';
import 'models.dart';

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

List<Map<String, dynamic>> _asMapList(Object? value) {
  if (value is! List) return const [];
  return value
      .whereType<Map>()
      .map((entry) => Map<String, dynamic>.from(entry))
      .toList();
}

/// Maps a single raw JSON item from `GET /v1/content` into a [LearningItem].
///
/// Server content has no authored fields for the fill-blank/spelling/ordering
/// exercises, so each example's blanked/chunks are derived heuristically from
/// its text and [term]. `exampleSentence`/`exampleTranslation` are the primary
/// example; `additionalExamples` (if any) are appended after it.
LearningItem mapContentToLearningItem(Map<String, dynamic> json) {
  final term = _asString(json['english']);
  final rawExample = _asString(json['exampleSentence']);
  final primaryText = rawExample.isEmpty ? term : rawExample;
  final examples = [
    ExampleUtils.build(
      text: primaryText,
      translation: _asString(json['exampleTranslation']),
      term: term,
    ),
    for (final entry in _asMapList(json['additionalExamples']))
      if (_asString(entry['text']).isNotEmpty)
        ExampleUtils.build(
          text: _asString(entry['text']),
          translation: _asString(entry['translation']),
          term: term,
        ),
  ];
  return LearningItem.fromExamples(
    id: _asString(json['id']),
    term: term,
    itemType: _asString(json['contentType']),
    partOfSpeech: _asString(json['partOfSpeech']),
    translation: _asString(json['chinese']),
    definitionEn: _asString(json['definition']),
    examples: examples,
    acceptableAnswers: [term],
    difficulty: _mapDifficulty(json['difficulty']),
    tags: _asStringList(json['tags']),
    source: _asString(json['sourceName']),
    license: _asString(json['licenseId']),
  );
}

/// Maps a full content page/catalog in one call so it can run via [compute]
/// on a background isolate — the per-example regex work in [ExampleUtils]
/// adds up across a large catalog and otherwise blocks the UI isolate (main
/// thread) for the whole duration of a sync, freezing all gesture handling.
List<LearningItem> mapContentToLearningItems(List<Map<String, dynamic>> raw) =>
    raw.map(mapContentToLearningItem).toList();
