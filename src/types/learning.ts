export type MinnaLevel = 1 | 2;

export type VocabCategory = 'main' | 'reference';

export interface VocabItem {
  id: string;
  minnaLevel: MinnaLevel;
  chapter: number;
  category: VocabCategory;
  japanese: string;
  furigana: string;
  meaning: string;
  notes?: string;
  isCustom?: boolean;
}

export interface BunpoExample {
  japanese: string;
  furigana: string;
  meaning: string;
}

export interface BunpoItem {
  id: string;
  minnaLevel: MinnaLevel;
  chapter: number;
  pattern: string;
  meaning: string;
  explanation: string;
  examples: BunpoExample[];
  isCustom?: boolean;
}

export type KanjiLevel = 'N5' | 'N4' | 'N3';

export interface KanjiExample {
  word: string;
  reading: string;
  meaning: string;
}

export interface KanjiItem {
  id: string;
  character: string;
  level: KanjiLevel;
  meaning: string;
  onyomi: string[];
  kunyomi: string[];
  examples: KanjiExample[];
  chapter?: number;
  mnemonic?: string;
  isCustom?: boolean;
}

export interface CustomLearningData {
  vocab: VocabItem[];
  kanji: KanjiItem[];
  bunpo: BunpoItem[];
}

export interface LearningDataPool {
  vocab: VocabItem[];
  kanji: KanjiItem[];
  bunpo: BunpoItem[];
}

export interface ChoukaiItem {
  id: string;
  minnaLevel: MinnaLevel;
  chapter: number;
  title: string;
  japanese: string;
  furigana: string;
  meaning: string;
  question: string;
  options: string[];
  correctIndex: number;
  hint?: string;
}

export interface DokkaiSentence {
  japanese: string;
  furigana: string;
  meaning: string;
}

export interface DokkaiItem {
  id: string;
  minnaLevel: MinnaLevel;
  chapter: number;
  title: string;
  subtitle: string;
  sentences: DokkaiSentence[];
  question: string;
  options: string[];
  correctIndex: number;
}

export interface SessionsData {
  choukai: ChoukaiItem[];
  dokkai: DokkaiItem[];
}

export interface ChapterMeta {
  minnaLevel: MinnaLevel;
  chapter: number;
  title: string;
  jpTheme: string;
}

export interface ReviewRecord {
  lastReviewed: string;
  count: number;
  needsReview?: boolean;
}

export type ActivityCategory =
  | 'vocab'
  | 'kanji'
  | 'bunpo'
  | 'kana'
  | 'conjugation'
  | 'numbers';

export interface CategoryAccuracyStat {
  correct: number;
  total: number;
}

export interface DailyActivityRecord {
  date: string;
  cardsReviewed: number;
  quizAnswered: number;
  quizCorrect: number;
  studyMinutes: number;
  categories: Partial<Record<ActivityCategory, CategoryAccuracyStat>>;
}

export interface UserProgress {
  version: number;
  userName: string;
  avatarDataUrl?: string;
  darkMode: boolean;
  showFurigana: boolean;
  speechRate: number;
  preferredVoiceURI?: string;
  hapticEnabled: boolean;
  lastBackupDate?: string;
  xp: number;
  streak: number;
  longestStreak: number;
  lastActiveDate: string;
  dailyNewCardLimit: number | null;
  maxReviewPerSession: number | null;
  newCardsTodayCount: number;
  newCardsTodayDate: string;
  completedChapters: number[];
  completedChoukaiIds: string[];
  completedDokkaiIds: string[];
  bookmarkedVocabIds: string[];
  reviewedItems: Record<string, ReviewRecord>;
  dailyActivity: Record<string, DailyActivityRecord>;
}

export type TabId = 'home' | 'path' | 'quiz' | 'kana' | 'profile';

export type ChapterSubTab = 'kotoba' | 'bunpo' | 'kanji' | 'latihan';

export type SrsItemType = 'vocab' | 'kanji' | 'bunpo';

export type SrsRating = 'again' | 'hard' | 'good' | 'easy';

export interface SrsItemState {
  itemId: string;
  itemType: SrsItemType;
  interval: number;
  easeFactor: number;
  repetitions: number;
  nextReviewDate: string;
  wrongCount: number;
  lastReviewed?: string;
  suspended?: boolean;
}

export type SrsStoreMap = Record<string, SrsItemState>;

export type QuizCategory =
  | 'mixed'
  | 'vocab_main'
  | 'vocab_reference'
  | 'kanji'
  | 'bunpo';

export type QuizSourceMode = 'chapters' | 'wrong';

export type QuizMode =
  | 'choice'
  | 'typing'
  | 'dictation'
  | 'particle'
  | 'sentence_order'
  | 'conjugation'
  | 'numbers'
  | 'kanji_writing';

export type TypingVocabFilter = 'all' | 'main' | 'reference';

export type SentenceSourceFilter = 'all' | 'bunpo' | 'dokkai';

export type KanaQuizMode =
  | 'kana_to_romaji'
  | 'romaji_to_kana'
  | 'audio_to_kana';

export type KanaQuizScript = 'hiragana' | 'katakana' | 'mixed';

export interface KanaStatRecord {
  kana: string;
  romaji: string;
  script: 'hiragana' | 'katakana';
  group: 'seion' | 'dakuon' | 'yoon';
  correct: number;
  wrong: number;
}

export type KanaStatsMap = Record<string, KanaStatRecord>;

export type VerbGroup = 1 | 2 | 3;

export interface VerbEntry {
  vocabId: string;
  chapter: number;
  japanese: string;
  furigana: string;
  meaning: string;
  group: VerbGroup;
}

export type ConjugationForm =
  | 'te'
  | 'nai'
  | 'ta'
  | 'jisho'
  | 'potential'
  | 'volitional'
  | 'imperative'
  | 'conditional'
  | 'passive'
  | 'causative';

export interface ConjugationRuleStat {
  ruleKey: string;
  ruleLabel: string;
  form: ConjugationForm;
  correct: number;
  wrong: number;
}

export type ConjugationStatsMap = Record<string, ConjugationRuleStat>;

export type NumbersCategory =
  | 'big_numbers'
  | 'dates'
  | 'time'
  | 'calendar_age'
  | 'counters';

export type NumbersQuizDirection = 'visual_to_kana' | 'audio_to_visual';

export type SubView =
  | { type: 'chapter'; chapter: number; initialTab?: ChapterSubTab }
  | { type: 'choukai'; chapterFilter?: number }
  | { type: 'dokkai'; chapterFilter?: number }
  | { type: 'review'; maxCards?: number; mode?: 'standard' | 'leech' }
  | { type: 'stats' }
  | { type: 'kanji'; initialKanjiId?: string; initialQuery?: string }
  | { type: 'vocab'; initialQuery?: string }
  | { type: 'bunpo'; initialQuery?: string };
