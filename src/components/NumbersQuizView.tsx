import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  CheckCircle2,
  Eye,
  Flame,
  Headphones,
  Lightbulb,
  RotateCcw,
  Sparkles,
  Volume2,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  ActivityCategory,
  NumbersCategory,
  NumbersQuizDirection,
  UserProgress,
} from '../types/learning';
import { triggerHaptic } from '../utils/haptic';
import {
  NUMBERS_CATEGORIES,
  generateNumbersQuizQuestions,
  getAvailableNumbersPoolSize,
  reshuffleNumbersQuestion,
  type NumbersQuizQuestion,
} from '../utils/numbersQuizGenerator';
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

interface NumbersQuizViewProps {
  progress: UserProgress;
  onRecordPracticeAnswer: (
    category: ActivityCategory,
    isCorrect: boolean,
    xpEarned: number,
  ) => void;
  onPhaseChange: (phase: 'setup' | 'playing' | 'summary') => void;
}

interface NumbersAnswerRecord {
  question: NumbersQuizQuestion;
  selectedOptionId: string | null;
  chosenLabel: string;
  isCorrect: boolean;
  earnedXp: number;
}

const QUESTION_COUNTS = [10, 15, 20, 30] as const;

export function NumbersQuizView({
  progress,
  onRecordPracticeAnswer,
  onPhaseChange,
}: NumbersQuizViewProps) {
  const [phase, setPhase] = useState<'setup' | 'playing' | 'summary'>('setup');
  const [direction, setDirection] =
    useState<NumbersQuizDirection>('visual_to_kana');
  const [selectedCategories, setSelectedCategories] = useState<
    NumbersCategory[]
  >(NUMBERS_CATEGORIES.map((c) => c.id));
  const [questionCount, setQuestionCount] = useState<number>(10);

  // Playing state
  const [questions, setQuestions] = useState<NumbersQuizQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [highestIndex, setHighestIndex] = useState(0);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [showHint, setShowHint] = useState(false);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [sessionXp, setSessionXp] = useState(0);
  const [recordsByIndex, setRecordsByIndex] = useState<
    Record<number, NumbersAnswerRecord>
  >({});
  const [audioRatePlaying, setAudioRatePlaying] = useState<
    'normal' | 'slow' | null
  >(null);

  const autoPlayedIndicesRef = useRef<Set<number>>(new Set());

  const currentQuestion = questions[currentIndex];
  const currentRecord = recordsByIndex[currentIndex];
  const isChecked = Boolean(currentRecord);
  const isReviewing = currentIndex < highestIndex && isChecked;
  const displayedOptionId = currentRecord
    ? currentRecord.selectedOptionId
    : selectedOptionId;
  const displayedShowHint = isReviewing ? false : showHint;

  const orderedRecords = useMemo(
    () =>
      questions
        .map((_, idx) => recordsByIndex[idx])
        .filter((r): r is NumbersAnswerRecord => Boolean(r)),
    [questions, recordsByIndex],
  );

  const speechSupported = isSpeechSupported();
  const voiceState = useSyncExternalStore(
    subscribeJapaneseVoices,
    getJapaneseVoiceState,
    getJapaneseVoiceState,
  );
  const missingJaVoice =
    speechSupported && voiceState.voicesReady && !voiceState.hasJapaneseVoice;

  useEffect(() => {
    onPhaseChange(phase);
    if (phase !== 'playing') {
      stopSpeech();
      setAudioRatePlaying(null);
    }
    return () => {
      onPhaseChange('setup');
      stopSpeech();
    };
  }, [onPhaseChange, phase]);

  useEffect(() => {
    if (
      phase !== 'playing' ||
      !currentQuestion ||
      currentQuestion.direction !== 'audio_to_visual' ||
      isChecked ||
      isReviewing ||
      autoPlayedIndicesRef.current.has(currentIndex)
    ) {
      return;
    }
    if (!speechSupported) return;

    const timer = window.setTimeout(() => {
      autoPlayedIndicesRef.current.add(currentIndex);
      speakJapanese(currentQuestion.audioText, {
        rate: progress.speechRate,
        voiceURI: progress.preferredVoiceURI,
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
    currentIndex,
    currentQuestion,
    isChecked,
    isReviewing,
    phase,
    progress.preferredVoiceURI,
    progress.speechRate,
    speechSupported,
  ]);

  const availablePoolSize = useMemo(
    () => getAvailableNumbersPoolSize(selectedCategories),
    [selectedCategories],
  );
  const effectiveCount = Math.min(questionCount, availablePoolSize);

  const toggleCategory = (catId: NumbersCategory) => {
    setSelectedCategories((prev) => {
      if (prev.includes(catId)) {
        return prev.length > 1 ? prev.filter((c) => c !== catId) : prev;
      }
      return [...prev, catId];
    });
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
    setAudioRatePlaying(null);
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

  const startSession = (customQuestions?: NumbersQuizQuestion[]) => {
    const generated =
      customQuestions ??
      generateNumbersQuizQuestions({
        categories: selectedCategories,
        direction,
        count: effectiveCount,
      });

    if (generated.length === 0) return;

    stopSpeech();
    setQuestions(generated);
    setCurrentIndex(0);
    setHighestIndex(0);
    setSelectedOptionId(null);
    setShowHint(false);
    setCombo(0);
    setBestCombo(0);
    setSessionXp(0);
    setRecordsByIndex({});
    autoPlayedIndicesRef.current.clear();
    setAudioRatePlaying(null);
    setPhase('playing');
  };

  const handlePlayAudio = (speed: 'normal' | 'slow') => {
    if (!currentQuestion || !speechSupported) return;
    speakJapanese(currentQuestion.audioText, {
      rate: speed === 'slow' ? 0.75 : progress.speechRate,
      voiceURI: progress.preferredVoiceURI,
      onStart: () => setAudioRatePlaying(speed),
      onEnd: () => setAudioRatePlaying(null),
      onError: () => setAudioRatePlaying(null),
    });
  };

  const handleCheckOrNext = () => {
    if (!currentQuestion) return;

    if (isReviewing) {
      navigateToQuestion(highestIndex);
      return;
    }

    if (!isChecked) {
      if (recordsByIndex[currentIndex] || !selectedOptionId) return;
      const chosenOpt = currentQuestion.options.find(
        (o) => o.id === selectedOptionId,
      );
      const isCorrect = Boolean(chosenOpt?.isCorrect);
      triggerHaptic(isCorrect ? 'success' : 'error', progress.hapticEnabled);
      const nextCombo = isCorrect ? combo + 1 : 0;
      const earnedXp = isCorrect ? 10 + (nextCombo >= 3 ? 5 : 0) : 0;

      setCombo(nextCombo);
      setBestCombo((prev) => Math.max(prev, nextCombo));
      setSessionXp((prev) => prev + earnedXp);
      setRecordsByIndex((prev) => ({
        ...prev,
        [currentIndex]: {
          question: currentQuestion,
          selectedOptionId,
          chosenLabel: chosenOpt?.label ?? '',
          isCorrect,
          earnedXp,
        },
      }));
      onRecordPracticeAnswer('numbers', isCorrect, earnedXp);
      return;
    }

    stopSpeech();
    setAudioRatePlaying(null);
    if (currentIndex + 1 < questions.length) {
      const nextIndex = currentIndex + 1;
      setCurrentIndex(nextIndex);
      setHighestIndex((prev) => Math.max(prev, nextIndex));
      setSelectedOptionId(null);
      setShowHint(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      setPhase('summary');
    }
  };

  // =========================================================================
  // SETUP PHASE
  // =========================================================================
  if (phase === 'setup') {
    return (
      <div className="space-y-4">
        {/* Direction Selector */}
        <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Arah Soal
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setDirection('visual_to_kana')}
              className={`min-h-[52px] px-3.5 py-2.5 rounded-xl border text-left flex items-center gap-2.5 transition-all ${
                direction === 'visual_to_kana'
                  ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] border-transparent text-white shadow-xs'
                  : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              <Eye className="w-4 h-4 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-extrabold">Lihat Angka → Kana</p>
                <p
                  className={`text-[11px] ${
                    direction === 'visual_to_kana'
                      ? 'text-teal-50'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Pilih bacaan kana yang benar
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setDirection('audio_to_visual')}
              className={`min-h-[52px] px-3.5 py-2.5 rounded-xl border text-left flex items-center gap-2.5 transition-all ${
                direction === 'audio_to_visual'
                  ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] border-transparent text-white shadow-xs'
                  : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              <Headphones className="w-4 h-4 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs font-extrabold">Dengar Audio → Angka</p>
                <p
                  className={`text-[11px] ${
                    direction === 'audio_to_visual'
                      ? 'text-teal-50'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  Dengarkan bacaan lalu pilih angka
                </p>
              </div>
            </button>
          </div>
        </section>

        {/* Categories */}
        <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Topik Latihan
            </h2>
            <button
              type="button"
              onClick={() =>
                setSelectedCategories(
                  selectedCategories.length === NUMBERS_CATEGORIES.length
                    ? ['big_numbers']
                    : NUMBERS_CATEGORIES.map((c) => c.id),
                )
              }
              className="min-h-[44px] px-2 text-xs font-bold text-[#00897B] dark:text-[#00BFA6]"
            >
              {selectedCategories.length === NUMBERS_CATEGORIES.length
                ? 'Hanya Angka Besar'
                : 'Pilih Semua'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {NUMBERS_CATEGORIES.map((cat) => {
              const active = selectedCategories.includes(cat.id);
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => toggleCategory(cat.id)}
                  aria-pressed={active}
                  className={`min-h-[52px] px-3.5 py-2.5 rounded-xl border text-left transition-all ${
                    active
                      ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                      : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <p className="text-xs font-extrabold leading-tight">
                    {cat.label}
                  </p>
                  <p className="text-[11px] opacity-80 mt-0.5">
                    {cat.subtitle}
                  </p>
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
              {availablePoolSize} soal tersedia
            </span>
          </div>
          <div className="grid grid-cols-4 gap-2">
            {QUESTION_COUNTS.map((cnt) => (
              <button
                key={cnt}
                type="button"
                onClick={() => setQuestionCount(cnt)}
                className={`min-h-[44px] py-2 rounded-xl text-xs font-extrabold border transition-all ${
                  questionCount === cnt
                    ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                    : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {cnt} Soal
              </button>
            ))}
          </div>
        </section>

        <button
          type="button"
          disabled={effectiveCount <= 0}
          onClick={() => startSession()}
          className="min-h-[48px] w-full py-3.5 px-5 rounded-2xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white font-extrabold text-sm shadow-sm hover:brightness-105 active:scale-[0.98] disabled:opacity-45 transition-all"
        >
          Mulai Latihan Angka &amp; Waktu ({effectiveCount} Soal)
        </button>
      </div>
    );
  }

  // =========================================================================
  // PLAYING PHASE
  // =========================================================================
  if (phase === 'playing' && currentQuestion) {
    const answeredCount = Object.keys(recordsByIndex).length;
    const progressPercent = Math.round(
      (answeredCount / questions.length) * 100,
    );

    return (
      <div className="max-w-2xl mx-auto pb-[calc(6rem+env(safe-area-inset-bottom))] space-y-5">
        <header className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              stopSpeech();
              setPhase('setup');
            }}
            aria-label="Tutup latihan angka dan waktu"
            className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 flex items-center justify-center text-slate-600 dark:text-slate-300 shrink-0 active:scale-95 transition-transform"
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

        {/* Prompt Card */}
        <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-5 space-y-3 shadow-2xs">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950/60 text-[#00897B] dark:text-[#00BFA6]">
              {currentQuestion.promptBadge}
            </span>
          </div>

          {currentQuestion.direction === 'visual_to_kana' ? (
            <div className="text-center py-2 space-y-1">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Pilih cara baca Kana yang tepat untuk:
              </p>
              <p className="font-jp text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-slate-100 py-1">
                {currentQuestion.entry.displayMain}
              </p>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                {currentQuestion.entry.displaySub}
              </p>
            </div>
          ) : (
            <div className="space-y-3 text-center">
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Dengarkan audio bahasa Jepang dan pilih angka/waktu yang sesuai:
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={!speechSupported}
                  onClick={() => handlePlayAudio('normal')}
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
                  <span>Putar Ulang</span>
                </button>

                <button
                  type="button"
                  disabled={!speechSupported}
                  onClick={() => handlePlayAudio('slow')}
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
                    ? 'Web Speech API tidak tersedia di browser ini. Gunakan tombol Hint.'
                    : MISSING_JA_VOICE_SHORT_TIP}
                </p>
              )}
            </div>
          )}

          {displayedShowHint && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 px-3 py-2 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
              <Lightbulb className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <span className="font-jp leading-relaxed">
                {currentQuestion.hint}
              </span>
            </div>
          )}
        </section>

        {/* 2x2 Options Grid */}
        <section className="grid grid-cols-2 gap-3 md:gap-4">
          {currentQuestion.options.map((opt) => {
            const isSelected = displayedOptionId === opt.id;
            let cardClass =
              'bg-[#F8FAFC] dark:bg-slate-800/80 border-2 border-[#E2E8F0] dark:border-slate-700 text-slate-900 dark:text-slate-100 hover:border-teal-300';

            if (!isChecked && isSelected) {
              cardClass =
                'bg-[#E6F9F6] dark:bg-teal-950/60 border-2 border-[#00A896] text-[#00897B] dark:text-[#00BFA6] shadow-xs';
            } else if (isChecked) {
              if (opt.isCorrect) {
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

            return (
              <button
                key={opt.id}
                type="button"
                disabled={isChecked}
                onClick={() => {
                  if (!isChecked) setSelectedOptionId(opt.id);
                }}
                className={`min-h-[88px] md:min-h-[104px] rounded-2xl p-3 flex flex-col items-center justify-center text-center gap-1 transition-all active:scale-[0.98] disabled:active:scale-100 ${cardClass}`}
              >
                <span
                  className={`font-jp font-extrabold leading-snug break-words ${
                    opt.label.length > 10
                      ? 'text-sm sm:text-base'
                      : opt.label.length > 6
                        ? 'text-base sm:text-lg'
                        : 'text-xl sm:text-2xl'
                  }`}
                >
                  {opt.label}
                </span>
                {opt.subLabel && (
                  <span className="text-[11px] font-medium opacity-75 leading-tight">
                    {opt.subLabel}
                  </span>
                )}
              </button>
            );
          })}
        </section>

        {/* Feedback */}
        {isChecked && currentRecord && (
          <div
            className={`rounded-2xl p-3.5 border flex items-start gap-2.5 ${
              currentRecord.isCorrect
                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-700 text-rose-900 dark:text-rose-200'
            }`}
          >
            {currentRecord.isCorrect ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            ) : (
              <XCircle className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            )}

            <div className="flex-1 space-y-1 text-xs min-w-0">
              <p className="font-extrabold">
                {currentRecord.isCorrect
                  ? `Benar! +${currentRecord.earnedXp} XP`
                  : `Kurang tepat! Jawaban benar: ${
                      currentQuestion.direction === 'visual_to_kana'
                        ? currentQuestion.entry.kana
                        : currentQuestion.entry.displayMain
                    }`}
              </p>
              <p className="leading-relaxed opacity-95 font-jp">
                {currentQuestion.explanation}
              </p>
            </div>

            <SpeakButton
              text={currentQuestion.audioText}
              rate={progress.speechRate}
              voiceURI={progress.preferredVoiceURI}
              label="Dengar"
            />
          </div>
        )}

        <QuizFooter
          currentIndex={currentIndex}
          highestIndex={highestIndex}
          totalQuestions={questions.length}
          isChecked={isChecked}
          isReviewing={isReviewing}
          canCheck={Boolean(selectedOptionId)}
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
  // SUMMARY PHASE
  // =========================================================================
  const totalCount = orderedRecords.length;
  const correctCount = orderedRecords.filter((r) => r.isCorrect).length;
  const accuracy =
    totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;
  const wrongRecords = orderedRecords.filter((r) => !r.isCorrect);
  const scoreMascot = getQuizScoreMascot(accuracy);

  const handleRetryWrong = () => {
    const rebuilt = wrongRecords.map((rec) =>
      reshuffleNumbersQuestion(rec.question),
    );
    startSession(rebuilt);
  };

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <section className="rounded-[22px] bg-linear-to-br from-[#00BFA6] to-[#00897B] p-5 text-white text-center space-y-3 shadow-md">
        <SenaMascot pose={scoreMascot.pose} size="lg" className="mx-auto" />
        <div>
          <p className="text-xs font-semibold text-teal-50 uppercase tracking-wider">
            Ringkasan Angka &amp; Waktu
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
          <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
            Yang Perlu Dilatih Lagi ({wrongRecords.length})
          </h2>
          <div className="space-y-2.5">
            {wrongRecords.map((rec, idx) => (
              <div
                key={`${rec.question.id}-${idx}`}
                className="bg-white dark:bg-slate-800/90 border border-rose-200/80 dark:border-rose-800/60 rounded-2xl p-3.5 flex items-start justify-between gap-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                    {rec.question.entry.displayMain} ({rec.question.entry.displaySub})
                  </p>
                  <p className="font-jp text-base font-extrabold text-emerald-700 dark:text-emerald-300">
                    Benar: {rec.question.entry.kana}
                  </p>
                  <p className="font-jp text-[11px] text-rose-600 dark:text-rose-400">
                    Jawabanmu: {rec.chosenLabel}
                  </p>
                </div>
                <SpeakButton
                  text={rec.question.audioText}
                  rate={progress.speechRate}
                  voiceURI={progress.preferredVoiceURI}
                />
              </div>
            ))}
          </div>
        </section>
      ) : (
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-4 flex items-center gap-3 text-emerald-800 dark:text-emerald-200">
          <Sparkles className="w-5 h-5 shrink-0" />
          <p className="text-xs font-bold">
            Luar biasa! Semua soal angka, tanggal, jam, dan satuan terjawab benar.
          </p>
        </div>
      )}

      <div className="space-y-2.5">
        {wrongRecords.length > 0 && (
          <button
            type="button"
            onClick={handleRetryWrong}
            className="min-h-[48px] w-full py-3.5 px-4 rounded-2xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-sm active:scale-[0.98] transition-transform"
          >
            <RotateCcw className="w-4 h-4" />
            <span>Ulangi yang Salah Saja ({wrongRecords.length} Soal)</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setPhase('setup')}
          className="min-h-[44px] w-full py-3 px-4 rounded-2xl bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-slate-800 dark:text-slate-100 font-bold text-xs"
        >
          Pengaturan Angka &amp; Waktu
        </button>
      </div>
    </div>
  );
}
