import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../core/app_theme.dart';
import '../providers/app_providers.dart';
import '../services/account_service.dart';

/// Mandatory sign-in gate shown by [RecallLoopApp] whenever no user is
/// signed in. Unlike the old optional account dialog in SettingsScreen,
/// there is no cancel affordance here — RecallLoopApp swaps this screen out
/// for MainShell only once accountControllerProvider reports isSignedIn.
class LoginScreen extends ConsumerStatefulWidget {
  const LoginScreen({super.key});

  @override
  ConsumerState<LoginScreen> createState() => _LoginScreenState();
}

class _LoginScreenState extends ConsumerState<LoginScreen> {
  final _formKey = GlobalKey<FormState>();
  final _emailController = TextEditingController();
  final _displayNameController = TextEditingController();
  final _passwordController = TextEditingController();
  bool? _registerModeOverride;
  bool _obscurePassword = true;
  bool _working = false;
  String? _error;

  @override
  void dispose() {
    _emailController.dispose();
    _displayNameController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  bool _effectiveMode(AccountAccess access) =>
      _registerModeOverride ??
      (!access.loginEnabled && access.registrationEnabled);

  void _changeMode(bool registerMode, AccountAccess access) {
    if (registerMode && !access.registrationEnabled) return;
    if (!registerMode && !access.loginEnabled) return;
    setState(() {
      _registerModeOverride = registerMode;
      _error = null;
    });
  }

  Future<void> _submit(bool registerMode) async {
    if (_working || !_formKey.currentState!.validate()) return;
    setState(() {
      _working = true;
      _error = null;
    });
    try {
      final controller = ref.read(accountControllerProvider.notifier);
      if (registerMode) {
        await controller.register(
          email: _emailController.text,
          displayName: _displayNameController.text,
          password: _passwordController.text,
        );
      } else {
        await controller.login(
          email: _emailController.text,
          password: _passwordController.text,
        );
      }
      // accountState.isSignedIn now flips to true; RecallLoopApp swaps this
      // screen out for MainShell on its next build, no navigation needed.
    } catch (error) {
      if (mounted) setState(() => _error = '$error');
    } finally {
      if (mounted) setState(() => _working = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final accountState = ref.watch(accountControllerProvider);
    final access = accountState.access;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 460),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  ClipRRect(
                    borderRadius: BorderRadius.circular(20),
                    child: Image.asset(
                      'assets/branding/app_icon.png',
                      width: 64,
                      height: 64,
                      filterQuality: FilterQuality.high,
                      excludeFromSemantics: true,
                    ),
                  ),
                  const SizedBox(height: 16),
                  Text(
                    '登入 RecallLoop',
                    style: Theme.of(context).textTheme.headlineMedium,
                  ),
                  const SizedBox(height: 6),
                  const Text(
                    '需要登入帳號才能使用 RecallLoop',
                    style: TextStyle(color: AppTheme.muted),
                  ),
                  const SizedBox(height: 28),
                  if (access == null)
                    _AccessUnavailable(
                      error: accountState.error,
                      onRetry: () => ref
                          .read(accountControllerProvider.notifier)
                          .initialize(),
                    )
                  else
                    _buildForm(context, access),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  Widget _buildForm(BuildContext context, AccountAccess access) {
    final registerMode = _effectiveMode(access);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(20),
        child: Form(
          key: _formKey,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              SegmentedButton<bool>(
                segments: [
                  ButtonSegment(
                    value: false,
                    enabled: access.loginEnabled,
                    icon: const Icon(Icons.login_rounded),
                    label: Text(access.loginEnabled ? '登入' : '登入暫停'),
                  ),
                  ButtonSegment(
                    value: true,
                    enabled: access.registrationEnabled,
                    icon: const Icon(Icons.person_add_alt_rounded),
                    label: Text(access.registrationEnabled ? '建立帳號' : '註冊暫停'),
                  ),
                ],
                selected: {registerMode},
                onSelectionChanged: _working
                    ? null
                    : (selection) => _changeMode(selection.first, access),
              ),
              const SizedBox(height: 20),
              if (registerMode) ...[
                TextFormField(
                  controller: _displayNameController,
                  enabled: !_working,
                  textInputAction: TextInputAction.next,
                  decoration: const InputDecoration(
                    labelText: '顯示名稱',
                    prefixIcon: Icon(Icons.badge_outlined),
                  ),
                  validator: (value) =>
                      value == null || value.trim().isEmpty ? '請輸入顯示名稱' : null,
                ),
                const SizedBox(height: 14),
              ],
              TextFormField(
                controller: _emailController,
                enabled: !_working,
                keyboardType: TextInputType.emailAddress,
                textInputAction: TextInputAction.next,
                autocorrect: false,
                decoration: const InputDecoration(
                  labelText: 'Email',
                  prefixIcon: Icon(Icons.alternate_email_rounded),
                ),
                validator: (value) {
                  final email = value?.trim() ?? '';
                  return RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$').hasMatch(email)
                      ? null
                      : '請輸入有效的 Email';
                },
              ),
              const SizedBox(height: 14),
              TextFormField(
                controller: _passwordController,
                enabled: !_working,
                obscureText: _obscurePassword,
                autocorrect: false,
                enableSuggestions: false,
                onFieldSubmitted: (_) => _submit(registerMode),
                decoration: InputDecoration(
                  labelText: '密碼',
                  helperText: registerMode ? '至少 10 個字元' : null,
                  prefixIcon: const Icon(Icons.lock_outline_rounded),
                  suffixIcon: IconButton(
                    tooltip: _obscurePassword ? '顯示密碼' : '隱藏密碼',
                    onPressed: () =>
                        setState(() => _obscurePassword = !_obscurePassword),
                    icon: Icon(
                      _obscurePassword
                          ? Icons.visibility_outlined
                          : Icons.visibility_off_outlined,
                    ),
                  ),
                ),
                validator: (value) =>
                    value == null || value.length < (registerMode ? 10 : 1)
                    ? registerMode
                          ? '密碼至少需要 10 個字元'
                          : '請輸入密碼'
                    : null,
              ),
              if (_error != null) ...[
                const SizedBox(height: 14),
                Text(
                  _error!,
                  style: const TextStyle(
                    color: AppTheme.coral,
                    fontWeight: FontWeight.w700,
                  ),
                ),
              ],
              const SizedBox(height: 20),
              FilledButton(
                onPressed: _working ? null : () => _submit(registerMode),
                child: _working
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      )
                    : Text(registerMode ? '建立帳號' : '登入'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _AccessUnavailable extends StatelessWidget {
  const _AccessUnavailable({required this.error, required this.onRetry});

  final Object? error;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Icon(
              Icons.cloud_off_rounded,
              size: 40,
              color: AppTheme.coral,
            ),
            const SizedBox(height: 12),
            Text('${error ?? '帳號服務目前無法使用'}', textAlign: TextAlign.center),
            const SizedBox(height: 16),
            FilledButton.icon(
              onPressed: onRetry,
              icon: const Icon(Icons.refresh_rounded),
              label: const Text('再試一次'),
            ),
          ],
        ),
      ),
    );
  }
}
