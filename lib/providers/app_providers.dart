import 'package:flutter/foundation.dart' show compute, debugPrint;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_riverpod/legacy.dart'
    show StateNotifier, StateNotifierProvider;

import '../data/app_database.dart';
import '../data/content_sync_mapper.dart';
import '../data/dialogue_content.dart';
import '../data/learning_repository.dart';
import '../data/models.dart';
import '../services/ai_assistant_service.dart';
import '../services/account_service.dart';
import '../services/backup_service.dart';
import '../services/content_sync_service.dart';
import '../services/speech_service.dart';
import '../services/tts_service.dart';

final databaseProvider = Provider<AppDatabase>((ref) => AppDatabase.instance);

final repositoryProvider = Provider<LearningRepository>(
  (ref) => LearningRepository(ref.watch(databaseProvider)),
);

final backupServiceProvider = Provider<BackupService>(
  (ref) => BackupService(ref.watch(repositoryProvider)),
);

final accountServiceProvider = Provider<AccountService>((ref) {
  final service = AccountService();
  ref.onDispose(service.dispose);
  return service;
});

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

final speechServiceProvider = Provider<SpeechService>((ref) {
  final service = SpeechService();
  ref.onDispose(service.dispose);
  return service;
});

final dialogueProgressProvider = FutureProvider.autoDispose<DialogueProgress>((
  ref,
) {
  return ref
      .watch(repositoryProvider)
      .loadDialogueProgress(primaryDialogueLesson.id);
});

final contentSyncServiceProvider = Provider<ContentSyncService>((ref) {
  final service = ContentSyncService();
  ref.onDispose(service.dispose);
  return service;
});

class AppState {
  const AppState({
    this.isLoading = true,
    this.settings = const AppSettings(),
    this.home = const HomeSnapshot(),
    this.hasAiApiKey = false,
    this.error,
    this.lastContentSyncAt,
  });

  final bool isLoading;
  final AppSettings settings;
  final HomeSnapshot home;
  final bool hasAiApiKey;
  final Object? error;
  final DateTime? lastContentSyncAt;

  AppState copyWith({
    bool? isLoading,
    AppSettings? settings,
    HomeSnapshot? home,
    bool? hasAiApiKey,
    Object? error,
    bool clearError = false,
    DateTime? lastContentSyncAt,
  }) => AppState(
    isLoading: isLoading ?? this.isLoading,
    settings: settings ?? this.settings,
    home: home ?? this.home,
    hasAiApiKey: hasAiApiKey ?? this.hasAiApiKey,
    error: clearError ? null : error ?? this.error,
    lastContentSyncAt: lastContentSyncAt ?? this.lastContentSyncAt,
  );
}

class AppController extends StateNotifier<AppState> {
  AppController(this._repository, this._credentialStore, this._syncService)
    : super(const AppState()) {
    initialize();
  }

  final LearningRepository _repository;
  final AiCredentialStore _credentialStore;
  final ContentSyncService _syncService;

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
      return;
    }
  }

  Future<int> syncContent() async {
    final rawItems = await _syncService.fetchPublishedContentRaw();
    // 內容目錄可能有數千筆，逐筆推導挖空/詞塊的 regex 運算量加總起來會卡住 UI
    // isolate（主執行緒）好幾秒，導致這段同步期間畫面完全無法點擊；丟到背景
    // isolate 執行就不會擋住手勢處理。
    final items = await compute(mapContentToLearningItems, rawItems);
    final added = await _repository.syncPublishedContent(items);
    final home = await _repository.getHomeSnapshot();
    state = state.copyWith(home: home, lastContentSyncAt: DateTime.now());
    return added;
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
    ref.watch(contentSyncServiceProvider),
  ),
);

class AccountState {
  const AccountState({
    this.isLoading = true,
    this.isBusy = false,
    this.access,
    this.user,
    this.lastSyncAt,
    this.error,
  });

  final bool isLoading;
  final bool isBusy;
  final AccountAccess? access;
  final AccountUser? user;
  final DateTime? lastSyncAt;
  final Object? error;

  bool get isSignedIn => user != null;

  AccountState copyWith({
    bool? isLoading,
    bool? isBusy,
    AccountAccess? access,
    AccountUser? user,
    DateTime? lastSyncAt,
    Object? error,
    bool clearUser = false,
    bool clearError = false,
  }) => AccountState(
    isLoading: isLoading ?? this.isLoading,
    isBusy: isBusy ?? this.isBusy,
    access: access ?? this.access,
    user: clearUser ? null : user ?? this.user,
    lastSyncAt: lastSyncAt ?? this.lastSyncAt,
    error: clearError ? null : error ?? this.error,
  );
}

class AccountController extends StateNotifier<AccountState> {
  AccountController(
    this._service,
    this._repository,
    this._backupService, {
    this.contentSync,
    this.onDataRestored,
  }) : super(const AccountState()) {
    initialize();
  }

  final AccountService _service;
  final LearningRepository _repository;
  final BackupService _backupService;
  final Future<void> Function()? contentSync;
  final Future<void> Function()? onDataRestored;

