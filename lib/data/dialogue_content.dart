/// 內建的情境式英文對話課程。
///
/// 這些內容不依賴網路或帳號，讓對話練習和既有的離線優先題庫一樣，
/// 即使同步服務暫時不可用也能繼續學習。
class DialogueTurn {
  const DialogueTurn({
    required this.prompt,
    required this.answer,
    required this.acceptableAnswers,
    required this.hint,
    required this.focus,
  });

  final String prompt;
  final String answer;
  final List<String> acceptableAnswers;
  final String hint;
  final String focus;
}

class DialogueLesson {
  const DialogueLesson({
    required this.id,
    required this.title,
    required this.subtitle,
    required this.description,
    required this.level,
    required this.category,
    required this.turns,
  });

  final String id;
  final String title;
  final String subtitle;
  final String description;
  final String level;
  final String category;
  final List<DialogueTurn> turns;
}

const dialogueLessons = <DialogueLesson>[
  DialogueLesson(
    id: 'seattle-food-01',
    title: '西雅圖美食征服記',
    subtitle: '從訂位到結帳，完整練習外出用餐的英文',
    description: '在餐廳裡詢問推薦、提出需求、處理點餐問題，最後自然地完成結帳。',
    level: 'A2',
    category: '旅行',
    turns: [
      DialogueTurn(
        prompt: '這裡最受歡迎的菜是什麼？',
        answer: 'What is the most popular dish here?',
        acceptableAnswers: ['What is the most popular dish here?'],
        hint: '用 What is the most popular ...? 詢問店裡最受歡迎的品項。',
        focus: '詢問推薦',
      ),
      DialogueTurn(
        prompt: '我想試試看當地的海鮮。',
        answer: "I'd like to try some local seafood.",
        acceptableAnswers: [
          "I'd like to try some local seafood.",
          'I would like to try some local seafood.',
        ],
        hint: '用 I\'d like to ... 禮貌地表達想做的事。',
        focus: '表達需求',
      ),
      DialogueTurn(
        prompt: '這道菜裡有堅果嗎？',
        answer: 'Does this dish contain nuts?',
        acceptableAnswers: ['Does this dish contain nuts?'],
        hint: '第三人稱單數問句用 Does this dish ...? 開頭。',
        focus: '確認食材',
      ),
      DialogueTurn(
        prompt: '可以把辣度調低一點嗎？',
        answer: 'Could you make it less spicy?',
        acceptableAnswers: ['Could you make it less spicy?'],
        hint: '用 Could you ...? 提出禮貌請求，less spicy 表示少一點辣。',
        focus: '提出請求',
      ),
      DialogueTurn(
        prompt: '我們可以坐靠窗的位置嗎？',
        answer: 'Could we sit by the window?',
        acceptableAnswers: ['Could we sit by the window?'],
        hint: '用 Could we ...? 詢問是否可以做某件事。',
        focus: '詢問座位',
      ),
      DialogueTurn(
        prompt: '你推薦哪一種飲料？',
        answer: 'Which drink do you recommend?',
        acceptableAnswers: ['Which drink do you recommend?'],
        hint: 'Which drink ...? 用來從多個飲料選項中請對方推薦。',
        focus: '詢問推薦',
      ),
      DialogueTurn(
        prompt: '請問需要多久才會上菜？',
        answer: 'How long will it take for the food to arrive?',
        acceptableAnswers: ['How long will it take for the food to arrive?'],
        hint: 'How long will it take ...? 用來詢問還要等待多久。',
        focus: '詢問時間',
      ),
      DialogueTurn(
        prompt: '不好意思，我點的不是這道菜。',
        answer: "Excuse me, I didn't order this dish.",
        acceptableAnswers: [
          "Excuse me, I didn't order this dish.",
          'Excuse me, I did not order this dish.',
        ],
        hint: '先用 Excuse me 引起注意，再用 I didn\'t order ... 說明問題。',
        focus: '處理點餐問題',
      ),
      DialogueTurn(
        prompt: '可以幫我把這道菜打包嗎？',
        answer: 'Could you pack this dish to go?',
        acceptableAnswers: ['Could you pack this dish to go?'],
        hint: 'pack ... to go 表示把食物打包帶走。',
        focus: '提出請求',
      ),
      DialogueTurn(
        prompt: '我們可以分開付款嗎？',
        answer: 'Can we pay separately?',
        acceptableAnswers: ['Can we pay separately?'],
        hint: '用 Can we ...? 詢問付款方式，separately 表示分開。',
        focus: '付款溝通',
      ),
      DialogueTurn(
        prompt: '謝謝，你的服務很棒。',
        answer: 'Thank you, your service was great.',
        acceptableAnswers: ['Thank you, your service was great.'],
        hint: '用 Thank you 開頭，再用 was great 給予簡單自然的稱讚。',
        focus: '禮貌道謝',
      ),
    ],
  ),
];

DialogueLesson get primaryDialogueLesson => dialogueLessons.first;
