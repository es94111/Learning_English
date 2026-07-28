import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/app_database.dart';
import '../data/learning_repository.dart';
import '../data/models.dart';
import '../services/backup_service.dart';
import '../services/tts_service.dart';

final databaseProvider = Provider<AppDatabase>((ref) => AppDatabase.instance);

final repositoryProvider = Provider<LearningRepository>(
  (ref) => LearningRepository(ref.watch(databaseProvider)),
);

final backupServiceProvider = Provider<BackupService>(
  (ref) => BackupService(ref.watch(repositoryProvider)),
);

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
    this.error,
  });

  final bool isLoading;
  final AppSettings settings;
  final HomeSnapshot home;
  final Object? error;

  AppState copyWith({
    bool? isLoading,
    AppSettings? settings,
    HomeSnapshot? home,
    Object? error,
    bool clearError = false,
  }) => AppState(
    isLoading: isLoading ?? this.isLoading,
    settings: settings ?? this.settings,
    home: home ?? this.home,
    error: clearError ? null : error ?? this.error,
  );
}

class AppController extends StateNotifier<AppState> {
  AppController(this._repository) : super(const AppState()) {
    initialize();
  }

  final LearningRepository _repository;

  Future<void> initialize() async {
    try {
      await _repository.initialize();
      final settings = await _repository.loadSettings();
      final home = await _repository.getHomeSnapshot();
      state = AppState(isLoading: false, settings: settings, home: home);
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
    state = state.copyWith(settings: settings, clearError: true);
    await refresh();
  }

  Future<void> refresh() async {
    final home = await _repository.getHomeSnapshot();
    state = state.copyWith(home: home, clearError: true);
  }

  Future<void> reloadAfterImport() async {
    final settings = await _repository.loadSettings();
    final home = await _repository.getHomeSnapshot();
    state = AppState(isLoading: false, settings: settings, home: home);
  }

  Future<void> clearAllData() async {
    await _repository.clearUserData();
    await initialize();
  }
}

final appControllerProvider = StateNotifierProvider<AppController, AppState>(
  (ref) => AppController(ref.watch(repositoryProvider)),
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
