import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/app_theme.dart';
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

  @override
  Widget build(BuildContext context) {
    final appState = ref.watch(appControllerProvider);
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
          const Card(
            color: AppTheme.mint,
            child: Padding(
              padding: EdgeInsets.all(18),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(Icons.lock_outline_rounded, color: AppTheme.forest),
                  SizedBox(width: 12),
                  Expanded(
                    child: Text(
                      '不需登入。核心練習、進度與語音合成都在裝置上運作；App 不要求聯絡人、位置、相簿或麥克風權限。',
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 22),
          Center(
            child: Text(
              'LinguaLoop MVP · 內容版本 1',
              style: Theme.of(context).textTheme.bodySmall,
            ),
          ),
        ],
      ),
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
