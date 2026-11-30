import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../core/app_theme.dart';
import '../providers/app_providers.dart';
import '../widgets/common_widgets.dart';
import 'item_detail_screen.dart';
import 'study_screen.dart';

class MistakesScreen extends ConsumerWidget {
  const MistakesScreen({super.key});

  Future<void> _practice(
    BuildContext context,
    WidgetRef ref,
    List<String> ids,
  ) async {
    final category = await showPracticeCategoryPicker(context);
    if (category == null || !context.mounted) return;
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => StudyScreen(category: category, preferredItemIds: ids),
      ),
    );
    ref.invalidate(mistakesProvider);
    await ref.read(appControllerProvider.notifier).refresh();
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final mistakes = ref.watch(mistakesProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('錯題筆記')),
      body: mistakes.when(
        loading: () => const LoadingPane(),
        error: (error, _) => ErrorPane(
          error: error,
          onRetry: () => ref.invalidate(mistakesProvider),
        ),
        data: (entries) {
          if (entries.isEmpty) {
            return const EmptyState(
              icon: Icons.task_alt_rounded,
              title: '目前沒有待加強題目',
              message: '答錯的內容會保留第一次答案；連續兩次獨立答對後，才會自動移出這裡。',
            );
          }
          return Column(
            children: [
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
                child: FilledButton.icon(
                  onPressed: () => _practice(
                    context,
                    ref,
                    entries.map((entry) => entry.item.id).toList(),
                  ),
                  icon: const Icon(Icons.refresh_rounded),
                  label: Text('練習 ${entries.length} 個待加強內容'),
                ),
              ),
              Expanded(
                child: RefreshIndicator(
                  onRefresh: () async => ref.invalidate(mistakesProvider),
                  child: ListView.separated(
                    padding: const EdgeInsets.fromLTRB(16, 4, 16, 32),
                    itemCount: entries.length,
                    separatorBuilder: (_, _) => const SizedBox(height: 10),
                    itemBuilder: (context, index) {
                      final entry = entries[index];
                      return Card(
                        child: InkWell(
                          onTap: () => Navigator.of(context).push(
                            MaterialPageRoute<void>(
                              builder: (_) =>
                                  ItemDetailScreen(item: entry.item),
                            ),
                          ),
                          borderRadius: BorderRadius.circular(22),
                          child: Padding(
                            padding: const EdgeInsets.all(16),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    Expanded(
                                      child: Text(
                                        entry.item.term,
                                        style: const TextStyle(
                                          color: AppTheme.ink,
                                          fontSize: 19,
                                          fontWeight: FontWeight.w900,
                                        ),
                                      ),
                                    ),
                                    Chip(
                                      avatar: const Icon(
                                        Icons.error_outline_rounded,
                                        size: 17,
                                        color: AppTheme.coral,
                                      ),
                                      label: Text('${entry.count} 次'),
                                    ),
                                  ],
                                ),
                                Text(
                                  '${entry.errorType} · ${entry.item.translation}',
                                  style: const TextStyle(
                                    color: AppTheme.coral,
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                                const Divider(height: 24),
                                _AnswerLine(
                                  label: '第一次答案',
                                  value: entry.firstAnswer.isEmpty
                                      ? '未作答／查看答案'
                                      : entry.firstAnswer,
                                  crossed: true,
                                ),
                                const SizedBox(height: 6),
                                _AnswerLine(
                                  label: '正確答案',
                                  value: entry.correctAnswer,
                                ),
                                const SizedBox(height: 10),
                                Text(
                                  '最近錯誤：${DateFormat('M/d HH:mm').format(entry.lastMistakeAt)}'
                                  '　連續答對 ${entry.consecutiveCorrect}/2',
                                  style: Theme.of(context).textTheme.bodySmall,
                                ),
                              ],
                            ),
                          ),
                        ),
                      );
                    },
                  ),
                ),
              ),
            ],
          );
        },
      ),
    );
  }
}

class _AnswerLine extends StatelessWidget {
  const _AnswerLine({
    required this.label,
    required this.value,
    this.crossed = false,
  });

  final String label;
  final String value;
  final bool crossed;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        SizedBox(
          width: 92,
          child: Text(label, style: Theme.of(context).textTheme.bodySmall),
        ),
        Expanded(
          child: Text(
            value,
            style: TextStyle(
              color: crossed ? AppTheme.coral : AppTheme.forest,
              fontWeight: FontWeight.w800,
              decoration: crossed ? TextDecoration.lineThrough : null,
            ),
          ),
        ),
      ],
    );
  }
}