  /// 每次登入／重新開啟 App 時先套用伺服器上的最新個人資料。
  /// 新帳號尚未有備份是正常情況；網路失敗時則保留本機資料繼續使用。
  Future<DateTime?> _downloadLatestDataAfterAuthentication() async {
    final DateTime? syncedAt;
    try {
      final backup = await _service.downloadBackup();
      await _repository.importData(backup.data);
      syncedAt = backup.serverUpdatedAt ?? DateTime.now();
    } on AccountException catch (error) {
      if (error.code != 'backup_not_found') {
        debugPrint('下載備份失敗: ${error.code}');
      }
      return null;
    } catch (error) {
      debugPrint('下載備份失敗: $error');
      return null;
    }
    try {
      await onDataRestored?.call();
    } catch (error) {
      debugPrint('套用還原資料後的回呼失敗: $error');
    }
    return syncedAt;
  }

  /// Content is protected by the same login session as the account API. Wait
  /// for the first authenticated sync before exposing the signed-in shell so
  /// a fresh install does not open an empty practice screen.
  Future<void> _syncContentAfterAuthentication() async {
    final syncContent = contentSync;
    if (syncContent == null) return;
    try {
      await syncContent();
    } catch (_) {
      // Keep existing local content usable when the content server is offline.
    }
  }

  Future<void> initialize() async {
    if (!_service.isConfigured) {
      state = const AccountState(
        isLoading: false,
        error: AccountException('尚未設定內容伺服器網址'),
      );
      return;
    }
    try {
      final access = await _service.loadAccess();
      AccountUser? user;
      try {
        user = await _service.restoreAccount();
      } catch (_) {
        // 視為尚未登入；LoginScreen 會顯示錯誤並提供重試。
      }
      DateTime? lastSyncAt;
      if (user != null) {
        lastSyncAt = await _downloadLatestDataAfterAuthentication();
        await _syncContentAfterAuthentication();
      }
      state = AccountState(
        isLoading: false,
        access: access,
        user: user,
        lastSyncAt: lastSyncAt,
      );
    } catch (error) {
      state = AccountState(isLoading: false, error: error);
    }
  }

  Future<void> login({required String email, required String password}) async {
    state = state.copyWith(isBusy: true, clearError: true);
    try {
      final user = await _service.login(email: email, password: password);
      final lastSyncAt = await _downloadLatestDataAfterAuthentication();
      await _syncContentAfterAuthentication();
      state = state.copyWith(
        isBusy: false,
        user: user,
        lastSyncAt: lastSyncAt,
        clearError: true,
      );
    } catch (error) {
      state = state.copyWith(isBusy: false, error: error);
      rethrow;
    }
  }

  Future<void> register({
    required String email,
    required String displayName,
    required String password,
  }) async {
    state = state.copyWith(isBusy: true, clearError: true);
    try {
      final user = await _service.register(
        email: email,
        displayName: displayName,
        password: password,
      );
      final lastSyncAt = await _downloadLatestDataAfterAuthentication();
      await _syncContentAfterAuthentication();
      state = state.copyWith(
        isBusy: false,
        user: user,
        lastSyncAt: lastSyncAt,
        clearError: true,
      );
    } catch (error) {
      state = state.copyWith(isBusy: false, error: error);
      rethrow;
    }
  }

  Future<void> logout() async {
    state = state.copyWith(isBusy: true, clearError: true);
    try {
      await _service.logout();
      state = state.copyWith(isBusy: false, clearUser: true, clearError: true);
    } catch (error) {
      state = state.copyWith(isBusy: false, clearUser: true, error: error);
      rethrow;
    }
  }

  Future<DateTime?> uploadBackup() async {
    if (!state.isSignedIn) throw const AccountException('請先登入');
    state = state.copyWith(isBusy: true, clearError: true);
    try {
      final updatedAt = await _service.uploadBackup(
        await _repository.exportData(),
      );
      state = state.copyWith(
        isBusy: false,
        lastSyncAt: updatedAt ?? DateTime.now(),
        clearError: true,
      );
      return updatedAt;
    } catch (error) {
      state = state.copyWith(isBusy: false, error: error);
      rethrow;
    }
  }

  Future<CloudBackup> downloadBackup() async {
    if (!state.isSignedIn) throw const AccountException('請先登入');
    state = state.copyWith(isBusy: true, clearError: true);
    try {
      final backup = await _service.downloadBackup();
      await _backupService.createBackupFile();
      await _repository.importData(backup.data);
      await onDataRestored?.call();
      state = state.copyWith(
        isBusy: false,
        lastSyncAt: backup.serverUpdatedAt ?? DateTime.now(),
        clearError: true,
      );
      return backup;
    } catch (error) {
      state = state.copyWith(isBusy: false, error: error);
      rethrow;
    }
  }
}

final accountControllerProvider =
    StateNotifierProvider<AccountController, AccountState>(
      (ref) => AccountController(
        ref.watch(accountServiceProvider),
        ref.watch(repositoryProvider),
        ref.watch(backupServiceProvider),
        contentSync: () =>
            ref.read(appControllerProvider.notifier).syncContent(),
        onDataRestored: () =>
            ref.read(appControllerProvider.notifier).reloadAfterImport(),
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
