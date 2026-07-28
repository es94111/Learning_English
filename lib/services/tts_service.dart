import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:http/http.dart' as http;
import 'package:just_audio/just_audio.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';

class TtsService {
  TtsService({http.Client? client, String? contentApiUrl, String? voice})
    : _client = client ?? http.Client(),
      _contentApiUrl = (contentApiUrl ?? _configuredApiUrl).replaceAll(
        RegExp(r'/$'),
        '',
      ),
      _voice = voice ?? _configuredVoice {
    _tts.setLanguage('en-US');
    _tts.setVolume(1);
    _tts.setPitch(1);
  }

  static const String _configuredApiUrl = String.fromEnvironment(
    'CONTENT_API_URL',
  );
  static const String _configuredVoice = String.fromEnvironment(
    'CONTENT_AUDIO_VOICE',
    defaultValue: 'marin',
  );

  final FlutterTts _tts = FlutterTts();
  final AudioPlayer _audioPlayer = AudioPlayer();
  final http.Client _client;
  final String _contentApiUrl;
  final String _voice;

  Future<void> speak(String text, {double speed = 1.0}) async {
    await stop();
    if (_contentApiUrl.isNotEmpty) {
      try {
        await _speakCachedAudio(text, speed);
        return;
      } catch (_) {
        // 離線、尚未預先合成或校驗失敗時，保留裝置 TTS 備援。
      }
    }
    await _speakWithDeviceTts(text, speed);
  }

  Future<void> _speakCachedAudio(String text, double speed) async {
    final resolveUri = Uri.parse(
      '$_contentApiUrl/v1/audio/resolve',
    ).replace(queryParameters: {'text': text, 'voice': _voice});
    final metadataResponse = await _client
        .get(resolveUri)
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
      final audioResponse = await _client
          .get(url)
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
