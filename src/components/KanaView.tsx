import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Eye,
  GraduationCap,
  Headphones,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import {
  DAKUON_ROWS,
  SEION_ROWS,
  YOON_ROWS,
  clearKanaStats,
  generateKanaQuizQuestions,
  getAvailableKanaQuizPoolSize,
  getMostMissedKana,
  loadKanaStats,
  recordKanaStat,
  regenerateKanaQuestion,
  saveKanaStats,
  type KanaCell,
  type KanaGroup,
  type KanaQuizQuestion,
} from '../data/kana';
import type {
  KanaQuizMode,
  KanaQuizScript,
  KanaStatsMap,
  LearningDataPool,
  SubView,
} from '../types/learning';
import { triggerHaptic } from '../utils/haptic';
import {
  MISSING_JA_VOICE_SHORT_TIP,
  getJapaneseVoiceState,
  isSpeechSupported,
  speakJapanese,
  stopSpeech,
  subscribeJapaneseVoices,
} from '../utils/speech';
import { useQuizArrowNavigation } from '../hooks/useQuizArrowNavigation';
import { QuizFooter, QuizReviewBadge } from './QuizNavControls';
import { SenaMascot, getQuizScoreMascot } from './SenaMascot';
import { SpeakButton } from './SpeakButton';

interface KanaViewProps {
  dataPool: LearningDataPool;
  speechRate: number;
  hapticEnabled: boolean;
  onRecordKanaAnswer: (isCorrect: boolean) => void;
  onOpenSubView: (view: SubView) => void;
  onQuizPlayingChange?: (playing: boolean) => void;
}

type SearchFilter = 'all' | 'vocab' | 'kanji' | 'bunpo';
type KanaScript = 'hiragana' | 'katakana';
type KanaQuizPhase = 'off' | 'setup' | 'playing' | 'summary';

interface KanaQuizAnswerRecord {
  question: KanaQuizQuestion;
  chosenOptionId: string;
  chosenLabel: string;
  isCorrect: boolean;
}

const KANA_QUIZ_MODES: {
  id: KanaQuizMode;
  label: string;
  subtitle: string;
  icon: typeof Eye;
}[] = [
  {
    id: 'kana_to_romaji',
    label: 'Lihat Kana → Romaji',
    subtitle: 'Tebak cara baca huruf Kana',
    icon: Eye,
  },
  {
    id: 'romaji_to_kana',
    label: 'Lihat Romaji → Kana',
    subtitle: 'Pilih huruf Kana yang tepat',
    icon: GraduationCap,
  },
  {
    id: 'audio_to_kana',
    label: 'Dengar Audio → Kana',
    subtitle: 'Dengarkan pelafalan lalu pilih Kana',
    icon: Headphones,
  },
];

const KANA_GROUP_OPTIONS: { id: KanaGroup; label: string; count: number }[] = [
  { id: 'seion', label: 'Dasar / Seion', count: 46 },
  { id: 'dakuon', label: 'Dakuon', count: 25 },
  { id: 'yoon', label: 'Yoon', count: 33 },
];

const KANA_SCRIPT_OPTIONS: { id: KanaQuizScript; label: string }[] = [
  { id: 'hiragana', label: 'Hiragana' },
  { id: 'katakana', label: 'Katakana' },
  { id: 'mixed', label: 'Campur' },
];

const KANA_QUESTION_COUNTS = [10, 15, 20, 30] as const;

const GROUP_LABEL: Record<KanaGroup, string> = {
  seion: 'Dasar',
  dakuon: 'Dakuon',
  yoon: 'Yoon',
};

