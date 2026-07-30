import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../core/app_theme.dart';
import '../data/models.dart';
import '../providers/app_providers.dart';

class SettingsScreen extends ConsumerStatefulWidget {
  const SettingsScreen({super.key});

  @override
  ConsumerState<SettingsScreen> createState() => _SettingsScreenState();
}

class _SettingsScreenState extends ConsumerState<SettingsScreen> {
  bool _busy = false;

  Future<void> _run(
    Future<String?> Function() action, {
    required String success,
  }) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final detail = await action();
      if (!mounted || detail == null) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(detail.isEmpty ? success : detail)),
      );
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text('操作失敗：$error')));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _export() => _run(() async {
    final path = await ref.read(backupServiceProvider).exportAndShare();
    return '備份已建立：$path';
  }, success: '備份已建立');

  Future<void> _import() async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('還原學習資料？'),
        content: const Text('目前資料會先自動備份，再以選取的檔案完整取代。若檔案無效，原資料不會被改動。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('選擇備份檔'),
          ),
        ],
      ),
    );
    if (confirm != true) return;
    await _run(() async {
      final imported = await ref.read(backupServiceProvider).pickAndImport();
      if (!imported) return null;
      await ref.read(appControllerProvider.notifier).reloadAfterImport();
      ref.invalidate(allItemsProvider);
      ref.invalidate(favoritesProvider);
      ref.invalidate(mistakesProvider);
      ref.invalidate(statsProvider);
      return '';
    }, success: '資料已完整還原');
  }

  Future<void> _clear() async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        icon: const Icon(
          Icons.warning_amber_rounded,
          color: AppTheme.coral,
          size: 38,
        ),
        title: const Text('清除全部本機資料？'),
        content: const Text('所有進度、收藏、錯題與設定都會刪除，且無法復原。建議先匯出備份。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: AppTheme.coral),
            onPressed: () => Navigator.pop(context, true),
            child: const Text('確定清除'),
          ),
        ],
      ),
    );
    if (confirm != true) return;
    setState(() => _busy = true);
    try {
      await ref.read(appControllerProvider.notifier).clearAllData();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _openAiConfiguration(AppSettings settings) async {
    await showDialog<void>(
      context: context,
      builder: (context) => _AiProviderDialog(settings: settings),
    );
  }

  Future<void> _setAiEnabled(
    AppSettings settings,
    bool enabled,
    bool hasApiKey,
  ) async {
    if (enabled && !hasApiKey) {
      await _openAiConfiguration(settings);
      return;
    }
    await ref
        .read(appControllerProvider.notifier)
        .updateSettings(settings.copyWith(aiEnabled: enabled));
  }

  Future<void> _syncContent() => _run(() async {
    final added = await ref.read(appControllerProvider.notifier).syncContent();
    ref.invalidate(allItemsProvider);
    return added > 0 ? '已同步，新增 $added 筆內容' : '已是最新內容';
  }, success: '內容已同步');

  Future<void> _uploadCloudBackup() async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('上傳目前學習資料？'),
        content: const Text('伺服器上的舊備份會被這台裝置的最新資料取代。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('上傳備份'),
          ),
        ],
      ),
    );
    if (confirm != true) return;
    await _run(() async {
      await ref.read(accountControllerProvider.notifier).uploadBackup();
      return '';
    }, success: '學習資料已安全上傳');
  }

  Future<void> _downloadCloudBackup() async {
    final confirm = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('下載並還原雲端備份？'),
        content: const Text('這台裝置的資料會先自動建立本機備份，再以伺服器上的版本完整取代。'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('取消'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('下載並還原'),
          ),
        ],
      ),
    );
    if (confirm != true) return;
    await _run(() async {
      final backup = await ref
          .read(accountControllerProvider.notifier)
          .downloadBackup();
      await ref.read(appControllerProvider.notifier).reloadAfterImport();
      ref.invalidate(allItemsProvider);
      ref.invalidate(favoritesProvider);
      ref.invalidate(mistakesProvider);
      ref.invalidate(statsProvider);
      return '已還原雲端備份 v${backup.revision}';
    }, success: '雲端資料已還原');
  }

  Future<void> _logoutAccount() => _run(() async {
    await ref.read(accountControllerProvider.notifier).logout();
    return '';
  }, success: '已登出帳號，本機學習資料仍保留');

  @override
  Widget build(BuildContext context) {
    final appState = ref.watch(appControllerProvider);
    final accountState = ref.watch(accountControllerProvider);
    final settings = appState.settings;
    final controller = ref.read(appControllerProvider.notifier);
    return Scaffold(
      appBar: AppBar(
        title: const Text('設定'),
        actions: [
          if (_busy)
            const Padding(
              padding: EdgeInsets.only(right: 18),
              child: SizedBox(
                width: 20,
                height: 20,
                child: CircularProgressIndicator(strokeWidth: 2),
              ),
            ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 6, 16, 36),
        children: [
          const _SettingsHeader('學習偏好'),
          Card(
            child: Column(
              children: [
                ListTile(
                  leading: const Icon(Icons.track_changes_rounded),
                  title: const Text('每日目標'),
                  subtitle: Text('${settings.dailyGoal} 題'),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                  child: Slider(
                    value: settings.dailyGoal.toDouble(),
                    min: 10,
                    max: 40,
                    divisions: 6,
                    label: '${settings.dailyGoal} 題',
                    onChanged: _busy
                        ? null
                        : (value) => controller.updateSettings(
                            settings.copyWith(dailyGoal: value.round()),
                          ),
                  ),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: const Icon(Icons.format_list_numbered_rounded),
                  title: const Text('一次練習題數'),
                  subtitle: Text('${settings.sessionSize} 題'),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                  child: Slider(
                    value: settings.sessionSize.toDouble(),
                    min: 5,
                    max: 40,
                    divisions: 7,
                    label: '${settings.sessionSize} 題',
                    onChanged: _busy
                        ? null
                        : (value) {
                            final size = value.round();
                            // 新詞數不可超過 session 題數，自動收斂。
                            final newWords = settings.newWordsPerSession
                                .clamp(0, size);
                            controller.updateSettings(
                              settings.copyWith(
                                sessionSize: size,
                                newWordsPerSession: newWords,
                              ),
                            );
                          },
                  ),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: const Icon(Icons.auto_awesome_outlined),
                  title: const Text('每次新單字數'),
                  subtitle: Text('${settings.newWordsPerSession} 題'),
                ),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 0, 16, 10),
                  child: Slider(
                    value: math.min(
                      settings.newWordsPerSession.toDouble(),
                      settings.sessionSize.toDouble(),
                    ),
                    min: 0,
                    max: settings.sessionSize.toDouble(),
                    divisions: settings.sessionSize,
                    label: '${settings.newWordsPerSession} 題',
                    onChanged: _busy
                        ? null
                        : (value) => controller.updateSettings(
                            settings.copyWith(
                              newWordsPerSession: value.round().clamp(
                                0,
                                settings.sessionSize,
                              ),
                            ),
                          ),
                  ),
                ),
                const Divider(height: 1),
                ListTile(
                  leading: const Icon(Icons.school_outlined),
                  title: const Text('內容程度'),
                  trailing: DropdownButton<String>(
                    value: settings.level,
                    underline: const SizedBox.shrink(),
                    items: const [
                      DropdownMenuItem(value: 'A1–A2', child: Text('A1–A2')),
                      DropdownMenuItem(value: 'A2–B1', child: Text('A2–B1')),
                      DropdownMenuItem(value: 'B1–B2', child: Text('B1–B2')),
                    ],
                    onChanged: _busy
                        ? null
                        : (value) {
                            if (value != null) {
                              controller.updateSettings(
                                settings.copyWith(level: value),
                              );
                            }
                          },
                  ),
                ),
                SwitchListTile(
                  secondary: const Icon(Icons.lightbulb_outline_rounded),
                  title: const Text('顯示提示按鈕'),
                  subtitle: const Text('使用提示會影響下次複習間隔'),
                  value: settings.hintsEnabled,
                  onChanged: _busy
                      ? null
                      : (value) => controller.updateSettings(
                          settings.copyWith(hintsEnabled: value),
                        ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),
          const _SettingsHeader('音訊'),
          Card(
            child: Column(
              children: [
                SwitchListTile(
                  secondary: const Icon(Icons.volume_up_rounded),
                  title: const Text('題目自動播放'),
                  subtitle: const Text('使用已安裝的裝置英文語音'),
                  value: settings.autoPlay,
                  onChanged: _busy
                      ? null
                      : (value) => controller.updateSettings(
                          settings.copyWith(autoPlay: value),
                        ),
                ),
                const Divider(height: 1),
                Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        '預設播放速度',
                        style: TextStyle(fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: 12),
                      SegmentedButton<double>(
                        segments: const [
                          ButtonSegment(value: 0.75, label: Text('慢速')),
                          ButtonSegment(value: 1.0, label: Text('正常')),
                          ButtonSegment(value: 1.2, label: Text('實際')),
                        ],
                        selected: {settings.playbackSpeed},
                        onSelectionChanged: _busy
                            ? null
                            : (value) => controller.updateSettings(
                                settings.copyWith(playbackSpeed: value.first),
                              ),
                      ),
                    ],
                  ),
                ),
                const Divider(height: 1),
                Padding(
                  padding: const EdgeInsets.all(16),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        '語音來源',
                        style: TextStyle(fontWeight: FontWeight.w700),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        settings.ttsSource == TtsSource.cloud
                            ? '優先下載並快取伺服器合成的 AI 語音，找不到時自動改用裝置語音'
                            : '一律使用裝置內建語音，不連線伺服器',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                      const SizedBox(height: 12),
                      SegmentedButton<TtsSource>(
                        segments: [
                          ButtonSegment(
                            value: TtsSource.cloud,
                            label: Text(TtsSource.cloud.label),
                          ),
                          ButtonSegment(
                            value: TtsSource.device,
                            label: Text(TtsSource.device.label),
                          ),
                        ],
                        selected: {settings.ttsSource},
                        onSelectionChanged: _busy
                            ? null
                            : (value) => controller.updateSettings(
                                settings.copyWith(ttsSource: value.first),
                              ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),
          const _SettingsHeader('AI 助教'),
          Card(
            child: Column(
              children: [
                SwitchListTile(
                  secondary: const Icon(Icons.auto_awesome_rounded),
                  title: const Text('啟用 AI 問答'),
                  subtitle: const Text('只在你主動提問時連線，核心練習不受影響'),
                  value: settings.aiEnabled && appState.hasAiApiKey,
                  onChanged: _busy
                      ? null
                      : (value) => _setAiEnabled(
                          settings,
                          value,
                          appState.hasAiApiKey,
                        ),
                ),
                const Divider(height: 1),
                ListTile(
                  enabled: !_busy,
                  leading: const Icon(Icons.hub_outlined),
                  title: const Text('AI API 提供者'),
                  subtitle: Text(
                    '${settings.aiProvider.label} · ${settings.aiModel}\n'
                    '${appState.hasAiApiKey ? 'API 金鑰已安全儲存' : '尚未設定 API 金鑰'}',
                  ),
                  isThreeLine: true,
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: () => _openAiConfiguration(settings),
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),
          const _SettingsHeader('學習內容'),
          Card(
            child: ListTile(
              enabled: !_busy,
              leading: const Icon(Icons.library_books_outlined),
              title: const Text('立即更新學習內容'),
              subtitle: Text(
                appState.lastContentSyncAt == null
                    ? '開啟 App 時會自動嘗試更新，尚未同步過'
                    : '上次更新：'
                          '${DateFormat('yyyy-MM-dd HH:mm').format(appState.lastContentSyncAt!)}',
              ),
              trailing: const Icon(Icons.chevron_right_rounded),
              onTap: _syncContent,
            ),
          ),
          const SizedBox(height: 24),
          const _SettingsHeader('帳號與同步'),
          Card(
            // 進入 MainShell 前一定已通過 LoginScreen 的登入關卡，
            // 所以這裡的 accountState 必為已登入狀態。
            child: Column(
              children: [
                ListTile(
                  leading: const CircleAvatar(
                    child: Icon(Icons.person_outline_rounded),
                  ),
                  title: Text(accountState.user!.displayName),
                  subtitle: Text(accountState.user!.email),
                ),
                const Divider(height: 1),
                ListTile(
                  enabled: !_busy && !accountState.isBusy,
                  leading: const Icon(Icons.cloud_upload_outlined),
                  title: const Text('上傳學習備份'),
                  subtitle: const Text('以這台裝置的資料更新伺服器備份'),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: _uploadCloudBackup,
                ),
                const Divider(height: 1),
                ListTile(
                  enabled: !_busy && !accountState.isBusy,
                  leading: const Icon(Icons.cloud_download_outlined),
                  title: const Text('下載並還原備份'),
                  subtitle: const Text('還原前會先保留目前的本機備份'),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: _downloadCloudBackup,
                ),
                const Divider(height: 1),
                ListTile(
                  enabled: !_busy && !accountState.isBusy,
                  leading: const Icon(Icons.logout_rounded),
                  title: const Text('登出帳號'),
                  subtitle: const Text('登出後需要重新登入才能繼續使用'),
                  onTap: _logoutAccount,
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),
          const _SettingsHeader('資料與隱私'),
          Card(
            child: Column(
              children: [
                ListTile(
                  enabled: !_busy,
                  leading: const Icon(Icons.ios_share_rounded),
                  title: const Text('匯出資料'),
                  subtitle: const Text('建立 JSON 備份並開啟系統分享'),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: _export,
                ),
                const Divider(height: 1),
                ListTile(
                  enabled: !_busy,
                  leading: const Icon(Icons.settings_backup_restore_rounded),
                  title: const Text('從備份還原'),
                  subtitle: const Text('匯入前會先建立目前資料的備份'),
                  trailing: const Icon(Icons.chevron_right_rounded),
                  onTap: _import,
                ),
                const Divider(height: 1),
                ListTile(
                  enabled: !_busy,
                  leading: const Icon(
                    Icons.delete_forever_outlined,
                    color: AppTheme.coral,
                  ),
                  title: const Text(
                    '清除全部本機資料',
                    style: TextStyle(color: AppTheme.coral),
                  ),
                  subtitle: const Text('進度、收藏、錯題與設定'),
                  onTap: _clear,
                ),
              ],
            ),
          ),
          const SizedBox(height: 18),
          Card(
            color: AppTheme.mint,
            child: Padding(
              padding: const EdgeInsets.all(18),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  const Icon(
                    Icons.lock_outline_rounded,
                    color: AppTheme.forest,
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      settings.aiEnabled && appState.hasAiApiKey
                          ? '只有你主動同步時，學習備份才會上傳；只有你主動詢問時，當前學習內容與問題才會傳給 ${settings.aiProvider.label}。API 金鑰只保存在裝置安全儲存區。'
                          : '核心練習與進度仍保存在裝置上；只有你主動同步時才會上傳學習備份。App 不要求聯絡人、位置、相簿或麥克風權限。',
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 22),
          Center(
            child: Text(
              'RecallLoop MVP · 內容版本 1',
              style: Theme.of(context).textTheme.bodySmall,
            ),
          ),
        ],
      ),
    );
  }
}

class _AiProviderDialog extends ConsumerStatefulWidget {
  const _AiProviderDialog({required this.settings});

  final AppSettings settings;

  @override
  ConsumerState<_AiProviderDialog> createState() => _AiProviderDialogState();
}

class _AiProviderDialogState extends ConsumerState<_AiProviderDialog> {
  final _formKey = GlobalKey<FormState>();
  late AiProvider _provider;
  late final TextEditingController _baseUrlController;
  late final TextEditingController _modelController;
  final _apiKeyController = TextEditingController();
  bool _obscureApiKey = true;
  bool _hasStoredKey = false;
  bool _removeStoredKey = false;
  bool _working = false;
  String? _status;
  bool _statusIsError = false;

  @override
  void initState() {
    super.initState();
    _provider = widget.settings.aiProvider;
    _baseUrlController = TextEditingController(text: widget.settings.aiBaseUrl);
    _modelController = TextEditingController(text: widget.settings.aiModel);
    _loadStoredKeyStatus();
  }

  @override
  void dispose() {
    _baseUrlController.dispose();
    _modelController.dispose();
    _apiKeyController.dispose();
    super.dispose();
  }

  Future<void> _loadStoredKeyStatus() async {
    final hasKey = await ref
        .read(aiCredentialStoreProvider)
        .hasApiKey(_provider);
    if (!mounted) return;
    setState(() {
      _hasStoredKey = hasKey;
      _removeStoredKey = false;
    });
  }

  void _changeProvider(AiProvider? provider) {
    if (provider == null || provider == _provider) return;
    setState(() {
      _provider = provider;
      _baseUrlController.text = provider.defaultBaseUrl;
      _modelController.text = provider.defaultModel;
      _apiKeyController.clear();
      _hasStoredKey = false;
      _removeStoredKey = false;
      _status = null;
    });
    _loadStoredKeyStatus();
  }

  AppSettings _candidateSettings({required bool enabled}) {
    return widget.settings.copyWith(
      aiEnabled: enabled,
      aiProvider: _provider,
      aiBaseUrl: _baseUrlController.text.trim().replaceFirst(
        RegExp(r'/+$'),
        '',
      ),
      aiModel: _modelController.text.trim(),
    );
  }

  String? _validateBaseUrl(String? value) {
    final uri = Uri.tryParse(value?.trim() ?? '');
    if (uri == null ||
        !uri.hasScheme ||
        !uri.hasAuthority ||
        !const {'http', 'https'}.contains(uri.scheme)) {
      return '請輸入完整的 http:// 或 https:// API 網址';
    }
    return null;
  }

  bool _validateCredentials({bool allowRemoval = false}) {
    if (allowRemoval && _removeStoredKey) return true;
    if (_apiKeyController.text.trim().isEmpty &&
        (!_hasStoredKey || _removeStoredKey)) {
      setState(() {
        _status = '請輸入 API 金鑰';
        _statusIsError = true;
      });
      return false;
    }
    return true;
  }

  Future<void> _testConnection() async {
    if (_working ||
        !_formKey.currentState!.validate() ||
        !_validateCredentials()) {
      return;
    }
    setState(() {
      _working = true;
      _status = '正在測試連線…';
      _statusIsError = false;
    });
    try {
      final answer = await ref
          .read(aiAssistantServiceProvider)
          .testConnection(
            settings: _candidateSettings(enabled: true),
            apiKeyOverride: _apiKeyController.text,
          );
      if (!mounted) return;
      setState(() {
        _status = '連線成功：$answer';
        _statusIsError = false;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _status = error.toString();
        _statusIsError = true;
      });
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  Future<void> _save() async {
    if (_working ||
        !_formKey.currentState!.validate() ||
        !_validateCredentials(allowRemoval: true)) {
      return;
    }
    setState(() => _working = true);
    try {
      await ref
          .read(appControllerProvider.notifier)
          .updateAiConfiguration(
            settings: _candidateSettings(enabled: !_removeStoredKey),
            apiKey: _apiKeyController.text,
            removeApiKey: _removeStoredKey,
          );
      if (mounted) Navigator.pop(context);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _status = '儲存失敗：$error';
        _statusIsError = true;
      });
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('設定 AI API 提供者'),
      content: SizedBox(
        width: 520,
        child: Form(
          key: _formKey,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text('金鑰只保存在這台裝置的安全儲存區，不會放進 App、伺服器或匯出備份。'),
                const SizedBox(height: 18),
                DropdownButtonFormField<AiProvider>(
                  initialValue: _provider,
                  decoration: const InputDecoration(
                    labelText: 'API 提供者',
                    prefixIcon: Icon(Icons.hub_outlined),
                  ),
                  items: AiProvider.values
                      .map(
                        (provider) => DropdownMenuItem(
                          value: provider,
                          child: Text(provider.label),
                        ),
                      )
                      .toList(),
                  onChanged: _working ? null : _changeProvider,
                ),
                const SizedBox(height: 14),
                TextFormField(
                  controller: _baseUrlController,
                  enabled: !_working,
                  keyboardType: TextInputType.url,
                  autocorrect: false,
                  decoration: const InputDecoration(
                    labelText: 'API Base URL',
                    hintText: 'https://api.example.com/v1',
                    prefixIcon: Icon(Icons.link_rounded),
                  ),
                  validator: _validateBaseUrl,
                ),
                const SizedBox(height: 14),
                TextFormField(
                  controller: _modelController,
                  enabled: !_working,
                  autocorrect: false,
                  decoration: const InputDecoration(
                    labelText: '模型',
                    hintText: '輸入提供者支援的 model ID',
                    prefixIcon: Icon(Icons.memory_rounded),
                  ),
                  validator: (value) =>
                      value == null || value.trim().isEmpty ? '請輸入模型名稱' : null,
                ),
                const SizedBox(height: 14),
                TextFormField(
                  controller: _apiKeyController,
                  enabled: !_working,
                  obscureText: _obscureApiKey,
                  autocorrect: false,
                  enableSuggestions: false,
                  onChanged: (value) {
                    if (value.isNotEmpty && _removeStoredKey) {
                      setState(() => _removeStoredKey = false);
                    }
                  },
                  decoration: InputDecoration(
                    labelText: 'API 金鑰',
                    hintText: _hasStoredKey ? '已安全儲存；留白則維持不變' : '貼上你自己的 API 金鑰',
                    prefixIcon: const Icon(Icons.key_rounded),
                    suffixIcon: IconButton(
                      tooltip: _obscureApiKey ? '顯示金鑰' : '隱藏金鑰',
                      onPressed: () =>
                          setState(() => _obscureApiKey = !_obscureApiKey),
                      icon: Icon(
                        _obscureApiKey
                            ? Icons.visibility_outlined
                            : Icons.visibility_off_outlined,
                      ),
                    ),
                  ),
                ),
                if (_hasStoredKey) ...[
                  const SizedBox(height: 4),
                  CheckboxListTile(
                    contentPadding: EdgeInsets.zero,
                    controlAffinity: ListTileControlAffinity.leading,
                    title: const Text('移除已儲存的金鑰'),
                    value: _removeStoredKey,
                    onChanged: _working
                        ? null
                        : (value) =>
                              setState(() => _removeStoredKey = value ?? false),
                  ),
                ],
                const SizedBox(height: 10),
                const Text(
                  '主動提問時，當前字詞、例句和你的問題會傳給此提供者，並可能依其方案產生費用。自架或相容服務須支援 OpenAI Chat Completions 格式。',
                  style: TextStyle(fontSize: 13),
                ),
                if (_status != null) ...[
                  const SizedBox(height: 14),
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(
                        _statusIsError
                            ? Icons.error_outline_rounded
                            : Icons.check_circle_outline_rounded,
                        size: 20,
                        color: _statusIsError
                            ? AppTheme.coral
                            : AppTheme.forest,
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          _status!,
                          style: TextStyle(
                            color: _statusIsError
                                ? AppTheme.coral
                                : AppTheme.forest,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: _working ? null : () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        OutlinedButton(
          onPressed: _working ? null : _testConnection,
          child: const Text('測試連線'),
        ),
        FilledButton(
          onPressed: _working ? null : _save,
          child: _working
              ? const SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(strokeWidth: 2),
                )
              : const Text('儲存並啟用'),
        ),
      ],
    );
  }
}

class _SettingsHeader extends StatelessWidget {
  const _SettingsHeader(this.label);

  final String label;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(5, 8, 5, 10),
      child: Text(
        label,
        style: const TextStyle(
          color: AppTheme.forest,
          fontWeight: FontWeight.w900,
        ),
      ),
    );
  }
}
