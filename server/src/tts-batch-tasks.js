// Server-side port of buildBatchTtsTasks() in server/public/admin.js. Must be
// kept in sync with that copy — it decides which text fields get turned into
// TTS jobs when the admin triggers batch speech generation. Operates on
// publicContent()-shaped rows (see admin-routes.js), not raw DB rows.
const BATCH_TTS_FIELDS = [
  { key: 'english', label: '單字/英文內容' },
  { key: 'exampleSentence', label: '例句' },
];

// 需與 App 端 lib/widgets/common_widgets.dart 的 TappableSentenceText._wordPattern
// 保持一致：練習畫面點擊例句單字時，App 會用該正則切出的原始字串（保留大小寫）去查
// /v1/audio/resolve，查不到就悄悄回退裝置 TTS。這裡把例句拆出的單字也納入批次產生，
// 才不會讓「單字＋例句」都有語音、但例句裡點得到的個別單字卻永遠沒有的落差。
const SENTENCE_WORD_PATTERN = /[A-Za-z]+(?:['’][A-Za-z]+)*/g;

export function buildBatchTtsTasks(items) {
  const tasks = [];
  const seenWords = new Set();
  const collectSentenceWords = (sentence) => {
    for (const match of sentence.matchAll(SENTENCE_WORD_PATTERN)) {
      const word = match[0];
      if (seenWords.has(word)) continue;
      seenWords.add(word);
      tasks.push({ itemTitle: '', field: '例句單字', text: word });
    }
  };
  for (const item of items) {
    for (const field of BATCH_TTS_FIELDS) {
      const text = (item[field.key] || '').trim();
      if (text) tasks.push({ itemTitle: item.title, field: field.label, text });
    }
    const sentence = (item.exampleSentence || '').trim();
    if (sentence) collectSentenceWords(sentence);
    (item.additionalExamples || []).forEach((example, index) => {
      const text = (example.text || '').trim();
      if (text) {
        tasks.push({ itemTitle: item.title, field: `更多例句 ${index + 1}`, text });
        collectSentenceWords(text);
      }
    });
  }
  return tasks;
}
