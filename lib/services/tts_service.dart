import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:http/http.dart' as http;
import 'package:just_audio/just_audio.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

import 'account_service.dart' show accountTokenStorageKey;

class TtsService {
  TtsService({
    http.Client? client,
    String? contentApiUrl,
    FlutterSecureStorage? storage,
  }) : _client = client ?? http.Client(),
       _contentApiUrl = (contentApiUrl ?? _configuredApiUrl).replaceAll(
         RegExp(r'/$'),
         '',
       ),
       _storage = storage ?? const FlutterSecureStorage() {
    _tts.setLanguage('en-US');
    _tts.setVolume(1);
    _tts.setPitch(1);
  }

  static const String _configuredApiUrl = 'https://aie.shao.one/';

  final FlutterTts _tts = FlutterTts();
  final AudioPlayer _audioPlayer = AudioPlayer();
  final http.Client _client;
  final String _contentApiUrl;
  final FlutterSecureStorage _storage;

  Future<Map<String, String>> _authHeaders() async {
    String? token;
    try {
      token = await _storage.read(key: accountTokenStorageKey);
    } catch (_) {
      token = null;
    }
    return token == null || token.isEmpty
        ? const {}
        : {'Authorization': 'Bearer $token'};
  }

  /// True when [uri] points at our own content API rather than, e.g., a
  /// presigned S3 download URL — the app's session token must only ever be
  /// sent to our API, never to a third-party storage host.
  bool _isApiHost(Uri uri) => uri.host == Uri.parse(_contentApiUrl).host;

  Future<void> speak(
    String text, {
    double speed = 1.0,
    bool preferDevice = false,
  }) async {
    await stop();
    if (!preferDevice && _contentApiUrl.isNotEmpty) {
      try {
        await _speakCachedAudio(text, speed);
        return;
      } catch (e, st) {
        // 離線、尚未預先合成或校驗失敗時，保留裝置 TTS 備援。
        debugPrint('[TTS] 雲端語音失敗，回退裝置 TTS: $e\n$st');
      }
    }
    await _speakWithDeviceTts(text, speed);
  }

  Future<void> _speakCachedAudio(String text, double speed) async {
    // 不帶 voice 篩選：伺服器只要這段文字有任一筆已完成的語音就會回傳，
    // 不管伺服器端 TTS 供應商/語音相關環境變數後來怎麼改，都不會找不到。
    final resolveUri = Uri.parse(
      '$_contentApiUrl/v1/audio/resolve',
    ).replace(queryParameters: {'text': text});
    final metadataResponse = await _client
        .get(resolveUri, headers: await _authHeaders())
        .timeout(const Duration(seconds: 8));
    if (metadataResponse.statusCode != 200) {
      throw HttpException(
        'Audio resolve failed (${metadataResponse.statusCode})',
        uri: resolveUri,
      );
    }
    final metadata = jsonDecode(metadataResponse.body) as Map<String, dynamic>;
    final url = Uri.parse(metadata['url']! as String);
    final expectedSha = metadata['sha256']! as String;
    final mimeType = metadata['mimeType'] as String? ?? 'audio/mpeg';
    final cacheFile = await _cacheFile(expectedSha, mimeType);
    if (!await cacheFile.exists()) {
      final audioHeaders = _isApiHost(url)
          ? await _authHeaders()
          : const <String, String>{};
      final audioResponse = await _client
          .get(url, headers: audioHeaders)
          .timeout(const Duration(seconds: 30));
      if (audioResponse.statusCode != 200) {
        throw HttpException(
          'Audio download failed (${audioResponse.statusCode})',
          uri: url,
        );
      }
      final actualSha = sha256.convert(audioResponse.bodyBytes).toString();
      if (actualSha != expectedSha) {
        throw const FormatException('Audio SHA-256 mismatch');
      }
      final temporary = File('${cacheFile.path}.part');
      await temporary.writeAsBytes(audioResponse.bodyBytes, flush: true);
      await temporary.rename(cacheFile.path);
    }

    await _audioPlayer.setFilePath(cacheFile.path);
    await _audioPlayer.setSpeed(speed.clamp(0.5, 2.0));
    await _audioPlayer.play();
  }

  Future<File> _cacheFile(String sha, String mimeType) async {
    final root = await getApplicationSupportDirectory();
    final directory = Directory(p.join(root.path, 'audio_cache'));
    await directory.create(recursive: true);
    final extension = mimeType == 'audio/wav' ? 'wav' : 'mp3';
    return File(p.join(directory.path, '$sha.$extension'));
  }

  Future<void> _speakWithDeviceTts(String text, double speed) async {
    final rate = switch (speed) {
      <= 0.8 => 0.34,
      >= 1.15 => 0.52,
      _ => 0.44,
    };
    await _tts.setSpeechRate(rate);
    await _tts.speak(text);
  }

  Future<void> stop() async {
    await _audioPlayer.stop();
    await _tts.stop();
  }

  Future<void> dispose() async {
    await stop();
    await _audioPlayer.dispose();
    _client.close();
  }
}
