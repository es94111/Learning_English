import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:learning_english/services/content_sync_service.dart';

void main() {
  group('ContentSyncService', () {
    test('fetches GET /v1/content and parses the items array', () async {
      late http.Request captured;
      final service = ContentSyncService(
        contentApiUrl: 'https://content.example.test',
        client: MockClient((request) async {
          captured = request;
          return http.Response(
            jsonEncode({
              'items': [
                {'id': 'a', 'english': 'give up'},
                {'id': 'b', 'english': 'come up with'},
              ],
            }),
            200,
            headers: {'content-type': 'application/json; charset=utf-8'},
          );
        }),
      );

      final items = await service.fetchPublishedContentRaw();

      expect(captured.method, 'GET');
      expect(
        captured.url.toString(),
        'https://content.example.test/v1/content?limit=500&offset=0',
      );
      expect(items, hasLength(2));
      expect(items.first['english'], 'give up');
    });

    test('pages through results until hasMore is false', () async {
      final requestedOffsets = <String?>[];
      final service = ContentSyncService(
        contentApiUrl: 'https://content.example.test',
        client: MockClient((request) async {
          final offset = request.url.queryParameters['offset'];
          requestedOffsets.add(offset);
          final isFirstPage = offset == '0';
          return http.Response(
            jsonEncode({
              'items': isFirstPage
                  ? [
                      {'id': 'a', 'english': 'give up'},
                    ]
                  : [
                      {'id': 'b', 'english': 'come up with'},
                    ],
              'hasMore': isFirstPage,
            }),
            200,
            headers: {'content-type': 'application/json; charset=utf-8'},
          );
        }),
      );

      final items = await service.fetchPublishedContentRaw();

      expect(requestedOffsets, ['0', '1']);
      expect(items, hasLength(2));
      expect(items.map((item) => item['id']), ['a', 'b']);
    });

    test('throws when the server responds with a non-2xx status', () async {
      final service = ContentSyncService(
        contentApiUrl: 'https://content.example.test',
        client: MockClient((request) async {
          return http.Response('Internal error', 500);
        }),
      );

      expect(
        () => service.fetchPublishedContentRaw(),
        throwsA(isA<ContentSyncException>()),
      );
    });

    test('throws when the response body has no items array', () async {
      final service = ContentSyncService(
        contentApiUrl: 'https://content.example.test',
        client: MockClient((request) async {
          return http.Response(
            jsonEncode({'notItems': []}),
            200,
            headers: {'content-type': 'application/json; charset=utf-8'},
          );
        }),
      );

      expect(
        () => service.fetchPublishedContentRaw(),
        throwsA(isA<ContentSyncException>()),
      );
    });

    test('is not configured when given an empty content API url', () {
      final service = ContentSyncService(contentApiUrl: '');
      expect(service.isConfigured, isFalse);
      expect(
        () => service.fetchPublishedContentRaw(),
        throwsA(isA<ContentSyncException>()),
      );
    });
  });
}
