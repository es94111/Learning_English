import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../core/app_theme.dart';
import '../data/models.dart';
import '../providers/app_providers.dart';
import '../widgets/ai_assistant_sheet.dart';
import '../widgets/common_widgets.dart';
import 'settings_screen.dart';

class ItemDetailScreen extends ConsumerStatefulWidget {
  const ItemDetailScreen({super.key, required this.item});

  final LearningItem item;

  @override
  ConsumerState<ItemDetailScreen> createState() => _ItemDetailScreenState();
}

class _ItemDetailScreenState extends ConsumerState<ItemDetailScreen> {
  bool? _favorite;
  Map<String, ReviewState> _reviews = const {};

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final repository = ref.read(repositoryProvider);
    final favorite = await repository.isFavorite(widget.item.id);
    final reviews = await repository.getReviewStates(widget.item.id);
    if (mounted) {
      setState(() {
        _favorite = favorite;
        _reviews = reviews;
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

  Future<void> _showWordInfo(String word) async {
    final match = await ref.read(repositoryProvider).findItemByTerm(word);
    if (!mounted) return;
    await showWordLookupSheet(
      context,
      word: word,
      match: match,
      onSpeak: (speed) => _speak(word, speed: speed),
    );
  }

  Future<void> _openAiAssistant(ExampleSentence example) async {
    await showAiAssistantSheet(context, item: widget.item, example: example);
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
                  if (i > 0)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 14),
                      child: Divider(height: 1),
                    ),
                  _ExampleBlock(
                    example: item.examples[i],
                    onSpeak: _speak,
                    defaultSpeed: appState.settings.examplePlaybackSpeed,
                    onWordInfo: _showWordInfo,
                    onAskAi: aiReady
                        ? () => _openAiAssistant(item.examples[i])
                        : null,
                  ),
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
                  onPressed: aiReady
                      ? () => _openAiAssistant(item.examples.first)
                      : _openAiSettings,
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
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                for (final category in PracticeCategory.values) ...[
                  if (category != PracticeCategory.values.first)
                    const Padding(
                      padding: EdgeInsets.symmetric(vertical: 12),
                      child: Divider(height: 1),
                    ),
                  _ReviewStatusBlock(
                    category: category,
                    review: _reviews[category.value],
                  ),
                ],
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

class _ReviewStatusBlock extends StatelessWidget {
  const _ReviewStatusBlock({required this.category, required this.review});

  final PracticeCategory category;
  final ReviewState? review;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          category.label,
          style: const TextStyle(
            color: AppTheme.forest,
            fontWeight: FontWeight.w800,
          ),
        ),
        const SizedBox(height: 6),
        if (review == null)
          const Text('尚未學習；會依每日佇列安排為新詞。')
        else ...[
          Text(
            '${review!.status} · ${DateFormat('yyyy/MM/dd HH:mm').format(review!.dueAt)} 到期',
            style: const TextStyle(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 6),
          Text(
            '穩定度 ${review!.stability.toStringAsFixed(2)} · 難度 ${review!.difficulty.toStringAsFixed(1)}',
          ),
          const SizedBox(height: 6),
          Text(review!.reason),
        ],
      ],
    );
  }
}

class _ExampleBlock extends StatelessWidget {
  const _ExampleBlock({
    required this.example,
    required this.onSpeak,
    required this.defaultSpeed,
    required this.onWordInfo,
    this.onAskAi,
  });

  final ExampleSentence example;
  final Future<void> Function(String text, {double? speed}) onSpeak;
  final double defaultSpeed;
  final Future<void> Function(String word) onWordInfo;
  final VoidCallback? onAskAi;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        TappableSentenceText(
          text: example.text,
          style: const TextStyle(
            color: AppTheme.ink,
            fontSize: 18,
            height: 1.5,
            fontWeight: FontWeight.w700,
          ),
          onWordTap: onWordInfo,
        ),
        const SizedBox(height: 8),
        Text(example.translation),
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          children: [
            OutlinedButton.icon(
              onPressed: () => onSpeak(example.text, speed: defaultSpeed),
              icon: const Icon(Icons.volume_up_rounded),
              label: const Text('播放'),
            ),
            OutlinedButton.icon(
              onPressed: () => onSpeak(example.text, speed: 0.75),
              icon: const Icon(Icons.slow_motion_video_rounded),
              label: const Text('慢速'),
            ),
            if (onAskAi != null)
              OutlinedButton.icon(
                onPressed: onAskAi,
                icon: const Icon(Icons.auto_awesome_rounded),
                label: const Text('問這句 AI'),
              ),
          ],
        ),
      ],
    );
  }
}
