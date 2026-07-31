import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;

import '../data/models.dart';

abstract class AiCredentialStore {
  Future<String?> readApiKey(AiProvider provider);

  Future<void> saveApiKey(AiProvider provider, String apiKey);

  Future<void> clearApiKey(AiProvider provider);

  Future<void> clearAll();

  Future<bool> hasApiKey(AiProvider provider) async {
    final value = await readApiKey(provider);
    return value != null && value.trim().isNotEmpty;
  }
}

class SecureAiCredentialStore extends AiCredentialStore {
  SecureAiCredentialStore({FlutterSecureStorage? storage})
    : _storage = storage ?? const FlutterSecureStorage();

  static const _keyPrefix = 'shaoloop_ai_api_key_';
  final FlutterSecureStorage _storage;

  String _key(AiProvider provider) => '$_keyPrefix${provider.value}';

  @override
  Future<String?> readApiKey(AiProvider provider) =>
      _storage.read(key: _key(provider));

  @override
  Future<void> saveApiKey(AiProvider provider, String apiKey) =>
      _storage.write(key: _key(provider), value: apiKey.trim());

  @override
  Future<void> clearApiKey(AiProvider provider) =>
      _storage.delete(key: _key(provider));

  @override
  Future<void> clearAll() async {
    for (final provider in AiProvider.values) {
      await clearApiKey(provider);
    }
  }
}

class AiAssistantException implements Exception {
  const AiAssistantException(this.message);

  final String message;

  @override
  String toString() => message;
}

class AiAssistantService {
  AiAssistantService({required this._credentialStore, http.Client? client})
    : _client = client ?? http.Client();

  static const _systemPrompt = '''
你是 RecallLoop 的英語學習助教。請使用繁體中文回答，只處理使用者提供的英文學習內容。
解釋需正確、精簡、適合 A2–B1 學習者；必要時可附英文例句與中文翻譯。
不要捏造字典來源或引用。若資訊不足或不確定，請清楚說明。''';

  final AiCredentialStore _credentialStore;
  final http.Client _client;

  Future<String> askAboutItem({
    required AppSettings settings,
    required LearningItem item,
    ExampleSentence? example,
    required String question,
  }) {
    final normalizedQuestion = question.trim();
    if (normalizedQuestion.isEmpty) {
      throw const AiAssistantException('請先輸入想問的問題');
    }
    if (normalizedQuestion.length > 1000) {
      throw const AiAssistantException('問題請控制在 1000 個字元以內');
    }
    final activeExample = example ?? item.examples.first;
    final prompt =
        '''
目前學習內容：
- 字詞：${item.term}
- 類型：${item.itemType == 'phrase' ? '片語' : '單字'}
- 詞性：${item.partOfSpeech}
- 中文：${item.translation}
- 英文解釋：${item.definitionEn}
- 目前例句：${activeExample.text}
- 例句翻譯：${activeExample.translation}

學習者問題：$normalizedQuestion''';
    return _request(settings: settings, prompt: prompt);
  }

  Future<String> testConnection({
    required AppSettings settings,
    String? apiKeyOverride,
  }) {
    return _request(
      settings: settings,
      prompt: '這是連線測試。請只回答「連線成功」。',
      apiKeyOverride: apiKeyOverride,
      maxOutputTokens: 80,
    );
  }

  Future<String> _request({
    required AppSettings settings,
    required String prompt,
    String? apiKeyOverride,
    int maxOutputTokens = 800,
  }) async {
    final baseUrl = _normalizeBaseUrl(settings.aiBaseUrl);
    final model = settings.aiModel.trim();
    if (baseUrl.isEmpty || model.isEmpty) {
      throw const AiAssistantException('請先設定 API 網址與模型');
    }
    final apiKey = apiKeyOverride?.trim().isNotEmpty == true
        ? apiKeyOverride!.trim()
        : (await _credentialStore.readApiKey(settings.aiProvider))?.trim();
    if (apiKey == null || apiKey.isEmpty) {
      throw const AiAssistantException('請先設定這個提供者的 API 金鑰');
    }

    return switch (settings.aiProvider) {
      AiProvider.openAi => _requestOpenAi(
        baseUrl: baseUrl,
        model: model,
        apiKey: apiKey,
        prompt: prompt,
        maxOutputTokens: maxOutputTokens,
      ),
      AiProvider.anthropic => _requestAnthropic(
        baseUrl: baseUrl,
        model: model,
        apiKey: apiKey,
        prompt: prompt,
        maxOutputTokens: maxOutputTokens,
      ),
      AiProvider.gemini => _requestGemini(
        baseUrl: baseUrl,
        model: model,
        apiKey: apiKey,
        prompt: prompt,
        maxOutputTokens: maxOutputTokens,
      ),
      AiProvider.openAiCompatible => _requestOpenAiCompatible(
        baseUrl: baseUrl,
        model: model,
        apiKey: apiKey,
        prompt: prompt,
        maxOutputTokens: maxOutputTokens,
      ),
    };
  }

  Future<String> _requestOpenAi({
    required String baseUrl,
    required String model,
    required String apiKey,
    required String prompt,
    required int maxOutputTokens,
  }) async {
    final response = await _post(
      _endpoint(baseUrl, '/responses'),
      headers: {'Authorization': 'Bearer $apiKey'},
      body: {
        'model': model,
        'instructions': _systemPrompt,
        'input': prompt,
        'max_output_tokens': maxOutputTokens,
        'store': false,
      },
    );
    final decoded = _decodeResponse(response);
    final directText = decoded['output_text'];
    if (directText is String && directText.trim().isNotEmpty) {
      return directText.trim();
    }
    final parts = <String>[];
    final output = decoded['output'];
    if (output is List) {
      for (final item in output.whereType<Map>()) {
        final content = item['content'];
        if (content is! List) continue;
        for (final part in content.whereType<Map>()) {
          final text = part['text'];
          if (text is String && text.trim().isNotEmpty) {
            parts.add(text.trim());
          }
        }
      }
    }
    return _requireText(parts.join('\n'));
  }

