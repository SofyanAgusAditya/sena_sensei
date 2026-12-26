import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flame,
  Lightbulb,
  PenTool,
  RotateCcw,
  Sparkles,
  X,
  XCircle,
  Zap,
} from 'lucide-react';
import { CHAPTERS, chapterHasData } from '../data/chapters';
import { useQuizArrowNavigation } from '../hooks/useQuizArrowNavigation';
import { makeSrsKey } from '../services/srsService';
import type {
  KanjiItem,
  KanjiLevel,
  LearningDataPool,
  SrsItemType,
  SrsStoreMap,
  UserProgress,
} from '../types/learning';
import { triggerHaptic } from '../utils/haptic';
import {
  getCachedKanjiStrokes,
  loadKanjiStrokes,
  type KanjiStrokeMap,
} from '../utils/kanjiStrokesLoader';
import { stopSpeech } from '../utils/speech';
import {
  getSvgPathGuideGeometry,
  matchKanjiStroke,
  normalizeCanvasPointsToKanjiVG,
  type Point2D,
  type StrokeMatchReason,
  type StrokeStrictness,
} from '../utils/strokeMatcher';
import { QuizFooter, QuizReviewBadge } from './QuizNavControls';
import { SenaMascot, getQuizScoreMascot } from './SenaMascot';
import { SpeakButton } from './SpeakButton';

interface KanjiWritingQuizViewProps {
  progress: UserProgress;
  srsMap: SrsStoreMap;
  dataPool: LearningDataPool;
  initialWrongOnly?: boolean;
  onRecordQuizOutcome: (
    itemId: string,
    itemType: SrsItemType,
    isCorrect: boolean,
    xpEarned: number,
  ) => void;
  onPhaseChange: (phase: 'setup' | 'playing' | 'summary') => void;
}

type SourceScope = 'jlpt' | 'chapters';
type AssistMode = 'ringotan' | 'practice';

interface KanjiWritingQuestion {
  kanji: KanjiItem;
  strokePaths: string[];
}

interface KanjiWritingRecord {
  question: KanjiWritingQuestion;
  totalMistakes: number;
  isCorrect: boolean;
  earnedXp: number;
}

interface ErrorFlashState {
  id: number;
  pointsAttr: string;
}

const QUESTION_COUNTS = [5, 10, 15, 20, 30] as const;

