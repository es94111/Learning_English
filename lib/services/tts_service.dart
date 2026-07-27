import 'package:flutter_tts/flutter_tts.dart';

class TtsService {
  TtsService() {
    _tts.setLanguage('en-US');
    _tts.setVolume(1);
    _tts.setPitch(1);
  }

  final FlutterTts _tts = FlutterTts();

  Future<void> speak(String text, {double speed = 1.0}) async {
    await _tts.stop();
    final rate = switch (speed) {
      <= 0.8 => 0.34,
      >= 1.15 => 0.52,
      _ => 0.44,
    };
    await _tts.setSpeechRate(rate);
    await _tts.speak(text);
  }

  Future<void> stop() => _tts.stop();
}
