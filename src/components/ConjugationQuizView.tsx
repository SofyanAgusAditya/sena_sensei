import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Flame,
  Keyboard,
  Lightbulb,
  ListChecks,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  ActivityCategory,
  ConjugationForm,
  ConjugationStatsMap,
  UserProgress,
  VerbGroup,
} from '../types/learning';
import {
  CONJUGATION_FORMS,
  buildConjugationQuestion,
  clearConjugationStats,
  generateConjugationQuestions,
  getFilteredVerbs,
  getMostMissedConjugationRules,
  getPoliteConjugationVariant,
  getUnlockedConjugationForms,
  isNaturalConjugationPair,
  loadConjugationStats,
  recordConjugationStat,
  saveConjugationStats,
  type ConjugationQuizQuestion,
} from '../utils/conjugation';
import { triggerHaptic } from '../utils/haptic';
import {
  convertRomajiToKana,
  isTypingAnswerCorrect,
  type KanaTarget,
} from '../utils/romajiToKana';
import { useQuizArrowNavigation } from '../hooks/useQuizArrowNavigation';
import { stopSpeech } from '../utils/speech';
import { QuizFooter, QuizReviewBadge } from './QuizNavControls';
import { SenaMascot, getQuizScoreMascot } from './SenaMascot';
import { SpeakButton } from './SpeakButton';

interface ConjugationQuizViewProps {
  progress: UserProgress;
  onRecordPracticeAnswer: (
    category: ActivityCategory,
    isCorrect: boolean,
    xpEarned: number,
  ) => void;
  onPhaseChange: (phase: 'setup' | 'playing' | 'summary') => void;
}

type ConjPracticeType = 'choice' | 'typing';
type FormSelectionMode = 'chapter' | 'manual';

interface ConjugationAnswerRecord {
  question: ConjugationQuizQuestion;
  selectedOptionId: string | null;
  typedInput: string;
  kanaTarget: KanaTarget;
  chosenLabel: string;
  isCorrect: boolean;
  earnedXp: number;
}

const QUESTION_COUNTS = [10, 15, 20, 30] as const;
const CHAPTER_PRESETS = [14, 19, 27, 35, 37, 50] as const;