function getCanvasInkColor(): string {
  if (
    typeof document !== 'undefined' &&
    document.documentElement.classList.contains('dark')
  ) {
    return '#F8FAFC';
  }
  return '#0F172A';
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function getMismatchMessage(reason: StrokeMatchReason): string {
  switch (reason) {
    case 'too_short':
      return 'Goresan terlalu pendek. Tarik lebih jelas mengikuti bentuk goresan.';
    case 'wrong_direction':
      return 'Arah goresan terbalik atau melenceng. Perhatikan arah tulisannya.';
    case 'wrong_start':
      return 'Titik awal kurang tepat. Mulai dari posisi awal goresan.';
    case 'wrong_end':
      return 'Titik akhir goresan kurang tepat.';
    case 'off_path':
      return 'Jalur goresan masih kurang sesuai. Coba ikuti garis dengan lebih pas.';
    default:
      return 'Belum pas, coba lagi!';
  }
}

export function KanjiWritingQuizView({
  progress,
  srsMap,
  dataPool,
  initialWrongOnly = false,
  onRecordQuizOutcome,
  onPhaseChange,
}: KanjiWritingQuizViewProps) {
  const readyKanjiChapters = useMemo(() => {
    const chapterSet = new Set<number>();
    for (const k of dataPool.kanji) {
      if (typeof k.chapter === 'number') {
        chapterSet.add(k.chapter);
      }
    }
    return CHAPTERS.filter(
      (c) => chapterHasData(c.chapter, dataPool) && chapterSet.has(c.chapter),
    );
  }, [dataPool]);

  // Stroke data state (loaded on-demand)
  const [strokeMap, setStrokeMap] = useState<KanjiStrokeMap | null>(
    () => getCachedKanjiStrokes(),
  );
  const [strokeDataError, setStrokeDataError] = useState(false);

  // Setup state
  const [phase, setPhase] = useState<'setup' | 'playing' | 'summary'>('setup');
  const [sourceScope, setSourceScope] = useState<SourceScope>('jlpt');
  const [jlptLevel, setJlptLevel] = useState<'ALL' | KanjiLevel>('ALL');
  const [selectedChapters, setSelectedChapters] = useState<number[]>(() =>
    readyKanjiChapters.map((c) => c.chapter),
  );
  const [showChapterPicker, setShowChapterPicker] = useState(false);
  const [onlyWrong, setOnlyWrong] = useState<boolean>(initialWrongOnly);
  const [questionCount, setQuestionCount] = useState<number>(10);
  const [assistMode, setAssistMode] = useState<AssistMode>('ringotan');
  const [strictness, setStrictness] = useState<StrokeStrictness>('normal');

  // Playing state
  const [questions, setQuestions] = useState<KanjiWritingQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [highestIndex, setHighestIndex] = useState(0);
  const [activeStrokeIndex, setActiveStrokeIndex] = useState(0);
  const [currentStrokeMistakes, setCurrentStrokeMistakes] = useState(0);
  const [kanjiMistakes, setKanjiMistakes] = useState(0);
  const [manualHintLevel, setManualHintLevel] = useState(0);
  const [mistakeBanner, setMistakeBanner] = useState<string | null>(null);
  const [errorFlash, setErrorFlash] = useState<ErrorFlashState | null>(null);
  const [combo, setCombo] = useState(0);
  const [bestCombo, setBestCombo] = useState(0);
  const [sessionXp, setSessionXp] = useState(0);
  const [recordsByIndex, setRecordsByIndex] = useState<
    Record<number, KanjiWritingRecord>
  >({});

  // Canvas & animation refs
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeStrokePxRef = useRef<Point2D[]>([]);
  const isDrawingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const hasPointerCaptureRef = useRef(false);
  const flashTimerRef = useRef<number | null>(null);
  const animPathRef = useRef<SVGPathElement | null>(null);
  const animTipRef = useRef<SVGCircleElement | null>(null);

  useEffect(() => {
    const cached = getCachedKanjiStrokes();
    if (cached) {
      setStrokeMap(cached);
      return;
    }
    let cancelled = false;
    loadKanjiStrokes()
      .then((map) => {
        if (!cancelled) {
          setStrokeMap(map);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStrokeDataError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (initialWrongOnly) {
      setOnlyWrong(true);
    }
  }, [initialWrongOnly]);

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

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
    };
  }, []);

  const currentQuestion = questions[currentIndex];
  const currentRecord = recordsByIndex[currentIndex];
  const isCurrentDone = Boolean(currentRecord);
  const isReviewing = currentIndex < highestIndex && isCurrentDone;

  const orderedRecords = useMemo(
    () =>
      questions
        .map((_, idx) => recordsByIndex[idx])
        .filter((r): r is KanjiWritingRecord => Boolean(r)),
    [questions, recordsByIndex],
  );

  // Candidate filtering for setup
  const scopedKanjiList = useMemo(() => {
    const base = dataPool.kanji.filter((k) => {
      if (strokeMap && !(strokeMap[k.character]?.length > 0)) {
        return false;
      }
      if (sourceScope === 'jlpt') {
        return jlptLevel === 'ALL' || k.level === jlptLevel;
      }
      return (
        typeof k.chapter === 'number' && selectedChapters.includes(k.chapter)
      );
    });
    return base;
  }, [dataPool.kanji, jlptLevel, selectedChapters, sourceScope, strokeMap]);

  const wrongKanjiInScope = useMemo(() => {
    return scopedKanjiList
      .map((k) => {
        const srs = srsMap[makeSrsKey('kanji', k.id)];
        const wrongCount =
          srs && !srs.suspended && srs.wrongCount > 0 ? srs.wrongCount : 0;
        return { kanji: k, wrongCount };
      })
      .filter((entry) => entry.wrongCount > 0)
      .sort((a, b) => b.wrongCount - a.wrongCount);
  }, [scopedKanjiList, srsMap]);

  const availablePool = useMemo(() => {
    if (onlyWrong) {
      return wrongKanjiInScope.map((entry) => entry.kanji);
    }
    return scopedKanjiList;
  }, [onlyWrong, scopedKanjiList, wrongKanjiInScope]);

  const effectiveCount = Math.min(questionCount, availablePool.length);

  const toggleChapter = (chapter: number) => {
    setSelectedChapters((prev) =>
      prev.includes(chapter)
        ? prev.filter((c) => c !== chapter)
        : [...prev, chapter],
    );
  };

  // Clear and redraw active user stroke (only used during drawing/resize/theme change)
  const redrawActiveCanvasStroke = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);

    const pts = activeStrokePxRef.current;
    if (pts.length === 0) return;

    const inkColor = getCanvasInkColor();
    const brushWidth = Math.max(7, Math.round((rect.width / 300) * 9));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brushWidth;
    ctx.strokeStyle = inkColor;
    ctx.fillStyle = inkColor;

    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, brushWidth / 2, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.stroke();
  }, []);

  const clearCanvas = useCallback(() => {
    activeStrokePxRef.current = [];
    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    hasPointerCaptureRef.current = false;
    redrawActiveCanvasStroke();
  }, [redrawActiveCanvasStroke]);

  useEffect(() => {
    if (phase !== 'playing') return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        redrawActiveCanvasStroke();
      });
      resizeObserver.observe(canvas);
    }

    let themeObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      themeObserver = new MutationObserver(() => {
        redrawActiveCanvasStroke();
      });
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class'],
      });
    }

    const handleResize = () => redrawActiveCanvasStroke();
    window.addEventListener('resize', handleResize);

    return () => {
      resizeObserver?.disconnect();
      themeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
    };
  }, [phase, currentIndex, redrawActiveCanvasStroke]);

  // Precompute active stroke geometry for progressive hints & animation
  const currentStrokeD =
    currentQuestion &&
    !isCurrentDone &&
    activeStrokeIndex < currentQuestion.strokePaths.length
      ? currentQuestion.strokePaths[activeStrokeIndex]
      : null;

  const activeStrokeGuide = useMemo(() => {
    if (!currentStrokeD) return null;
    return getSvgPathGuideGeometry(currentStrokeD, 24);
  }, [currentStrokeD]);

  const effectiveHintLevel = isCurrentDone
    ? 0
    : Math.max(currentStrokeMistakes, manualHintLevel);

  // Level 3+ looping animation for the current active stroke only
  useEffect(() => {
    if (
      phase !== 'playing' ||
      isReviewing ||
      isCurrentDone ||
      effectiveHintLevel < 3 ||
      !activeStrokeGuide ||
      activeStrokeGuide.length <= 0
    ) {
      return;
    }

    const totalLen = Math.max(1, activeStrokeGuide.length);
    const drawMs = Math.max(420, Math.min(950, totalLen * 9));
    const pauseMs = 360;
    const cycleMs = drawMs + pauseMs;
    let startTime: number | null = null;
    let rafId: number | null = null;
    let cancelled = false;

    const getSampleAt = (dist: number): Point2D => {
      const pts = activeStrokeGuide.samples;
      if (pts.length === 0) return activeStrokeGuide.start;
      const ratio = Math.max(0, Math.min(1, dist / totalLen));
      const exactIdx = ratio * (pts.length - 1);
      const lo = Math.floor(exactIdx);
      const hi = Math.min(pts.length - 1, lo + 1);
      const frac = exactIdx - lo;
      return {
        x: pts[lo].x + (pts[hi].x - pts[lo].x) * frac,
        y: pts[lo].y + (pts[hi].y - pts[lo].y) * frac,
      };
    };

    const tick = (now: number) => {
      if (cancelled) return;
      if (startTime === null) startTime = now;
      const elapsed = (now - startTime) % cycleMs;
      const rawProgress = Math.min(1, elapsed / drawMs);
      const eased = 1 - Math.pow(1 - rawProgress, 2.1);

      if (animPathRef.current) {
        const pathLen = animPathRef.current.getTotalLength() || totalLen;
        animPathRef.current.style.strokeDasharray = String(pathLen);
        animPathRef.current.style.strokeDashoffset = String(
          pathLen * (1 - eased),
        );
      }

      if (animTipRef.current) {
        const pt = getSampleAt(totalLen * eased);
        animTipRef.current.setAttribute('cx', String(pt.x));
        animTipRef.current.setAttribute('cy', String(pt.y));
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      cancelled = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, [
    phase,
    isReviewing,
    isCurrentDone,
    effectiveHintLevel,
    activeStrokeGuide,
    currentIndex,
    activeStrokeIndex,
  ]);

  const navigateToQuestion = (targetIndex: number) => {
    if (
      targetIndex < 0 ||
      targetIndex > highestIndex ||
      targetIndex === currentIndex
    ) {
      return;
    }
    stopSpeech();
    clearCanvas();
    setErrorFlash(null);
    setMistakeBanner(null);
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

  const startSession = (customQuestions?: KanjiWritingQuestion[]) => {
    if (!strokeMap && !customQuestions) return;

    let selected: KanjiWritingQuestion[];
    if (customQuestions) {
      selected = customQuestions;
    } else {
      const ordered = onlyWrong ? availablePool : shuffleArray(availablePool);
      selected = ordered
        .slice(0, effectiveCount)
        .map((kanji) => ({
          kanji,
          strokePaths: strokeMap?.[kanji.character] ?? [],
        }))
        .filter((q) => q.strokePaths.length > 0);
    }

    if (selected.length === 0) return;

    stopSpeech();
    setQuestions(selected);
    setCurrentIndex(0);
    setHighestIndex(0);
    setActiveStrokeIndex(0);
    setCurrentStrokeMistakes(0);
    setKanjiMistakes(0);
    setManualHintLevel(0);
    setMistakeBanner(null);
    setErrorFlash(null);
    setCombo(0);
    setBestCombo(0);
    setSessionXp(0);
    setRecordsByIndex({});
    clearCanvas();
    setPhase('playing');
  };

  const resetActiveKanjiInputs = () => {
    setActiveStrokeIndex(0);
    setCurrentStrokeMistakes(0);
    setKanjiMistakes(0);
    setManualHintLevel(0);
    setMistakeBanner(null);
    setErrorFlash(null);
    clearCanvas();
  };

  const handleNextOrFinish = () => {
    if (!currentQuestion) return;
    if (isReviewing) {
      navigateToQuestion(highestIndex);
      return;
    }
    if (!isCurrentDone) return;

    stopSpeech();
    if (currentIndex + 1 < questions.length) {
      const nextIndex = currentIndex + 1;
      setCurrentIndex(nextIndex);
      setHighestIndex((prev) => Math.max(prev, nextIndex));
      resetActiveKanjiInputs();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      setPhase('summary');
    }
  };

  const getLocalPxPoint = (
    e: React.PointerEvent<HTMLCanvasElement>,
    rect: DOMRect,
  ): Point2D => ({
    x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
    y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
  });

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (isReviewing || isCurrentDone || !currentStrokeD) return;
    e.preventDefault();
    if (isDrawingRef.current) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    let captured = false;
    try {
      canvas.setPointerCapture(e.pointerId);
      captured = true;
    } catch {
      captured = false;
    }

    const pt = getLocalPxPoint(e, rect);
    isDrawingRef.current = true;
    activePointerIdRef.current = e.pointerId;
    hasPointerCaptureRef.current = captured;
    activeStrokePxRef.current = [pt];
    setMistakeBanner(null);
    redrawActiveCanvasStroke();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) {
      return;
    }
    e.preventDefault();
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const pt = getLocalPxPoint(e, rect);
    const pts = activeStrokePxRef.current;
    const prev = pts[pts.length - 1];
    if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 1.5) {
      return;
    }

    pts.push(pt);

    const ctx = canvas.getContext('2d');
    if (!ctx || !prev) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const brushWidth = Math.max(7, Math.round((rect.width / 300) * 9));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brushWidth;
    ctx.strokeStyle = getCanvasInkColor();
    ctx.beginPath();
    ctx.moveTo(prev.x, prev.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const finalizeStroke = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) {
      return;
    }

    const canvas = canvasRef.current;
    const rect = canvas?.getBoundingClientRect();
    const drawnPx = [...activeStrokePxRef.current];

    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    if (hasPointerCaptureRef.current) {
      try {
        canvas?.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if already released
      }
    }
    hasPointerCaptureRef.current = false;

    clearCanvas();

    if (
      !rect ||
      rect.width <= 0 ||
      rect.height <= 0 ||
      !currentQuestion ||
      !currentStrokeD ||
      isCurrentDone ||
      isReviewing
    ) {
      return;
    }

    const vgPoints = normalizeCanvasPointsToKanjiVG(
      drawnPx,
      rect.width,
      rect.height,
    );
    const result = matchKanjiStroke(vgPoints, currentStrokeD, strictness);

    if (result.matched) {
      triggerHaptic('success', progress.hapticEnabled);
      setMistakeBanner(null);
      setErrorFlash(null);
      setCurrentStrokeMistakes(0);
      setManualHintLevel(0);

      const nextStrokeIdx = activeStrokeIndex + 1;
      setActiveStrokeIndex(nextStrokeIdx);

      if (nextStrokeIdx >= currentQuestion.strokePaths.length) {
        const isCorrect = kanjiMistakes <= 2;
        const nextCombo = isCorrect ? combo + 1 : 0;
        const earnedXp = isCorrect ? 15 + (nextCombo >= 3 ? 5 : 0) : 0;

        setCombo(nextCombo);
        setBestCombo((prev) => Math.max(prev, nextCombo));
        setSessionXp((prev) => prev + earnedXp);
        setRecordsByIndex((prev) => ({
          ...prev,
          [currentIndex]: {
            question: currentQuestion,
            totalMistakes: kanjiMistakes,
            isCorrect,
            earnedXp,
          },
        }));

        onRecordQuizOutcome(
          currentQuestion.kanji.id,
          'kanji',
          isCorrect,
          earnedXp,
        );
      }
      return;
    }

    // Mismatch: 2x short vibration + red flash polyline + progressive hint escalation
    triggerHaptic('error', progress.hapticEnabled);
    setCurrentStrokeMistakes((m) => m + 1);
    setKanjiMistakes((m) => m + 1);
    setMistakeBanner(getMismatchMessage(result.reason));

    if (vgPoints.length >= 2) {
      const flashId = Date.now();
      const pointsAttr = vgPoints
        .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
        .join(' ');
      setErrorFlash({ id: flashId, pointsAttr });
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
      flashTimerRef.current = window.setTimeout(() => {
        flashTimerRef.current = null;
        setErrorFlash((prev) => (prev?.id === flashId ? null : prev));
      }, 420);
    }
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) {
      return;
    }
    if (!hasPointerCaptureRef.current) {
      finalizeStroke(e);
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) {
      return;
    }
    clearCanvas();
  };

  // =========================================================================
  // PHASE 1: SETUP TULIS KANJI
  // =========================================================================
  if (phase === 'setup') {
    const canStart =
      Boolean(strokeMap) && !strokeDataError && effectiveCount > 0;

    return (
      <div className="space-y-4">
        {/* Source Scope: JLPT Level or Bab Minna */}
        <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Sumber Kanji
            </h2>
            <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950/60 text-[#00897B] dark:text-[#00BFA6]">
              {scopedKanjiList.length} Kanji tersedia
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 dark:bg-slate-900/70 rounded-2xl">
            <button
              type="button"
              onClick={() => setSourceScope('jlpt')}
              className={`min-h-[44px] py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                sourceScope === 'jlpt'
                  ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Level JLPT
            </button>
            <button
              type="button"
              onClick={() => setSourceScope('chapters')}
              className={`min-h-[44px] py-2 px-3 rounded-xl text-xs font-bold transition-all ${
                sourceScope === 'chapters'
                  ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              Bab Minna (1–50)
            </button>
          </div>

          {sourceScope === 'jlpt' ? (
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
                  onClick={() => setJlptLevel(lvl.id)}
                  className={`min-h-[44px] py-2 rounded-xl text-xs font-bold border transition-all ${
                    jlptLevel === lvl.id
                      ? 'bg-[#FCE7F3] dark:bg-rose-950/60 border-rose-400 text-[#E11D48] dark:text-rose-300'
                      : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {lvl.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                  {selectedChapters.length}/{readyKanjiChapters.length} Bab
                  berkanji dipilih
                </span>
                <button
                  type="button"
                  onClick={() => setShowChapterPicker((v) => !v)}
                  className="min-h-[44px] px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-[#E2E8F0] dark:border-slate-700 text-xs font-bold text-[#00897B] dark:text-[#00BFA6] inline-flex items-center gap-1"
                >
                  <span>{showChapterPicker ? 'Tutup' : 'Pilih Manual'}</span>
                  {showChapterPicker ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {(() => {
                  const allIds = readyKanjiChapters.map((c) => c.chapter);
                  const minna1Ids = readyKanjiChapters
                    .filter((c) => c.minnaLevel === 1)
                    .map((c) => c.chapter);
                  const minna2Ids = readyKanjiChapters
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
                  {readyKanjiChapters.map((ch) => {
                    const active = selectedChapters.includes(ch.chapter);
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
                        Bab {ch.chapter}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Filter Kanji Sering Salah */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-700/80">
            <button
              type="button"
              onClick={() => setOnlyWrong((v) => !v)}
              aria-pressed={onlyWrong}
              className={`min-h-[44px] w-full px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-2 transition-all ${
                onlyWrong
                  ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-200'
                  : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-700 dark:text-slate-200'
              }`}
            >
              <span className="inline-flex items-center gap-2 text-xs font-bold">
                <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                <span>Kanji Sering Salah</span>
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-extrabold ${
                  onlyWrong
                    ? 'bg-rose-600 text-white'
                    : 'bg-rose-100 dark:bg-rose-950/70 text-rose-600 dark:text-rose-300'
                }`}
              >
                {wrongKanjiInScope.length}
              </span>
            </button>
          </div>
        </section>

        {onlyWrong && wrongKanjiInScope.length === 0 && (
          <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-5 text-center space-y-2.5 shadow-2xs">
            <SenaMascot pose="tersipu" size="md" className="mx-auto" />
            <p className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
              Belum ada kanji yang sering salah di cakupan ini!
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Matikan filter &ldquo;Kanji Sering Salah&rdquo; atau pilih semua level/bab untuk berlatih.
            </p>
          </section>
        )}

        {/* Question Count */}
        <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-2.5 shadow-2xs">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Jumlah Soal
          </h2>
          <div className="grid grid-cols-5 gap-1.5">
            {QUESTION_COUNTS.map((cnt) => {
              const active = questionCount === cnt;
              return (
                <button
                  key={cnt}
                  type="button"
                  onClick={() => setQuestionCount(cnt)}
                  className={`min-h-[44px] py-2 rounded-xl text-xs font-bold border transition-all ${
                    active
                      ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white border-transparent shadow-xs'
                      : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {cnt}
                </button>
              );
            })}
          </div>
        </section>

        {/* Assist Mode & Strictness */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-2.5 shadow-2xs">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Mode Bantuan
            </h2>
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => setAssistMode('ringotan')}
                className={`min-h-[44px] w-full px-3 py-2 rounded-xl text-left text-xs font-bold border transition-all ${
                  assistMode === 'ringotan'
                    ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                    : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                Ringotan (Kosong + Hint Otomatis)
              </button>
              <button
                type="button"
                onClick={() => setAssistMode('practice')}
                className={`min-h-[44px] w-full px-3 py-2 rounded-xl text-left text-xs font-bold border transition-all ${
                  assistMode === 'practice'
                    ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                    : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                Latihan (Tampilkan Bayangan Tipis)
              </button>
            </div>
          </section>

          <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-2.5 shadow-2xs">
            <h2 className="text-sm font-bold text-slate-900 dark:text-slate-100">
              Ketelitian Goresan
            </h2>
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => setStrictness('normal')}
                className={`min-h-[44px] w-full px-3 py-2 rounded-xl text-left text-xs font-bold border transition-all ${
                  strictness === 'normal'
                    ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                    : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                Normal (HP)
              </button>
              <button
                type="button"
                onClick={() => setStrictness('strict')}
                className={`min-h-[44px] w-full px-3 py-2 rounded-xl text-left text-xs font-bold border transition-all ${
                  strictness === 'strict'
                    ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                    : 'bg-slate-50 dark:bg-slate-900/50 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                Ketat
              </button>
            </div>
          </section>
        </div>

        {strokeDataError && (
          <div className="rounded-2xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 px-4 py-3 text-xs font-bold text-rose-700 dark:text-rose-300">
            Gagal memuat data goresan KanjiVG. Muat ulang halaman untuk mencoba lagi.
          </div>
        )}

        <button
          type="button"
          disabled={!canStart}
          onClick={() => startSession()}
          className="min-h-[48px] w-full py-3.5 px-5 rounded-2xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-sm hover:brightness-105 active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed transition-all"
        >
          <PenTool className="w-4 h-4" />
          <span>
            {!strokeMap && !strokeDataError
              ? 'Memuat data goresan...'
              : `Mulai Tulis Kanji (${effectiveCount} Soal)`}
          </span>
        </button>
      </div>
    );
  }

  // =========================================================================
  // PHASE 2: LAYAR PENGERJAAN AKTIF
  // =========================================================================
  if (phase === 'playing' && currentQuestion) {
    const answeredCount = Object.keys(recordsByIndex).length;
    const progressPercent = Math.round(
      (answeredCount / questions.length) * 100,
    );
    const { kanji, strokePaths } = currentQuestion;
    const totalStrokes = strokePaths.length;
    const snappedCount =
      isCurrentDone || isReviewing ? totalStrokes : activeStrokeIndex;
    const displayedStrokeProgress =
      isCurrentDone || isReviewing
        ? totalStrokes
        : Math.min(activeStrokeIndex + 1, totalStrokes);

    const exampleWords = kanji.examples.slice(0, 2);
    const primaryAudioText =
      exampleWords[0]?.word ?? kanji.character;
    const primaryAudioReading = exampleWords[0]?.reading;

    return (
      <div className="max-w-4xl mx-auto pb-[calc(6rem+env(safe-area-inset-bottom))] space-y-4">
        {/* Header */}
        <header className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              stopSpeech();
              setPhase('setup');
            }}
            aria-label="Tutup quiz tulis kanji"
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

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-5 items-start">
          {/* Kartu Soal Ringotan */}
          <div className="lg:col-span-6 space-y-4">
            <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-5 space-y-3.5 shadow-2xs">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#FCE7F3] dark:bg-rose-950/60 text-[#E11D48] dark:text-rose-300">
                    {kanji.level}
                  </span>
                  {kanji.chapter && (
                    <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-teal-50 dark:bg-teal-950/60 text-[#00897B] dark:text-[#00BFA6]">
                      Bab {kanji.chapter}
                    </span>
                  )}
                  <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                    {assistMode === 'ringotan' ? 'Ringotan' : 'Latihan'}
                  </span>
                </div>

                <SpeakButton
                  text={primaryAudioText}
                  furigana={primaryAudioReading}
                  rate={progress.speechRate}
                  voiceURI={progress.preferredVoiceURI}
                  label="Audio"
                />
              </div>

              <div className="space-y-1">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-400">
                  Tulis Kanji untuk Arti:
                </p>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-slate-100 leading-snug">
                  {kanji.meaning}
                </h2>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1 text-xs">
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 px-3 py-2">
                  <span className="block text-[10px] font-bold uppercase text-slate-400">
                    Onyomi
                  </span>
                  <span className="font-jp font-bold text-slate-800 dark:text-slate-100">
                    {kanji.onyomi.length > 0 ? kanji.onyomi.join('・') : '-'}
                  </span>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-900/60 px-3 py-2">
                  <span className="block text-[10px] font-bold uppercase text-slate-400">
                    Kunyomi
                  </span>
                  <span className="font-jp font-bold text-[#00897B] dark:text-[#00BFA6]">
                    {kanji.kunyomi.length > 0 ? kanji.kunyomi.join('・') : '-'}
                  </span>
                </div>
              </div>

              {exampleWords.length > 0 && (
                <div className="space-y-1.5 pt-1 border-t border-slate-100 dark:border-slate-700/80">
                  <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    Contoh Kosakata:
                  </p>
                  <div className="space-y-1.5">
                    {exampleWords.map((ex, i) => {
                      const displayWord =
                        isCurrentDone || isReviewing
                          ? ex.word
                          : ex.word.split(kanji.character).join('□');
                      return (
                        <div
                          key={i}
                          className="rounded-xl bg-slate-50 dark:bg-slate-900/60 px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <p className="font-jp text-sm font-bold text-slate-900 dark:text-slate-100">
                              {displayWord}{' '}
                              <span className="font-medium text-[#00897B] dark:text-[#00BFA6]">
                                ({ex.reading})
                              </span>
                            </p>
                            <p className="text-xs text-slate-600 dark:text-slate-300">
                              {ex.meaning}
                            </p>
                          </div>
                          <SpeakButton
                            text={ex.word}
                            furigana={ex.reading}
                            rate={progress.speechRate}
                            voiceURI={progress.preferredVoiceURI}
                            size="sm"
                          />
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>

            {/* Feedback setelah 1 kanji selesai (atau saat meninjau) */}
            {(isCurrentDone || isReviewing) && currentRecord && (
              <section
                className={`rounded-2xl p-4 border space-y-3 shadow-2xs ${
                  currentRecord.isCorrect
                    ? 'bg-emerald-50 dark:bg-emerald-950/45 border-emerald-300 dark:border-emerald-700 text-emerald-950 dark:text-emerald-100'
                    : 'bg-amber-50 dark:bg-amber-950/45 border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-100'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`font-jp w-16 h-16 rounded-2xl bg-white dark:bg-slate-900 border text-4xl font-bold text-slate-900 dark:text-slate-100 flex items-center justify-center shrink-0 ${
                      currentRecord.isCorrect
                        ? 'border-emerald-200 dark:border-slate-700'
                        : 'border-amber-200 dark:border-amber-700/80'
                    }`}
                  >
                    {kanji.character}
                  </div>
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center gap-1.5">
                      {currentRecord.isCorrect ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                      )}
                      <span className="text-xs font-extrabold">
                        {currentRecord.isCorrect
                          ? `Bagus! +${currentRecord.earnedXp} XP (${currentRecord.totalMistakes} salah)`
                          : `Selesai (${currentRecord.totalMistakes} salah) — masuk latihan ulang & SRS`}
                      </span>
                    </div>
                    <p className="text-xs font-bold">{kanji.meaning}</p>
                    <p className="font-jp text-[11px] opacity-85">
                      On: {kanji.onyomi.join('・') || '-'} | Kun:{' '}
                      {kanji.kunyomi.join('・') || '-'}
                    </p>
                  </div>
                  <SpeakButton
                    text={primaryAudioText}
                    furigana={primaryAudioReading}
                    rate={progress.speechRate}
                    voiceURI={progress.preferredVoiceURI}
                    variant="teal"
                  />
                </div>

                {kanji.mnemonic && (
                  <div className="rounded-xl bg-white/75 dark:bg-slate-900/60 px-3 py-2 flex items-start gap-2 text-xs">
                    <Lightbulb className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <p className="leading-relaxed">
                      <span className="font-bold">Cara Mengingatnya: </span>
                      {kanji.mnemonic}
                    </p>
                  </div>
                )}

                {!isReviewing && (
                  <button
                    type="button"
                    onClick={handleNextOrFinish}
                    className="min-h-[44px] w-full py-2.5 px-4 rounded-xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white text-xs font-extrabold shadow-xs hover:brightness-105 active:scale-[0.98] transition-all"
                  >
                    {currentIndex + 1 < questions.length
                      ? 'Lanjut ke Kanji Berikutnya →'
                      : 'Lihat Hasil Akhir →'}
                  </button>
                )}
              </section>
            )}
          </div>

          {/* Kanvas Menulis Interaktif */}
          <section className="lg:col-span-6 bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <PenTool className="w-4 h-4 text-[#00897B] dark:text-[#00BFA6]" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Kanvas Tulis Kanji
                </h3>
              </div>
              <span
                className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                  isCurrentDone || isReviewing
                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                    : 'bg-teal-50 dark:bg-teal-950/60 text-[#00897B] dark:text-[#00BFA6]'
                }`}
              >
                {isCurrentDone || isReviewing
                  ? `Selesai ${totalStrokes} / ${totalStrokes}`
                  : `Goresan ${displayedStrokeProgress} / ${totalStrokes}`}
              </span>
            </div>

            <div className="relative w-full max-w-[300px] sm:max-w-[320px] aspect-square mx-auto rounded-2xl border-2 border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden shadow-inner">
              {/* Grid bantu */}
              <svg
                aria-hidden="true"
                viewBox="0 0 100 100"
                className="pointer-events-none absolute inset-0 w-full h-full"
              >
                <line
                  x1="50"
                  y1="0"
                  x2="50"
                  y2="100"
                  className="stroke-slate-300 dark:stroke-slate-700"
                  strokeWidth="0.8"
                  strokeDasharray="3 3"
                />
                <line
                  x1="0"
                  y1="50"
                  x2="100"
                  y2="50"
                  className="stroke-slate-300 dark:stroke-slate-700"
                  strokeWidth="0.8"
                  strokeDasharray="3 3"
                />
                <line
                  x1="0"
                  y1="0"
                  x2="100"
                  y2="100"
                  className="stroke-slate-200 dark:stroke-slate-800"
                  strokeWidth="0.5"
                  strokeDasharray="3 3"
                />
                <line
                  x1="100"
                  y1="0"
                  x2="0"
                  y2="100"
                  className="stroke-slate-200 dark:stroke-slate-800"
                  strokeWidth="0.5"
                  strokeDasharray="3 3"
                />
              </svg>

              {/* Corner badge */}
              <span className="pointer-events-none select-none absolute top-2 right-2 z-20 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-slate-100/90 dark:bg-slate-800/90 text-slate-600 dark:text-slate-300 border border-slate-200/80 dark:border-slate-700">
                Goresan {displayedStrokeProgress} / {totalStrokes}
              </span>

              {/* KanjiVG SVG Overlay: bayangan, snap benar, hint bertingkat, error flash */}
              <svg
                aria-hidden="true"
                viewBox="0 0 109 109"
                className="pointer-events-none select-none absolute inset-0 w-full h-full"
              >
                {/* Mode Latihan: bayangan tipis seluruh goresan */}
                {assistMode === 'practice' && !isCurrentDone && !isReviewing && (
                  <g>
                    {strokePaths.map((d, idx) => (
                      <path
                        key={`ghost-${idx}`}
                        d={d}
                        fill="none"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={4.2}
                        className="stroke-slate-300/65 dark:stroke-slate-700/75"
                      />
                    ))}
                  </g>
                )}

                {/* Goresan yang sudah benar & tersnap mulus */}
                <g>
                  {strokePaths.slice(0, snappedCount).map((d, idx) => (
                    <path
                      key={`snapped-${idx}`}
                      d={d}
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={5.2}
                      className={
                        isCurrentDone || isReviewing
                          ? 'stroke-emerald-600 dark:stroke-emerald-400'
                          : 'stroke-[#00897B] dark:stroke-[#2DD4BF]'
                      }
                    />
                  ))}
                </g>

                {/* Hint Level 1+: titik berdenyut di titik awal goresan aktif */}
                {effectiveHintLevel >= 1 &&
                  activeStrokeGuide &&
                  !isCurrentDone &&
                  !isReviewing && (
                    <g
                      transform={`translate(${activeStrokeGuide.start.x}, ${activeStrokeGuide.start.y})`}
                    >
                      <circle
                        r={3.2}
                        className="fill-[#F97316]/35 dark:fill-[#FB923C]/35"
                      >
                        <animate
                          attributeName="r"
                          values="2.8;6.2;2.8"
                          dur="1.15s"
                          repeatCount="indefinite"
                        />
                        <animate
                          attributeName="opacity"
                          values="0.85;0.1;0.85"
                          dur="1.15s"
                          repeatCount="indefinite"
                        />
                      </circle>
                      <circle
                        r={2.4}
                        className="fill-[#F97316] dark:fill-[#FB923C] stroke-white dark:stroke-slate-900"
                        strokeWidth={0.7}
                      />
                    </g>
                  )}

                {/* Hint Level 2+: garis putus-putus + panah arah goresan aktif saja */}
                {effectiveHintLevel >= 2 &&
                  currentStrokeD &&
                  activeStrokeGuide &&
                  !isCurrentDone &&
                  !isReviewing && (
                    <g>
                      <path
                        d={currentStrokeD}
                        fill="none"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={3.6}
                        strokeDasharray="3.5 3.5"
                        className="stroke-[#F97316]/75 dark:stroke-[#FB923C]/80"
                      />
                      <g
                        transform={`translate(${activeStrokeGuide.arrow.x}, ${activeStrokeGuide.arrow.y}) rotate(${activeStrokeGuide.angleDeg})`}
                      >
                        <path
                          d="M -2.3,-1.7 L 2.3,0 L -2.3,1.7 L -1.1,0 Z"
                          className="fill-[#F97316] dark:fill-[#FB923C] stroke-white dark:stroke-slate-900"
                          strokeWidth={0.6}
                          strokeLinejoin="round"
                        />
                      </g>
                    </g>
                  )}

                {/* Hint Level 3+: animasi goresan aktif berulang agar pengguna tinggal meniru */}
                {effectiveHintLevel >= 3 &&
                  currentStrokeD &&
                  activeStrokeGuide &&
                  !isCurrentDone &&
                  !isReviewing && (
                    <g key={`hint-anim-${currentIndex}-${activeStrokeIndex}`}>
                      <path
                        ref={animPathRef}
                        d={currentStrokeD}
                        fill="none"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={5}
                        strokeDasharray={activeStrokeGuide.length}
                        strokeDashoffset={activeStrokeGuide.length}
                        className="stroke-[#F97316] dark:stroke-[#FB923C]"
                      />
                      <circle
                        ref={animTipRef}
                        cx={activeStrokeGuide.start.x}
                        cy={activeStrokeGuide.start.y}
                        r={3.1}
                        className="fill-[#EA580C] dark:fill-[#FDBA74] stroke-white dark:stroke-slate-900"
                        strokeWidth={0.85}
                      />
                    </g>
                  )}

                {/* Flash garis merah saat goresan pengguna salah */}
                {errorFlash && (
                  <polyline
                    key={errorFlash.id}
                    points={errorFlash.pointsAttr}
                    fill="none"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={4.8}
                    className="stroke-rose-500 dark:stroke-rose-400"
                    opacity={0.9}
                  >
                    <animate
                      attributeName="opacity"
                      from="0.95"
                      to="0"
                      dur="0.42s"
                      fill="freeze"
                    />
                  </polyline>
                )}
              </svg>

              {/* Kanvas Interaktif */}
              <canvas
                ref={canvasRef}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={finalizeStroke}
                onPointerLeave={handlePointerLeave}
                onPointerCancel={handlePointerCancel}
                className={`relative z-10 w-full h-full touch-none block ${
                  isCurrentDone || isReviewing
                    ? 'cursor-default'
                    : 'cursor-crosshair'
                }`}
              />
            </div>

            {mistakeBanner && !isCurrentDone && !isReviewing ? (
              <p className="text-xs font-bold text-center text-rose-600 dark:text-rose-400">
                {mistakeBanner}
              </p>
            ) : (
              <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
                {isCurrentDone || isReviewing
                  ? 'Semua goresan selesai ditulis.'
                  : effectiveHintLevel >= 3
                    ? 'Ikuti animasi goresan berwarna oranye di atas.'
                    : effectiveHintLevel === 2
                      ? 'Ikuti garis putus-putus dan panah arah untuk goresan ini.'
                      : effectiveHintLevel === 1
                        ? 'Mulai tarik goresan dari titik oranye yang berdenyut.'
                        : 'Tulis kanji sesuai urutan goresan. Gunakan tombol Petunjuk jika ragu.'}
              </p>
            )}
          </section>
        </div>

        <QuizFooter
          currentIndex={currentIndex}
          highestIndex={highestIndex}
          totalQuestions={questions.length}
          isChecked={isCurrentDone}
          isReviewing={isReviewing}
          instantCheckMode={true}
          showHint={manualHintLevel >= 3}
          onToggleHint={
            !isReviewing && !isCurrentDone
              ? () => setManualHintLevel((lvl) => (lvl >= 3 ? 0 : 3))
              : undefined
          }
          onPrev={() => navigateToQuestion(currentIndex - 1)}
          onNext={() => navigateToQuestion(currentIndex + 1)}
          onJumpToActive={() => navigateToQuestion(highestIndex)}
          onCheckOrNext={handleNextOrFinish}
        />
      </div>
    );
  }

  // =========================================================================
  // PHASE 3: LAYAR HASIL AKHIR
  // =========================================================================
  const totalCount = orderedRecords.length;
  const correctCount = orderedRecords.filter((r) => r.isCorrect).length;
  const accuracy =
    totalCount > 0 ? Math.round((correctCount / totalCount) * 100) : 0;
  const wrongRecords = orderedRecords.filter((r) => !r.isCorrect);
  const scoreMascot = getQuizScoreMascot(accuracy);

  const handleRetryWrong = () => {
    const retryQuestions = wrongRecords.map((rec) => rec.question);
    startSession(retryQuestions);
  };

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <section className="rounded-[22px] bg-linear-to-br from-[#00BFA6] to-[#00897B] p-5 text-white text-center space-y-3 shadow-md">
        <SenaMascot pose={scoreMascot.pose} size="lg" className="mx-auto" />
        <div>
          <p className="text-xs font-semibold text-teal-50 uppercase tracking-wider">
            Ringkasan Tulis Kanji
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
            Kanji yang Masih Sulit ({wrongRecords.length})
          </h2>
          <div className="space-y-2.5">
            {wrongRecords.map((rec, idx) => {
              const { kanji } = rec.question;
              const audioText = kanji.examples[0]?.word ?? kanji.character;
              return (
                <div
                  key={`${kanji.id}-${idx}`}
                  className="bg-white dark:bg-slate-800/90 border border-rose-200/80 dark:border-rose-800/60 rounded-2xl p-3.5 flex items-center gap-3"
                >
                  <div className="font-jp w-12 h-12 rounded-xl bg-rose-50 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-2xl font-bold flex items-center justify-center shrink-0">
                    {kanji.character}
                  </div>
                  <div className="flex-1 min-w-0 space-y-0.5">
                    <p className="text-sm font-extrabold text-slate-900 dark:text-slate-100 truncate">
                      {kanji.meaning}
                    </p>
                    <p className="font-jp text-xs text-slate-600 dark:text-slate-300 truncate">
                      On: {kanji.onyomi.join('・') || '-'} | Kun:{' '}
                      {kanji.kunyomi.join('・') || '-'}
                    </p>
                    <p className="text-[11px] font-bold text-rose-600 dark:text-rose-400">
                      {rec.totalMistakes} kesalahan goresan
                    </p>
                  </div>
                  <SpeakButton
                    text={audioText}
                    furigana={kanji.examples[0]?.reading}
                    rate={progress.speechRate}
                    voiceURI={progress.preferredVoiceURI}
                  />
                </div>
              );
            })}
          </div>
        </section>
      ) : (
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-2xl p-4 flex items-center gap-3 text-emerald-800 dark:text-emerald-200">
          <Sparkles className="w-5 h-5 shrink-0" />
          <p className="text-xs font-bold">
            Hebat! Semua kanji berhasil ditulis dengan urutan goresan yang tepat.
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
          Pengaturan Tulis Kanji
        </button>
      </div>
    </div>
  );
}
