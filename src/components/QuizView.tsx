import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  AlertCircle,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  EyeOff,
  Flame,
  Headphones,
  Info,
  Keyboard,
  Lightbulb,
  ListChecks,
  PenTool,
  Puzzle,
  Repeat,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { CHAPTERS, chapterHasData } from '../data/chapters';
import { getTodaySrsSummary, getWrongCount } from '../services/srsService';
import type {
  ActivityCategory,
  KanjiLevel,
  LearningDataPool,
  QuizCategory,
  QuizMode,
  QuizSourceMode,
  SentenceSourceFilter,
  SrsItemType,
  SrsStoreMap,
  TypingVocabFilter,
  UserProgress,
} from '../types/learning';
import { triggerHaptic } from '../utils/haptic';
import {
  MAX_QUIZ_QUESTION_COUNT,
  MIN_QUIZ_QUESTION_COUNT,
  buildQuestionForItem,
  buildTypingQuestionForItem,
  generateQuizQuestions,
  generateTypingQuizQuestions,
  getAvailableQuestionPoolSize,
  getAvailableTypingPoolSize,
  type QuizQuestion,
  type TypingQuizQuestion,
} from '../utils/quizGenerator';
import {
  convertRomajiToKana,
  isTypingAnswerCorrect,
  type KanaTarget,
} from '../utils/romajiToKana';
import {
  generateParticleQuestions,
  generateSentenceOrderQuestions,
  getAvailableParticlePoolSize,
  getAvailableSentenceOrderPoolSize,
  reshuffleParticleQuestion,
  reshuffleSentenceOrderQuestion,
  type ParticleQuizQuestion,
  type SentenceOrderQuestion,
} from '../utils/sentenceQuizGenerator';
import {
  MISSING_JA_VOICE_SHORT_TIP,
  getJapaneseVoiceState,
  isSpeechSupported,
  speakJapanese,
  stopSpeech,
  subscribeJapaneseVoices,
} from '../utils/speech';
import { useQuizArrowNavigation } from '../hooks/useQuizArrowNavigation';
import { getNewCardsIntroducedToday } from '../utils/storage';
import { ConjugationQuizView } from './ConjugationQuizView';
import { KanjiWritingQuizView } from './KanjiWritingQuizView';
import { NumbersQuizView } from './NumbersQuizView';
import { QuizFooter, QuizReviewBadge } from './QuizNavControls';
import { SenaMascot, getQuizScoreMascot } from './SenaMascot';
import { SpeakButton } from './SpeakButton';

interface QuizViewProps {
  progress: UserProgress;
  srsMap: SrsStoreMap;
  dataPool: LearningDataPool;
  initialSourceMode?: QuizSourceMode;
  onRecordQuizOutcome: (
    itemId: string,
    itemType: SrsItemType,
    isCorrect: boolean,
    xpEarned: number,
  ) => void;
  onRecordPracticeAnswer: (
    category: ActivityCategory,
    isCorrect: boolean,
    xpEarned: number,
  ) => void;
  onOpenReview: () => void;
  onQuizPlayingChange: (playing: boolean) => void;
}

type QuizPhase = 'setup' | 'playing' | 'summary';

type ActiveQuizQuestion =
  | { kind: 'choice'; data: QuizQuestion }
  | { kind: 'typing'; data: TypingQuizQuestion }
  | { kind: 'dictation'; data: TypingQuizQuestion }
  | { kind: 'particle'; data: ParticleQuizQuestion }
  | { kind: 'sentence_order'; data: SentenceOrderQuestion };

interface QuizAnswerRecord {
  question: ActiveQuizQuestion;
  selectedOptionId: string | null;
  typedInput: string;
  kanaTarget: KanaTarget;
  selectedChunkIds: string[];
  chosenLabel: string;
  correctLabel: string;
  correctReading?: string;
  promptSummary: string;
  audioText?: string;
  isCorrect: boolean;
  earnedXp: number;
}

const QUIZ_MODE_OPTIONS: {
  id: QuizMode;
  label: string;
  subtitle: string;
  icon: typeof ListChecks;
  spanFullMobile?: boolean;
}[] = [
  {
    id: 'choice',
    label: 'Pilihan Ganda',
    subtitle: 'Pilih jawaban',
    icon: ListChecks,
    spanFullMobile: true,
  },
  {
    id: 'typing',
    label: 'Ketik',
    subtitle: 'Arti → Jepang',
    icon: Keyboard,
  },
  {
    id: 'dictation',
    label: 'Dikte',
    subtitle: 'Audio → Ketik',
    icon: Headphones,
  },
  {
    id: 'particle',
    label: 'Isi Partikel',
    subtitle: 'Lengkapi kalimat',
    icon: Puzzle,
  },
  {
    id: 'sentence_order',
    label: 'Susun Kalimat',
    subtitle: 'Urutkan frasa',
    icon: ArrowUpDown,
  },
  {
    id: 'conjugation',
    label: 'Konjugasi',
    subtitle: 'Bentuk kata kerja',
    icon: Repeat,
  },
  {
    id: 'numbers',
    label: 'Angka & Waktu',
    subtitle: 'Tanggal, jam & satuan',
    icon: Clock,
  },
  {
    id: 'kanji_writing',
    label: 'Tulis Kanji',
    subtitle: 'Tulis goresan ala Ringotan',
    icon: PenTool,
    spanFullMobile: true,
  },
];

const CATEGORY_OPTIONS: { id: QuizCategory; label: string }[] = [
  { id: 'mixed', label: 'Campuran' },
  { id: 'vocab_main', label: 'Kosakata Utama' },
  { id: 'vocab_reference', label: 'Kata Referensi' },
  { id: 'kanji', label: 'Kanji' },
  { id: 'bunpo', label: 'Bunpou' },
];

const TYPING_FILTER_OPTIONS: { id: TypingVocabFilter; label: string }[] = [
  { id: 'all', label: 'Semua Kosakata' },
  { id: 'main', label: 'Kosakata Utama' },
  { id: 'reference', label: 'Kata Referensi' },
];

const SENTENCE_SOURCE_OPTIONS: { id: SentenceSourceFilter; label: string }[] = [
  { id: 'all', label: 'Semua (Bunpou & Dokkai)' },
  { id: 'bunpo', label: 'Bunpou' },
  { id: 'dokkai', label: 'Dokkai' },
];

const QUESTION_COUNTS = [10, 20, 30, 50] as const;