  Future<String> _requestAnthropic({
    required String baseUrl,
    required String model,
    required String apiKey,
    required String prompt,
    required int maxOutputTokens,
  }) async {
    final response = await _post(
      _endpoint(baseUrl, '/messages'),
      headers: {'x-api-key': apiKey, 'anthropic-version': '2023-06-01'},
      body: {
        'model': model,
        'max_tokens': maxOutputTokens,
        'system': _systemPrompt,
        'messages': [
          {'role': 'user', 'content': prompt},
        ],
      },
    );
    final decoded = _decodeResponse(response);
    final parts = <String>[];
    final content = decoded['content'];
    if (content is List) {
      for (final part in content.whereType<Map>()) {
        if (part['type'] == 'text' && part['text'] is String) {
          parts.add((part['text'] as String).trim());
        }
      }
    }
    return _requireText(parts.where((part) => part.isNotEmpty).join('\n'));
  }

  Future<String> _requestGemini({
    required String baseUrl,
    required String model,
    required String apiKey,
    required String prompt,
    required int maxOutputTokens,
  }) async {
    final encodedModel = Uri.encodeComponent(model);
    final response = await _post(
      _endpoint(baseUrl, '/models/$encodedModel:generateContent'),
      headers: {'x-goog-api-key': apiKey},
      body: {
        'systemInstruction': {
          'parts': [
            {'text': _systemPrompt},
          ],
        },
        'contents': [
          {
            'role': 'user',
            'parts': [
              {'text': prompt},
            ],
          },
        ],
        'generationConfig': {'maxOutputTokens': maxOutputTokens},
      },
    );
    final decoded = _decodeResponse(response);
    final parts = <String>[];
    final candidates = decoded['candidates'];
    if (candidates is List) {
      for (final candidate in candidates.whereType<Map>()) {
        final content = candidate['content'];
        if (content is! Map || content['parts'] is! List) continue;
        for (final part in (content['parts'] as List).whereType<Map>()) {
          if (part['text'] is String) {
            parts.add((part['text'] as String).trim());
          }
        }
      }
    }
    return _requireText(parts.where((part) => part.isNotEmpty).join('\n'));
  }

  Future<String> _requestOpenAiCompatible({
    required String baseUrl,
    required String model,
    required String apiKey,
    required String prompt,
    required int maxOutputTokens,
  }) async {
    final response = await _post(
      _endpoint(baseUrl, '/chat/completions'),
      headers: {'Authorization': 'Bearer $apiKey'},
      body: {
        'model': model,
        'messages': [
          {'role': 'system', 'content': _systemPrompt},
          {'role': 'user', 'content': prompt},
        ],
        'max_tokens': maxOutputTokens,
        'stream': false,
      },
    );
    final decoded = _decodeResponse(response);
    final choices = decoded['choices'];
    if (choices is List && choices.isNotEmpty && choices.first is Map) {
      final message = (choices.first as Map)['message'];
      if (message is Map && message['content'] is String) {
        return _requireText(message['content'] as String);
      }
    }
    return _requireText('');
  }

  Future<http.Response> _post(
    Uri uri, {
    required Map<String, String> headers,
    required Map<String, Object?> body,
  }) async {
    try {
      return await _client
          .post(
            uri,
            headers: {'Content-Type': 'application/json', ...headers},
            body: jsonEncode(body),
          )
          .timeout(const Duration(seconds: 45));
    } on AiAssistantException {
      rethrow;
    } catch (_) {
      throw const AiAssistantException('無法連線至 AI 提供者，請檢查網路與 API 網址');
    }
  }

  Map<String, dynamic> _decodeResponse(http.Response response) {
    Map<String, dynamic> decoded;
    try {
      decoded =
          jsonDecode(utf8.decode(response.bodyBytes)) as Map<String, dynamic>;
    } catch (_) {
      if (response.statusCode >= 200 && response.statusCode < 300) {
        throw const AiAssistantException('AI 提供者傳回了無法辨識的內容');
      }
      throw AiAssistantException('AI 提供者連線失敗（${response.statusCode}）');
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final detail = _errorMessage(decoded);
      throw AiAssistantException(
        detail.isEmpty
            ? 'AI 提供者連線失敗（${response.statusCode}）'
            : 'AI 提供者連線失敗（${response.statusCode}）：$detail',
      );
    }
    return decoded;
  }

  String _errorMessage(Map<String, dynamic> decoded) {
    final error = decoded['error'];
    if (error is Map && error['message'] is String) {
      return (error['message'] as String).trim().replaceAll(
        RegExp(r'\s+'),
        ' ',
      );
    }
    if (error is String) return error.trim();
    final message = decoded['message'];
    return message is String ? message.trim() : '';
  }

  String _requireText(String text) {
    final normalized = text.trim();
    if (normalized.isEmpty) {
      throw const AiAssistantException('AI 提供者沒有傳回答案');
    }
    return normalized;
  }

  String _normalizeBaseUrl(String value) =>
      value.trim().replaceFirst(RegExp(r'/+$'), '');

  Uri _endpoint(String baseUrl, String path) {
    final normalizedPath = path.startsWith('/') ? path : '/$path';
    if (baseUrl.endsWith(normalizedPath)) return Uri.parse(baseUrl);
    return Uri.parse('$baseUrl$normalizedPath');
  }

  void dispose() => _client.close();
}
