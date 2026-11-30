import 'package:flutter/material.dart';
import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/app_theme.dart';
import '../data/models.dart';
import '../providers/app_providers.dart';

/// 開啟「詢問 AI 助教」的底部彈窗，並帶入目前的單字與目前的例句作為上下文。
Future<void> showAiAssistantSheet(
  BuildContext context, {
  required LearningItem item,
  required ExampleSentence example,
}) {
  return showModalBottomSheet<void>(
    context: context,
    isScrollControlled: true,
    useSafeArea: true,
    builder: (context) => AiAssistantSheet(item: item, example: example),
  );
}

class AiAssistantSheet extends ConsumerStatefulWidget {
  const AiAssistantSheet({
    super.key,
    required this.item,
    required this.example,
  });

  final LearningItem item;
  final ExampleSentence example;

  @override
  ConsumerState<AiAssistantSheet> createState() => _AiAssistantSheetState();
}

class _AiAssistantSheetState extends ConsumerState<AiAssistantSheet> {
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
            example: widget.example,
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
                      '「${widget.item.term}」、英文解釋、目前例句'
                      '「${widget.example.text}」與翻譯，以及你輸入的問題。'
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
                      color: AppTheme.coral.withValues(alpha: 0.12),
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
                              child: MarkdownBody(
                                data: _answer!,
                                styleSheet: MarkdownStyleSheet.fromTheme(
                                  Theme.of(context),
                                ).copyWith(
                                  p: Theme.of(context).textTheme.bodyLarge,
                                  code: Theme.of(context).textTheme.bodyMedium
                                      ?.copyWith(
                                        fontFamily: 'monospace',
                                        backgroundColor: AppTheme.mint,
                                      ),
                                  codeblockDecoration: BoxDecoration(
                                    color: AppTheme.mint,
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                ),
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
