import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../core/app_theme.dart';
import '../data/models.dart';
import '../providers/app_providers.dart';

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
          .speak(text, speed: speed ?? settings.playbackSpeed);
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(const SnackBar(content: Text('裝置英文語音目前無法使用')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final item = widget.item;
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
            title: '例句',
            icon: Icons.format_quote_rounded,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  item.example,
                  style: const TextStyle(
                    color: AppTheme.ink,
                    fontSize: 18,
                    height: 1.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
                const SizedBox(height: 8),
                Text(item.exampleTranslation),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  children: [
                    OutlinedButton.icon(
                      onPressed: () => _speak(item.example),
                      icon: const Icon(Icons.volume_up_rounded),
                      label: const Text('播放'),
                    ),
                    OutlinedButton.icon(
                      onPressed: () => _speak(item.example, speed: 0.75),
                      icon: const Icon(Icons.slow_motion_video_rounded),
                      label: const Text('慢速'),
                    ),
                  ],
                ),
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
