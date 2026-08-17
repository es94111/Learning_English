package one.shao.learning_english

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    companion object {
        private const val SPEECH_CHANNEL = "one.shao.learning_english/speech"
        private const val SPEECH_EVENTS_CHANNEL = "one.shao.learning_english/speech_events"
        private const val RECORD_AUDIO_REQUEST = 4101
    }

    private var speechRecognizer: SpeechRecognizer? = null
    private var speechEvents: EventChannel.EventSink? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)

        EventChannel(flutterEngine.dartExecutor.binaryMessenger, SPEECH_EVENTS_CHANNEL)
            .setStreamHandler(object : EventChannel.StreamHandler {
                override fun onListen(arguments: Any?, events: EventChannel.EventSink?) {
                    speechEvents = events
                }

                override fun onCancel(arguments: Any?) {
                    speechEvents = null
                }
            })

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, SPEECH_CHANNEL)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "start" -> {
                        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                            requestPermissions(
                                arrayOf(Manifest.permission.RECORD_AUDIO),
                                RECORD_AUDIO_REQUEST,
                            )
                            result.error("permission", "需要麥克風權限才能進行口說練習", null)
                        } else {
                            startSpeech(call.argument<String>("locale") ?: "en-US")
                            result.success(null)
                        }
                    }

                    "stop" -> {
                        speechRecognizer?.stopListening()
                        result.success(null)
                    }

                    else -> result.notImplemented()
                }
            }
    }

    private fun startSpeech(locale: String) {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            speechEvents?.success(
                mapOf("type" to "error", "message" to "此裝置沒有可用的語音辨識服務"),
            )
            return
        }

        speechRecognizer?.destroy()
        speechRecognizer = SpeechRecognizer.createSpeechRecognizer(this).also { recognizer ->
            recognizer.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {
                    speechEvents?.success(mapOf("type" to "ready"))
                }

                override fun onBeginningOfSpeech() {
                    speechEvents?.success(mapOf("type" to "speaking"))
                }

                override fun onRmsChanged(rmsdB: Float) = Unit

                override fun onBufferReceived(buffer: ByteArray?) = Unit

                override fun onEndOfSpeech() {
                    speechEvents?.success(mapOf("type" to "ended"))
                }

                override fun onError(error: Int) {
                    speechEvents?.success(
                        mapOf("type" to "error", "message" to "語音辨識沒有聽清楚，請再試一次（$error）"),
                    )
                }

                override fun onResults(results: Bundle?) {
                    val text = results
                        ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()
                        .orEmpty()
                    speechEvents?.success(mapOf("type" to "result", "text" to text))
                }

                override fun onPartialResults(partialResults: Bundle?) {
                    val text = partialResults
                        ?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                        ?.firstOrNull()
                        .orEmpty()
                    if (text.isNotEmpty()) {
                        speechEvents?.success(mapOf("type" to "partial", "text" to text))
                    }
                }

                override fun onEvent(eventType: Int, params: Bundle?) = Unit
            })
        }

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, locale)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
        }
        speechRecognizer?.startListening(intent)
        speechEvents?.success(mapOf("type" to "started"))
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == RECORD_AUDIO_REQUEST &&
            grantResults.firstOrNull() != PackageManager.PERMISSION_GRANTED
        ) {
            speechEvents?.success(mapOf("type" to "error", "message" to "未取得麥克風權限，已切換為鍵盤模式"))
        }
    }

    override fun onDestroy() {
        speechRecognizer?.destroy()
        speechRecognizer = null
        super.onDestroy()
    }
}
