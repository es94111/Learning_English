import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/app_theme.dart';
import 'providers/app_providers.dart';
import 'screens/main_shell.dart';
import 'screens/onboarding_screen.dart';

class LinguaLoopApp extends ConsumerWidget {
  const LinguaLoopApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final appState = ref.watch(appControllerProvider);
    return MaterialApp(
      title: 'LinguaLoop 英語練習',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light,
      home: appState.isLoading
          ? const _AppSplash()
          : appState.error != null
          ? _StartupError(error: appState.error!)
          : appState.settings.onboardingDone
          ? const MainShell()
          : const OnboardingScreen(),
    );
  }
}

class _AppSplash extends StatelessWidget {
  const _AppSplash();

  @override
  Widget build(BuildContext context) {
    return const Scaffold(
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            DecoratedBox(
              decoration: BoxDecoration(
                color: AppTheme.forest,
                borderRadius: BorderRadius.all(Radius.circular(24)),
              ),
              child: Padding(
                padding: EdgeInsets.all(20),
                child: Icon(
                  Icons.record_voice_over_rounded,
                  color: Colors.white,
                  size: 42,
                ),
              ),
            ),
            SizedBox(height: 20),
            Text(
              'LinguaLoop',
              style: TextStyle(
                color: AppTheme.ink,
                fontSize: 28,
                fontWeight: FontWeight.w800,
              ),
            ),
            SizedBox(height: 20),
            CircularProgressIndicator(),
          ],
        ),
      ),
    );
  }
}

class _StartupError extends ConsumerWidget {
  const _StartupError({required this.error});

  final Object error;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: Padding(
            padding: const EdgeInsets.all(28),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(
                  Icons.error_outline_rounded,
                  size: 52,
                  color: AppTheme.coral,
                ),
                const SizedBox(height: 16),
                Text(
                  '無法開啟本機學習資料',
                  style: Theme.of(context).textTheme.headlineMedium,
                ),
                const SizedBox(height: 8),
                Text('$error', textAlign: TextAlign.center),
                const SizedBox(height: 24),
                FilledButton.icon(
                  onPressed: () =>
                      ref.read(appControllerProvider.notifier).initialize(),
                  icon: const Icon(Icons.refresh_rounded),
                  label: const Text('再試一次'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
