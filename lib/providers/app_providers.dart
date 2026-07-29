import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/app_database.dart';
import '../data/learning_repository.dart';
import '../data/models.dart';
import '../services/ai_assistant_service.dart';
import '../services/backup_service.dart';
import '../services/tts_service.dart';

final databaseProvider = Provider<AppDatabase>((ref) => AppDatabase.instance);

final repositoryProvider = Provider<LearningRepository>(
  (ref) => LearningRepository(ref.watch(databaseProvider)),
);

final backupServiceProvider = Provider<BackupService>(
  (ref) => BackupService(ref.watch(repositoryProvider)),
);

final aiCredentialStoreProvider = Provider<AiCredentialStore>(
  (ref) => SecureAiCredentialStore(),
);

final aiAssistantServiceProvider = Provider<AiAssistantService>((ref) {
  final service = AiAssistantService(
    credentialStore: ref.watch(aiCredentialStoreProvider),
  );
  ref.onDispose(service.dispose);
  return service;
});

final ttsServiceProvider = Provider<TtsService>((ref) {
  final service = TtsService();
  ref.onDispose(() {
    service.dispose();
  });
  return service;
});

class AppState {
  const AppState({
    this.isLoading = true,
    this.settings = const AppSettings(),
    this.home = const HomeSnapshot(),
    this.hasAiApiKey = false,
    this.error,
  });

  final bool isLoading;
  final AppSettings settings;
  final HomeSnapshot home;
  final bool hasAiApiKey;
  final Object? error;

  AppState copyWith({
    bool? isLoading,
    AppSettings? settings,
    HomeSnapshot? home,
    bool? hasAiApiKey,
    Object? error,
    bool clearError = false,
  }) => AppState(
    isLoading: isLoading ?? this.isLoading,
    settings: settings ?? this.settings,
    home: home ?? this.home,
    hasAiApiKey: hasAiApiKey ?? this.hasAiApiKey,
    error: clearError ? null : error ?? this.error,
  );
}

class AppController extends StateNotifier<AppState> {
  AppController(this._repository, this._credentialStore)
    : super(const AppState()) {
    initialize();
  }

  final LearningRepository _repository;
  final AiCredentialStore _credentialStore;

  Future<void> initialize() async {
    try {
      await _repository.initialize();
      final settings = await _repository.loadSettings();
      final home = await _repository.getHomeSnapshot();
      final hasAiApiKey = await _credentialStore.hasApiKey(settings.aiProvider);
      state = AppState(
        isLoading: false,
        settings: settings,
        home: home,
        hasAiApiKey: hasAiApiKey,
      );
    } catch (error) {
      state = state.copyWith(isLoading: false, error: error);
    }
  }

  Future<void> completeOnboarding({
    required String level,
    required int dailyGoal,
  }) async {
    final settings = state.settings.copyWith(
      onboardingDone: true,
      level: level,
      dailyGoal: dailyGoal,
    );
    await updateSettings(settings);
  }

  Future<void> updateSettings(AppSettings settings) async {
    await _repository.saveSettings(settings);
    final hasAiApiKey = await _credentialStore.hasApiKey(settings.aiProvider);
    state = state.copyWith(
      settings: settings,
      hasAiApiKey: hasAiApiKey,
      clearError: true,
    );
    await refresh();
  }

  Future<void> updateAiConfiguration({
    required AppSettings settings,
    String? apiKey,
    bool removeApiKey = false,
  }) async {
    if (removeApiKey) {
      await _credentialStore.clearApiKey(settings.aiProvider);
    } else if (apiKey != null && apiKey.trim().isNotEmpty) {
      await _credentialStore.saveApiKey(settings.aiProvider, apiKey);
    }
    await updateSettings(settings);
  }

  Future<void> refresh() async {
    final home = await _repository.getHomeSnapshot();
    state = state.copyWith(home: home, clearError: true);
  }

  Future<void> reloadAfterImport() async {
    final settings = await _repository.loadSettings();
    final home = await _repository.getHomeSnapshot();
    final hasAiApiKey = await _credentialStore.hasApiKey(settings.aiProvider);
    state = AppState(
      isLoading: false,
      settings: settings,
      home: home,
      hasAiApiKey: hasAiApiKey,
    );
  }

  Future<void> clearAllData() async {
    await _credentialStore.clearAll();
    await _repository.clearUserData();
    await initialize();
  }
}

final appControllerProvider = StateNotifierProvider<AppController, AppState>(
  (ref) => AppController(
    ref.watch(repositoryProvider),
    ref.watch(aiCredentialStoreProvider),
  ),
);

final allItemsProvider = FutureProvider.autoDispose<List<LearningItem>>(
  (ref) => ref.watch(repositoryProvider).getAllItems(),
);

final favoritesProvider = FutureProvider.autoDispose<List<LearningItem>>(
  (ref) => ref.watch(repositoryProvider).getFavorites(),
);

final mistakesProvider = FutureProvider.autoDispose<List<MistakeEntry>>(
  (ref) => ref.watch(repositoryProvider).getMistakes(),
);

final statsProvider = FutureProvider.autoDispose<StatsSnapshot>(
  (ref) => ref.watch(repositoryProvider).getStats(),
);
