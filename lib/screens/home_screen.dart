import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/app_theme.dart';
import '../data/models.dart';
import '../providers/app_providers.dart';
import '../widgets/common_widgets.dart';
import 'study_screen.dart';

class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key, required this.onOpenTab});

  final ValueChanged<int> onOpenTab;

  Future<void> _openStudy(
    BuildContext context,
    WidgetRef ref,
    PracticeCategory category,
  ) async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(builder: (_) => StudyScreen(category: category)),
    );
    await ref.read(appControllerProvider.notifier).refresh();
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(appControllerProvider);
    final home = state.home;
    final settings = state.settings;
    final now = DateTime.now();
    const weekdayNames = ['一', '二', '三', '四', '五', '六', '日'];
    return Scaffold(
      body: RefreshIndicator(
        onRefresh: () => ref.read(appControllerProvider.notifier).refresh(),
        child: CustomScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          slivers: [
            SliverAppBar(
              pinned: true,
              backgroundColor: AppTheme.cream,
              surfaceTintColor: AppTheme.cream,
              title: const Text(
                'RecallLoop',
                style: TextStyle(
                  color: AppTheme.ink,
                  fontWeight: FontWeight.w900,
                  letterSpacing: -0.3,
                ),
              ),
              actions: [
                Semantics(
                  label: '連續學習 ${home.streak} 天',
                  child: Padding(
                    padding: const EdgeInsets.only(right: 16),
                    child: Chip(
                      avatar: const Icon(
                        Icons.local_fire_department_rounded,
                        size: 20,
                        color: AppTheme.coral,
                      ),
                      label: Text(
                        '${home.streak} 天',
                        style: const TextStyle(fontWeight: FontWeight.w800),
                      ),
                    ),
                  ),
                ),
              ],
            ),
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(18, 10, 18, 30),
              sliver: SliverList.list(
                children: [
                  Text(
                    '${now.month} 月 ${now.day} 日・週${weekdayNames[now.weekday - 1]}',
                    style: const TextStyle(
                      color: AppTheme.forest,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(
                    home.todayCorrect >= settings.dailyGoal
                        ? '今天的目標完成了！'
                        : '準備好累積一點進步嗎？',
                    style: Theme.of(context).textTheme.headlineMedium,
                  ),
                  const SizedBox(height: 20),
                  _DailyHero(
                    completed: home.todayCorrect,
                    goal: settings.dailyGoal,
                    dueCount: home.dueCount,
                    newCount: home.newCount,
                  ),
                  const SizedBox(height: 26),
                  const SectionHeader(
                    title: '選擇練習模式',
                    subtitle: '單字、文法、聽力各自累積進度，不會混在一起出題',
                  ),
                  const SizedBox(height: 12),
                  IntrinsicHeight(
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        for (final category in PracticeCategory.values) ...[
                          if (category != PracticeCategory.values.first)
                            const SizedBox(width: 10),
                          _CategoryCard(
                            category: category,
                            isActive: home.activeCategories.contains(
                              category.value,
                            ),
                            progress: home.progressFor(category),
                            onTap: () => _openStudy(context, ref, category),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(height: 26),
                  const SectionHeader(
                    title: '學習概況',
                    subtitle: '所有資料都只屬於你，不會進入排行榜',
                  ),
                  const SizedBox(height: 12),
                  SizedBox(
                    height: 145,
                    child: Row(
                      children: [
                        Expanded(
                          child: MetricCard(
                            icon: Icons.school_rounded,
                            value: '${home.totalLearned}',
                            label: '已學內容',
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: GestureDetector(
                            onTap: () => onOpenTab(1),
                            child: MetricCard(
                              icon: Icons.bookmark_rounded,
                              value: '${home.favoriteCount}',
                              label: '收藏單字',
                              color: AppTheme.gold,
                            ),
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: GestureDetector(
                            onTap: () => onOpenTab(2),
                            child: MetricCard(
                              icon: Icons.refresh_rounded,
                              value: '${home.mistakeCount}',
                              label: '待加強',
                              color: AppTheme.coral,
                            ),
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(height: 26),
                  SectionHeader(
                    title: '近 7 日',
                    subtitle: '每天完成的練習題數',
                    trailing: TextButton(
                      onPressed: () => onOpenTab(3),
                      child: const Text('查看統計'),
                    ),
                  ),
                  const SizedBox(height: 12),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(16, 18, 16, 12),
                      child: WeeklyBars(
                        values: home.weeklyCounts,
                        goal: settings.dailyGoal,
                      ),
                    ),
                  ),
                  const SizedBox(height: 24),
                  Card(
                    color: const Color(0xFFFFF3DE),
                    child: Padding(
                      padding: const EdgeInsets.all(18),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          const Icon(
                            Icons.lightbulb_rounded,
                            color: AppTheme.gold,
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Text(
                                  '今日小提示',
                                  style: TextStyle(
                                    color: AppTheme.ink,
                                    fontWeight: FontWeight.w800,
                                  ),
                                ),
                                const SizedBox(height: 4),
                                Text(
                                  home.dueCount > 0
                                      ? '先完成到期的 ${home.dueCount} 題複習，記憶會比只學新詞更穩。'
                                      : '到期複習已清空，適合認識幾個新詞。',
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _DailyHero extends StatelessWidget {
  const _DailyHero({
    required this.completed,
    required this.goal,
    required this.dueCount,
    required this.newCount,
  });

  final int completed;
  final int goal;
  final int dueCount;
  final int newCount;

  @override
  Widget build(BuildContext context) {
    final progress = goal == 0 ? 0.0 : (completed / goal).clamp(0.0, 1.0);
    return Container(
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: [Color(0xFF0E6952), Color(0xFF23836A)],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: BorderRadius.circular(28),
        boxShadow: [
          BoxShadow(
            color: AppTheme.forest.withValues(alpha: 0.22),
            blurRadius: 22,
            offset: const Offset(0, 10),
          ),
        ],
      ),
      child: Padding(
        padding: const EdgeInsets.all(22),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                SizedBox(
                  width: 72,
                  height: 72,
                  child: Stack(
                    fit: StackFit.expand,
                    children: [
                      CircularProgressIndicator(
                        value: progress,
                        strokeWidth: 7,
                        backgroundColor: Colors.white24,
                        color: Colors.white,
                        strokeCap: StrokeCap.round,
                      ),
                      Center(
                        child: Text(
                          '${(progress * 100).round()}%',
                          style: const TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 16),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Text(
                        '今日學習',
                        style: TextStyle(
                          color: Colors.white70,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '$completed / $goal 題',
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 25,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ),
            const SizedBox(height: 20),
            Row(
              children: [
                _HeroCount(label: '到期複習', value: dueCount),
                const SizedBox(width: 10),
                _HeroCount(label: '可學新詞', value: newCount),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _HeroCount extends StatelessWidget {
  const _HeroCount({required this.label, required this.value});

  final String label;
  final int value;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
        decoration: BoxDecoration(
          color: Colors.white.withValues(alpha: 0.12),
          borderRadius: BorderRadius.circular(14),
        ),
        child: Row(
          children: [
            Text(
              '$value',
              style: const TextStyle(
                color: Colors.white,
                fontSize: 19,
                fontWeight: FontWeight.w900,
              ),
            ),
            const SizedBox(width: 7),
            Expanded(
              child: Text(
                label,
                style: const TextStyle(color: Colors.white70, fontSize: 12),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _CategoryCard extends StatelessWidget {
  const _CategoryCard({
    required this.category,
    required this.isActive,
    required this.progress,
    required this.onTap,
  });

  final PracticeCategory category;
  final bool isActive;
  final CategoryProgress progress;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Expanded(
      child: Card(
        child: InkWell(
          borderRadius: BorderRadius.circular(22),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 18, horizontal: 10),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  practiceCategoryIcon(category),
                  size: 28,
                  color: AppTheme.forest,
                ),
                const SizedBox(height: 8),
                Text(
                  category.label,
                  style: const TextStyle(
                    color: AppTheme.ink,
                    fontWeight: FontWeight.w900,
                    fontSize: 15,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  category.description,
                  textAlign: TextAlign.center,
                  style: Theme.of(context).textTheme.bodySmall,
                ),
                const SizedBox(height: 6),
                Text(
                  '到期 ${progress.dueCount}・新詞 ${progress.newCount}',
                  style: Theme.of(context).textTheme.bodySmall?.copyWith(
                    color: AppTheme.forest,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 10),
                Chip(
                  visualDensity: VisualDensity.compact,
                  label: Text(
                    isActive ? '繼續上次' : '開始練習',
                    style: const TextStyle(fontSize: 11),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