export function KanaView({
  dataPool,
  speechRate,
  hapticEnabled,
  onRecordKanaAnswer,
  onOpenSubView,
  onQuizPlayingChange,
}: KanaViewProps) {
  const [query, setQuery] = useState('');
  const [searchFilter, setSearchFilter] = useState<SearchFilter>('all');
  const [script, setScript] = useState<KanaScript>('hiragana');
  const [kanaGroup, setKanaGroup] = useState<KanaGroup>('seion');
  const [selectedKana, setSelectedKana] = useState<KanaCell | null>(null);

  // Kana Quiz state
  const [quizPhase, setQuizPhase] = useState<KanaQuizPhase>('off');
  const [quizMode, setQuizMode] = useState<KanaQuizMode>('kana_to_romaji');
  const [quizGroups, setQuizGroups] = useState<KanaGroup[]>(['seion']);
  const [quizScript, setQuizScript] = useState<KanaQuizScript>('hiragana');
  const [quizCount, setQuizCount] = useState<number>(10);
  const [quizQuestions, setQuizQuestions] = useState<KanaQuizQuestion[]>([]);
  const [quizIndex, setQuizIndex] = useState(0);
  const [highestQuizIndex, setHighestQuizIndex] = useState(0);
  const [quizRecordsByIndex, setQuizRecordsByIndex] = useState<
    Record<number, KanaQuizAnswerRecord>
  >({});
  const [kanaStats, setKanaStats] = useState<KanaStatsMap>(() =>
    loadKanaStats(),
  );
  const [audioRatePlaying, setAudioRatePlaying] = useState<
    'normal' | 'slow' | null
  >(null);

  const autoPlayedIndicesRef = useRef<Set<number>>(new Set());

  const speechSupported = isSpeechSupported();
  const voiceState = useSyncExternalStore(
    subscribeJapaneseVoices,
    getJapaneseVoiceState,
    getJapaneseVoiceState,
  );
  const missingJaVoice =
    speechSupported && voiceState.voicesReady && !voiceState.hasJapaneseVoice;

  const normalizedQuery = query.trim().toLowerCase();
  const isSearching = normalizedQuery.length > 0;

  useEffect(() => {
    onQuizPlayingChange?.(quizPhase === 'playing');
    if (quizPhase !== 'playing') {
      stopSpeech();
      setAudioRatePlaying(null);
    }
    return () => {
      onQuizPlayingChange?.(false);
      stopSpeech();
    };
  }, [onQuizPlayingChange, quizPhase]);

  const currentQuizQuestion = quizQuestions[quizIndex];
  const currentQuizRecord = quizRecordsByIndex[quizIndex];
  const isCurrentAnswered = Boolean(currentQuizRecord);
  const isReviewing = quizIndex < highestQuizIndex && isCurrentAnswered;
  const displayedChosenOptionId = currentQuizRecord?.chosenOptionId ?? null;
  const answeredCount = Object.keys(quizRecordsByIndex).length;

  const orderedQuizRecords = useMemo(
    () =>
      quizQuestions
        .map((_, idx) => quizRecordsByIndex[idx])
        .filter((r): r is KanaQuizAnswerRecord => Boolean(r)),
    [quizQuestions, quizRecordsByIndex],
  );

  useEffect(() => {
    if (
      quizPhase !== 'playing' ||
      !currentQuizQuestion ||
      currentQuizQuestion.mode !== 'audio_to_kana' ||
      isCurrentAnswered ||
      isReviewing ||
      autoPlayedIndicesRef.current.has(quizIndex)
    ) {
      return;
    }
    if (!speechSupported) return;

    const timer = window.setTimeout(() => {
      autoPlayedIndicesRef.current.add(quizIndex);
      speakJapanese(currentQuizQuestion.audioText, {
        rate: speechRate,
        onStart: () => setAudioRatePlaying('normal'),
        onEnd: () => setAudioRatePlaying(null),
        onError: () => setAudioRatePlaying(null),
      });
    }, 180);

    return () => {
      window.clearTimeout(timer);
      stopSpeech();
      setAudioRatePlaying(null);
    };
  }, [
    currentQuizQuestion,
    isCurrentAnswered,
    isReviewing,
    quizIndex,
    quizPhase,
    speechRate,
    speechSupported,
  ]);

  const searchResults = useMemo(() => {
    if (!isSearching) {
      return { vocab: [], kanji: [], bunpo: [] };
    }

    const vocab =
      searchFilter === 'all' || searchFilter === 'vocab'
        ? dataPool.vocab.filter(
            (v) =>
              v.japanese.toLowerCase().includes(normalizedQuery) ||
              v.furigana.toLowerCase().includes(normalizedQuery) ||
              v.meaning.toLowerCase().includes(normalizedQuery) ||
              (v.notes?.toLowerCase().includes(normalizedQuery) ?? false),
          )
        : [];

    const kanji =
      searchFilter === 'all' || searchFilter === 'kanji'
        ? dataPool.kanji
            .filter(
              (k) =>
                k.character.includes(query.trim()) ||
                k.meaning.toLowerCase().includes(normalizedQuery) ||
                k.onyomi.some((o) => o.toLowerCase().includes(normalizedQuery)) ||
                k.kunyomi.some((kun) =>
                  kun.toLowerCase().includes(normalizedQuery),
                ) ||
                (k.mnemonic?.toLowerCase().includes(normalizedQuery) ?? false) ||
                k.examples.some(
                  (ex) =>
                    ex.word.includes(query.trim()) ||
                    ex.reading.includes(normalizedQuery) ||
                    ex.meaning.toLowerCase().includes(normalizedQuery),
                ),
            )
            .slice(0, 40)
        : [];

    const bunpo =
      searchFilter === 'all' || searchFilter === 'bunpo'
        ? dataPool.bunpo.filter(
            (b) =>
              b.pattern.toLowerCase().includes(normalizedQuery) ||
              b.meaning.toLowerCase().includes(normalizedQuery) ||
              b.explanation.toLowerCase().includes(normalizedQuery),
          )
        : [];

    return { vocab, kanji, bunpo };
  }, [dataPool, isSearching, normalizedQuery, query, searchFilter]);

  const totalMatches =
    searchResults.vocab.length +
    searchResults.kanji.length +
    searchResults.bunpo.length;

  const availablePoolSize = useMemo(
    () => getAvailableKanaQuizPoolSize(quizGroups, quizScript),
    [quizGroups, quizScript],
  );
  const effectiveQuizCount = Math.min(quizCount, availablePoolSize);
  const mostMissedKana = useMemo(
    () => getMostMissedKana(kanaStats, 12),
    [kanaStats],
  );

  const handleTapKana = (cell: KanaCell) => {
    setSelectedKana(cell);
    const char = script === 'hiragana' ? cell.hiragana : cell.katakana;
    speakJapanese(char, { rate: speechRate });
  };

  const toggleQuizGroup = (group: KanaGroup) => {
    setQuizGroups((prev) => {
      if (prev.includes(group)) {
        return prev.length > 1 ? prev.filter((g) => g !== group) : prev;
      }
      return [...prev, group];
    });
  };

  const navigateToKanaQuestion = (targetIndex: number) => {
    if (
      targetIndex < 0 ||
      targetIndex > highestQuizIndex ||
      targetIndex === quizIndex
    ) {
      return;
    }
    stopSpeech();
    setAudioRatePlaying(null);
    setQuizIndex(targetIndex);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useQuizArrowNavigation({
    enabled: quizPhase === 'playing',
    canGoPrev: quizIndex > 0,
    canGoNext: quizIndex < highestQuizIndex,
    onPrev: () => navigateToKanaQuestion(quizIndex - 1),
    onNext: () => navigateToKanaQuestion(quizIndex + 1),
  });

  const startKanaQuiz = (customQuestions?: KanaQuizQuestion[]) => {
    const generated =
      customQuestions ??
      generateKanaQuizQuestions({
        mode: quizMode,
        groups: quizGroups,
        script: quizScript,
        count: effectiveQuizCount,
      });

    if (generated.length === 0) return;

    stopSpeech();
    setQuizQuestions(generated);
    setQuizIndex(0);
    setHighestQuizIndex(0);
    setQuizRecordsByIndex({});
    autoPlayedIndicesRef.current.clear();
    setAudioRatePlaying(null);
    setQuizPhase('playing');
  };

  const handleSelectKanaOption = (optionId: string) => {
    if (!currentQuizQuestion || quizRecordsByIndex[quizIndex]) return;
    const chosenOpt = currentQuizQuestion.options.find(
      (o) => o.id === optionId,
    );
    if (!chosenOpt) return;

    const isCorrect = chosenOpt.isCorrect;
    triggerHaptic(isCorrect ? 'success' : 'error', hapticEnabled);
    setQuizRecordsByIndex((prev) => ({
      ...prev,
      [quizIndex]: {
        question: currentQuizQuestion,
        chosenOptionId: optionId,
        chosenLabel: chosenOpt.label,
        isCorrect,
      },
    }));

    setKanaStats((prev) => {
      const next = recordKanaStat(prev, {
        kana: currentQuizQuestion.kana,
        romaji: currentQuizQuestion.romaji,
        script: currentQuizQuestion.script,
        group: currentQuizQuestion.group,
        isCorrect,
      });
      saveKanaStats(next);
      return next;
    });

    onRecordKanaAnswer(isCorrect);
  };

  const handleNextKanaQuestion = () => {
    if (isReviewing) {
      navigateToKanaQuestion(highestQuizIndex);
      return;
    }
    if (!isCurrentAnswered) return;

    stopSpeech();
    setAudioRatePlaying(null);
    if (quizIndex + 1 < quizQuestions.length) {
      const nextIndex = quizIndex + 1;
      setQuizIndex(nextIndex);
      setHighestQuizIndex((prev) => Math.max(prev, nextIndex));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      setQuizPhase('summary');
    }
  };

  const handlePlayQuestionAudio = (speed: 'normal' | 'slow') => {
    if (!currentQuizQuestion || !speechSupported) return;
    speakJapanese(currentQuizQuestion.audioText, {
      rate: speed === 'slow' ? 0.75 : speechRate,
      onStart: () => setAudioRatePlaying(speed),
      onEnd: () => setAudioRatePlaying(null),
      onError: () => setAudioRatePlaying(null),
    });
  };

  // =========================================================================
  // KUIS KANA VIEW (SETUP / PLAYING / SUMMARY)
  // =========================================================================
  if (quizPhase !== 'off') {
    if (quizPhase === 'setup') {
      return (
        <div className="max-w-2xl mx-auto space-y-5">
          <header className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                stopSpeech();
                setQuizPhase('off');
              }}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-200 hover:border-teal-300 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Tabel Kana</span>
            </button>
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-slate-100">
              Latihan Kuis Kana
            </h1>
            <span className="w-20 hidden sm:block" />
          </header>

          {/* Mode Selector */}
          <section className="space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Mode Latihan
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {KANA_QUIZ_MODES.map((m) => {
                const Icon = m.icon;
                const active = quizMode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setQuizMode(m.id)}
                    aria-pressed={active}
                    className={`min-h-[60px] p-3 rounded-2xl border text-left flex sm:flex-col items-center sm:items-start gap-2.5 sm:gap-1.5 transition-all active:scale-[0.98] ${
                      active
                        ? 'bg-linear-to-br from-[#00BFA6] to-[#00897B] border-transparent text-white shadow-xs'
                        : 'bg-white dark:bg-slate-800/90 border-[#E2E8F0] dark:border-slate-700/80 text-slate-800 dark:text-slate-100 hover:border-teal-300'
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
                      <p className="text-xs font-extrabold leading-tight">
                        {m.label}
                      </p>
                      <p
                        className={`text-[11px] mt-0.5 ${
                          active
                            ? 'text-teal-50'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {m.subtitle}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Script Selector */}
          <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Jenis Huruf
            </h2>
            <div className="grid grid-cols-3 gap-2">
              {KANA_SCRIPT_OPTIONS.map((opt) => {
                const active = quizScript === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setQuizScript(opt.id)}
                    className={`min-h-[44px] py-2 px-3 rounded-xl text-xs font-bold border transition-all ${
                      active
                        ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] border-transparent text-white shadow-xs'
                        : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Group Selector */}
          <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Kelompok Kana
              </h2>
              <button
                type="button"
                onClick={() =>
                  setQuizGroups(
                    quizGroups.length === 3
                      ? ['seion']
                      : ['seion', 'dakuon', 'yoon'],
                  )
                }
                className="min-h-[44px] px-2 text-xs font-bold text-[#00897B] dark:text-[#00BFA6]"
              >
                {quizGroups.length === 3 ? 'Hanya Dasar' : 'Pilih Semua'}
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {KANA_GROUP_OPTIONS.map((grp) => {
                const active = quizGroups.includes(grp.id);
                return (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() => toggleQuizGroup(grp.id)}
                    aria-pressed={active}
                    className={`min-h-[44px] px-3 py-2.5 rounded-xl text-xs font-bold border flex items-center justify-between gap-2 transition-all ${
                      active
                        ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                        : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <span>{grp.label}</span>
                    <span className="text-[11px] opacity-80">
                      {grp.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Question Count */}
          <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Jumlah Soal
              </h2>
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {availablePoolSize} kana tersedia
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {KANA_QUESTION_COUNTS.map((cnt) => {
                const active = quizCount === cnt;
                return (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => setQuizCount(cnt)}
                    className={`min-h-[44px] py-2 rounded-xl text-xs font-extrabold border transition-all ${
                      active
                        ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                        : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {cnt}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Saved Kana Most Missed Preview */}
          {mostMissedKana.length > 0 && (
            <section className="bg-white dark:bg-slate-800/90 border border-rose-200/80 dark:border-rose-800/60 rounded-2xl p-4 space-y-2.5 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                  Kana yang Sering Salah
                </h2>
                <button
                  type="button"
                  onClick={() => {
                    clearKanaStats();
                    setKanaStats({});
                  }}
                  className="min-h-[44px] px-2 text-[11px] font-bold text-slate-400 hover:text-rose-600 inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {mostMissedKana.slice(0, 8).map((item) => (
                  <div
                    key={`${item.script}:${item.kana}`}
                    className="px-2.5 py-1.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 flex items-center gap-2"
                  >
                    <span className="font-jp text-base font-extrabold text-slate-900 dark:text-slate-100">
                      {item.kana}
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-300">
                      {item.romaji}
                    </span>
                    <span className="text-[10px] font-extrabold text-rose-600 dark:text-rose-300">
                      {item.wrong}x
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}

          <button
            type="button"
            disabled={effectiveQuizCount <= 0}
            onClick={() => startKanaQuiz()}
            className="min-h-[48px] w-full py-3.5 px-5 rounded-2xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white font-extrabold text-sm shadow-sm hover:brightness-105 active:scale-[0.98] disabled:opacity-45 transition-all"
          >
            Mulai Kuis Kana ({effectiveQuizCount} Soal)
          </button>
        </div>
      );
    }

    if (quizPhase === 'playing' && currentQuizQuestion) {
      const correctSoFar = orderedQuizRecords.filter((r) => r.isCorrect).length;
      const progressPercent = Math.round(
        (answeredCount / quizQuestions.length) * 100,
      );

      return (
        <div className="max-w-2xl mx-auto pb-[calc(6rem+env(safe-area-inset-bottom))] space-y-5">
          {/* Header */}
          <header className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                stopSpeech();
                setQuizPhase('setup');
              }}
              aria-label="Kembali ke pengaturan kuis kana"
              className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0 active:scale-95 transition-transform"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="flex-1 min-w-0 space-y-1">
              <div className="flex items-center justify-between text-[11px] font-bold text-slate-500 dark:text-slate-400">
                <span>
                  Terjawab: {answeredCount}/{quizQuestions.length}
                </span>
                <span className="text-[#00897B] dark:text-[#00BFA6]">
                  Benar: {correctSoFar}
                </span>
              </div>
              <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full rounded-full bg-linear-to-r from-[#00BFA6] to-[#00897B] transition-all duration-300"
                  style={{ width: `${Math.max(8, progressPercent)}%` }}
                />
              </div>
            </div>
          </header>

          {isReviewing && <QuizReviewBadge questionNumber={quizIndex + 1} />}

          {/* Prompt Card */}
          <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-6 text-center space-y-3 shadow-2xs">
            <div className="flex items-center justify-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950/60 text-[#00897B] dark:text-[#00BFA6]">
                {currentQuizQuestion.script === 'hiragana'
                  ? 'Hiragana'
                  : 'Katakana'}{' '}
                • {GROUP_LABEL[currentQuizQuestion.group]}
              </span>
            </div>

            {currentQuizQuestion.mode === 'kana_to_romaji' && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Pilih cara baca (Romaji) untuk huruf ini:
                </p>
                <p className="font-jp text-6xl font-extrabold text-slate-900 dark:text-slate-100 py-2">
                  {currentQuizQuestion.kana}
                </p>
              </div>
            )}

            {currentQuizQuestion.mode === 'romaji_to_kana' && (
              <div className="space-y-1">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Pilih huruf{' '}
                  {currentQuizQuestion.script === 'hiragana'
                    ? 'Hiragana'
                    : 'Katakana'}{' '}
                  untuk bunyi ini:
                </p>
                <p className="text-5xl font-extrabold text-slate-900 dark:text-slate-100 py-2">
                  {currentQuizQuestion.romaji}
                </p>
              </div>
            )}

            {currentQuizQuestion.mode === 'audio_to_kana' && (
              <div className="space-y-3">
                <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                  Dengarkan bunyinya, lalu pilih huruf{' '}
                  {currentQuizQuestion.script === 'hiragana'
                    ? 'Hiragana'
                    : 'Katakana'}{' '}
                  yang tepat:
                </p>
                <div className="flex items-center justify-center gap-2 flex-wrap">
                  <button
                    type="button"
                    disabled={!speechSupported}
                    onClick={() => handlePlayQuestionAudio('normal')}
                    className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-2 transition-all active:scale-95 disabled:opacity-45 ${
                      audioRatePlaying === 'normal'
                        ? 'bg-[#00897B] text-white ring-2 ring-[#00BFA6]/40'
                        : 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white shadow-xs'
                    }`}
                  >
                    <Volume2
                      className={`w-4 h-4 ${
                        audioRatePlaying === 'normal' ? 'animate-pulse' : ''
                      }`}
                    />
                    <span>Putar Audio</span>
                  </button>

                  <button
                    type="button"
                    disabled={!speechSupported}
                    onClick={() => handlePlayQuestionAudio('slow')}
                    className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-extrabold border inline-flex items-center gap-2 transition-all active:scale-95 disabled:opacity-45 ${
                      audioRatePlaying === 'slow'
                        ? 'bg-teal-50 dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                        : 'bg-slate-50 dark:bg-slate-900/60 border-[#E2E8F0] dark:border-slate-700 text-slate-700 dark:text-slate-200'
                    }`}
                  >
                    <Headphones className="w-4 h-4" />
                    <span>Pelan 0.75x</span>
                  </button>
                </div>

                {(!speechSupported || missingJaVoice) && (
                  <p className="text-[11px] font-medium text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 rounded-xl px-3 py-2 text-left">
                    {!speechSupported
                      ? 'Web Speech API tidak tersedia di browser ini.'
                      : MISSING_JA_VOICE_SHORT_TIP}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* 2x2 Choice Grid */}
          <section className="grid grid-cols-2 gap-3 md:gap-4">
            {currentQuizQuestion.options.map((opt) => {
              const isChosen = displayedChosenOptionId === opt.id;
              let cardClass =
                'bg-white dark:bg-slate-800/90 border-2 border-[#E2E8F0] dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:border-teal-300';

              if (isCurrentAnswered) {
                if (opt.isCorrect) {
                  cardClass =
                    'bg-emerald-50 dark:bg-emerald-950/60 border-2 border-emerald-500 text-emerald-700 dark:text-emerald-300';
                } else if (isChosen) {
                  cardClass =
                    'bg-rose-50 dark:bg-rose-950/60 border-2 border-rose-400 text-rose-700 dark:text-rose-300';
                } else {
                  cardClass =
                    'bg-slate-50/70 dark:bg-slate-800/40 border-2 border-[#E2E8F0] dark:border-slate-700/60 text-slate-400 dark:text-slate-500 opacity-70';
                }
              }

              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={isCurrentAnswered}
                  onClick={() => handleSelectKanaOption(opt.id)}
                  className={`min-h-[88px] md:min-h-[104px] rounded-2xl p-3 flex items-center justify-center transition-all active:scale-[0.97] disabled:active:scale-100 ${cardClass}`}
                >
                  <span
                    className={`${
                      currentQuizQuestion.mode === 'kana_to_romaji'
                        ? 'text-2xl font-extrabold'
                        : 'font-jp text-3xl font-extrabold'
                    }`}
                  >
                    {opt.label}
                  </span>
                </button>
              );
            })}
          </section>

          {/* Immediate Feedback */}
          {isCurrentAnswered && currentQuizRecord && (
            <div
              className={`rounded-2xl p-3.5 border flex items-center justify-between gap-3 ${
                currentQuizRecord.isCorrect
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-200'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                {currentQuizRecord.isCorrect ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <XCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                )}
                <div className="text-xs space-y-0.5">
                  <p className="font-extrabold">
                    {currentQuizRecord.isCorrect
                      ? 'Tepat!'
                      : `Kurang tepat! Jawaban benar: ${
                          currentQuizQuestion.mode === 'kana_to_romaji'
                            ? currentQuizQuestion.romaji
                            : currentQuizQuestion.kana
                        }`}
                  </p>
                  <p className="font-jp opacity-90">
                    {currentQuizQuestion.kana} ({currentQuizQuestion.romaji})
                  </p>
                </div>
              </div>
              <SpeakButton
                text={currentQuizQuestion.audioText}
                rate={speechRate}
                label="Dengar"
              />
            </div>
          )}

          <QuizFooter
            currentIndex={quizIndex}
            highestIndex={highestQuizIndex}
            totalQuestions={quizQuestions.length}
            isChecked={isCurrentAnswered}
            isReviewing={isReviewing}
            instantCheckMode
            onPrev={() => navigateToKanaQuestion(quizIndex - 1)}
            onNext={() => navigateToKanaQuestion(quizIndex + 1)}
            onJumpToActive={() => navigateToKanaQuestion(highestQuizIndex)}
            onCheckOrNext={handleNextKanaQuestion}
            finishLabel="Lihat Hasil"
          />
        </div>
      );
    }

    // Kana Quiz Summary
    const totalCount = orderedQuizRecords.length;
    const correctCount = orderedQuizRecords.filter((r) => r.isCorrect).length;
    const accuracy =
      totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;
    const sessionMistakes = orderedQuizRecords.filter((r) => !r.isCorrect);
    const scoreMascot = getQuizScoreMascot(accuracy);

    const handleRetrySessionMistakes = () => {
      const rebuilt = sessionMistakes
        .map((r) => regenerateKanaQuestion(r.question))
        .filter((q): q is KanaQuizQuestion => q !== null);
      startKanaQuiz(rebuilt);
    };

    return (
      <div className="max-w-2xl mx-auto space-y-5">
        <section className="rounded-[22px] bg-linear-to-br from-[#00BFA6] to-[#00897B] p-5 text-white text-center space-y-2.5 shadow-md">
          <SenaMascot pose={scoreMascot.pose} size="lg" className="mx-auto" />
          <p className="text-xs font-semibold text-teal-50 uppercase tracking-wider">
            Skor Latihan Kana
          </p>
          <h1 className="text-2xl font-extrabold">
            {correctCount}/{totalCount} Benar ({accuracy}%)
          </h1>
          <p className="text-xs font-semibold text-white/95 leading-relaxed">
            {scoreMascot.message}
          </p>
          <p className="text-xs text-teal-50">
            Statistik per huruf tersimpan otomatis dan ikut dihitung ke streak harian.
          </p>
        </section>

        {sessionMistakes.length > 0 ? (
          <section className="space-y-2.5">
            <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
              Salah pada Sesi Ini ({sessionMistakes.length})
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {sessionMistakes.map((rec, idx) => (
                <div
                  key={`${rec.question.id}-${idx}`}
                  className="bg-white dark:bg-slate-800/90 border border-rose-200/80 dark:border-rose-800/60 rounded-2xl p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-11 h-11 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 font-jp text-xl font-extrabold flex items-center justify-center shrink-0">
                      {rec.question.kana}
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-emerald-700 dark:text-emerald-300">
                        Benar: {rec.question.kana} ({rec.question.romaji})
                      </p>
                      <p className="text-[11px] font-jp text-rose-600 dark:text-rose-400">
                        Pilihanmu: {rec.chosenLabel}
                      </p>
                    </div>
                  </div>
                  <SpeakButton
                    text={rec.question.audioText}
                    rate={speechRate}
                  />
                </div>
              ))}
            </div>
          </section>
        ) : (
          <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-4 flex items-center gap-3 text-emerald-800 dark:text-emerald-200">
            <Sparkles className="w-5 h-5 shrink-0" />
            <p className="text-xs font-bold">
              Hebat! Semua soal Kana pada sesi ini terjawab dengan benar.
            </p>
          </div>
        )}

        {/* Persistent Most Missed Kana */}
        {mostMissedKana.length > 0 && (
          <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Daftar Kana yang Sering Salah
              </h2>
              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                Riwayat tersimpan
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {mostMissedKana.map((item) => {
                const total = item.correct + item.wrong;
                const itemAcc =
                  total > 0 ? Math.round((item.correct / total) * 100) : 0;
                return (
                  <div
                    key={`${item.script}:${item.kana}`}
                    className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-[#E2E8F0] dark:border-slate-700 p-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="font-jp text-base font-extrabold text-slate-900 dark:text-slate-100 leading-tight">
                        {item.kana}{' '}
                        <span className="text-xs font-sans font-bold text-[#00897B] dark:text-[#00BFA6]">
                          ({item.romaji})
                        </span>
                      </p>
                      <p className="text-[10px] font-semibold text-rose-600 dark:text-rose-400 mt-0.5">
                        Salah {item.wrong}x • {itemAcc}% benar
                      </p>
                    </div>
                    <SpeakButton text={item.kana} rate={speechRate} />
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <div className="space-y-2.5">
          {sessionMistakes.length > 0 && (
            <button
              type="button"
              onClick={handleRetrySessionMistakes}
              className="min-h-[48px] w-full py-3.5 px-4 rounded-2xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-transform"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Ulangi yang Salah ({sessionMistakes.length} Soal)</span>
            </button>
          )}

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setQuizPhase('setup')}
              className="min-h-[44px] py-3 px-4 rounded-2xl bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-slate-800 dark:text-slate-100 font-bold text-xs"
            >
              Latih Lagi
            </button>
            <button
              type="button"
              onClick={() => {
                stopSpeech();
                setQuizPhase('off');
              }}
              className="min-h-[44px] py-3 px-4 rounded-2xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 text-[#00897B] dark:text-[#00BFA6] font-bold text-xs"
            >
              Kembali ke Tabel Kana
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <h1 className="text-lg font-extrabold text-slate-900 dark:text-slate-100">
          Kana &amp; Pencarian Cepat
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Cari kosakata, kanji, atau bunpou, atau ketuk huruf Kana untuk mendengar bunyinya.
        </p>
      </header>

      {/* Search Bar */}
      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          id="kana-search"
          name="kanaSearch"
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari arti, kanji, furigana, pola bunpou..."
          className="w-full pl-10 pr-14 py-3 rounded-2xl bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#00BFA6]/50 focus:border-[#00BFA6]"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Hapus pencarian"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-11 h-11 min-w-[44px] min-h-[44px] rounded-full text-slate-500 dark:text-slate-300 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Search Mode */}
      {isSearching ? (
        <div className="space-y-4">
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {(
              [
                { id: 'all', label: 'Semua' },
                { id: 'vocab', label: 'Kosakata' },
                { id: 'kanji', label: 'Kanji' },
                { id: 'bunpo', label: 'Bunpou' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setSearchFilter(f.id)}
                className={`min-h-[44px] px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-all ${
                  searchFilter === f.id
                    ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white shadow-xs'
                    : 'bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            Ditemukan {totalMatches} hasil untuk &ldquo;{query.trim()}&rdquo;
          </p>

          {totalMatches === 0 && (
            <div className="bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 rounded-2xl p-6 text-center space-y-3">
              <SenaMascot pose="bingung" size="md" className="mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                  Tidak ada hasil ditemukan
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Coba kata kunci lain seperti &ldquo;dokter&rdquo;, &ldquo;本&rdquo;, &ldquo;わたし&rdquo;, atau &ldquo;です&rdquo;.
                </p>
              </div>
            </div>
          )}

          {/* Vocab Results */}
          {searchResults.vocab.length > 0 && (
            <div className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400">
                Kosakata ({searchResults.vocab.length})
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {searchResults.vocab.map((item) => (
                  <div
                    key={item.id}
                    className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700 rounded-2xl p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2 flex-wrap">
                        <span className="font-jp text-base font-bold text-slate-900 dark:text-slate-100">
                          {item.japanese}
                        </span>
                        {item.furigana !== item.japanese && (
                          <span className="font-jp text-xs text-[#00897B] dark:text-[#00BFA6]">
                            {item.furigana}
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-slate-700 dark:text-slate-200 mt-0.5">
                        {item.meaning}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          onOpenSubView({
                            type: 'chapter',
                            chapter: item.chapter,
                            initialTab: 'kotoba',
                          })
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400 hover:text-[#00897B] mt-1"
                      >
                        <BookOpen className="w-3 h-3" />
                        Minna 1 • Bab {item.chapter}
                      </button>
                    </div>
                    <SpeakButton
                      text={item.japanese}
                      furigana={item.furigana}
                      rate={speechRate}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Kanji Results */}
          {searchResults.kanji.length > 0 && (
            <div className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                Kanji ({searchResults.kanji.length})
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {searchResults.kanji.map((k) => (
                  <div
                    key={k.id}
                    className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700 rounded-2xl p-3.5 flex items-center gap-3"
                  >
                    <span className="font-jp w-12 h-12 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-600 dark:text-rose-300 text-2xl font-bold flex items-center justify-center shrink-0">
                      {k.character}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-bold text-slate-900 dark:text-slate-100 truncate">
                          {k.meaning}
                        </p>
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300">
                          {k.level}
                        </span>
                      </div>
                      <p className="font-jp text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        On: {k.onyomi.join('・')} | Kun: {k.kunyomi.join('・')}
                      </p>
                      <button
                        type="button"
                        onClick={() =>
                          k.chapter
                            ? onOpenSubView({
                                type: 'chapter',
                                chapter: k.chapter,
                                initialTab: 'kanji',
                              })
                            : onOpenSubView({ type: 'kanji' })
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400 hover:text-[#00897B] mt-0.5"
                      >
                        <BookOpen className="w-3 h-3" />
                        {k.chapter ? `Bab ${k.chapter}` : `Modul Kanji ${k.level}`}
                      </button>
                    </div>
                    <SpeakButton
                      text={k.examples[0]?.word ?? k.character}
                      furigana={k.examples[0]?.reading}
                      rate={speechRate}
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Bunpou Results */}
          {searchResults.bunpo.length > 0 && (
            <div className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                Bunpou ({searchResults.bunpo.length})
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {searchResults.bunpo.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() =>
                      onOpenSubView({
                        type: 'chapter',
                        chapter: b.chapter,
                        initialTab: 'bunpo',
                      })
                    }
                    className="w-full text-left bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700 rounded-2xl p-3.5 space-y-1 hover:border-teal-300"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-jp text-sm font-bold text-[#00897B] dark:text-[#00BFA6]">
                        {b.pattern}
                      </span>
                      <span className="text-[11px] font-semibold text-slate-400">
                        Bab {b.chapter}
                      </span>
                    </div>
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                      {b.meaning}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 line-clamp-2">
                      {b.explanation}
                    </p>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Kana Reference Table */
        <div className="max-w-2xl mx-auto space-y-3.5">
          {/* Latihan Kana CTA Button */}
          <button
            type="button"
            onClick={() => {
              stopSpeech();
              setQuizPhase('setup');
            }}
            className="min-h-[52px] w-full text-left rounded-2xl bg-linear-to-r from-[#00BFA6] to-[#00897B] p-3.5 text-white flex items-center justify-between gap-3 shadow-xs active:scale-[0.99] transition-transform"
          >
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-10 h-10 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                <GraduationCap className="w-5 h-5" />
              </span>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-extrabold">
                  Latihan Kana
                </p>
                <p className="text-[11px] text-teal-50 line-clamp-2 leading-snug">
                  {mostMissedKana.length > 0
                    ? `Kuis Kana, Romaji & Audio • ${mostMissedKana.length} sering salah`
                    : 'Uji hafalan Hiragana & Katakana (Lihat, Romaji, Audio)'}
                </p>
              </div>
            </div>
            <span className="px-3 py-1.5 rounded-full bg-white text-[#00897B] text-[11px] font-extrabold shrink-0">
              Mulai
            </span>
          </button>

          {/* Hiragana / Katakana Switch */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-2xl">
            <button
              type="button"
              onClick={() => setScript('hiragana')}
              className={`min-h-[44px] py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                script === 'hiragana'
                  ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Hiragana (あいう)
            </button>
            <button
              type="button"
              onClick={() => setScript('katakana')}
              className={`min-h-[44px] py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                script === 'katakana'
                  ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Katakana (アイウ)
            </button>
          </div>

          {/* Group Tabs */}
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { id: 'seion', label: 'Dasar (46)' },
                { id: 'dakuon', label: 'Dakuon (25)' },
                { id: 'yoon', label: 'Yoon (33)' },
              ] as const
            ).map((grp) => (
              <button
                key={grp.id}
                type="button"
                onClick={() => setKanaGroup(grp.id)}
                className={`min-h-[44px] py-2 rounded-xl text-xs font-bold border transition-all ${
                  kanaGroup === grp.id
                    ? 'bg-teal-50 dark:bg-teal-950/60 border-[#00BFA6] text-[#00897B] dark:text-[#00BFA6]'
                    : 'bg-white dark:bg-slate-800 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {grp.label}
              </button>
            ))}
          </div>

          {/* Active Kana Banner */}
          {selectedKana && (
            <div className="bg-teal-50 dark:bg-teal-950/50 border border-teal-200 dark:border-teal-800 rounded-2xl px-4 py-2.5 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span className="font-jp text-2xl font-bold text-[#00897B] dark:text-[#00BFA6]">
                  {script === 'hiragana'
                    ? selectedKana.hiragana
                    : selectedKana.katakana}
                </span>
                <div>
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-100">
                    Romaji: {selectedKana.romaji}
                  </p>
                  <p className="font-jp text-[11px] text-slate-500 dark:text-slate-400">
                    Hiragana: {selectedKana.hiragana} • Katakana: {selectedKana.katakana}
                  </p>
                </div>
              </div>
              <Volume2 className="w-4 h-4 text-[#00897B] dark:text-[#00BFA6]" />
            </div>
          )}

          {/* Kana Grid */}
          <div className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-3 space-y-2 shadow-2xs">
            {kanaGroup === 'seion' && (
              <>
                <div className="grid grid-cols-5 gap-1.5 text-center text-[10px] font-bold text-slate-400 pb-1">
                  <span>A</span>
                  <span>I</span>
                  <span>U</span>
                  <span>E</span>
                  <span>O</span>
                </div>
                {SEION_ROWS.map((row, rowIdx) => (
                  <div key={rowIdx} className="grid grid-cols-5 gap-1.5">
                    {row.map((cell, colIdx) => {
                      if (!cell) {
                        return (
                          <div
                            key={colIdx}
                            className="h-14 rounded-xl bg-slate-50/60 dark:bg-slate-900/30"
                          />
                        );
                      }
                      const char =
                        script === 'hiragana' ? cell.hiragana : cell.katakana;
                      const isSelected = selectedKana?.romaji === cell.romaji;
                      return (
                        <button
                          key={cell.romaji}
                          type="button"
                          onClick={() => handleTapKana(cell)}
                          className={`h-14 rounded-xl border flex flex-col items-center justify-center transition-all active:scale-95 ${
                            isSelected
                              ? 'bg-linear-to-br from-[#00BFA6] to-[#00897B] text-white border-transparent shadow-xs'
                              : 'bg-slate-50/70 dark:bg-slate-800 border-slate-200/80 dark:border-slate-700 hover:border-teal-300'
                          }`}
                        >
                          <span className="font-jp text-lg font-bold leading-none">
                            {char}
                          </span>
                          <span
                            className={`text-[10px] font-semibold mt-1 leading-none ${
                              isSelected
                                ? 'text-teal-50'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {cell.romaji}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </>
            )}

            {kanaGroup === 'dakuon' && (
              <>
                <div className="grid grid-cols-5 gap-1.5 text-center text-[10px] font-bold text-slate-400 pb-1">
                  <span>A</span>
                  <span>I</span>
                  <span>U</span>
                  <span>E</span>
                  <span>O</span>
                </div>
                {DAKUON_ROWS.map((row, rowIdx) => (
                  <div key={rowIdx} className="grid grid-cols-5 gap-1.5">
                    {row.map((cell) => {
                      const char =
                        script === 'hiragana' ? cell.hiragana : cell.katakana;
                      const isSelected =
                        selectedKana?.romaji === cell.romaji &&
                        selectedKana?.hiragana === cell.hiragana;
                      return (
                        <button
                          key={cell.hiragana}
                          type="button"
                          onClick={() => handleTapKana(cell)}
                          className={`h-14 rounded-xl border flex flex-col items-center justify-center transition-all active:scale-95 ${
                            isSelected
                              ? 'bg-linear-to-br from-[#00BFA6] to-[#00897B] text-white border-transparent shadow-xs'
                              : 'bg-slate-50/70 dark:bg-slate-800 border-slate-200/80 dark:border-slate-700 hover:border-teal-300'
                          }`}
                        >
                          <span className="font-jp text-lg font-bold leading-none">
                            {char}
                          </span>
                          <span
                            className={`text-[10px] font-semibold mt-1 leading-none ${
                              isSelected
                                ? 'text-teal-50'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {cell.romaji}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </>
            )}

            {kanaGroup === 'yoon' && (
              <>
                <div className="grid grid-cols-3 gap-2 text-center text-[10px] font-bold text-slate-400 pb-1">
                  <span>YA</span>
                  <span>YU</span>
                  <span>YO</span>
                </div>
                {YOON_ROWS.map((row, rowIdx) => (
                  <div key={rowIdx} className="grid grid-cols-3 gap-2">
                    {row.map((cell) => {
                      const char =
                        script === 'hiragana' ? cell.hiragana : cell.katakana;
                      const isSelected = selectedKana?.romaji === cell.romaji;
                      return (
                        <button
                          key={cell.hiragana}
                          type="button"
                          onClick={() => handleTapKana(cell)}
                          className={`h-14 rounded-xl border flex flex-col items-center justify-center transition-all active:scale-95 ${
                            isSelected
                              ? 'bg-linear-to-br from-[#00BFA6] to-[#00897B] text-white border-transparent shadow-xs'
                              : 'bg-slate-50/70 dark:bg-slate-800 border-slate-200/80 dark:border-slate-700 hover:border-teal-300'
                          }`}
                        >
                          <span className="font-jp text-lg font-bold leading-none">
                            {char}
                          </span>
                          <span
                            className={`text-[10px] font-semibold mt-1 leading-none ${
                              isSelected
                                ? 'text-teal-50'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {cell.romaji}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
