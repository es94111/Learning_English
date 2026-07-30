import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;

import 'account_service.dart' show accountTokenStorageKey;

class ContentSyncException implements Exception {
  const ContentSyncException(this.message);

  final String message;

  @override
  String toString() => message;
}

class ContentSyncService {
  ContentSyncService({
    http.Client? client,
    String? contentApiUrl,
    FlutterSecureStorage? storage,
  }) : _client = client ?? http.Client(),
       _contentApiUrl = (contentApiUrl ?? _configuredApiUrl).replaceAll(
         RegExp(r'/$'),
         '',
       ),
       _storage = storage ?? const FlutterSecureStorage();

  static const String _configuredApiUrl = String.fromEnvironment(
    'CONTENT_API_URL',
    defaultValue: 'https://aie.shao.one/',
  );

  final http.Client _client;
  final String _contentApiUrl;
  final FlutterSecureStorage _storage;

  bool get isConfigured => _contentApiUrl.isNotEmpty;

  Future<List<Map<String, dynamic>>> fetchPublishedContentRaw() async {
    if (!isConfigured) {
      throw const ContentSyncException('尚未設定內容伺服器網址');
    }
    final uri = Uri.parse('$_contentApiUrl/v1/content');
    String? token;
    try {
      token = await _storage.read(key: accountTokenStorageKey);
    } catch (_) {
      token = null;
    }
    http.Response response;
    try {
      response = await _client
          .get(
            uri,
            headers: {
              'Accept': 'application/json',
              if (token != null && token.isNotEmpty)
                'Authorization': 'Bearer $token',
            },
          )
          .timeout(const Duration(seconds: 20));
    } catch (_) {
      throw const ContentSyncException('無法連線至內容伺服器，請檢查網路後再試');
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      throw ContentSyncException('伺服器處理失敗 (${response.statusCode})');
    }
    Map<String, dynamic> json;
    try {
      json = Map<String, dynamic>.from(jsonDecode(response.body) as Map);
    } catch (_) {
      throw ContentSyncException('伺服器回應格式錯誤 (${response.statusCode})');
    }
    final items = json['items'];
    if (items is! List) {
      throw const ContentSyncException('伺服器回應格式錯誤：缺少 items 陣列');
    }
    return items
        .whereType<Map>()
        .map((item) => Map<String, dynamic>.from(item))
        .toList();
  }

  void dispose() {
    _client.close();
  }
}
