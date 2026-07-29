import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:learning_english/data/models.dart';
import 'package:learning_english/services/ai_assistant_service.dart';

class _MemoryCredentialStore extends AiCredentialStore {
  final _keys = <AiProvider, String>{};

  @override
  Future<void> clearAll() async => _keys.clear();

  @override
  Future<void> clearApiKey(AiProvider provider) async => _keys.remove(provider);

  @override
  Future<String?> readApiKey(AiProvider provider) async => _keys[provider];

  @override
  Future<void> saveApiKey(AiProvider provider, String apiKey) async {
    _keys[provider] = apiKey;
  }
}

const _item = LearningItem(
  id: 'test',
  term: 'come up with',
  itemType: 'phrase',
  partOfSpeech: 'phr.',
  translation: '想出',
  definitionEn: 'to think of an idea',
  example: 'She came up with a practical solution.',
  exampleTranslation: '她想出了一個實用的解決方案。',
  blankedExample: 'She ____ a practical solution.',
  acceptableAnswers: ['came up with'],
  difficulty: 2,
  tags: ['ideas'],
  source: 'test',
  license: 'test',
  chunks: ['came up with'],
);

void main() {
  group('AiAssistantService', () {
    test('uses the OpenAI Responses API and parses output text', () async {
      late http.Request captured;
      final credentials = _MemoryCredentialStore();
      await credentials.saveApiKey(AiProvider.openAi, 'openai-secret');
      final service = AiAssistantService(
        credentialStore: credentials,
        client: MockClient((request) async {
          captured = request;
          return http.Response(
            jsonEncode({
              'output': [
                {
                  'type': 'message',
                  'content': [
                    {'type': 'output_text', 'text': '這是一個片語。'},
                  ],
                },
              ],
            }),
            200,
            headers: {'content-type': 'application/json; charset=utf-8'},
          );
        }),
      );

      final answer = await service.askAboutItem(
        settings: const AppSettings(aiEnabled: true),
        item: _item,
        question: '這是什麼用法？',
      );

      expect(captured.url.toString(), 'https://api.openai.com/v1/responses');
      expect(captured.headers['authorization'], 'Bearer openai-secret');
      final body = jsonDecode(captured.body) as Map<String, dynamic>;
      expect(body['model'], 'gpt-5.6-luna');
      expect(body['store'], isFalse);
      expect(body['input'], contains('come up with'));
      expect(answer, '這是一個片語。');
    });

    test('uses Anthropic headers and Messages response format', () async {
      late http.Request captured;
      final credentials = _MemoryCredentialStore();
      await credentials.saveApiKey(AiProvider.anthropic, 'claude-secret');
      final service = AiAssistantService(
        credentialStore: credentials,
        client: MockClient((request) async {
          captured = request;
          return http.Response(
            jsonEncode({
              'content': [
                {'type': 'text', 'text': 'Claude 回答'},
              ],
            }),
            200,
            headers: {'content-type': 'application/json; charset=utf-8'},
          );
        }),
      );

      final answer = await service.askAboutItem(
        settings: const AppSettings(
          aiEnabled: true,
          aiProvider: AiProvider.anthropic,
          aiBaseUrl: 'https://api.anthropic.com/v1',
          aiModel: 'claude-haiku-4-5-20251001',
        ),
        item: _item,
        question: '請解釋',
      );

      expect(captured.url.toString(), 'https://api.anthropic.com/v1/messages');
      expect(captured.headers['x-api-key'], 'claude-secret');
      expect(captured.headers['anthropic-version'], '2023-06-01');
      expect(answer, 'Claude 回答');
    });

    test('uses the Gemini generateContent format', () async {
      late http.Request captured;
      final credentials = _MemoryCredentialStore();
      await credentials.saveApiKey(AiProvider.gemini, 'gemini-secret');
      final service = AiAssistantService(
        credentialStore: credentials,
        client: MockClient((request) async {
          captured = request;
          return http.Response(
            jsonEncode({
              'candidates': [
                {
                  'content': {
                    'parts': [
                      {'text': 'Gemini 回答'},
                    ],
                  },
                },
              ],
            }),
            200,
            headers: {'content-type': 'application/json; charset=utf-8'},
          );
        }),
      );

      final answer = await service.askAboutItem(
        settings: const AppSettings(
          aiEnabled: true,
          aiProvider: AiProvider.gemini,
          aiBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
          aiModel: 'gemini-3.5-flash',
        ),
        item: _item,
        question: '請解釋',
      );

      expect(
        captured.url.toString(),
        'https://generativelanguage.googleapis.com/v1beta/'
        'models/gemini-3.5-flash:generateContent',
      );
      expect(captured.headers['x-goog-api-key'], 'gemini-secret');
      final body = jsonDecode(captured.body) as Map<String, dynamic>;
      expect(body['systemInstruction'], isA<Map>());
      expect(answer, 'Gemini 回答');
    });

    test('supports a custom OpenAI-compatible endpoint', () async {
      late http.Request captured;
      final credentials = _MemoryCredentialStore();
      await credentials.saveApiKey(
        AiProvider.openAiCompatible,
        'custom-secret',
      );
      final service = AiAssistantService(
        credentialStore: credentials,
        client: MockClient((request) async {
          captured = request;
          return http.Response(
            jsonEncode({
              'choices': [
                {
                  'message': {'content': '相容服務回答'},
                },
              ],
            }),
            200,
            headers: {'content-type': 'application/json; charset=utf-8'},
          );
        }),
      );

      final answer = await service.askAboutItem(
        settings: const AppSettings(
          aiEnabled: true,
          aiProvider: AiProvider.openAiCompatible,
          aiBaseUrl: 'https://llm.example.test/v1/',
          aiModel: 'local-model',
        ),
        item: _item,
        question: '請解釋',
      );

      expect(
        captured.url.toString(),
        'https://llm.example.test/v1/chat/completions',
      );
      expect(captured.headers['authorization'], 'Bearer custom-secret');
      expect(answer, '相容服務回答');
    });

    test('never serializes API keys into app settings', () {
      final json = const AppSettings(
        aiEnabled: true,
        aiProvider: AiProvider.gemini,
        aiBaseUrl: 'https://example.test/v1',
        aiModel: 'example-model',
      ).toJson();

      expect(json, isNot(contains('apiKey')));
      expect(json['aiProvider'], 'gemini');
      expect(json['aiModel'], 'example-model');
    });
  });
}
