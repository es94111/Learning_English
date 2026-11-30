import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../core/app_theme.dart';
import '../data/models.dart';
import '../providers/app_providers.dart';
import '../widgets/common_widgets.dart';
import 'item_detail_screen.dart';

class LibraryScreen extends ConsumerStatefulWidget {
  const LibraryScreen({super.key});

  @override
  ConsumerState<LibraryScreen> createState() => _LibraryScreenState();
}

class _LibraryScreenState extends ConsumerState<LibraryScreen> {
  bool _showAll = false;
  String _query = '';

  void _refresh() {
    ref.invalidate(allItemsProvider);
    ref.invalidate(favoritesProvider);
    ref.read(appControllerProvider.notifier).refresh();
  }

  @override
  Widget build(BuildContext context) {
    final asyncItems = ref.watch(
      _showAll ? allItemsProvider : favoritesProvider,
    );
    return Scaffold(
      appBar: AppBar(
        title: const Text('我的單字本'),
        actions: [
          IconButton(
            tooltip: '重新整理',
            onPressed: _refresh,
            icon: const Icon(Icons.refresh_rounded),
          ),
        ],
      ),
      body: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 10),
            child: Column(
              children: [
                TextField(
                  onChanged: (value) => setState(() => _query = value),
                  decoration: const InputDecoration(
                    hintText: '搜尋英文、中文或標籤',
                    prefixIcon: Icon(Icons.search_rounded),
                  ),
                ),
                const SizedBox(height: 10),
                SegmentedButton<bool>(
                  segments: const [
                    ButtonSegment(
                      value: false,
                      icon: Icon(Icons.bookmark_rounded),
                      label: Text('我的收藏'),
                    ),
                    ButtonSegment(
                      value: true,
                      icon: Icon(Icons.library_books_rounded),
                      label: Text('全部內容'),
                    ),
                  ],
                  selected: {_showAll},
                  onSelectionChanged: (value) =>
                      setState(() => _showAll = value.first),
                  showSelectedIcon: false,
                ),
              ],
            ),
          ),
          Expanded(
            child: asyncItems.when(
              loading: () => const LoadingPane(),
              error: (error, _) => ErrorPane(error: error, onRetry: _refresh),
              data: (items) {
                final query = _query.trim().toLowerCase();
                final filtered = items.where((item) {
                  if (query.isEmpty) return true;
                  return item.term.toLowerCase().contains(query) ||
                      item.translation.toLowerCase().contains(query) ||
                      item.tags.any((tag) => tag.toLowerCase().contains(query));
                }).toList();
                if (filtered.isEmpty) {
                  return EmptyState(
                    icon: _showAll
                        ? Icons.search_off_rounded
                        : Icons.bookmark_add_outlined,
                    title: query.isEmpty ? '尚未收藏單字' : '找不到符合的內容',
                    message: query.isEmpty
                        ? '在練習回饋或單字詳情點選書籤，就能隨時回來複習。'
                        : '換一個英文、中文或標籤試試看。',
                    action: query.isEmpty && !_showAll
                        ? FilledButton.tonalIcon(
                            onPressed: () => setState(() => _showAll = true),
                            icon: const Icon(Icons.explore_rounded),
                            label: const Text('瀏覽全部內容'),
                          )
                        : null,
                  );
                }
                return RefreshIndicator(
                  onRefresh: () async => _refresh(),
                  child: ListView.separated(
                    padding: const EdgeInsets.fromLTRB(16, 6, 16, 32),
                    itemCount: filtered.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 10),
                    itemBuilder: (context, index) => _WordTile(
                      item: filtered[index],
                      onTap: () async {
                        await Navigator.of(context).push(
                          MaterialPageRoute<void>(
                            builder: (_) =>
                                ItemDetailScreen(item: filtered[index]),
                          ),
                        );
                        _refresh();
                      },
                    ),
                  ),
                );
              },
            ),
          ),
        ],
      ),
    );
  }
}

class _WordTile extends StatelessWidget {
  const _WordTile({required this.item, required this.onTap});

  final LearningItem item;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return Card(
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(22),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Row(
            children: [
              DecoratedBox(
                decoration: const BoxDecoration(
                  color: AppTheme.mint,
                  borderRadius: BorderRadius.all(Radius.circular(14)),
                ),
                child: SizedBox(
                  width: 48,
                  height: 48,
                  child: Center(
                    child: Text(
                      item.term.substring(0, 1).toUpperCase(),
                      style: const TextStyle(
                        color: AppTheme.forest,
                        fontSize: 20,
                        fontWeight: FontWeight.w900,
                      ),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      item.term,
                      style: const TextStyle(
                        color: AppTheme.ink,
                        fontSize: 18,
                        fontWeight: FontWeight.w800,
                      ),
                    ),
                    const SizedBox(height: 3),
                    Text('${item.partOfSpeech}  ${item.translation}'),
                    const SizedBox(height: 7),
                    Text(
                      item.example,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
              const Icon(Icons.chevron_right_rounded),
            ],
          ),
        ),
      ),
    );
  }
}
