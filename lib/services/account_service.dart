import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:http/http.dart' as http;

/// Shared with other services (TtsService, ContentSyncService) that need to
/// attach the signed-in user's session token to their own requests.
const String accountTokenStorageKey = 'shaoloop_account_token';

class AccountException implements Exception {
  const AccountException(this.message, {this.code});

  final String message;
  final String? code;

  @override
  String toString() => message;
}

class AccountUser {
  const AccountUser({
    required this.id,
    required this.email,
    required this.displayName,
    required this.status,
    this.createdAt,
    this.lastLoginAt,
  });

  final String id;
  final String email;
  final String displayName;
  final String status;
  final DateTime? createdAt;
  final DateTime? lastLoginAt;

  factory AccountUser.fromJson(Map<String, dynamic> json) => AccountUser(
    id: json['id'] as String,
    email: json['email'] as String,
    displayName: json['displayName'] as String,
    status: json['status'] as String? ?? 'active',
    createdAt: DateTime.tryParse(json['createdAt'] as String? ?? ''),
    lastLoginAt: DateTime.tryParse(json['lastLoginAt'] as String? ?? ''),
  );
}

class AccountAccess {
  const AccountAccess({
    required this.registrationEnabled,
    required this.loginEnabled,
    required this.syncEnabled,
    required this.maxBackupBytes,
  });

  final bool registrationEnabled;
  final bool loginEnabled;
  final bool syncEnabled;
  final int maxBackupBytes;

  factory AccountAccess.fromJson(Map<String, dynamic> json) => AccountAccess(
    registrationEnabled: json['registrationEnabled'] as bool? ?? false,
    loginEnabled: json['loginEnabled'] as bool? ?? false,
    syncEnabled: json['syncEnabled'] as bool? ?? false,
    maxBackupBytes: json['maxBackupBytes'] as int? ?? 0,
  );
}

class CloudBackup {
  const CloudBackup({
    required this.revision,
    required this.data,
    required this.serverUpdatedAt,
  });

  final int revision;
  final Map<String, Object?> data;
  final DateTime? serverUpdatedAt;

  factory CloudBackup.fromJson(Map<String, dynamic> json) => CloudBackup(
    revision: json['revision'] as int,
    data: Map<String, Object?>.from(json['data'] as Map),
    serverUpdatedAt: DateTime.tryParse(
      json['serverUpdatedAt'] as String? ?? '',
    ),
  );
}

class AccountService {
  AccountService({
    http.Client? client,
    FlutterSecureStorage? storage,
    String? contentApiUrl,
  }) : _client = client ?? http.Client(),
       _storage = storage ?? const FlutterSecureStorage(),
       _contentApiUrl = (contentApiUrl ?? _configuredApiUrl).replaceAll(
         RegExp(r'/$'),
         '',
       );

  static const String _configuredApiUrl = String.fromEnvironment(
    'CONTENT_API_URL',
    defaultValue: 'https://aie.shao.one/',
  );
  static const String _tokenKey = accountTokenStorageKey;

  final http.Client _client;
  final FlutterSecureStorage _storage;
  final String _contentApiUrl;

  bool get isConfigured => _contentApiUrl.isNotEmpty;

  Future<AccountAccess> loadAccess() async {
    final json = await _request('GET', '/v1/app/config', authenticated: false);
    return AccountAccess.fromJson(json);
  }

  Future<AccountUser?> restoreAccount() async {
    final token = await _storage.read(key: _tokenKey);
    if (token == null || token.isEmpty) return null;
    try {
      final json = await _request('GET', '/v1/account');
      return AccountUser.fromJson(json['user'] as Map<String, dynamic>);
    } on AccountException catch (error) {
      if (error.code == 'unauthorized' || error.code == 'account_suspended') {
        await _storage.delete(key: _tokenKey);
        return null;
      }
      rethrow;
    }
  }

  Future<AccountUser> login({
    required String email,
    required String password,
  }) => _authenticate('/v1/auth/login', {
    'email': email.trim(),
    'password': password,
  });

  Future<AccountUser> register({
    required String email,
    required String displayName,
    required String password,
  }) => _authenticate('/v1/auth/register', {
    'email': email.trim(),
    'displayName': displayName.trim(),
    'password': password,
  });

  Future<AccountUser> _authenticate(
    String path,
    Map<String, Object?> body,
  ) async {
    final json = await _request('POST', path, body: body, authenticated: false);
    await _storage.write(key: _tokenKey, value: json['token'] as String);
    return AccountUser.fromJson(json['user'] as Map<String, dynamic>);
  }

  Future<void> logout() async {
    try {
      await _request('POST', '/v1/auth/logout');
    } finally {
      await _storage.delete(key: _tokenKey);
    }
  }

  Future<DateTime?> uploadBackup(Map<String, Object?> data) async {
    final json = await _request(
      'PUT',
      '/v1/sync',
      body: {
        'data': data,
        'clientUpdatedAt': DateTime.now().toUtc().toIso8601String(),
      },
    );
    return DateTime.tryParse(json['serverUpdatedAt'] as String? ?? '');
  }

  Future<CloudBackup> downloadBackup() async {
    final json = await _request('GET', '/v1/sync');
    return CloudBackup.fromJson(json);
  }

  Future<Map<String, dynamic>> _request(
    String method,
    String path, {
    Map<String, Object?>? body,
    bool authenticated = true,
  }) async {
    if (!isConfigured) {
      throw const AccountException('尚未設定內容伺服器網址');
    }
    final token = authenticated ? await _storage.read(key: _tokenKey) : null;
    final uri = Uri.parse('$_contentApiUrl$path');
    late http.Response response;
    final headers = <String, String>{
      'Accept': 'application/json',
      if (body != null) 'Content-Type': 'application/json',
      if (token != null && token.isNotEmpty) 'Authorization': 'Bearer $token',
    };
    try {
      response = await switch (method) {
        'GET' => _client.get(uri, headers: headers),
        'POST' => _client.post(
          uri,
          headers: headers,
          body: body == null ? null : jsonEncode(body),
        ),
        'PUT' => _client.put(uri, headers: headers, body: jsonEncode(body)),
        _ => throw AccountException('不支援的請求方法：$method'),
      }.timeout(const Duration(seconds: 20));
    } catch (error) {
      if (error is AccountException) rethrow;
      throw const AccountException('無法連線至帳號服務，請檢查網路後再試');
    }
    Map<String, dynamic> json = {};
    if (response.body.isNotEmpty) {
      try {
        json = Map<String, dynamic>.from(jsonDecode(response.body) as Map);
      } catch (_) {
        throw AccountException('伺服器回應格式錯誤 (${response.statusCode})');
      }
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      if (response.statusCode == 401 && authenticated) {
        await _storage.delete(key: _tokenKey);
      }
      throw AccountException(
        json['message'] as String? ?? '伺服器處理失敗 (${response.statusCode})',
        code: json['error'] as String?,
      );
    }
    return json;
  }

  void dispose() {
    _client.close();
  }
}
