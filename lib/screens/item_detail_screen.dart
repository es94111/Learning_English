import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../core/app_theme.dart';
import '../data/models.dart';
import '../providers/app_providers.dart';
import 'settings_screen.dart';

class ItemDetailScreen extends ConsumerStatefulWidget {
  const ItemDetailScreen({super.key, required this.item});

  final LearningItem item;

  @override
  ConsumerState<ItemDetailScreen> createState() => _ItemDetailScreenState();
}

class _ItemDetailScreenState extends ConsumerState<ItemDetailScreen> {
  bool? _favorite;
  ReviewState? _review;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final repository = ref.read(repositoryProvider);
    final favorite = await repository.isFavorite(widget.item.id);
    final review = await repository.getReviewState(widget.item.id);
    if (mounted) {
      setState(() {
        _favorite = favorite;
        _review = review;
      });
    }
  }

  Future<void> _toggleFavorite() async {
    final favorite = await ref
        .read(repositoryProvider)
        .toggleFavorite(widget.item.id);
    if (mounted) setState(() => _favorite = favorite);
  }

  Future<void> _speak(String text, {double? speed}) async {
    final settings = ref.read(appControllerProvider).settings;
    try {
      await ref
          .read(ttsServiceProvider)
          .speak(
            text,
            speed: speed ?? settings.playbackSpeed,
            preferDevice: settings.ttsSource == TtsSource.device,
          );
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('裝置英文語音目前無法使用')));
    }
  }

  Future<void> _openAiAssistant() async {
    await showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      builder: (context) => _AiAssistantSheet(item: widget.item),
    );
  }

  Future<void> _openAiSettings() async {
    await Navigator.of(context).push(
      MaterialPageRoute<void>(builder: (context) => const SettingsScreen()),
    );
  }

  @override
  Widget build(BuildContext context) {
    final item = widget.item;
    final appState = ref.watch(appControllerProvider);
    final aiReady = appState.settings.aiEnabled && appState.hasAiApiKey;
    return Scaffold(
      appBar: AppBar(
        title: const Text('單字詳情'),
        actions: [
          IconButton(
            tooltip: _favorite == true ? '取消收藏' : '加入單字本',
            onPressed: _favorite == null ? null : _toggleFavorite,
            icon: Icon(
              _favorite == true
                  ? Icons.bookmark_rounded
                  : Icons.bookmark_border_rounded,
              color: _favorite == true ? AppTheme.gold : null,
            ),
          ),
        ],
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(18, 12, 18, 36),
        children: [
          Card(
            color: AppTheme.mint,
            child: Padding(
              padding: const EdgeInsets.all(22),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          item.term,
                          style: const TextStyle(
                            color: AppTheme.ink,
                            fontSize: 32,
                            fontWeight: FontWeight.w900,
                          ),
                        ),
                      ),
                      IconButton.filled(
                        tooltip: '播放字詞',
                        onPressed: () => _speak(item.term),
                        icon: const Icon(Icons.volume_up_rounded),
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text(
                    '${item.partOfSpeech}  ${item.translation}',
                    style: const TextStyle(
                      color: AppTheme.forest,
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  const SizedBox(height: 14),
                  Wrap(
                    spacing: 7,
                    runSpacing: 7,
                    children: [
                      Chip(
                        label: Text(item.itemType == 'phrase' ? '片語' : '單字'),
                      ),
                      Chip(label: Text('難度 ${item.difficulty}')),
                      ...item.tags.map((tag) => Chip(label: Text(tag))),
                    ],
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 18),
          _DetailSection(
            title: 'English definition',
            icon: Icons.menu_book_rounded,
            child: Text(
              item.definitionEn,
              style: Theme.of(context).textTheme.bodyLarge,
            ),
          ),
          const SizedBox(height: 14),
          _DetailSection(
            title: item.examples.length > 1
                ? '例句（共 ${item.examples.length} 句）'
                : '例句',
            icon: Icons.format_quote_rounded,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (var i = 0; i < item.examples.length; i++) ...[
                  if (i > 0) const Padding(
                    padding: EdgeInsets.symmetric(vertical: 14),
                    child: Divider(height: 1),
                  ),
                  _ExampleBlock(example: item.examples[i], onSpeak: _speak),
                ],
              ],
            ),
          ),
          const SizedBox(height: 14),
          _DetailSection(
            title: 'AI 助教',
            icon: Icons.auto_awesome_rounded,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  aiReady
                      ? '使用 ${appState.settings.aiProvider.label} · ${appState.settings.aiModel} 解釋文法、語意與用法。'
                      : '設定你自己的 AI API 提供者與金鑰後，可針對這個學習內容提問。',
                ),
                const SizedBox(height: 12),
                FilledButton.icon(
                  onPressed: aiReady ? _openAiAssistant : _openAiSettings,
                  icon: Icon(
                    aiReady ? Icons.forum_outlined : Icons.settings_outlined,
                  ),
                  label: Text(aiReady ? '詢問 AI' : '設定 AI 提供者'),
                ),
                if (aiReady) ...[
                  const SizedBox(height: 9),
                  Text(
                    '送出前會顯示要分享的內容；此功能需要網路並可能產生 API 費用。',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 14),
          _DetailSection(
            title: '複習狀態',
            icon: Icons.event_repeat_rounded,
            child: _review == null
                ? const Text('尚未學習；會依每日佇列安排為新詞。')
                : Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '${_review!.status} · ${DateFormat('yyyy/MM/dd HH:mm').format(_review!.dueAt)} 到期',
                        style: const TextStyle(fontWeight: FontWeight.w800),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        '穩定度 ${_review!.stability.toStringAsFixed(2)} · 難度 ${_review!.difficulty.toStringAsFixed(1)}',
                      ),
                      const SizedBox(height: 6),
                      Text(_review!.reason),
                    ],
                  ),
          ),
          const SizedBox(height: 14),
          _DetailSection(
            title: '內容來源與授權',
            icon: Icons.verified_user_outlined,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  item.source,
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 4),
                Text(item.license),
                const SizedBox(height: 4),
                Text('內容版本 ${item.contentVersion}'),
                const SizedBox(height: 10),
                const Text(
                  '音訊由 AI 語音合成，並非真人錄音；遠端音訊不可用時會改用裝置 TTS。',
                  style: TextStyle(fontWeight: FontWeight.w700),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}

class _AiAssistantSheet extends ConsumerStatefulWidget {
  const _AiAssistantSheet({required this.item});

  final LearningItem item;

  @override
  ConsumerState<_AiAssistantSheet> createState() => _AiAssistantSheetState();
}

class _AiAssistantSheetState extends ConsumerState<_AiAssistantSheet> {
  final _questionController = TextEditingController();
  bool _sending = false;
  String? _answer;
  String? _error;

  static const _suggestions = [
    '這個字在例句中為什麼這樣用？',
    '請比較它和常見近義詞的差別。',
    '請再給我兩個生活化例句。',
  ];

  @override
  void dispose() {
    _questionController.dispose();
    super.dispose();
  }

  Future<void> _ask() async {
    if (_sending) return;
    final settings = ref.read(appControllerProvider).settings;
    setState(() {
      _sending = true;
      _answer = null;
      _error = null;
    });
    try {
      final answer = await ref
          .read(aiAssistantServiceProvider)
          .askAboutItem(
            settings: settings,
            item: widget.item,
            question: _questionController.text,
          );
      if (!mounted) return;
      setState(() => _answer = answer);
    } catch (error) {
      if (!mounted) return;
      setState(() => _error = error.toString());
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final settings = ref.watch(appControllerProvider).settings;
    final bottomInset = MediaQuery.viewInsetsOf(context).bottom;
    return AnimatedPadding(
      duration: const Duration(milliseconds: 180),
      padding: EdgeInsets.only(bottom: bottomInset),
      child: SizedBox(
        height: MediaQuery.sizeOf(context).height * 0.82,
        child: Column(
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 14, 10, 10),
              child: Row(
                children: [
                  const Icon(
                    Icons.auto_awesome_rounded,
                    color: AppTheme.forest,
                  ),
                  const SizedBox(width: 10),
                  const Expanded(
                    child: Text(
                      '詢問 AI 助教',
                      style: TextStyle(
                        color: AppTheme.ink,
                        fontSize: 20,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                  ),
                  IconButton(
                    tooltip: '關閉',
                    onPressed: _sending ? null : () => Navigator.pop(context),
                    icon: const Icon(Icons.close_rounded),
                  ),
                ],
              ),
            ),
            const Divider(height: 1),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(20, 18, 20, 24),
                children: [
                  Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: AppTheme.mint,
                      borderRadius: BorderRadius.circular(16),
                    ),
                    child: Text(
                      '將傳送給 ${settings.aiProvider.label}：'
                      '「${widget.item.term}」、英文解釋、例句、翻譯，以及你輸入的問題。'
                      '不會傳送學習進度或其他題目。',
                      style: const TextStyle(fontWeight: FontWeight.w700),
                    ),
                  ),
                  const SizedBox(height: 16),
                  TextField(
                    controller: _questionController,
                    enabled: !_sending,
                    minLines: 3,
                    maxLines: 5,
                    maxLength: 1000,
                    textInputAction: TextInputAction.newline,
                    decoration: const InputDecoration(
                      labelText: '你想問什麼？',
                      hintText: '例如：這個片語和相近說法有什麼差別？',
                      alignLabelWithHint: true,
                    ),
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: _suggestions
                        .map(
                          (suggestion) => ActionChip(
                            label: Text(suggestion),
                            onPressed: _sending
                                ? null
                                : () {
                                    _questionController.text = suggestion;
                                    _questionController.selection =
                                        TextSelection.collapsed(
                                          offset: suggestion.length,
                                        );
                                  },
                          ),
                        )
                        .toList(),
                  ),
                  const SizedBox(height: 16),
                  FilledButton.icon(
                    onPressed: _sending ? null : _ask,
                    icon: _sending
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(strokeWidth: 2),
                          )
                        : const Icon(Icons.send_rounded),
                    label: Text(_sending ? '正在詢問…' : '送出問題'),
                  ),
                  if (_error != null) ...[
                    const SizedBox(height: 18),
                    Card(
                      color: const Color(0xFFFFEAE5),
                      child: Padding(
                        padding: const EdgeInsets.all(16),
                        child: Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const Icon(
                              Icons.error_outline_rounded,
                              color: AppTheme.coral,
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Text(
                                _error!,
                                style: const TextStyle(
                                  color: AppTheme.coral,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                  if (_answer != null) ...[
                    const SizedBox(height: 18),
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(18),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                const Icon(
                                  Icons.auto_awesome_rounded,
                                  size: 20,
                                  color: AppTheme.forest,
                                ),
                                const SizedBox(width: 8),
                                Text(
                                  '${settings.aiProvider.label} 的回答',
                                  style: const TextStyle(
                                    color: AppTheme.ink,
                                    fontWeight: FontWeight.w900,
                                  ),
                                ),
                              ],
                            ),
                            const SizedBox(height: 12),
                            SelectionArea(
                              child: Text(
                                _answer!,
                                style: Theme.of(context).textTheme.bodyLarge,
                              ),
                            ),
                            const SizedBox(height: 12),
                            Text(
                              'AI 可能出錯；重要文法與用法請再核對可靠字典。',
                              style: Theme.of(context).textTheme.bodySmall,
                            ),
                          ],
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _DetailSection extends StatelessWidget {
  const _DetailSection({
    required this.title,
    required this.icon,
    required this.child,
  });

  final String title;
  final IconData icon;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(18),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Icon(icon, size: 21, color: AppTheme.forest),
                const SizedBox(width: 8),
                Text(
                  title,
                  style: const TextStyle(
                    color: AppTheme.ink,
                    fontWeight: FontWeight.w800,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 13),
            child,
          ],
        ),
      ),
    );
  }
}

class _ExampleBlock extends StatelessWidget {
  const _ExampleBlock({required this.example, required this.onSpeak});

  final ExampleSentence example;
  final Future<void> Function(String text, {double? speed}) onSpeak;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          example.text,
          style: const TextStyle(
            color: AppTheme.ink,
            fontSize: 18,
            height: 1.5,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 8),
        Text(example.translation),
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          children: [
            OutlinedButton.icon(
              onPressed: () => onSpeak(example.text),
              icon: const Icon(Icons.volume_up_rounded),
              label: const Text('播放'),
            ),
            OutlinedButton.icon(
              onPressed: () => onSpeak(example.text, speed: 0.75),
              icon: const Icon(Icons.slow_motion_video_rounded),
              label: const Text('慢速'),
            ),
          ],
        ),
      ],
    );
  }
}
