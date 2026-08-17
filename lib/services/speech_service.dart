import 'package:flutter/services.dart';

class SpeechEvent {
  const SpeechEvent({required this.type, this.text, this.message});

  final String type;
  final String? text;
  final String? message;

  factory SpeechEvent.fromMap(Object? value) {
    final map = value is Map
        ? Map<String, Object?>.from(value)
        : const <String, Object?>{};
    return SpeechEvent(
      type: map['type'] as String? ?? 'unknown',
      text: map['text'] as String?,
      message: map['message'] as String?,
    );
  }
}

/// Android 裝置語音辨識的薄封裝；沒有辨識服務時，畫面會保留鍵盤模式作為備援。
class SpeechService {
  static const _methodChannel = MethodChannel(
    'one.shao.learning_english/speech',
  );
  static const _eventChannel = EventChannel(
    'one.shao.learning_english/speech_events',
  );

  Stream<SpeechEvent> get events =>
      _eventChannel.receiveBroadcastStream().map(SpeechEvent.fromMap);

  Future<void> startListening({String locale = 'en-US'}) async {
    await _methodChannel.invokeMethod<void>('start', {'locale': locale});
  }

  Future<void> stopListening() async {
    await _methodChannel.invokeMethod<void>('stop');
  }

  Future<void> dispose() async {
    try {
      await stopListening();
    } on PlatformException {
      // App 結束時沒有原生辨識器也可以安全忽略。
    }
  }
}