export function ConjugationQuizView({
  progress,
  onRecordPracticeAnswer,
  onPhaseChange,
}: ConjugationQuizViewProps) {
  const highestCompletedChapter = useMemo(
    () =>
      progress.completedChapters.length > 0
        ? Math.max(...progress.completedChapters)
        : 0,
    [progress.completedChapters],
  );

  const [phase, setPhase] = useState<'setup' | 'playing' | 'summary'>('setup');
  const [practiceType, setPracticeType] = useState<ConjPracticeType>('choice');
  const [formSelectionMode, setFormSelectionMode] =
    useState<FormSelectionMode>('chapter');
  const [targetChapter, setTargetChapter] = useState<number>(() =>
    highestCompletedChapter >= 14 ? highestCompletedChapter : 19,
  );
  const [manualForms, setManualForms] = useState<ConjugationForm[]>([
    'te',
    'nai',
    'jisho',
    'ta',
  ]);
  const [groupFilter, setGroupFilter] = useState<'ALL' | VerbGroup>('ALL');
  const [minnaScope, setMinnaScope] = useState<'all' | 'minna1' | 'minna2'>(
    'all',
  );
  const [questionCount, setQuestionCount] = useState<number>(10);

  // Playing state
  const [questions, setQuestions] = useState<ConjugationQuizQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [highestIndex, setHighestIndex] = useState(0);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [typedInput, setTypedInput] = useState('');
  const [kanaTarget, setKanaTarget] = useState<KanaTarget>('hiragana');
  const [showHint, setShowHint] = useState(false);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [sessionXp, setSessionXp] = useState(0);
  const [recordsByIndex, setRecordsByIndex] = useState<
    Record<number, ConjugationAnswerRecord>
  >({});
  const [statsMap, setStatsMap] = useState<ConjugationStatsMap>(() =>
    loadConjugationStats(),
  );

  const isComposingRef = useRef(false);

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
  const displayedShowHint = isReviewing ? false : showHint;

  const orderedRecords = useMemo(
    () =>
      questions
        .map((_, idx) => recordsByIndex[idx])
        .filter((r): r is ConjugationAnswerRecord => Boolean(r)),
    [questions, recordsByIndex],
  );

  useEffect(() => {
    onPhaseChange(phase);
    if (phase !== 'playing') {
      stopSpeech();
    }
    return () => {
      onPhaseChange('setup');
      stopSpeech();
    };
  }, [onPhaseChange, phase]);

  const activeForms = useMemo<ConjugationForm[]>(() => {
    if (formSelectionMode === 'chapter') {
      const unlocked = getUnlockedConjugationForms(targetChapter);
      return unlocked.length > 0 ? unlocked : ['te'];
    }
    return manualForms;
  }, [formSelectionMode, manualForms, targetChapter]);

  const availablePoolSize = useMemo(() => {
    if (activeForms.length === 0) return 0;
    const verbs = getFilteredVerbs({ groupFilter, minnaScope });
    let count = 0;
    for (const v of verbs) {
      for (const f of activeForms) {
        if (isNaturalConjugationPair(v, f)) count++;
      }
    }
    return count;
  }, [activeForms, groupFilter, minnaScope]);

  const effectiveCount = Math.min(questionCount, availablePoolSize);
  const mostMissedRules = useMemo(
    () => getMostMissedConjugationRules(statsMap, 8),
    [statsMap],
  );

  const toggleManualForm = (form: ConjugationForm) => {
    setManualForms((prev) => {
      if (prev.includes(form)) {
        return prev.length > 1 ? prev.filter((f) => f !== form) : prev;
      }
      return [...prev, form];
    });
  };

  const resetQuestionInputs = () => {
    setSelectedOptionId(null);
    setTypedInput('');
    setShowHint(false);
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
    isComposingRef.current = false;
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

  const startSession = (customQuestions?: ConjugationQuizQuestion[]) => {
    const generated =
      customQuestions ??
      generateConjugationQuestions({
        forms: activeForms,
        groupFilter,
        minnaScope,
        count: effectiveCount,
      });

    if (generated.length === 0) return;

    stopSpeech();
    setQuestions(generated);
    setCurrentIndex(0);
    setHighestIndex(0);
    resetQuestionInputs();
    setCombo(0);
    setBestCombo(0);
    setSessionXp(0);
    setRecordsByIndex({});
    setPhase('playing');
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

  const canCheck =
    practiceType === 'choice'
      ? Boolean(selectedOptionId)
      : typedInput.trim().length > 0;

  const handleCheckOrNext = () => {
    if (!currentQuestion) return;

    if (isReviewing) {
      navigateToQuestion(highestIndex);
      return;
    }

    if (!isChecked) {
      if (recordsByIndex[currentIndex] || !canCheck) return;

      let isCorrect = false;
      let chosenLabel = '';
      let flushedTypedInput = typedInput;

      if (practiceType === 'choice') {
        const chosenOpt = currentQuestion.options.find(
          (o) => o.id === selectedOptionId,
        );
        isCorrect = Boolean(chosenOpt?.isCorrect);
        chosenLabel = chosenOpt
          ? `${chosenOpt.japanese}${chosenOpt.furigana !== chosenOpt.japanese ? ` (${chosenOpt.furigana})` : ''}`
          : '';
      } else {
        const displayAnswer =
          convertRomajiToKana(typedInput, kanaTarget, {
            flushFinalN: true,
          }).trim() || typedInput.trim();
        flushedTypedInput = displayAnswer;
        setTypedInput(displayAnswer);
        const politeVariant = getPoliteConjugationVariant(
          currentQuestion.answer,
        );
        isCorrect = isTypingAnswerCorrect(
          typedInput,
          currentQuestion.answer.japanese,
          currentQuestion.answer.furigana,
          politeVariant
            ? [politeVariant.japanese, politeVariant.furigana]
            : undefined,
        );
        chosenLabel = displayAnswer;
      }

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
          typedInput: flushedTypedInput,
          kanaTarget,
          chosenLabel,
          isCorrect,
          earnedXp,
        },
      }));

      setStatsMap((prev) => {
        const next = recordConjugationStat(
          prev,
          currentQuestion.answer,
          isCorrect,
        );
        saveConjugationStats(next);
        return next;
      });

      onRecordPracticeAnswer('conjugation', isCorrect, earnedXp);
      return;
    }

    stopSpeech();
    if (currentIndex + 1 < questions.length) {
      const nextIndex = currentIndex + 1;
      setCurrentIndex(nextIndex);
      setHighestIndex((prev) => Math.max(prev, nextIndex));
      resetQuestionInputs();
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
        {/* Practice Type: Pilihan Ganda vs Mode Ketik */}
        <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Cara Menjawab Konjugasi
          </h2>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setPracticeType('choice')}
              className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-2 transition-all ${
                practiceType === 'choice'
                  ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] border-transparent text-white shadow-xs'
                  : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <ListChecks className="w-4 h-4 shrink-0" />
              <span>Pilihan Ganda</span>
            </button>
            <button
              type="button"
              onClick={() => setPracticeType('typing')}
              className={`min-h-[48px] px-3 py-2.5 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-2 transition-all ${
                practiceType === 'typing'
                  ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] border-transparent text-white shadow-xs'
                  : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              <Keyboard className="w-4 h-4 shrink-0" />
              <span>Mode Ketik</span>
            </button>
          </div>
        </section>

        {/* Form Selection: Sesuai Bab vs Pilih Manual */}
        <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Bentuk Konjugasi
            </h2>
            <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-[#E2E8F0] dark:border-slate-700 gap-1">
              <button
                type="button"
                onClick={() => setFormSelectionMode('chapter')}
                className={`min-h-[44px] px-3 rounded-lg text-xs font-bold transition-all ${
                  formSelectionMode === 'chapter'
                    ? 'bg-white dark:bg-slate-800 text-[#00897B] dark:text-[#00BFA6] shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                Sesuai Bab
              </button>
              <button
                type="button"
                onClick={() => setFormSelectionMode('manual')}
                className={`min-h-[44px] px-3 rounded-lg text-xs font-bold transition-all ${
                  formSelectionMode === 'manual'
                    ? 'bg-white dark:bg-slate-800 text-[#00897B] dark:text-[#00BFA6] shadow-2xs'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                Pilih Manual
              </button>
            </div>
          </div>

          {formSelectionMode === 'chapter' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Buka bentuk otomatis hingga{' '}
                  <span className="font-extrabold text-[#00897B] dark:text-[#00BFA6]">
                    Bab {targetChapter}
                  </span>
                  {highestCompletedChapter >= 14 && (
                    <span className="text-slate-400 dark:text-slate-500">
                      {' '}
                      (Bab selesai: {highestCompletedChapter})
                    </span>
                  )}
                </p>
                {highestCompletedChapter >= 14 && (
                  <button
                    type="button"
                    onClick={() => setTargetChapter(highestCompletedChapter)}
                    className="min-h-[44px] px-2.5 text-xs font-bold text-[#00897B] dark:text-[#00BFA6]"
                  >
                    Pakai Bab Selesai ({highestCompletedChapter})
                  </button>
                )}
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                {CHAPTER_PRESETS.map((ch) => {
                  const active = targetChapter === ch;
                  return (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => setTargetChapter(ch)}
                      className={`min-h-[44px] py-2 px-2 rounded-xl text-xs font-bold border transition-all ${
                        active
                          ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                          : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      Bab {ch}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap gap-1.5 pt-1">
                {activeForms.map((fId) => {
                  const meta = CONJUGATION_FORMS.find((c) => c.id === fId);
                  if (!meta) return null;
                  return (
                    <span
                      key={fId}
                      className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-teal-50 dark:bg-teal-950/60 text-[#00897B] dark:text-[#00BFA6]"
                    >
                      {meta.label} (Bab {meta.unlockChapter}+)
                    </span>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setManualForms(
                      manualForms.length === CONJUGATION_FORMS.length
                        ? ['te', 'nai', 'jisho', 'ta']
                        : CONJUGATION_FORMS.map((f) => f.id),
                    )
                  }
                  className="min-h-[44px] px-2 text-xs font-bold text-[#00897B] dark:text-[#00BFA6]"
                >
                  {manualForms.length === CONJUGATION_FORMS.length
                    ? 'Hanya Dasar (Bab 14–19)'
                    : 'Pilih Semua (10 Bentuk)'}
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {CONJUGATION_FORMS.map((meta) => {
                  const active = manualForms.includes(meta.id);
                  return (
                    <button
                      key={meta.id}
                      type="button"
                      onClick={() => toggleManualForm(meta.id)}
                      aria-pressed={active}
                      className={`min-h-[48px] px-3 py-2 rounded-xl border text-left transition-all ${
                        active
                          ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                          : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <p className="text-xs font-extrabold leading-tight">
                        {meta.label}
                      </p>
                      <p className="text-[10px] opacity-80 mt-0.5 font-jp">
                        {meta.jpLabel} • Bab {meta.unlockChapter}+
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Verb Group & Minna Scope Filter */}
        <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
          <div className="space-y-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Golongan &amp; Cakupan Bab
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(
                [
                  { id: 'ALL', label: 'Semua Gol.' },
                  { id: 1, label: 'Golongan I' },
                  { id: 2, label: 'Golongan II' },
                  { id: 3, label: 'Golongan III' },
                ] as const
              ).map((g) => (
                <button
                  key={String(g.id)}
                  type="button"
                  onClick={() => setGroupFilter(g.id)}
                  className={`min-h-[44px] py-2 px-2 rounded-xl text-xs font-bold border transition-all ${
                    groupFilter === g.id
                      ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] border-transparent text-white shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {g.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-1">
            {(
              [
                { id: 'all', label: 'Semua Bab' },
                { id: 'minna1', label: 'Minna 1 (1–25)' },
                { id: 'minna2', label: 'Minna 2 (26–50)' },
              ] as const
            ).map((sc) => (
              <button
                key={sc.id}
                type="button"
                onClick={() => setMinnaScope(sc.id)}
                className={`min-h-[44px] py-2 px-2 rounded-xl text-xs font-bold border transition-all ${
                  minnaScope === sc.id
                    ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                    : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {sc.label}
              </button>
            ))}
          </div>
        </section>

        {/* Question Count */}
        <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Jumlah Soal
            </h2>
            <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              {availablePoolSize} kombinasi tersedia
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

        {/* Frequently Missed Rules Summary */}
        {mostMissedRules.length > 0 && (
          <section className="bg-white dark:bg-slate-800/90 border border-rose-200/80 dark:border-rose-800/60 rounded-2xl p-4 space-y-2.5 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-extrabold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                Aturan yang Sering Salah
              </h2>
              <button
                type="button"
                onClick={() => {
                  clearConjugationStats();
                  setStatsMap({});
                }}
                className="min-h-[44px] px-2 text-[11px] font-bold text-slate-400 hover:text-rose-600 inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            </div>
            <div className="space-y-1.5">
              {mostMissedRules.slice(0, 5).map((stat) => {
                const total = stat.correct + stat.wrong;
                const acc =
                  total > 0 ? Math.round((stat.correct / total) * 100) : 0;
                return (
                  <div
                    key={stat.ruleKey}
                    className="rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/70 dark:border-rose-800/50 px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                      {stat.ruleLabel}
                    </p>
                    <span className="text-[11px] font-extrabold text-rose-600 dark:text-rose-300 shrink-0">
                      Salah {stat.wrong}x ({acc}%)
                    </span>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        <button
          type="button"
          disabled={effectiveCount <= 0}
          onClick={() => startSession()}
          className="min-h-[48px] w-full py-3.5 px-5 rounded-2xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white font-extrabold text-sm shadow-sm hover:brightness-105 active:scale-[0.98] disabled:opacity-45 transition-all"
        >
          Mulai Latihan Konjugasi ({effectiveCount} Soal)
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
            aria-label="Tutup latihan konjugasi"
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
              Bab {currentQuestion.verb.chapter} • Ubah ke{' '}
              {currentQuestion.formMeta.label} ({currentQuestion.formMeta.jpLabel})
            </span>
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300">
              Golongan {currentQuestion.verb.group === 1 ? 'I' : currentQuestion.verb.group === 2 ? 'II' : 'III'}
            </span>
          </div>

          <div className="text-center py-2 space-y-1">
            <p className="font-jp text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-slate-100">
              {currentQuestion.verb.japanese}
            </p>
            {currentQuestion.verb.furigana !== currentQuestion.verb.japanese && (
              <p className="font-jp text-sm font-semibold text-[#00897B] dark:text-[#00BFA6]">
                {currentQuestion.verb.furigana}
              </p>
            )}
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 pt-1">
              {currentQuestion.verb.meaning}
            </p>
          </div>

          {displayedShowHint && (
            <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 px-3 py-2 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
              <Lightbulb className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <span className="font-jp leading-relaxed">
                {currentQuestion.hint}
              </span>
            </div>
          )}
        </section>

        {/* Choice vs Typing */}
        {practiceType === 'choice' ? (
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
                  className={`min-h-[92px] md:min-h-[108px] rounded-2xl p-3 flex flex-col items-center justify-center text-center gap-1 transition-all active:scale-[0.98] disabled:active:scale-100 ${cardClass}`}
                >
                  <span
                    className={`font-jp font-extrabold leading-snug break-words ${
                      opt.japanese.length > 7 ? 'text-lg' : 'text-xl sm:text-2xl'
                    }`}
                  >
                    {opt.japanese}
                  </span>
                  {opt.furigana !== opt.japanese && (
                    <span className="font-jp text-[11px] font-medium opacity-80 leading-tight">
                      {opt.furigana}
                    </span>
                  )}
                </button>
              );
            })}
          </section>
        ) : (
          <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <label
                htmlFor="conjugation-typing-input"
                className="text-xs font-bold text-slate-600 dark:text-slate-300"
              >
                Ketik{' '}
                {currentQuestion.formMeta.label.startsWith('Bentuk')
                  ? currentQuestion.formMeta.label
                  : `Bentuk ${currentQuestion.formMeta.label}`}
                {(currentQuestion.answer.form === 'potential' ||
                  currentQuestion.answer.form === 'passive' ||
                  currentQuestion.answer.form === 'causative') && (
                  <span className="font-normal text-slate-400 dark:text-slate-400">
                    {' '}
                    (biasa / -ます)
                  </span>
                )}
              </label>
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
                id="conjugation-typing-input"
                type="text"
                value={displayedTypedInput}
                disabled={isChecked}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="Ketik Romaji atau Kana/Kanji..."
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
          </section>
        )}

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
                  : `Kurang tepat! Jawaban benar: ${currentQuestion.answer.japanese}${
                      currentQuestion.answer.furigana !==
                      currentQuestion.answer.japanese
                        ? ` (${currentQuestion.answer.furigana})`
                        : ''
                    }`}
              </p>
              <p className="leading-relaxed opacity-90 font-jp">
                {currentQuestion.answer.explanation}
              </p>
            </div>

            <SpeakButton
              text={currentQuestion.answer.japanese}
              furigana={currentQuestion.answer.furigana}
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
          canCheck={canCheck}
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
      buildConjugationQuestion(rec.question.verb, rec.question.form),
    );
    startSession(rebuilt);
  };

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <section className="rounded-[22px] bg-linear-to-br from-[#00BFA6] to-[#00897B] p-5 text-white text-center space-y-3 shadow-md">
        <SenaMascot pose={scoreMascot.pose} size="lg" className="mx-auto" />
        <div>
          <p className="text-xs font-semibold text-teal-50 uppercase tracking-wider">
            Ringkasan Latihan Konjugasi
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
            Konjugasi yang Perlu Diulang ({wrongRecords.length})
          </h2>
          <div className="space-y-2.5">
            {wrongRecords.map((rec, idx) => (
              <div
                key={`${rec.question.id}-${idx}`}
                className="bg-white dark:bg-slate-800/90 border border-rose-200/80 dark:border-rose-800/60 rounded-2xl p-3.5 flex items-start justify-between gap-2"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-bold text-slate-500 dark:text-slate-400">
                    {rec.question.verb.japanese} → {rec.question.formMeta.label}
                  </p>
                  <p className="font-jp text-base font-extrabold text-emerald-700 dark:text-emerald-300">
                    Benar: {rec.question.answer.japanese}
                    {rec.question.answer.furigana !==
                    rec.question.answer.japanese
                      ? ` (${rec.question.answer.furigana})`
                      : ''}
                  </p>
                  <p className="font-jp text-[11px] text-rose-600 dark:text-rose-400">
                    Jawabanmu: {rec.chosenLabel}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {rec.question.answer.explanation}
                  </p>
                </div>
                <SpeakButton
                  text={rec.question.answer.japanese}
                  furigana={rec.question.answer.furigana}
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
            Sempurna! Semua konjugasi pada sesi ini terjawab dengan tepat.
          </p>
        </div>
      )}

      {/* Persistent Missed Rules Summary */}
      {mostMissedRules.length > 0 && (
        <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-2.5 shadow-2xs">
          <div className="flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#00897B] dark:text-[#00BFA6]" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Aturan yang Sering Salah
            </h2>
          </div>
          <div className="space-y-1.5">
            {mostMissedRules.slice(0, 6).map((stat) => {
              const total = stat.correct + stat.wrong;
              const acc =
                total > 0 ? Math.round((stat.correct / total) * 100) : 0;
              return (
                <div
                  key={stat.ruleKey}
                  className="rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-[#E2E8F0] dark:border-slate-700 px-3 py-2 flex items-center justify-between gap-2"
                >
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-200 truncate">
                    {stat.ruleLabel}
                  </p>
                  <span className="text-[11px] font-extrabold text-rose-600 dark:text-rose-300 shrink-0">
                    Salah {stat.wrong}x ({acc}%)
                  </span>
                </div>
              );
            })}
          </div>
        </section>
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
          Pengaturan Latihan Konjugasi
        </button>
      </div>
    </div>
  );
}
