import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import 'core/app_theme.dart';
import 'providers/app_providers.dart';
import 'screens/login_screen.dart';
import 'screens/main_shell.dart';
import 'screens/onboarding_screen.dart';

class RecallLoopApp extends ConsumerWidget {
  const RecallLoopApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final appState = ref.watch(appControllerProvider);
    final accountState = ref.watch(accountControllerProvider);
    return MaterialApp(
      title: 'RecallLoop 英語練習',
      debugShowCheckedModeBanner: false,
      theme: AppTheme.dark,
      builder: (context, child) {
        // flutter_markdown_plus still reads the in-framework Material theme.
        // ignore: deprecated_member_use
        return MaterialUiCompatibilityBridge(child: child!);
      },
      home: appState.isLoading || accountState.isLoading
          ? const _AppSplash()
          : appState.error != null
          ? _StartupError(error: appState.error!)
          : !appState.settings.onboardingDone
          ? const OnboardingScreen()
          // A session that expires or gets revoked mid-use flips
          // isSignedIn back to false, bouncing the user here immediately.
          : accountState.isSignedIn
          ? const MainShell()
          : const LoginScreen(),
    );
  }
}

class _AppSplash extends StatelessWidget {
  const _AppSplash();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: Center(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(24),
              child: Image.asset(
                'assets/branding/app_icon.png',
                width: 82,
                height: 82,
                filterQuality: FilterQuality.high,
                excludeFromSemantics: true,
              ),
            ),
            const SizedBox(height: 20),
            const Text(
              'RecallLoop',
              style: TextStyle(
                color: AppTheme.ink,
                fontSize: 28,
                fontWeight: FontWeight.w800,
              ),
            ),
            const SizedBox(height: 20),
            const CircularProgressIndicator(),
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
