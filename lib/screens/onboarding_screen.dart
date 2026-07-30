import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/app_theme.dart';
import '../providers/app_providers.dart';

class OnboardingScreen extends ConsumerStatefulWidget {
  const OnboardingScreen({super.key});

  @override
  ConsumerState<OnboardingScreen> createState() => _OnboardingScreenState();
}

class _OnboardingScreenState extends ConsumerState<OnboardingScreen> {
  final _controller = PageController();
  int _page = 0;
  int _goal = 20;
  String _level = 'A2–B1';
  bool _saving = false;

  Future<void> _finish() async {
    if (_saving) return;
    setState(() => _saving = true);
    await ref
        .read(appControllerProvider.notifier)
        .completeOnboarding(level: _level, dailyGoal: _goal);
  }

  void _next() {
    if (_page == 2) {
      _finish();
    } else {
      _controller.nextPage(
        duration: const Duration(milliseconds: 320),
        curve: Curves.easeOutCubic,
      );
    }
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: SafeArea(
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 8, 12, 0),
              child: Row(
                children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(7),
                    child: Image.asset(
                      'assets/branding/app_icon.png',
                      width: 28,
                      height: 28,
                      filterQuality: FilterQuality.medium,
                      excludeFromSemantics: true,
                    ),
                  ),
                  const SizedBox(width: 8),
                  const Text(
                    'RecallLoop',
                    style: TextStyle(
                      color: AppTheme.ink,
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const Spacer(),
                  TextButton(
                    onPressed: _saving ? null : _finish,
                    child: const Text('略過'),
                  ),
                ],
              ),
            ),
            Expanded(
              child: PageView(
                controller: _controller,
                onPageChanged: (value) => setState(() => _page = value),
                children: [
                  _IntroPage(
                    icon: Icons.auto_stories_rounded,
                    eyebrow: '每天一小步',
                    title: '用真實例句，\n把英文留在腦中',
                    description: '填空、拼字與排序交替練習。每題立即回饋，無網路也能完成今日進度。',
                    accent: AppTheme.forest,
                  ),
                  _LevelPage(
                    level: _level,
                    onChanged: (value) => setState(() => _level = value),
                  ),
                  _GoalPage(
                    goal: _goal,
                    onChanged: (value) => setState(() => _goal = value.round()),
                  ),
                ],
              ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(24, 10, 24, 24),
              child: Column(
                children: [
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: List.generate(
                      3,
                      (index) => AnimatedContainer(
                        duration: const Duration(milliseconds: 220),
                        width: index == _page ? 26 : 8,
                        height: 8,
                        margin: const EdgeInsets.symmetric(horizontal: 4),
                        decoration: BoxDecoration(
                          color: index == _page
                              ? AppTheme.forest
                              : const Color(0xFFCDD6D0),
                          borderRadius: BorderRadius.circular(8),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(height: 20),
                  FilledButton(
                    onPressed: _saving ? null : _next,
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        if (_saving) ...[
                          const SizedBox(
                            width: 20,
                            height: 20,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          ),
                          const SizedBox(width: 10),
                        ],
                        Text(_page == 2 ? '開始今日練習' : '繼續'),
                        if (!_saving) ...[
                          const SizedBox(width: 8),
                          const Icon(Icons.arrow_forward_rounded),
                        ],
                      ],
                    ),
                  ),
                  const SizedBox(height: 10),
                  Text(
                    '不需帳號 · 資料只保存在這台裝置',
                    style: Theme.of(context).textTheme.bodySmall,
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

class _IntroPage extends StatelessWidget {
  const _IntroPage({
    required this.icon,
    required this.eyebrow,
    required this.title,
    required this.description,
    required this.accent,
  });

  final IconData icon;
  final String eyebrow;
  final String title;
  final String description;
  final Color accent;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(28, 28, 28, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Spacer(),
          DecoratedBox(
            decoration: BoxDecoration(
              color: accent.withValues(alpha: 0.13),
              borderRadius: BorderRadius.circular(30),
            ),
            child: Padding(
              padding: const EdgeInsets.all(28),
              child: Icon(icon, size: 68, color: accent),
            ),
          ),
          const SizedBox(height: 34),
          Text(
            eyebrow,
            style: const TextStyle(
              color: AppTheme.forest,
              fontSize: 15,
              fontWeight: FontWeight.w800,
              letterSpacing: 1.2,
            ),
          ),
          const SizedBox(height: 12),
          Text(title, style: Theme.of(context).textTheme.headlineLarge),
          const SizedBox(height: 18),
          Text(description, style: Theme.of(context).textTheme.bodyLarge),
          const Spacer(flex: 2),
        ],
      ),
    );
  }
}

class _LevelPage extends StatelessWidget {
  const _LevelPage({required this.level, required this.onChanged});

  final String level;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    const options = {
      'A1–A2': ('初階', '能理解生活中的基本句子'),
      'A2–B1': ('中階起步', '能應付旅行、學習與工作情境'),
      'B1–B2': ('中高階', '想強化自然表達與複雜句型'),
    };
    return Padding(
      padding: const EdgeInsets.fromLTRB(24, 34, 24, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('選擇目前程度', style: Theme.of(context).textTheme.headlineLarge),
          const SizedBox(height: 10),
          const Text('之後仍可在設定修改；不確定時建議選擇中間程度。'),
          const SizedBox(height: 28),
          ...options.entries.map(
            (entry) => Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Semantics(
                selected: level == entry.key,
                child: InkWell(
                  onTap: () => onChanged(entry.key),
                  borderRadius: BorderRadius.circular(20),
                  child: AnimatedContainer(
                    duration: const Duration(milliseconds: 180),
                    padding: const EdgeInsets.all(18),
                    decoration: BoxDecoration(
                      color: level == entry.key
                          ? AppTheme.mint
                          : const Color(0xFFFFFCF8),
                      borderRadius: BorderRadius.circular(20),
                      border: Border.all(
                        color: level == entry.key
                            ? AppTheme.forest
                            : const Color(0xFFDDE1DD),
                        width: level == entry.key ? 2 : 1,
                      ),
                    ),
                    child: Row(
                      children: [
                        DecoratedBox(
                          decoration: BoxDecoration(
                            color: level == entry.key
                                ? AppTheme.forest
                                : const Color(0xFFECEFEB),
                            borderRadius: BorderRadius.circular(12),
                          ),
                          child: SizedBox(
                            width: 58,
                            height: 48,
                            child: Center(
                              child: Text(
                                entry.key,
                                style: TextStyle(
                                  color: level == entry.key
                                      ? Colors.white
                                      : AppTheme.ink,
                                  fontWeight: FontWeight.w800,
                                ),
                              ),
                            ),
                          ),
                        ),
                        const SizedBox(width: 15),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(
                                entry.value.$1,
                                style: const TextStyle(
                                  color: AppTheme.ink,
                                  fontWeight: FontWeight.w800,
                                  fontSize: 17,
                                ),
                              ),
                              const SizedBox(height: 3),
                              Text(entry.value.$2),
                            ],
                          ),
                        ),
                        if (level == entry.key)
                          const Icon(
                            Icons.check_circle_rounded,
                            color: AppTheme.forest,
                          ),
                      ],
                    ),
                  ),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _GoalPage extends StatelessWidget {
  const _GoalPage({required this.goal, required this.onChanged});

  final int goal;
  final ValueChanged<double> onChanged;

  @override
  Widget build(BuildContext context) {
    final minutes = (goal * 0.55).round();
    return Padding(
      padding: const EdgeInsets.fromLTRB(24, 34, 24, 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text('設定每日目標', style: Theme.of(context).textTheme.headlineLarge),
          const SizedBox(height: 10),
          const Text('維持可完成的份量，比偶爾大量練習更有效。'),
          const Spacer(),
          Center(
            child: DecoratedBox(
              decoration: const BoxDecoration(
                color: AppTheme.mint,
                shape: BoxShape.circle,
              ),
              child: SizedBox(
                width: 190,
                height: 190,
                child: Column(
                  mainAxisAlignment: MainAxisAlignment.center,
                  children: [
                    Text(
                      '$goal',
                      style: const TextStyle(
                        color: AppTheme.forest,
                        fontSize: 62,
                        height: 1,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                    const SizedBox(height: 8),
                    const Text(
                      '題／天',
                      style: TextStyle(
                        color: AppTheme.ink,
                        fontSize: 18,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 28),
          Slider(
            value: goal.toDouble(),
            min: 10,
            max: 40,
            divisions: 6,
            label: '$goal 題',
            onChanged: onChanged,
          ),
          Row(
            mainAxisAlignment: MainAxisAlignment.spaceBetween,
            children: const [Text('10 題'), Text('40 題')],
          ),
          const SizedBox(height: 24),
          Card(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Row(
                children: [
                  const Icon(Icons.schedule_rounded, color: AppTheme.forest),
                  const SizedBox(width: 12),
                  Text('每天約 $minutes 分鐘即可完成'),
                ],
              ),
            ),
          ),
          const Spacer(),
        ],
      ),
    );
  }
}
