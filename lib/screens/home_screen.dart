import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../core/app_theme.dart';
import '../data/dialogue_content.dart';
import '../data/models.dart';
import '../providers/app_providers.dart';
import '../widgets/common_widgets.dart';
import 'dialogue_screen.dart';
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

  Future<void> _openDialogue(BuildContext context, WidgetRef ref) async {
    await Navigator.of(
      context,
    ).push(MaterialPageRoute<void>(builder: (_) => const DialogueScreen()));
    ref.invalidate(dialogueProgressProvider);
    await ref.read(appControllerProvider.notifier).refresh();
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final state = ref.watch(appControllerProvider);
    final home = state.home;
    final settings = state.settings;
    final dialogueProgress = ref
        .watch(dialogueProgressProvider)
        .maybeWhen(
          data: (value) => value,
          orElse: () => DialogueProgress(lessonId: primaryDialogueLesson.id),
        );
    final now = DateTime.now();
    const weekdayNames = ['一', '二', '三', '四', '五', '六', '日'];

    return Scaffold(
      body: RefreshIndicator(
        onRefresh: () => ref.read(appControllerProvider.notifier).refresh(),
        color: AppTheme.forest,
        backgroundColor: AppTheme.surface,
        child: CustomScrollView(
          physics: const AlwaysScrollableScrollPhysics(),
          slivers: [
            SliverAppBar(
              pinned: true,
              toolbarHeight: 70,
              backgroundColor: AppTheme.cream,
              surfaceTintColor: AppTheme.cream,
              titleSpacing: 18,
              title: Row(
                children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(10),
                    child: Image.asset(
                      'assets/branding/app_icon.png',
                      width: 32,
                      height: 32,
                      filterQuality: FilterQuality.high,
                      excludeFromSemantics: true,
                    ),
                  ),
                  const SizedBox(width: 10),
                  const Text(
                    'RECALLLOOP',
                    style: TextStyle(
                      color: AppTheme.ink,
                      fontSize: 16,
                      fontWeight: FontWeight.w900,
                      letterSpacing: 1.5,
                    ),
                  ),
                ],
              ),
              actions: [
                _StreakPill(days: home.streak),
                const SizedBox(width: 14),
              ],
            ),
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(18, 8, 18, 34),
              sliver: SliverList.list(
                children: [
                  Row(
                    children: [
                      Text(
                        '${now.month} 月 ${now.day} 日・週${weekdayNames[now.weekday - 1]}',
                        style: const TextStyle(
                          color: AppTheme.forest,
                          fontSize: 13,
                          fontWeight: FontWeight.w800,
                          letterSpacing: 0.3,
                        ),
                      ),
                      const Spacer(),
                      _StatusDot(label: settings.level),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text(
                    home.todayCorrect >= settings.dailyGoal
                        ? '今天的目標完成了！'
                        : '今天也來練習吧',
                    style: Theme.of(context).textTheme.headlineLarge,
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    '用幾分鐘，把一個單字變成真正會用的句子。',
                    style: TextStyle(color: AppTheme.muted, fontSize: 14),
                  ),
                  const SizedBox(height: 20),
                  _DailyHero(
                    completed: home.todayCorrect,
                    goal: settings.dailyGoal,
                    dueCount: home.dueCount,
                    newCount: home.newCount,
                    onStart: () =>
                        _openStudy(context, ref, PracticeCategory.vocabulary),
                  ),
                  const SizedBox(height: 28),
                  const SectionHeader(
                    title: '練習模式',
                    subtitle: '單字、文法、聽力與情境對話各自累積進度',
                  ),
                  const SizedBox(height: 12),
                  for (final category in PracticeCategory.values) ...[
                    _CategoryCard(
                      category: category,
                      isActive: home.activeCategories.contains(category.value),
                      progress: home.progressFor(category),
                      onTap: () => _openStudy(context, ref, category),
                    ),
                    if (category != PracticeCategory.values.last)
                      const SizedBox(height: 10),
                  ],
                  const SizedBox(height: 10),
                  _DialogueCard(
                    progress: dialogueProgress,
                    onTap: () => _openDialogue(context, ref),
                  ),
                  const SizedBox(height: 28),
                  const SectionHeader(
                    title: '學習概況',
                    subtitle: '只記錄你的學習循環，不做排行榜',
                  ),
                  const SizedBox(height: 12),
                  Row(
                    children: [
                      Expanded(
                        child: _QuickStat(
                          icon: Icons.school_rounded,
                          value: '${home.totalLearned}',
                          label: '已學內容',
                          color: AppTheme.blue,
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: InkWell(
                          borderRadius: BorderRadius.circular(18),
                          onTap: () => onOpenTab(1),
                          child: _QuickStat(
                            icon: Icons.bookmark_rounded,
                            value: '${home.favoriteCount}',
                            label: '收藏單字',
                            color: AppTheme.gold,
                          ),
                        ),
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: InkWell(
                          borderRadius: BorderRadius.circular(18),
                          onTap: () => onOpenTab(2),
                          child: _QuickStat(
                            icon: Icons.refresh_rounded,
                            value: '${home.mistakeCount}',
                            label: '待加強',
                            color: AppTheme.coral,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 24),
                  SectionHeader(
                    title: '近 7 日',
                    subtitle: '每天完成的練習題數',
                    trailing: TextButton(
                      onPressed: () => onOpenTab(3),
                      child: const Text('查看統計'),
                    ),
                  ),
                  const SizedBox(height: 10),
                  Card(
                    child: Padding(
                      padding: const EdgeInsets.fromLTRB(14, 16, 14, 10),
                      child: WeeklyBars(
                        values: home.weeklyCounts,
                        goal: settings.dailyGoal,
                      ),
                    ),
                  ),
                  const SizedBox(height: 18),
                  Container(
                    padding: const EdgeInsets.all(17),
                    decoration: BoxDecoration(
                      color: const Color(0xFF19251F),
                      borderRadius: BorderRadius.circular(20),
                      border: Border.all(
                        color: AppTheme.forest.withValues(alpha: 0.22),
                      ),
                    ),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        const Icon(
                          Icons.lightbulb_rounded,
                          color: AppTheme.gold,
                          size: 21,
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
                              const SizedBox(height: 5),
                              Text(
                                home.dueCount > 0
                                    ? '先完成到期的 ${home.dueCount} 題複習，記憶會比只學新詞更穩。'
                                    : '到期複習已清空，適合認識幾個新詞。',
                                style: const TextStyle(
                                  color: AppTheme.muted,
                                  height: 1.45,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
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

class _StreakPill extends StatelessWidget {
  const _StreakPill({required this.days});

  final int days;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: '連續學習 $days 天',
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 11, vertical: 8),
        decoration: BoxDecoration(
          color: AppTheme.surface,
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: AppTheme.line),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(
              Icons.local_fire_department_rounded,
              size: 17,
              color: AppTheme.coral,
            ),
            const SizedBox(width: 5),
            Text(
              '$days',
              style: const TextStyle(
                color: AppTheme.ink,
                fontSize: 13,
                fontWeight: FontWeight.w900,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _StatusDot extends StatelessWidget {
  const _StatusDot({required this.label});

  final String label;

  @override
  Widget build(BuildContext context) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        Container(
          width: 7,
          height: 7,
          decoration: const BoxDecoration(
            color: AppTheme.forest,
            shape: BoxShape.circle,
          ),
        ),
        const SizedBox(width: 6),
        Text(
          label,
          style: const TextStyle(
            color: AppTheme.muted,
            fontSize: 12,
            fontWeight: FontWeight.w700,
          ),
        ),
      ],
    );
  }
}

class _DailyHero extends StatelessWidget {
  const _DailyHero({
    required this.completed,
    required this.goal,
    required this.dueCount,
    required this.newCount,
    required this.onStart,
  });

  final int completed;
  final int goal;
  final int dueCount;
  final int newCount;
  final VoidCallback onStart;

  @override
  Widget build(BuildContext context) {
    final progress = goal == 0 ? 0.0 : (completed / goal).clamp(0.0, 1.0);
    return Container(
      padding: const EdgeInsets.fromLTRB(20, 20, 20, 18),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: [Color(0xFF18251F), Color(0xFF111917)],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: BorderRadius.circular(25),
        border: Border.all(color: AppTheme.forest.withValues(alpha: 0.28)),
        boxShadow: [
          BoxShadow(
            color: AppTheme.forest.withValues(alpha: 0.08),
            blurRadius: 24,
            offset: const Offset(0, 12),
          ),
        ],
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'TODAY\'S LOOP',
                      style: TextStyle(
                        color: AppTheme.forest,
                        fontSize: 12,
                        fontWeight: FontWeight.w900,
                        letterSpacing: 1.6,
                      ),
                    ),
                    const SizedBox(height: 10),
                    Text(
                      '$completed / $goal',
                      style: const TextStyle(
                        color: AppTheme.ink,
                        fontSize: 32,
                        fontWeight: FontWeight.w900,
                        letterSpacing: -0.8,
                      ),
                    ),
                    const SizedBox(height: 2),
                    const Text(
                      '題完成',
                      style: TextStyle(color: AppTheme.muted, fontSize: 13),
                    ),
                  ],
                ),
              ),
              SizedBox(
                width: 82,
                height: 82,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    CircularProgressIndicator(
                      value: progress,
                      strokeWidth: 7,
                      backgroundColor: AppTheme.surfaceSoft,
                      color: AppTheme.forest,
                      strokeCap: StrokeCap.round,
                    ),
                    Center(
                      child: Text(
                        '${(progress * 100).round()}%',
                        style: const TextStyle(
                          color: AppTheme.ink,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
          const SizedBox(height: 19),
          Row(
            children: [
              _HeroCount(label: '到期複習', value: dueCount),
              const SizedBox(width: 9),
              _HeroCount(label: '可學新詞', value: newCount),
            ],
          ),
          const SizedBox(height: 16),
          SizedBox(
            width: double.infinity,
            child: FilledButton.icon(
              onPressed: onStart,
              icon: const Icon(Icons.play_arrow_rounded),
              label: const Text('開始今日單字'),
            ),
          ),
        ],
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
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
        decoration: BoxDecoration(
          color: AppTheme.surfaceSoft.withValues(alpha: 0.72),
          borderRadius: BorderRadius.circular(13),
        ),
        child: Row(
          children: [
            Text(
              '$value',
              style: const TextStyle(
                color: AppTheme.ink,
                fontSize: 18,
                fontWeight: FontWeight.w900,
              ),
            ),
            const SizedBox(width: 7),
            Expanded(
              child: Text(
                label,
                style: const TextStyle(color: AppTheme.muted, fontSize: 12),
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

  Color get accent => switch (category) {
    PracticeCategory.vocabulary => AppTheme.blue,
    PracticeCategory.grammar => AppTheme.purple,
    PracticeCategory.listening => AppTheme.coral,
  };

  @override
  Widget build(BuildContext context) {
    final reviewCount = progress.dueCount + progress.retryCount;
    final total = reviewCount + progress.newCount;
    final dueRatio = total == 0 ? 0.0 : reviewCount / total;
    return Card(
      color: AppTheme.surface,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(22),
        child: Padding(
          padding: const EdgeInsets.fromLTRB(15, 15, 12, 14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  DecoratedBox(
                    decoration: BoxDecoration(
                      color: accent.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: Padding(
                      padding: const EdgeInsets.all(10),
                      child: Icon(
                        practiceCategoryIcon(category),
                        color: accent,
                        size: 23,
                      ),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          category.label,
                          style: const TextStyle(
                            color: AppTheme.ink,
                            fontSize: 17,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                        const SizedBox(height: 3),
                        Text(
                          category.description,
                          style: const TextStyle(
                            color: AppTheme.muted,
                            fontSize: 12,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Icon(Icons.chevron_right_rounded, color: accent),
                ],
              ),
              const SizedBox(height: 15),
              ClipRRect(
                borderRadius: BorderRadius.circular(4),
                child: LinearProgressIndicator(
                  value: dueRatio,
                  minHeight: 5,
                  backgroundColor: AppTheme.surfaceSoft,
                  color: accent,
                ),
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Text(
                    reviewCount > 0 ? '$reviewCount 題待複習' : '目前沒有到期題',
                    style: TextStyle(
                      color: accent,
                      fontSize: 12,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  if (progress.retryCount > 0) ...[
                    const SizedBox(width: 7),
                    Text(
                      '${progress.retryCount} 題待加強',
                      style: const TextStyle(
                        color: AppTheme.coral,
                        fontSize: 12,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                  const SizedBox(width: 10),
                  Text(
                    '${progress.newCount} 個新內容',
                    style: const TextStyle(color: AppTheme.muted, fontSize: 12),
                  ),
                  const Spacer(),
                  Text(
                    isActive ? '繼續' : '開始',
                    style: const TextStyle(
                      color: AppTheme.ink,
                      fontSize: 12,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _DialogueCard extends StatelessWidget {
  const _DialogueCard({required this.progress, required this.onTap});

  final DialogueProgress progress;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final lesson = primaryDialogueLesson;
    final total = lesson.turns.length;
    final completed = progress.completedTurns.clamp(0, total).toInt();
    final ratio = total == 0 ? 0.0 : (completed / total).toDouble();
    final isComplete = completed >= total;
    return Card(
      clipBehavior: Clip.antiAlias,
      color: const Color(0xFF19231F),
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 14, 15),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.all(11),
                    decoration: BoxDecoration(
                      color: AppTheme.cyan.withValues(alpha: 0.14),
                      borderRadius: BorderRadius.circular(14),
                    ),
                    child: const Icon(
                      Icons.forum_rounded,
                      color: AppTheme.cyan,
                      size: 23,
                    ),
                  ),
                  const SizedBox(width: 12),
                  const Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          '實戰對話',
                          style: TextStyle(
                            color: AppTheme.ink,
                            fontSize: 17,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                        SizedBox(height: 3),
                        Text(
                          '在真實情境中練習說出完整英文',
                          style: TextStyle(color: AppTheme.muted, fontSize: 12),
                        ),
                      ],
                    ),
                  ),
                  const Chip(label: Text('A2')),
                  const SizedBox(width: 2),
                  const Icon(Icons.chevron_right_rounded, color: AppTheme.cyan),
                ],
              ),
              const SizedBox(height: 14),
              Text(
                lesson.title,
                style: const TextStyle(
                  color: AppTheme.ink,
                  fontSize: 16,
                  fontWeight: FontWeight.w800,
                ),
              ),
              const SizedBox(height: 3),
              Text(
                lesson.subtitle,
                style: const TextStyle(color: AppTheme.muted, fontSize: 12),
              ),
              const SizedBox(height: 13),
              ClipRRect(
                borderRadius: BorderRadius.circular(4),
                child: LinearProgressIndicator(
                  value: ratio,
                  minHeight: 5,
                  backgroundColor: AppTheme.surfaceSoft,
                  color: AppTheme.cyan,
                ),
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Text(
                    isComplete ? '已完成情境課程' : '$completed / $total 回合',
                    style: const TextStyle(
                      color: AppTheme.cyan,
                      fontSize: 12,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const Spacer(),
                  Text(
                    isComplete ? '重新練習' : (completed == 0 ? '開始' : '繼續'),
                    style: const TextStyle(
                      color: AppTheme.ink,
                      fontSize: 12,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _QuickStat extends StatelessWidget {
  const _QuickStat({
    required this.icon,
    required this.value,
    required this.label,
    required this.color,
  });

  final IconData icon;
  final String value;
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(12, 13, 10, 13),
      decoration: BoxDecoration(
        color: AppTheme.surface,
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: AppTheme.line),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, color: color, size: 20),
          const SizedBox(height: 13),
          Text(
            value,
            style: const TextStyle(
              color: AppTheme.ink,
              fontSize: 22,
              fontWeight: FontWeight.w900,
            ),
          ),
          const SizedBox(height: 2),
          Text(
            label,
            style: const TextStyle(color: AppTheme.muted, fontSize: 11),
          ),
        ],
      ),
    );
  }
}