export function QuizView({
  progress,
  srsMap,
  dataPool,
  initialSourceMode = 'chapters',
  onRecordQuizOutcome,
  onRecordPracticeAnswer,
  onOpenReview,
  onQuizPlayingChange,
}: QuizViewProps) {
  const readyChapters = useMemo(
    () => CHAPTERS.filter((c) => chapterHasData(c.chapter, dataPool)),
    [dataPool],
  );

  // Setup state
  const [phase, setPhase] = useState<QuizPhase>('setup');
  const [subModePhase, setSubModePhase] = useState<QuizPhase>('setup');
  const [quizMode, setQuizMode] = useState<QuizMode>('choice');
  const [sourceMode, setSourceMode] =
    useState<QuizSourceMode>(initialSourceMode);
  const [selectedChapters, setSelectedChapters] = useState<number[]>(() =>
    readyChapters.map((c) => c.chapter),
  );
  const [selectedCategory, setSelectedCategory] =
    useState<QuizCategory>('mixed');
  const [kanjiLevelFilter, setKanjiLevelFilter] = useState<'ALL' | KanjiLevel>(
    'ALL',
  );
  const [typingVocabFilter, setTypingVocabFilter] =
    useState<TypingVocabFilter>('all');
  const [sentenceSourceFilter, setSentenceSourceFilter] =
    useState<SentenceSourceFilter>('all');
  const [countMode, setCountMode] = useState<'preset' | 'custom'>('preset');
  const [questionCount, setQuestionCount] = useState<number>(10);
  const [customCountInput, setCustomCountInput] = useState<string>('25');
  const [hardMode, setHardMode] = useState<boolean>(false);
  const [showChapterPicker, setShowChapterPicker] = useState<boolean>(false);

  // Active quiz state
  const [questions, setQuestions] = useState<ActiveQuizQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [highestIndex, setHighestIndex] = useState(0);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [typedInput, setTypedInput] = useState('');
  const [kanaTarget, setKanaTarget] = useState<KanaTarget>('hiragana');
  const [selectedChunkIds, setSelectedChunkIds] = useState<string[]>([]);
  const [showHint, setShowHint] = useState(false);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [sessionXp, setSessionXp] = useState(0);
  const [recordsByIndex, setRecordsByIndex] = useState<
    Record<number, QuizAnswerRecord>
  >({});
  const [dictationPlayingRate, setDictationPlayingRate] = useState<
    'normal' | 'slow' | null
  >(null);

  const isComposingRef = useRef(false);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const justCheckedRef = useRef(false);
  const autoPlayedIndicesRef = useRef<Set<number>>(new Set());

  const currentQuestion = questions[currentIndex];
  const currentRecord = recordsByIndex[currentIndex];
  const isChecked = Boolean(currentRecord);
  const isReviewing = currentIndex < highestIndex && isChecked;
  const displayedOptionId = currentRecord
    ? currentRecord.selectedOptionId
    : selectedOptionId;
  const displayedTypedInput = currentRecord
    ? currentRecord.typedInput
    : typedInput;
  const displayedKanaTarget = currentRecord
    ? currentRecord.kanaTarget
    : kanaTarget;
  const displayedChunkIds = currentRecord
    ? currentRecord.selectedChunkIds
    : selectedChunkIds;
  const displayedShowHint = isReviewing ? false : showHint;

  const orderedRecords = useMemo(
    () =>
      questions
        .map((_, idx) => recordsByIndex[idx])
        .filter((r): r is QuizAnswerRecord => Boolean(r)),
    [questions, recordsByIndex],
  );

  useEffect(() => {
    if (isChecked && justCheckedRef.current && feedbackRef.current) {
      justCheckedRef.current = false;
      feedbackRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'nearest',
      });
    }
  }, [isChecked]);

  const speechSupported = isSpeechSupported();
  const voiceState = useSyncExternalStore(
    subscribeJapaneseVoices,
    getJapaneseVoiceState,
    getJapaneseVoiceState,
  );
  const missingJaVoice =
    speechSupported && voiceState.voicesReady && !voiceState.hasJapaneseVoice;

  useEffect(() => {
    setSourceMode(initialSourceMode);
    if (initialSourceMode === 'wrong') {
      setQuizMode((prev) =>
        prev === 'particle' ||
        prev === 'sentence_order' ||
        prev === 'conjugation' ||
        prev === 'numbers'
          ? 'choice'
          : prev,
      );
      setSubModePhase('setup');
    }
  }, [initialSourceMode]);

  useEffect(() => {
    onQuizPlayingChange(phase === 'playing' || subModePhase === 'playing');
    if (phase !== 'playing' && subModePhase !== 'playing') {
      stopSpeech();
      setDictationPlayingRate(null);
    }
    return () => {
      onQuizPlayingChange(false);
      stopSpeech();
    };
  }, [phase, subModePhase, onQuizPlayingChange]);

  // Auto-play audio on new Dictation question
  useEffect(() => {
    if (
      phase !== 'playing' ||
      !currentQuestion ||
      currentQuestion.kind !== 'dictation' ||
      isChecked ||
      isReviewing ||
      autoPlayedIndicesRef.current.has(currentIndex)
    ) {
      return;
    }
    if (!speechSupported) return;

    const timer = window.setTimeout(() => {
      autoPlayedIndicesRef.current.add(currentIndex);
      speakJapanese(currentQuestion.data.audioText, {
        rate: progress.speechRate,
        voiceURI: progress.preferredVoiceURI,
        onStart: () => setDictationPlayingRate('normal'),
        onEnd: () => setDictationPlayingRate(null),
        onError: () => setDictationPlayingRate(null),
      });
    }, 180);

    return () => {
      window.clearTimeout(timer);
      stopSpeech();
      setDictationPlayingRate(null);
    };
  }, [
    currentIndex,
    currentQuestion,
    isChecked,
    isReviewing,
    phase,
    progress.preferredVoiceURI,
    progress.speechRate,
    speechSupported,
  ]);

  const dueCount = getTodaySrsSummary(srsMap, {
    dailyNewCardLimit: progress.dailyNewCardLimit,
    maxReviewPerSession: progress.maxReviewPerSession,
    newCardsIntroducedToday: getNewCardsIntroducedToday(progress),
  }).todayTotalCount;

  const isVocabTypingMode = quizMode === 'typing' || quizMode === 'dictation';
  const isSentenceMode =
    quizMode === 'particle' || quizMode === 'sentence_order';

  const wrongCount = useMemo(() => {
    if (isVocabTypingMode) {
      return getAvailableTypingPoolSize(
        'wrong',
        selectedChapters,
        typingVocabFilter,
        srsMap,
        dataPool,
      );
    }
    return getWrongCount(srsMap);
  }, [
    dataPool,
    isVocabTypingMode,
    selectedChapters,
    srsMap,
    typingVocabFilter,
  ]);

  const availablePoolSize = useMemo(() => {
    switch (quizMode) {
      case 'choice':
        return getAvailableQuestionPoolSize(
          sourceMode,
          selectedChapters,
          selectedCategory,
          srsMap,
          dataPool,
          kanjiLevelFilter,
        );
      case 'typing':
      case 'dictation':
        return getAvailableTypingPoolSize(
          sourceMode,
          selectedChapters,
          typingVocabFilter,
          srsMap,
          dataPool,
        );
      case 'particle':
        return getAvailableParticlePoolSize({
          bunpoList: dataPool.bunpo,
          chapters: selectedChapters,
          sourceFilter: sentenceSourceFilter,
        });
      case 'sentence_order':
        return getAvailableSentenceOrderPoolSize({
          bunpoList: dataPool.bunpo,
          chapters: selectedChapters,
          sourceFilter: sentenceSourceFilter,
        });
      case 'conjugation':
      case 'numbers':
      case 'kanji_writing':
        return 0;
    }
  }, [
    dataPool,
    kanjiLevelFilter,
    quizMode,
    selectedCategory,
    selectedChapters,
    sentenceSourceFilter,
    sourceMode,
    srsMap,
    typingVocabFilter,
  ]);

  const parsedCustomCount = /^\d+$/.test(customCountInput.trim())
    ? Number.parseInt(customCountInput.trim(), 10)
    : null;
  const isCustomCountValid =
    parsedCustomCount !== null &&
    parsedCustomCount >= MIN_QUIZ_QUESTION_COUNT &&
    parsedCustomCount <= MAX_QUIZ_QUESTION_COUNT;
  const requestedCount =
    countMode === 'preset'
      ? questionCount
      : isCustomCountValid
        ? parsedCustomCount
        : null;
  const effectiveQuestionCount =
    requestedCount !== null && availablePoolSize > 0
      ? Math.min(requestedCount, availablePoolSize)
      : 0;
  const exceedsAvailable =
    requestedCount !== null &&
    availablePoolSize > 0 &&
    requestedCount > availablePoolSize;
  const customCountError =
    countMode === 'custom' && !isCustomCountValid
      ? `Masukkan angka antara ${MIN_QUIZ_QUESTION_COUNT} sampai ${MAX_QUIZ_QUESTION_COUNT}.`
      : null;

  const toggleChapter = (chapter: number) => {
    setSelectedChapters((prev) =>
      prev.includes(chapter)
        ? prev.filter((c) => c !== chapter)
        : [...prev, chapter].sort((a, b) => a - b),
    );
  };

  const resetQuestionInteractions = () => {
    setSelectedOptionId(null);
    setTypedInput('');
    setSelectedChunkIds([]);
    setShowHint(false);
    setDictationPlayingRate(null);
    isComposingRef.current = false;
  };

  const navigateToQuestion = (targetIndex: number) => {
    if (
      targetIndex < 0 ||
      targetIndex > highestIndex ||
      targetIndex === currentIndex
    ) {
      return;
    }
    stopSpeech();
    setDictationPlayingRate(null);
    isComposingRef.current = false;
    justCheckedRef.current = false;
    setCurrentIndex(targetIndex);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useQuizArrowNavigation({
    enabled: phase === 'playing',
    canGoPrev: currentIndex > 0,
    canGoNext: currentIndex < highestIndex,
    onPrev: () => navigateToQuestion(currentIndex - 1),
    onNext: () => navigateToQuestion(currentIndex + 1),
  });

  const startNewQuiz = (customQuestions?: ActiveQuizQuestion[]) => {
    if (!customQuestions && effectiveQuestionCount <= 0) return;

    let generated: ActiveQuizQuestion[] = customQuestions ?? [];

    if (!customQuestions) {
      switch (quizMode) {
        case 'choice':
          generated = generateQuizQuestions({
            sourceMode,
            chapters: selectedChapters,
            category: selectedCategory,
            count: effectiveQuestionCount,
            srsMap,
            pool: dataPool,
            kanjiLevelFilter,
          }).map((data) => ({ kind: 'choice', data }));
          break;
        case 'typing':
        case 'dictation':
          generated = generateTypingQuizQuestions({
            mode: quizMode,
            sourceMode,
            chapters: selectedChapters,
            vocabFilter: typingVocabFilter,
            count: effectiveQuestionCount,
            srsMap,
            pool: dataPool,
          }).map((data) => ({ kind: quizMode, data }));
          break;
        case 'particle':
          generated = generateParticleQuestions({
            bunpoList: dataPool.bunpo,
            chapters: selectedChapters,
            sourceFilter: sentenceSourceFilter,
            count: effectiveQuestionCount,
          }).map((data) => ({ kind: 'particle', data }));
          break;
        case 'sentence_order':
          generated = generateSentenceOrderQuestions({
            bunpoList: dataPool.bunpo,
            chapters: selectedChapters,
            sourceFilter: sentenceSourceFilter,
            count: effectiveQuestionCount,
          }).map((data) => ({ kind: 'sentence_order', data }));
          break;
        case 'conjugation':
        case 'numbers':
        case 'kanji_writing':
          break;
      }
    }

    if (generated.length === 0) return;

    setQuestions(generated);
    setCurrentIndex(0);
    setHighestIndex(0);
    resetQuestionInteractions();
    setCombo(0);
    setBestCombo(0);
    setSessionXp(0);
    setRecordsByIndex({});
    justCheckedRef.current = false;
    autoPlayedIndicesRef.current.clear();
    setPhase('playing');
  };

  const handlePlayDictationAudio = (speed: 'normal' | 'slow') => {
    if (!currentQuestion || currentQuestion.kind !== 'dictation') return;
    if (!speechSupported) return;
    const rate = speed === 'slow' ? 0.75 : progress.speechRate;
    speakJapanese(currentQuestion.data.audioText, {
      rate,
      voiceURI: progress.preferredVoiceURI,
      onStart: () => setDictationPlayingRate(speed),
      onEnd: () => setDictationPlayingRate(null),
      onError: () => setDictationPlayingRate(null),
    });
  };

  const handleTypedInputChange = (rawValue: string) => {
    if (isChecked) return;
    if (isComposingRef.current) {
      setTypedInput(rawValue);
      return;
    }
    setTypedInput(convertRomajiToKana(rawValue, kanaTarget));
  };

  const handleSwitchKanaTarget = (nextTarget: KanaTarget) => {
    if (isChecked) return;
    setKanaTarget(nextTarget);
    setTypedInput((prev) => convertRomajiToKana(prev, nextTarget));
  };

  const handleToggleChunk = (chunkId: string) => {
    if (isChecked) return;
    setSelectedChunkIds((prev) =>
      prev.includes(chunkId)
        ? prev.filter((id) => id !== chunkId)
        : [...prev, chunkId],
    );
  };

  const canCheckCurrentQuestion = (() => {
    if (!currentQuestion) return false;
    switch (currentQuestion.kind) {
      case 'choice':
      case 'particle':
        return Boolean(selectedOptionId);
      case 'typing':
      case 'dictation':
        return typedInput.trim().length > 0;
      case 'sentence_order':
        return selectedChunkIds.length === currentQuestion.data.chunks.length;
    }
  })();

  const handleCheckOrNext = () => {
    if (!currentQuestion) return;

    if (isReviewing) {
      navigateToQuestion(highestIndex);
      return;
    }

    if (!isChecked) {
      if (recordsByIndex[currentIndex] || !canCheckCurrentQuestion) return;

      let isCorrect = false;
      let chosenLabel = '';
      let correctLabel = '';
      let correctReading: string | undefined;
      let promptSummary = '';
      let audioText: string | undefined;
      let flushedTypedInput = typedInput;

      switch (currentQuestion.kind) {
        case 'choice': {
          const q = currentQuestion.data;
          isCorrect = selectedOptionId === q.correctOptionId;
          chosenLabel =
            q.options.find((o) => o.id === selectedOptionId)?.mainText ?? '';
          correctLabel = q.correctLabel;
          correctReading = q.correctReading;
          promptSummary =
            q.layout === 'bunpo_cloze'
              ? `${q.clozeBefore ?? ''}(   )${q.clozeAfter ?? ''}`
              : q.promptMain;
          audioText = q.audioText;
          break;
        }
        case 'typing':
        case 'dictation': {
          const q = currentQuestion.data;
          const displayAnswer =
            convertRomajiToKana(typedInput, kanaTarget, {
              flushFinalN: true,
            }).trim() || typedInput.trim();
          flushedTypedInput = displayAnswer;
          setTypedInput(displayAnswer);
          isCorrect = isTypingAnswerCorrect(
            typedInput,
            q.japanese,
            q.furigana,
            currentQuestion.kind === 'typing'
              ? q.acceptedExtraAnswers
              : undefined,
          );
          chosenLabel = displayAnswer;
          correctLabel = q.japanese;
          correctReading =
            q.furigana && q.furigana !== q.japanese ? q.furigana : undefined;
          promptSummary =
            currentQuestion.kind === 'typing'
              ? q.shortMeaning
              : `Dikte: ${q.shortMeaning}`;
          audioText = q.audioText;
          break;
        }
        case 'particle': {
          const q = currentQuestion.data;
          isCorrect = selectedOptionId === q.correctParticle;
          chosenLabel = selectedOptionId ?? '';
          correctLabel = `${q.correctParticle} (${q.spacedFullSentence})`;
          correctReading =
            q.furigana !== q.fullSentence ? q.spacedFurigana : undefined;
          promptSummary = `${q.spacedBeforeBlank} (   ) ${q.spacedAfterBlank} — ${q.meaning}`;
          audioText = q.audioText;
          break;
        }
        case 'sentence_order': {
          const q = currentQuestion.data;
          const chunkMap = new Map(q.chunks.map((c) => [c.id, c.text]));
          const assembled = selectedChunkIds
            .map((id) => chunkMap.get(id) ?? '')
            .join('');
          isCorrect = assembled === q.fullSentence;
          chosenLabel = assembled;
          correctLabel = q.spacedFullSentence;
          correctReading =
            q.furigana !== q.fullSentence ? q.spacedFurigana : undefined;
          promptSummary = q.meaning;
          audioText = q.audioText;
          break;
        }
      }

      triggerHaptic(isCorrect ? 'success' : 'error', progress.hapticEnabled);
      const nextCombo = isCorrect ? combo + 1 : 0;
      const earnedXp = isCorrect ? 10 + (nextCombo >= 3 ? 5 : 0) : 0;

      justCheckedRef.current = true;
      setCombo(nextCombo);
      setBestCombo((prev) => Math.max(prev, nextCombo));
      setSessionXp((prev) => prev + earnedXp);

      setRecordsByIndex((prev) => ({
        ...prev,
        [currentIndex]: {
          question: currentQuestion,
          selectedOptionId,
          typedInput: flushedTypedInput,
          kanaTarget,
          selectedChunkIds: [...selectedChunkIds],
          chosenLabel,
          correctLabel,
          correctReading,
          promptSummary,
          audioText,
          isCorrect,
          earnedXp,
        },
      }));

      switch (currentQuestion.kind) {
        case 'choice':
          onRecordQuizOutcome(
            currentQuestion.data.itemId,
            currentQuestion.data.itemType,
            isCorrect,
            earnedXp,
          );
          break;
        case 'typing':
        case 'dictation':
          onRecordQuizOutcome(
            currentQuestion.data.itemId,
            'vocab',
            isCorrect,
            earnedXp,
          );
          break;
        case 'particle':
        case 'sentence_order':
          if (currentQuestion.data.source === 'bunpo') {
            onRecordQuizOutcome(
              currentQuestion.data.sourceId,
              'bunpo',
              isCorrect,
              earnedXp,
            );
          } else {
            onRecordPracticeAnswer('bunpo', isCorrect, earnedXp);
          }
          break;
      }
      return;
    }

    // Move to next question or summary
    stopSpeech();
    setDictationPlayingRate(null);
    if (currentIndex + 1 < questions.length) {
      const nextIndex = currentIndex + 1;
      setCurrentIndex(nextIndex);
      setHighestIndex((prev) => Math.max(prev, nextIndex));
      resetQuestionInteractions();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      setPhase('summary');
    }
  };

  // =========================================================================
  // PHASE 1: PENGATURAN QUIZ (SETUP)
  // =========================================================================
  if (phase === 'setup') {
    const showOuterSetupChrome = !(
      (quizMode === 'conjugation' ||
        quizMode === 'numbers' ||
        quizMode === 'kanji_writing') &&
      subModePhase !== 'setup'
    );

    const canStart =
      availablePoolSize > 0 &&
      effectiveQuestionCount > 0 &&
      (quizMode === 'choice'
        ? sourceMode === 'wrong' ||
          selectedCategory === 'kanji' ||
          selectedChapters.length > 0
        : isVocabTypingMode
          ? sourceMode === 'wrong' || selectedChapters.length > 0
          : selectedChapters.length > 0);

    return (
      <div
        className={`${
          quizMode === 'kanji_writing' && subModePhase === 'playing'
            ? 'max-w-4xl'
            : 'max-w-2xl'
        } mx-auto space-y-5`}
      >
        {showOuterSetupChrome && (
          <>
            <header className="flex items-center justify-between gap-2">
              <div>
                <h1 className="text-lg font-extrabold text-slate-900 dark:text-slate-100">
                  Quiz Interaktif
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Pilih mode latihan, bab, dan target soalmu.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-100 dark:bg-amber-900/40 border border-amber-200 dark:border-amber-700/60 text-amber-800 dark:text-amber-300 shrink-0">
                <Zap className="w-4 h-4 fill-amber-500 text-amber-500" />
                <span className="text-xs font-extrabold">{progress.xp} XP</span>
              </span>
            </header>

            {/* Quick link to SRS Flashcard Review */}
            <button
              type="button"
              onClick={onOpenReview}
              className="min-h-[48px] w-full text-left rounded-2xl bg-linear-to-r from-[#00BFA6] to-[#00897B] p-3.5 text-white flex items-center justify-between gap-3 shadow-xs active:scale-[0.99] transition-transform"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                  <RotateCcw className="w-5 h-5" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold">
                    Flashcard Review SRS (復習)
                  </p>
                  <p className="text-[11px] text-teal-50 truncate">
                    {dueCount > 0
                      ? `${dueCount} kartu jatuh tempo hari ini`
                      : 'Mode latihan bebas tersedia'}
                  </p>
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-white text-[#00897B] text-[11px] font-extrabold shrink-0">
                Buka
              </span>
            </button>

            {/* Mode Latihan Selector */}
            <section className="space-y-2">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Mode Latihan
              </h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {QUIZ_MODE_OPTIONS.map((mode) => {
                  const Icon = mode.icon;
                  const active = quizMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => {
                        setQuizMode(mode.id);
                        setSubModePhase('setup');
                        if (
                          mode.id === 'particle' ||
                          mode.id === 'sentence_order'
                        ) {
                          setSourceMode('chapters');
                        }
                      }}
                      aria-pressed={active}
                      className={`min-h-[56px] p-3 rounded-2xl border text-left flex items-center gap-2.5 transition-all active:scale-[0.98] ${
                        mode.spanFullMobile ? 'col-span-2 sm:col-span-3' : ''
                      } ${
                        active
                          ? 'bg-linear-to-br from-[#00BFA6] to-[#00897B] border-transparent text-white shadow-xs'
                          : 'bg-white dark:bg-slate-800/90 border-[#E2E8F0] dark:border-slate-700/80 text-slate-800 dark:text-slate-100 hover:border-teal-300 dark:hover:border-teal-700'
                      }`}
                    >
                      <span
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                          active
                            ? 'bg-white/20 text-white'
                            : 'bg-teal-50 dark:bg-teal-950/60 text-[#00897B] dark:text-[#00BFA6]'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold leading-tight truncate">
                          {mode.label}
                        </p>
                        <p
                          className={`text-[11px] mt-0.5 leading-tight line-clamp-2 ${
                            active
                              ? 'text-teal-50'
                              : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {mode.subtitle}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          </>
        )}

        {quizMode === 'conjugation' ? (
          <ConjugationQuizView
            progress={progress}
            onRecordPracticeAnswer={onRecordPracticeAnswer}
            onPhaseChange={setSubModePhase}
          />
        ) : quizMode === 'numbers' ? (
          <NumbersQuizView
            progress={progress}
            onRecordPracticeAnswer={onRecordPracticeAnswer}
            onPhaseChange={setSubModePhase}
          />
        ) : quizMode === 'kanji_writing' ? (
          <KanjiWritingQuizView
            progress={progress}
            srsMap={srsMap}
            dataPool={dataPool}
            initialWrongOnly={initialSourceMode === 'wrong'}
            onRecordQuizOutcome={onRecordQuizOutcome}
            onPhaseChange={setSubModePhase}
          />
        ) : (
          <>

        {/* Source Mode Switch (for Choice, Typing, Dictation) */}
        {!isSentenceMode && (
          <section className="space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Sumber Soal
            </h2>
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-2xl">
              <button
                type="button"
                onClick={() => setSourceMode('chapters')}
                className={`min-h-[44px] py-2.5 px-3 rounded-xl text-xs font-bold transition-all ${
                  sourceMode === 'chapters'
                    ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Bab &amp; Kategori
              </button>
              <button
                type="button"
                onClick={() => setSourceMode('wrong')}
                className={`min-h-[44px] py-2.5 px-3 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                  sourceMode === 'wrong'
                    ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                <span>Materi Sering Salah</span>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                    sourceMode === 'wrong'
                      ? 'bg-white/25 text-white'
                      : 'bg-rose-100 dark:bg-rose-950/70 text-rose-600 dark:text-rose-300'
                  }`}
                >
                  {wrongCount}
                </span>
              </button>
            </div>
          </section>
        )}

        {!isSentenceMode && sourceMode === 'wrong' ? (
          wrongCount > 0 ? (
            <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-2 shadow-2xs">
              <div className="flex items-center gap-2 text-rose-600 dark:text-rose-400">
                <AlertCircle className="w-4 h-4" />
                <h2 className="text-sm font-bold">Mode Materi Sering Salah</h2>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {isVocabTypingMode
                  ? `Tersedia ${wrongCount} kosakata yang pernah salah di Quiz atau ditandai "Lupa" pada Flashcard SRS. Ketik jawaban benar untuk menguranginya dari daftar ini.`
                  : `Tersedia ${wrongCount} materi yang pernah salah di Quiz atau ditandai "Lupa" pada Flashcard SRS. Jawab benar untuk menguranginya dari daftar ini.`}
              </p>
            </section>
          ) : (
            <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-6 text-center space-y-3 shadow-2xs">
              <SenaMascot pose="tersipu" size="md" className="mx-auto" />
              <div className="space-y-1">
                <h2 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
                  Belum ada materi yang sering salah!
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Belum ada materi yang tercatat salah. Coba kerjakan Quiz biasa atau Review SRS terlebih dahulu!
                </p>
              </div>
            </section>
          )
        ) : (
          <>
            {/* Multi-Select Chapters (Compact Preset Bar + Collapsible Manual Picker) */}
            <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                    Pilih Bab Minna
                  </h2>
                  <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950/60 text-[#00897B] dark:text-[#00BFA6]">
                    {selectedChapters.length}/{readyChapters.length} Bab
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowChapterPicker((v) => !v)}
                  className="min-h-[44px] px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-[#E2E8F0] dark:border-slate-700 text-xs font-bold text-[#00897B] dark:text-[#00BFA6] inline-flex items-center gap-1 shrink-0"
                >
                  <span>
                    {showChapterPicker ? 'Tutup' : 'Pilih Manual'}
                  </span>
                  {showChapterPicker ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              {/* Quick Book Presets */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {(() => {
                  const allIds = readyChapters.map((c) => c.chapter);
                  const minna1Ids = readyChapters
                    .filter((c) => c.minnaLevel === 1)
                    .map((c) => c.chapter);
                  const minna2Ids = readyChapters
                    .filter((c) => c.minnaLevel === 2)
                    .map((c) => c.chapter);
                  const isAll = selectedChapters.length === allIds.length;
                  const isMinna1 =
                    selectedChapters.length === minna1Ids.length &&
                    minna1Ids.every((id) => selectedChapters.includes(id));
                  const isMinna2 =
                    selectedChapters.length === minna2Ids.length &&
                    minna2Ids.every((id) => selectedChapters.includes(id));
                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => setSelectedChapters(allIds)}
                        className={`min-h-[44px] px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                          isAll
                            ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                            : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Semua (1–50)
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedChapters(minna1Ids)}
                        className={`min-h-[44px] px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                          isMinna1
                            ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                            : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Minna 1 (1–25)
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedChapters(minna2Ids)}
                        className={`min-h-[44px] px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                          isMinna2
                            ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                            : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Minna 2 (26–50)
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedChapters([]);
                          setShowChapterPicker(true);
                        }}
                        className={`min-h-[44px] px-2.5 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                          selectedChapters.length === 0
                            ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-300 dark:border-rose-700 text-rose-600 dark:text-rose-300'
                            : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Hapus Semua
                      </button>
                    </>
                  );
                })()}
              </div>

              {showChapterPicker && (
                <div className="max-h-52 overflow-y-auto pr-1 pt-1 flex flex-wrap gap-2">
                  {readyChapters.map((ch) => {
                    const active = selectedChapters.includes(ch.chapter);
                    const shortTitle =
                      ch.chapter === 24
                        ? 'Pertolongan'
                        : ch.chapter === 41
                          ? 'Memberi Sopan'
                          : ch.title.split('&')[0].trim();
                    return (
                      <button
                        key={ch.chapter}
                        type="button"
                        onClick={() => toggleChapter(ch.chapter)}
                        className={`min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                          active
                            ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                            : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        Bab {ch.chapter}: {shortTitle}
                      </button>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Mode-Specific Category / Filter Card */}
            {quizMode === 'choice' && (
              <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Kategori Materi
                </h2>
                <div className="flex flex-wrap gap-2">
                  {CATEGORY_OPTIONS.map((cat) => {
                    const active = selectedCategory === cat.id;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => setSelectedCategory(cat.id)}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold border transition-all ${
                          active
                            ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white border-transparent shadow-xs'
                            : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {cat.label}
                      </button>
                    );
                  })}
                </div>

                {selectedCategory === 'kanji' && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-700/80 space-y-2">
                    <p className="text-xs font-bold text-slate-700 dark:text-slate-200">
                      Level Kanji JLPT ({dataPool.kanji.length} total)
                    </p>
                    <div className="grid grid-cols-4 gap-1.5">
                      {(
                        [
                          { id: 'ALL', label: 'Semua' },
                          { id: 'N5', label: 'N5' },
                          { id: 'N4', label: 'N4' },
                          { id: 'N3', label: 'N3' },
                        ] as const
                      ).map((lvl) => (
                        <button
                          key={lvl.id}
                          type="button"
                          onClick={() => setKanjiLevelFilter(lvl.id)}
                          className={`min-h-[44px] py-2 rounded-xl text-xs font-bold border transition-all ${
                            kanjiLevelFilter === lvl.id
                              ? 'bg-[#FCE7F3] dark:bg-rose-950/60 border-rose-400 text-[#E11D48] dark:text-rose-300'
                              : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {lvl.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </section>
            )}

            {isVocabTypingMode && (
              <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Filter Kosakata
                </h2>
                <div className="flex flex-wrap gap-2">
                  {TYPING_FILTER_OPTIONS.map((opt) => {
                    const active = typingVocabFilter === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setTypingVocabFilter(opt.id)}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold border transition-all ${
                          active
                            ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white border-transparent shadow-xs'
                            : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {isSentenceMode && (
              <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Sumber Kalimat Contoh
                </h2>
                <div className="flex flex-wrap gap-2">
                  {SENTENCE_SOURCE_OPTIONS.map((opt) => {
                    const active = sentenceSourceFilter === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSentenceSourceFilter(opt.id)}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold border transition-all ${
                          active
                            ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white border-transparent shadow-xs'
                            : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </section>
            )}
          </>
        )}

        {/* Question Count & Hard Mode */}
        <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-4 shadow-2xs">
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Jumlah Soal
              </h2>
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {availablePoolSize} soal tersedia
              </span>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
              {QUESTION_COUNTS.map((cnt) => {
                const active = countMode === 'preset' && questionCount === cnt;
                return (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => {
                      setCountMode('preset');
                      setQuestionCount(cnt);
                    }}
                    className={`min-h-[44px] py-2.5 px-2 rounded-xl text-xs font-extrabold border transition-all ${
                      active
                        ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6] shadow-2xs'
                        : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-teal-300 dark:hover:border-teal-700'
                    }`}
                  >
                    {cnt} Soal
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setCountMode('custom')}
                aria-pressed={countMode === 'custom'}
                className={`min-h-[44px] col-span-2 sm:col-span-1 py-2.5 px-2 rounded-xl text-xs font-extrabold border flex items-center justify-center gap-1.5 transition-all ${
                  countMode === 'custom'
                    ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6] shadow-2xs'
                    : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-teal-300 dark:hover:border-teal-700'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>Custom</span>
              </button>
            </div>

            {countMode === 'custom' && (
              <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-[#E2E8F0] dark:border-slate-700/80 p-3 space-y-2">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <label
                    htmlFor="custom-quiz-count"
                    className="space-y-0.5 cursor-pointer"
                  >
                    <span className="block text-xs font-bold text-slate-800 dark:text-slate-100">
                      Jumlah Soal Custom
                    </span>
                    <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                      Minimal {MIN_QUIZ_QUESTION_COUNT}, maksimal{' '}
                      {MAX_QUIZ_QUESTION_COUNT} soal
                    </span>
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="custom-quiz-count"
                      type="number"
                      inputMode="numeric"
                      min={MIN_QUIZ_QUESTION_COUNT}
                      max={MAX_QUIZ_QUESTION_COUNT}
                      step={1}
                      value={customCountInput}
                      onKeyDown={(e) => {
                        if (['e', 'E', '+', '-', '.'].includes(e.key)) {
                          e.preventDefault();
                        }
                      }}
                      onChange={(e) =>
                        setCustomCountInput(
                          e.target.value.replace(/\D/g, '').slice(0, 4),
                        )
                      }
                      onBlur={() => {
                        const trimmed = customCountInput.trim();
                        if (trimmed === '') return;
                        const num = Number.parseInt(trimmed, 10);
                        if (!Number.isNaN(num)) {
                          setCustomCountInput(
                            String(
                              Math.min(
                                MAX_QUIZ_QUESTION_COUNT,
                                Math.max(MIN_QUIZ_QUESTION_COUNT, num),
                              ),
                            ),
                          );
                        }
                      }}
                      aria-invalid={Boolean(customCountError)}
                      className={`w-24 px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border text-sm font-extrabold text-center tabular-nums text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 ${
                        customCountError
                          ? 'border-rose-400 dark:border-rose-600 focus:ring-rose-400/30'
                          : 'border-[#E2E8F0] dark:border-slate-700 focus:border-[#00A896] focus:ring-[#00BFA6]/25'
                      }`}
                    />
                    <span className="text-xs font-bold text-slate-500 dark:text-slate-400">
                      Soal
                    </span>
                  </div>
                </div>
                {customCountError && (
                  <p className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
                    {customCountError}
                  </p>
                )}
              </div>
            )}

            {exceedsAvailable && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200/90 dark:border-amber-800/70 px-3 py-2 flex items-start gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
                <Info className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Akan menggunakan semua {availablePoolSize} soal yang tersedia
                  dari filter saat ini.
                </span>
              </div>
            )}
          </div>

          {quizMode === 'choice' && (
            <div className="pt-3 border-t border-slate-100 dark:border-slate-700/80 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-300 flex items-center justify-center shrink-0">
                  <EyeOff className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-slate-100">
                    Mode Sulit
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Sembunyikan Furigana di pilihan jawaban
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-label="Mode Sulit: Sembunyikan Furigana"
                aria-checked={hardMode}
                onClick={() => setHardMode((v) => !v)}
                className={`relative w-12 h-7 rounded-full transition-colors shrink-0 ${
                  hardMode ? 'bg-[#00BFA6]' : 'bg-slate-300 dark:bg-slate-600'
                }`}
              >
                <span
                  className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                    hardMode ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          )}
        </section>

        <button
          type="button"
          disabled={!canStart}
          onClick={() => startNewQuiz()}
          className="min-h-[48px] w-full py-3.5 px-5 rounded-2xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white font-extrabold text-sm shadow-sm hover:brightness-105 active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed transition-all"
        >
          {canStart
            ? `Mulai Quiz (${effectiveQuestionCount} Soal)`
            : customCountError
              ? 'Masukkan jumlah soal antara 1–100'
              : 'Pilih minimal 1 bab atau kategori yang tersedia'}
        </button>
          </>
        )}
      </div>
    );
  }

  // =========================================================================
  // PHASE 2: LAYAR PENGERJAAN QUIZ AKTIF (PLAYING)
  // =========================================================================
  if (phase === 'playing' && currentQuestion) {
    const answeredCount = Object.keys(recordsByIndex).length;
    const progressPercent = Math.round(
      (answeredCount / questions.length) * 100,
    );

    const badgeText = (() => {
      switch (currentQuestion.kind) {
        case 'choice':
          return currentQuestion.data.chapter
            ? `Bab ${currentQuestion.data.chapter} • ${currentQuestion.data.categoryLabel}`
            : currentQuestion.data.categoryLabel;
        case 'typing':
          return `Bab ${currentQuestion.data.chapter} • Mode Ketik (${currentQuestion.data.categoryLabel})`;
        case 'dictation':
          return `Bab ${currentQuestion.data.chapter} • Mode Dikte (${currentQuestion.data.categoryLabel})`;
        case 'particle':
          return `${currentQuestion.data.sourceLabel} • Isi Partikel`;
        case 'sentence_order':
          return `${currentQuestion.data.sourceLabel} • Susun Kalimat`;
      }
    })();

    const hintText = (() => {
      switch (currentQuestion.kind) {
        case 'choice':
        case 'typing':
        case 'dictation':
        case 'particle':
        case 'sentence_order':
          return currentQuestion.data.hint;
      }
    })();

    return (
      <div className="max-w-2xl mx-auto pb-[calc(6rem+env(safe-area-inset-bottom))] space-y-5">
        <div className="space-y-5">
          {/* Header Atas: X, Progress Bar + Combo Streak, XP Badge */}
          <header className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                stopSpeech();
                setPhase('setup');
              }}
              aria-label="Tutup quiz"
              className="w-11 h-11 rounded-xl bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0 active:scale-95 transition-transform"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex-1 min-w-0 space-y-1">
              <div className="flex items-center justify-center gap-1 text-xs font-extrabold text-[#00897B] dark:text-[#00BFA6]">
                <Flame
                  className={`w-3.5 h-3.5 ${
                    combo > 0
                      ? 'fill-amber-500 text-amber-500'
                      : 'text-slate-400'
                  }`}
                />
                <span>{combo} Beruntun!</span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-linear-to-r from-[#00BFA6] to-[#00897B] transition-all duration-300"
                  style={{ width: `${Math.max(8, progressPercent)}%` }}
                />
              </div>
            </div>

            <div className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full bg-amber-100 dark:bg-amber-900/40 border border-amber-200 dark:border-amber-700/60 text-amber-800 dark:text-amber-300 shrink-0">
              <Zap className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
              <span className="text-xs font-extrabold">{progress.xp}</span>
            </div>
          </header>

          {isReviewing && <QuizReviewBadge questionNumber={currentIndex + 1} />}

          {/* Area Pertanyaan */}
          <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950/60 text-[#00897B] dark:text-[#00BFA6]">
                  {badgeText}
                </span>
                {currentQuestion.kind === 'choice' && hardMode && (
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-100 dark:bg-purple-950/70 text-purple-700 dark:text-purple-300">
                    Mode Sulit
                  </span>
                )}
              </div>
            </div>

            {/* Prompt per mode */}
            {currentQuestion.kind === 'choice' && (() => {
              const q = currentQuestion.data;
              const selectedOpt = displayedOptionId
                ? q.options.find((o) => o.id === displayedOptionId)
                : undefined;

              if (q.layout === 'bunpo_cloze') {
                const blankClass = isChecked
                  ? currentRecord?.isCorrect
                    ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-500 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-50 dark:bg-rose-950/60 border-rose-400 text-rose-700 dark:text-rose-300'
                  : selectedOpt
                    ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                    : 'bg-teal-50/70 dark:bg-teal-950/40 border-dashed border-[#00A896] text-[#00897B] dark:text-[#00BFA6] tracking-widest';

                const showClozeFuri =
                  (!hardMode || isChecked) &&
                  Boolean(q.clozeFuriganaBefore || q.clozeFuriganaAfter);

                return (
                  <div className="space-y-2.5">
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {q.promptTitle}
                    </p>
                    <p className="font-jp text-lg md:text-xl font-extrabold text-slate-900 dark:text-slate-100 leading-[2] tracking-wide">
                      {q.clozeBefore}
                      <span
                        className={`inline-flex items-center justify-center min-w-[68px] px-3 py-0.5 mx-1 rounded-xl border-2 align-baseline transition-colors ${blankClass}`}
                      >
                        {selectedOpt ? selectedOpt.mainText : '(   )'}
                      </span>
                      {q.clozeAfter}
                    </p>
                    {showClozeFuri && (
                      <p className="font-jp text-xs font-medium text-[#00897B] dark:text-[#00BFA6] leading-relaxed tracking-wide">
                        {q.clozeFuriganaBefore ?? q.clozeBefore}
                        {selectedOpt
                          ? `（${selectedOpt.subText ?? selectedOpt.mainText}）`
                          : '(   )'}
                        {q.clozeFuriganaAfter ?? q.clozeAfter}
                      </p>
                    )}
                  </div>
                );
              }

              if (q.layout === 'vocab_jp_to_id' || q.layout === 'kanji_to_id') {
                return (
                  <div className="space-y-1.5 text-center py-1">
                    <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      {q.promptTitle}
                    </p>
                    <h2
                      className={`font-jp font-extrabold text-slate-900 dark:text-slate-100 leading-snug ${
                        q.layout === 'kanji_to_id'
                          ? 'text-4xl sm:text-5xl'
                          : 'text-2xl sm:text-3xl'
                      }`}
                    >
                      {q.promptMain}
                    </h2>
                    {q.promptReading && (!hardMode || isChecked) && (
                      <p className="font-jp text-xs font-semibold text-[#00897B] dark:text-[#00BFA6]">
                        {q.promptReading}
                      </p>
                    )}
                  </div>
                );
              }

              return (
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    {q.promptTitle}
                  </p>
                  <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-slate-100 leading-snug">
                    {q.promptMain}
                  </h2>
                </div>
              );
            })()}

            {currentQuestion.kind === 'typing' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Ketik bahasa Jepang untuk:
                  </p>
                  {currentQuestion.data.isVerb && (
                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700/80 text-slate-600 dark:text-slate-300">
                      Bentuk -ます / kamus
                    </span>
                  )}
                </div>
                <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-slate-100 leading-snug">
                  {currentQuestion.data.shortMeaning}
                </h2>
              </div>
            )}

            {currentQuestion.kind === 'dictation' && (
              <div className="space-y-3">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Dengarkan audio dan ketik kata bahasa Jepang yang kamu dengar:
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!speechSupported}
                    onClick={() => handlePlayDictationAudio('normal')}
                    className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-2 transition-all active:scale-95 disabled:opacity-45 ${
                      dictationPlayingRate === 'normal'
                        ? 'bg-[#00897B] text-white ring-2 ring-[#00BFA6]/40'
                        : 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white shadow-xs'
                    }`}
                  >
                    <Volume2
                      className={`w-4 h-4 ${
                        dictationPlayingRate === 'normal' ? 'animate-pulse' : ''
                      }`}
                    />
                    <span>Putar Ulang</span>
                  </button>

                  <button
                    type="button"
                    disabled={!speechSupported}
                    onClick={() => handlePlayDictationAudio('slow')}
                    className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-extrabold border inline-flex items-center gap-2 transition-all active:scale-95 disabled:opacity-45 ${
                      dictationPlayingRate === 'slow'
                        ? 'bg-teal-50 dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                        : 'bg-slate-50 dark:bg-slate-900/60 border-[#E2E8F0] dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-teal-300'
                    }`}
                  >
                    <Headphones className="w-4 h-4" />
                    <span>Pelan 0.75x</span>
                  </button>
                </div>

                {(!speechSupported || missingJaVoice) && (
                  <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-xl px-3 py-2">
                    {!speechSupported
                      ? 'Web Speech API tidak tersedia di browser ini. Gunakan tombol Petunjuk untuk melihat arti kata.'
                      : MISSING_JA_VOICE_SHORT_TIP}
                  </p>
                )}
              </div>
            )}

            {currentQuestion.kind === 'particle' && (
              <div className="space-y-3">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Lengkapi partikel yang tepat:
                </p>
                <p className="font-jp text-lg md:text-xl font-extrabold text-slate-900 dark:text-slate-100 leading-[2] tracking-wide">
                  {currentQuestion.data.spacedBeforeBlank}
                  <span
                    className={`inline-flex items-center justify-center min-w-[60px] px-2.5 py-0.5 mx-1 rounded-xl border-2 align-baseline transition-colors ${
                      isChecked
                        ? currentRecord?.isCorrect
                          ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-500 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-50 dark:bg-rose-950/60 border-rose-400 text-rose-700 dark:text-rose-300'
                        : displayedOptionId
                          ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                          : 'bg-teal-50/70 dark:bg-teal-950/40 border-dashed border-[#00A896] text-[#00897B] dark:text-[#00BFA6] tracking-widest'
                    }`}
                  >
                    {displayedOptionId ?? '(   )'}
                  </span>
                  {currentQuestion.data.spacedAfterBlank}
                </p>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-[#E2E8F0] dark:border-slate-700/80 px-3 py-2">
                  <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    <span className="text-slate-400 dark:text-slate-500 mr-1">
                      Arti:
                    </span>
                    {currentQuestion.data.meaning}
                  </p>
                </div>
              </div>
            )}

            {currentQuestion.kind === 'sentence_order' && (
              <div className="space-y-2">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Susun frasa sesuai arti berikut:
                </p>
                <h2 className="text-base md:text-lg font-extrabold text-slate-900 dark:text-slate-100 leading-relaxed">
                  {currentQuestion.data.meaning}
                </h2>
              </div>
            )}

            {displayedShowHint && hintText && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 px-3 py-2 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                <Lightbulb className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <span className="font-jp leading-relaxed">{hintText}</span>
              </div>
            )}
          </section>

          {/* Interaction Area: Mode Choice / Particle Responsive Grid */}
          {(currentQuestion.kind === 'choice' ||
            currentQuestion.kind === 'particle') && (() => {
            const items =
              currentQuestion.kind === 'choice'
                ? currentQuestion.data.options.map((opt) => ({
                    id: opt.id,
                    mainText: opt.mainText,
                    subText: opt.subText,
                    isCorrectOption:
                      opt.id === currentQuestion.data.correctOptionId,
                  }))
                : currentQuestion.data.options.map((particle) => ({
                    id: particle,
                    mainText: particle,
                    subText: undefined,
                    isCorrectOption:
                      particle === currentQuestion.data.correctParticle,
                  }));

            const maxOptLen = Math.max(
              ...items.map((opt) => opt.mainText.length),
            );
            const isChoice = currentQuestion.kind === 'choice';
            const isJapaneseOption =
              !isChoice || currentQuestion.data.optionsAreJapanese;
            const isBunpoCloze =
              isChoice && currentQuestion.data.layout === 'bunpo_cloze';
            const useSingleColMobile =
              isChoice &&
              ((isBunpoCloze && maxOptLen > 5) ||
                (!isJapaneseOption && maxOptLen > 14) ||
                maxOptLen > 10);

            return (
              <section
                className={`grid ${
                  useSingleColMobile
                    ? 'grid-cols-1 sm:grid-cols-2'
                    : 'grid-cols-2'
                } gap-2.5 md:gap-3.5`}
              >
                {items.map((opt) => {
                  const isSelected = displayedOptionId === opt.id;

                  let cardClass =
                    'bg-[#F8FAFC] dark:bg-slate-800/80 border-2 border-[#E2E8F0] dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:border-teal-300';

                  if (!isChecked && isSelected) {
                    cardClass =
                      'bg-[#E6F9F6] dark:bg-teal-950/60 border-2 border-[#00A896] text-[#00897B] dark:text-[#00BFA6] shadow-xs';
                  } else if (isChecked) {
                    if (opt.isCorrectOption) {
                      cardClass =
                        'bg-emerald-50 dark:bg-emerald-950/60 border-2 border-emerald-500 text-emerald-700 dark:text-emerald-300';
                    } else if (isSelected) {
                      cardClass =
                        'bg-rose-50 dark:bg-rose-950/60 border-2 border-rose-400 text-rose-700 dark:text-rose-300';
                    } else {
                      cardClass =
                        'bg-slate-50/70 dark:bg-slate-800/40 border-2 border-[#E2E8F0] dark:border-slate-700/60 text-slate-400 dark:text-slate-500 opacity-70';
                    }
                  }

                  const showSub =
                    isChoice &&
                    Boolean(opt.subText) &&
                    (!hardMode || isChecked);

                  const cardHeightClass = !isChoice
                    ? 'min-h-[76px] md:min-h-[88px] p-3'
                    : isBunpoCloze || !isJapaneseOption || useSingleColMobile
                      ? 'min-h-[58px] sm:min-h-[84px] px-4 py-3'
                      : 'min-h-[104px] md:min-h-[120px] p-3';

                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={isChecked}
                      onClick={() => {
                        if (!isChecked) setSelectedOptionId(opt.id);
                      }}
                      className={`${cardHeightClass} rounded-2xl flex flex-col items-center justify-center text-center gap-1 transition-all active:scale-[0.98] disabled:active:scale-100 ${cardClass}`}
                    >
                      {isJapaneseOption ? (
                        <span
                          className={`font-jp font-extrabold leading-snug break-words ${
                            opt.mainText.length > 10
                              ? 'text-base sm:text-lg'
                              : opt.mainText.length > 5
                                ? 'text-lg sm:text-xl'
                                : 'text-2xl'
                          }`}
                        >
                          {opt.mainText}
                        </span>
                      ) : (
                        <span className="text-sm sm:text-base font-bold leading-snug break-words">
                          {opt.mainText}
                        </span>
                      )}
                      {showSub && (
                        <span className="font-jp text-[11px] font-medium opacity-80 leading-tight">
                          {opt.subText}
                        </span>
                      )}
                    </button>
                  );
                })}
              </section>
            );
          })()}

          {/* Interaction Area: Typing & Dictation Input */}
          {(currentQuestion.kind === 'typing' ||
            currentQuestion.kind === 'dictation') && (
            <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <label
                  htmlFor="active-quiz-typing-input"
                  className="text-xs font-bold text-slate-600 dark:text-slate-300"
                >
                  Ketik Romaji atau langsung Kana/Kanji
                </label>

                {/* Quick Hiragana / Katakana switcher */}
                <div
                  role="group"
                  aria-label="Pilih konversi huruf kana"
                  className="inline-flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-[#E2E8F0] dark:border-slate-700"
                >
                  <button
                    type="button"
                    disabled={isChecked}
                    onClick={() => handleSwitchKanaTarget('hiragana')}
                    aria-pressed={displayedKanaTarget === 'hiragana'}
                    title="Konversi Romaji ke Hiragana"
                    className={`min-w-[44px] min-h-[44px] px-2.5 rounded-lg text-xs font-extrabold font-jp transition-all ${
                      displayedKanaTarget === 'hiragana'
                        ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white shadow-2xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    あ Hira
                  </button>
                  <button
                    type="button"
                    disabled={isChecked}
                    onClick={() => handleSwitchKanaTarget('katakana')}
                    aria-pressed={displayedKanaTarget === 'katakana'}
                    title="Konversi Romaji ke Katakana"
                    className={`min-w-[44px] min-h-[44px] px-2.5 rounded-lg text-xs font-extrabold font-jp transition-all ${
                      displayedKanaTarget === 'katakana'
                        ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white shadow-2xs'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    ア Kata
                  </button>
                </div>
              </div>

              <div className="relative flex items-center gap-2">
                <input
                  id="active-quiz-typing-input"
                  type="text"
                  value={displayedTypedInput}
                  disabled={isChecked}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="Ketik romaji atau kana..."
                  onCompositionStart={() => {
                    isComposingRef.current = true;
                  }}
                  onCompositionEnd={(e) => {
                    isComposingRef.current = false;
                    setTypedInput(e.currentTarget.value);
                  }}
                  onChange={(e) => handleTypedInputChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !isComposingRef.current) {
                      e.preventDefault();
                      handleCheckOrNext();
                    }
                  }}
                  className={`min-h-[48px] w-full px-4 py-3 pr-12 rounded-xl border-2 font-jp text-lg font-bold transition-colors focus:outline-none ${
                    isChecked
                      ? currentRecord?.isCorrect
                        ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-500 text-emerald-800 dark:text-emerald-200'
                        : 'bg-rose-50 dark:bg-rose-950/50 border-rose-400 text-rose-800 dark:text-rose-200'
                      : 'bg-slate-50 dark:bg-slate-900/70 border-[#E2E8F0] dark:border-slate-700 text-slate-900 dark:text-slate-100 focus:border-[#00BFA6] focus:bg-white dark:focus:bg-slate-900'
                  }`}
                />

                {!isChecked && displayedTypedInput.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setTypedInput('')}
                    aria-label="Hapus ketikan"
                    className="absolute right-2 min-w-[44px] min-h-[44px] rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 flex items-center justify-center"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Tips: ketik <span className="font-semibold">nn</span>/<span className="font-semibold">n&apos;</span> untuk ん, dobel konsonan untuk っ (<span className="font-jp font-semibold">gakkou</span>), <span className="font-semibold">-</span> untuk ー, dan serapan mis. <span className="font-semibold">thi</span> → <span className="font-jp font-semibold">ティ</span>.
              </p>
            </section>
          )}

          {/* Interaction Area: Sentence Ordering */}
          {currentQuestion.kind === 'sentence_order' && (
            <section className="space-y-3">
              {/* Answer drop zone */}
              <div className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-2.5 shadow-2xs">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-slate-600 dark:text-slate-300">
                    Susunan Jawabanmu ({displayedChunkIds.length}/
                    {currentQuestion.data.chunks.length})
                  </p>
                  {!isChecked && displayedChunkIds.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedChunkIds([])}
                      className="min-h-[44px] px-2.5 text-xs font-bold text-rose-600 dark:text-rose-400 inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Reset</span>
                    </button>
                  )}
                </div>

                <div
                  className={`min-h-[76px] rounded-xl border-2 border-dashed p-3 flex flex-wrap items-center gap-2.5 transition-colors ${
                    isChecked
                      ? currentRecord?.isCorrect
                        ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-400'
                        : 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-400'
                      : 'bg-slate-50/80 dark:bg-slate-900/50 border-slate-300 dark:border-slate-600'
                  }`}
                >
                  {displayedChunkIds.length === 0 ? (
                    <p className="text-xs text-slate-400 dark:text-slate-500">
                      Ketuk potongan frasa di bawah sesuai urutan kalimat...
                    </p>
                  ) : (
                    displayedChunkIds.map((chunkId) => {
                      const chunk = currentQuestion.data.chunks.find(
                        (c) => c.id === chunkId,
                      );
                      if (!chunk) return null;
                      return (
                        <button
                          key={chunk.id}
                          type="button"
                          disabled={isChecked}
                          onClick={() => handleToggleChunk(chunk.id)}
                          className={`min-h-[44px] px-3.5 py-2 rounded-xl border font-jp text-base font-bold tracking-wide transition-all active:scale-95 disabled:active:scale-100 ${
                            isChecked
                              ? currentRecord?.isCorrect
                                ? 'bg-emerald-100 dark:bg-emerald-900/60 border-emerald-400 text-emerald-800 dark:text-emerald-200'
                                : 'bg-rose-100 dark:bg-rose-900/60 border-rose-400 text-rose-800 dark:text-rose-200'
                              : 'bg-[#E6F9F6] dark:bg-teal-950/70 border-[#00A896] text-[#00897B] dark:text-[#00BFA6] shadow-2xs'
                          }`}
                        >
                          {chunk.text}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Shuffled Chunk Bank (hidden after Check so feedback stays in viewport) */}
              {!isChecked && (
                <div className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-2 shadow-2xs">
                  <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                    Potongan Frasa
                  </p>
                  <div className="flex flex-wrap gap-2.5">
                    {currentQuestion.data.shuffledChunks.map((chunk) => {
                      const isPlaced = displayedChunkIds.includes(chunk.id);
                      return (
                        <button
                          key={chunk.id}
                          type="button"
                          disabled={isChecked || isPlaced}
                          onClick={() => handleToggleChunk(chunk.id)}
                          className={`min-h-[44px] px-4 py-2.5 rounded-xl border font-jp text-base font-bold tracking-wide transition-all active:scale-95 disabled:active:scale-100 ${
                            isPlaced
                              ? 'bg-slate-100 dark:bg-slate-900/40 border-dashed border-slate-300 dark:border-slate-700 text-transparent select-none'
                              : 'bg-slate-50 dark:bg-slate-900/80 border-[#E2E8F0] dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:border-[#00BFA6]'
                          }`}
                        >
                          {chunk.text}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Feedback Setelah Periksa */}
          {isChecked && currentRecord && (
            <div
              ref={feedbackRef}
              className={`rounded-2xl p-3.5 border space-y-2 ${
                currentRecord.isCorrect
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  {currentRecord.isCorrect ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <XCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0" />
                  )}
                  <p className="text-xs font-extrabold leading-snug">
                    {currentRecord.isCorrect
                      ? `Benar! +${currentRecord.earnedXp} XP`
                      : currentQuestion.kind === 'particle'
                        ? `Kurang tepat! Jawaban benar: ${currentQuestion.data.correctParticle}`
                        : currentQuestion.kind === 'sentence_order'
                          ? 'Kurang tepat!'
                          : `Kurang tepat! Jawaban benar: ${currentRecord.correctLabel}`}
                  </p>
                </div>

                {currentRecord.audioText && (
                  <SpeakButton
                    text={currentRecord.audioText}
                    rate={progress.speechRate}
                    voiceURI={progress.preferredVoiceURI}
                    label="Dengar"
                  />
                )}
              </div>

              <div className="space-y-1 text-xs leading-relaxed">
                {currentQuestion.kind === 'choice' &&
                  (currentQuestion.data.layout === 'bunpo_cloze' ? (
                    <div className="space-y-1">
                      <p className="font-jp font-bold">
                        {currentQuestion.data.clozeBefore}
                        {currentQuestion.data.correctLabel}
                        {currentQuestion.data.clozeAfter}
                      </p>
                      {currentQuestion.data.sentenceMeaning && (
                        <p className="font-semibold opacity-95">
                          Arti: {currentQuestion.data.sentenceMeaning}
                        </p>
                      )}
                      <p className="opacity-90">
                        {currentQuestion.data.explanation}
                      </p>
                    </div>
                  ) : (
                    <p className="opacity-95 font-jp">
                      {currentQuestion.data.explanation}
                    </p>
                  ))}

                {(currentQuestion.kind === 'typing' ||
                  currentQuestion.kind === 'dictation') && (
                  <div className="space-y-0.5">
                    <p className="font-jp font-bold">
                      Kata: {currentQuestion.data.japanese}
                      {currentQuestion.data.furigana &&
                        currentQuestion.data.furigana !==
                          currentQuestion.data.japanese && (
                          <span className="font-normal opacity-90">
                            {' '}
                            ({currentQuestion.data.furigana})
                          </span>
                        )}
                    </p>
                    <p className="opacity-95">
                      Arti: {currentQuestion.data.meaning}
                    </p>
                    {!currentRecord.isCorrect && (
                      <p className="font-jp opacity-90">
                        Jawabanmu: {currentRecord.chosenLabel}
                      </p>
                    )}
                  </div>
                )}

                {currentQuestion.kind === 'particle' && (
                  <div className="space-y-0.5">
                    <p className="font-jp font-bold tracking-wide">
                      {currentQuestion.data.spacedFullSentence}
                    </p>
                    {currentQuestion.data.furigana !==
                      currentQuestion.data.fullSentence && (
                      <p className="font-jp opacity-85 tracking-wide">
                        {currentQuestion.data.spacedFurigana}
                      </p>
                    )}
                    <p className="opacity-95">
                      {currentQuestion.data.explanation}
                    </p>
                  </div>
                )}

                {currentQuestion.kind === 'sentence_order' && (
                  <div className="space-y-1">
                    <p className="font-jp font-bold tracking-wide">
                      {currentQuestion.data.spacedFullSentence}
                    </p>
                    {currentQuestion.data.furigana !==
                      currentQuestion.data.fullSentence && (
                      <p className="font-jp opacity-85 tracking-wide">
                        {currentQuestion.data.spacedFurigana}
                      </p>
                    )}
                    <p className="text-[11px] italic opacity-80 pt-0.5">
                      Dalam bahasa Jepang, urutan frasa lain kadang juga tetap benar.
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <QuizFooter
          currentIndex={currentIndex}
          highestIndex={highestIndex}
          totalQuestions={questions.length}
          isChecked={isChecked}
          isReviewing={isReviewing}
          canCheck={canCheckCurrentQuestion}
          showHint={displayedShowHint}
          onToggleHint={() => setShowHint((v) => !v)}
          onPrev={() => navigateToQuestion(currentIndex - 1)}
          onNext={() => navigateToQuestion(currentIndex + 1)}
          onJumpToActive={() => navigateToQuestion(highestIndex)}
          onCheckOrNext={handleCheckOrNext}
        />
      </div>
    );
  }

  // =========================================================================
  // PHASE 3: LAYAR RINGKASAN HASIL QUIZ (SUMMARY)
  // =========================================================================
  const totalCount = orderedRecords.length;
  const correctCount = orderedRecords.filter((r) => r.isCorrect).length;
  const accuracy =
    totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;
  const wrongRecords = orderedRecords.filter((r) => !r.isCorrect);
  const scoreMascot = getQuizScoreMascot(accuracy);

  const handleRetryWrongOnly = () => {
    const retryQuestions: ActiveQuizQuestion[] = [];
    for (const rec of wrongRecords) {
      switch (rec.question.kind) {
        case 'choice': {
          const rebuilt = buildQuestionForItem(
            rec.question.data.itemId,
            rec.question.data.itemType,
            dataPool,
          );
          if (rebuilt) retryQuestions.push({ kind: 'choice', data: rebuilt });
          break;
        }
        case 'typing':
        case 'dictation': {
          const rebuilt = buildTypingQuestionForItem(
            rec.question.data.itemId,
            rec.question.kind,
            dataPool,
          );
          if (rebuilt) {
            retryQuestions.push({ kind: rec.question.kind, data: rebuilt });
          }
          break;
        }
        case 'particle':
          retryQuestions.push({
            kind: 'particle',
            data: reshuffleParticleQuestion(rec.question.data),
          });
          break;
        case 'sentence_order':
          retryQuestions.push({
            kind: 'sentence_order',
            data: reshuffleSentenceOrderQuestion(rec.question.data),
          });
          break;
      }
    }
    startNewQuiz(retryQuestions);
  };

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <section className="rounded-[22px] bg-linear-to-br from-[#00BFA6] to-[#00897B] p-5 text-white text-center space-y-3 shadow-md">
        <SenaMascot pose={scoreMascot.pose} size="lg" className="mx-auto" />
        <div>
          <p className="text-xs font-semibold text-teal-50 uppercase tracking-wider">
            Ringkasan Hasil Quiz
          </p>
          <h1 className="text-2xl font-extrabold mt-0.5">
            {correctCount}/{totalCount} Benar ({accuracy}%)
          </h1>
          <p className="text-xs text-teal-50/95 mt-1 leading-relaxed">
            {scoreMascot.message}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2.5 pt-1">
          <div className="rounded-xl bg-black/15 p-3">
            <p className="text-[11px] text-teal-50">Combo Tertinggi</p>
            <p className="text-lg font-extrabold flex items-center justify-center gap-1 mt-0.5">
              <Flame className="w-4 h-4 fill-amber-300 text-amber-300" />
              {bestCombo}x
            </p>
          </div>
          <div className="rounded-xl bg-black/15 p-3">
            <p className="text-[11px] text-teal-50">XP Didapat</p>
            <p className="text-lg font-extrabold flex items-center justify-center gap-1 mt-0.5">
              <Zap className="w-4 h-4 fill-amber-300 text-amber-300" />+
              {sessionXp} XP
            </p>
          </div>
        </div>
      </section>

      {wrongRecords.length > 0 ? (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
              Materi yang Perlu Diulang ({wrongRecords.length})
            </h2>
            <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400">
              Otomatis masuk SRS
            </span>
          </div>

          <div className="space-y-2.5">
            {wrongRecords.map((rec, idx) => (
              <div
                key={`${rec.question.data.id}-${idx}`}
                className="bg-white dark:bg-slate-800/90 border border-rose-200/80 dark:border-rose-800/60 rounded-2xl p-3.5 space-y-1.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                      {rec.promptSummary}
                    </p>
                    <p className="font-jp text-base font-extrabold text-emerald-700 dark:text-emerald-300 mt-0.5">
                      Jawaban benar: {rec.correctLabel}
                      {rec.correctReading &&
                      rec.correctReading !== rec.correctLabel
                        ? ` (${rec.correctReading})`
                        : ''}
                    </p>
                    <p className="font-jp text-[11px] text-rose-600 dark:text-rose-400">
                      Jawabanmu: {rec.chosenLabel}
                    </p>
                  </div>
                  {rec.audioText && (
                    <SpeakButton
                      text={rec.audioText}
                      rate={progress.speechRate}
                      voiceURI={progress.preferredVoiceURI}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-4 flex items-center gap-3 text-emerald-800 dark:text-emerald-200">
          <Sparkles className="w-5 h-5 shrink-0" />
          <p className="text-xs font-bold">
            Sempurna! Semua soal pada sesi ini berhasil kamu jawab dengan benar.
          </p>
        </div>
      )}

      <div className="space-y-2.5">
        {wrongRecords.length > 0 && (
          <button
            type="button"
            onClick={handleRetryWrongOnly}
            className="min-h-[48px] w-full py-3.5 px-4 rounded-2xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-transform"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Ulangi yang Salah Saja ({wrongRecords.length} Soal)</span>
          </button>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setPhase('setup')}
            className="min-h-[44px] py-3 px-4 rounded-2xl bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-slate-800 dark:text-slate-100 font-bold text-xs"
          >
            Pengaturan Quiz
          </button>
          <button
            type="button"
            onClick={onOpenReview}
            className="min-h-[44px] py-3 px-4 rounded-2xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-[#00897B] dark:text-[#00BFA6] font-bold text-xs"
          >
            Review Flashcard
          </button>
        </div>
      </div>
    </div>
  );
}
