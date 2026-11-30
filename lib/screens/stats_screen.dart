import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../core/app_theme.dart';
import '../providers/app_providers.dart';
import '../widgets/common_widgets.dart';

class StatsScreen extends ConsumerWidget {
  const StatsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final stats = ref.watch(statsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('學習統計')),
      body: stats.when(
        loading: () => const LoadingPane(),
        error: (error, _) => ErrorPane(
          error: error,
          onRetry: () => ref.invalidate(statsProvider),
        ),
        data: (data) => RefreshIndicator(
          onRefresh: () async => ref.invalidate(statsProvider),
          child: ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 36),
            children: [
              Card(
                color: AppTheme.mint,
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: Row(
                    children: [
                      const Icon(
                        Icons.insights_rounded,
                        size: 38,
                        color: AppTheme.forest,
                      ),
                      const SizedBox(width: 14),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Text(
                              '你的學習軌跡',
                              style: TextStyle(
                                color: AppTheme.ink,
                                fontSize: 20,
                                fontWeight: FontWeight.w900,
                              ),
                            ),
                            const SizedBox(height: 4),
                            Text('累積 ${data.totalAnswers} 次主動作答'),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 18),
              SizedBox(
                height: 145,
                child: Row(
                  children: [
                    Expanded(
                      child: MetricCard(
                        icon: Icons.track_changes_rounded,
                        value: '${(data.accuracy * 100).round()}%',
                        label: '獨立正確率',
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: MetricCard(
                        icon: Icons.psychology_alt_rounded,
                        value: '${(data.retention * 100).round()}%',
                        label: '進入穩定複習',
                        color: AppTheme.gold,
                      ),
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 14),
              Card(
                child: ListTile(
                  contentPadding: const EdgeInsets.fromLTRB(17, 8, 17, 8),
                  leading: const CircleAvatar(
                    backgroundColor: AppTheme.purpleDeep,
                    foregroundColor: AppTheme.cyan,
                    child: Icon(Icons.forum_rounded),
                  ),
                  title: const Text(
                    '實戰對話',
                    style: TextStyle(fontWeight: FontWeight.w800),
                  ),
                  subtitle: const Text('已完成的情境對話回合'),
                  trailing: Text(
                    '${data.dialogueTurnsCompleted}',
                    style: const TextStyle(
                      color: AppTheme.cyan,
                      fontSize: 22,
                      fontWeight: FontWeight.w900,
                    ),
                  ),
                ),
              ),
              const SizedBox(height: 26),
              const SectionHeader(title: '近 7 日完成量', subtitle: '每一次作答都會立即記錄'),
              const SizedBox(height: 12),
              Card(
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(16, 18, 16, 12),
                  child: WeeklyBars(values: data.weeklyCounts),
                ),
              ),
              const SizedBox(height: 24),
              const SectionHeader(title: '需要多一點練習'),
              const SizedBox(height: 12),
              Card(
                child: ListTile(
                  contentPadding: const EdgeInsets.all(17),
                  leading: const CircleAvatar(
                    backgroundColor: Color(0xFF3B1E2C),
                    foregroundColor: AppTheme.coral,
                    child: Icon(Icons.fitness_center_rounded),
                  ),
                  title: Text(
                    data.weakestType,
                    style: const TextStyle(fontWeight: FontWeight.w800),
                  ),
                  subtitle: const Text('依各題型的獨立正確率判斷；沒有跨使用者比較。'),
                ),
              ),
              const SizedBox(height: 18),
              const Card(
                color: Color(0xFF28241A),
                child: Padding(
                  padding: EdgeInsets.all(18),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(Icons.info_outline_rounded, color: AppTheme.gold),
                      SizedBox(width: 12),
                      Expanded(child: Text('保留率以已進入穩定「複習」狀態的內容估算，會隨後續作答持續更新。')),
                    ],
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
