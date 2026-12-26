import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eraser,
  Eye,
  EyeOff,
  Lightbulb,
  PenTool,
  Play,
  Plus,
  Search,
  Square,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { makeSrsKey } from '../services/srsService';
import type { KanjiItem, KanjiLevel, SrsStoreMap } from '../types/learning';
import {
  getCachedKanjiStrokes,
  loadKanjiStrokes,
  type KanjiStrokeMap,
} from '../utils/kanjiStrokesLoader';
import { SenaMascot } from './SenaMascot';
import { SpeakButton } from './SpeakButton';

interface KanjiViewProps {
  kanjiList: KanjiItem[];
  srsMap: SrsStoreMap;
  speechRate: number;
  initialKanjiId?: string;
  initialQuery?: string;
  onBack: () => void;
  onEnrollKanjiToSrs: (kanjiId: string) => void;
  onEnrollKanjiListToSrs: (kanjiIds: string[]) => void;
  onAddCustomKanji: (item: Omit<KanjiItem, 'id' | 'isCustom'>) => void;
  onDeleteCustomKanji: (id: string) => void;
}

type LevelFilter = 'ALL' | KanjiLevel;
const PAGE_SIZE = 60;

type CanvasPoint = { x: number; y: number };
type CanvasStroke = CanvasPoint[];

interface StrokeMetric {
  length: number;
  startX: number;
  startY: number;
  arrowX: number;
  arrowY: number;
  arrowAngle: number;
  labelX: number;
  labelY: number;
}

function getCanvasInkColor(): string {
  if (typeof document !== 'undefined' && document.documentElement.classList.contains('dark')) {
    return '#F8FAFC';
  }
  return '#0F172A';
}

function clampGuideCoord(val: number): number {
  return Math.max(5.5, Math.min(103.5, val));
}

function KanjiWritingCanvas({ character }: { character: string }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokesRef = useRef<CanvasStroke[]>([]);
  const isDrawingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const hasPointerCaptureRef = useRef(false);
  const strokePathRefs = useRef<(SVGPathElement | null)[]>([]);
  const activeAnimPathRef = useRef<SVGPathElement | null>(null);
  const activeTipRef = useRef<SVGCircleElement | null>(null);

  const [showGuide, setShowGuide] = useState(true);
  const [strokeCount, setStrokeCount] = useState(0);
  const [strokeMap, setStrokeMap] = useState<KanjiStrokeMap | null>(
    () => getCachedKanjiStrokes(),
  );
  const [isStrokeDataLoaded, setIsStrokeDataLoaded] = useState(
    () => getCachedKanjiStrokes() !== null,
  );
  const [strokeMetrics, setStrokeMetrics] = useState<StrokeMetric[]>([]);
  const [isAnimating, setIsAnimating] = useState(false);
  const [animStrokeIndex, setAnimStrokeIndex] = useState(-1);

  useEffect(() => {
    const cached = getCachedKanjiStrokes();
    if (cached) {
      setStrokeMap(cached);
      setIsStrokeDataLoaded(true);
      return;
    }

    let cancelled = false;
    loadKanjiStrokes()
      .then((map) => {
        if (cancelled) return;
        setStrokeMap(map);
        setIsStrokeDataLoaded(true);
      })
      .catch(() => {
        if (cancelled) return;
        setIsStrokeDataLoaded(true);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  const strokePaths = strokeMap?.[character];
  const hasStrokeData = Boolean(strokePaths && strokePaths.length > 0);
  const isDense = (strokePaths?.length ?? 0) > 12;

  const redrawCanvas = useCallback(() => {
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

    const inkColor = getCanvasInkColor();
    const brushWidth = Math.max(6, Math.round((rect.width / 280) * 8));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, rect.width, rect.height);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brushWidth;
    ctx.strokeStyle = inkColor;
    ctx.fillStyle = inkColor;

    for (const stroke of strokesRef.current) {
      if (stroke.length === 0) continue;
      if (stroke.length === 1) {
        const pt = stroke[0];
        ctx.beginPath();
        ctx.arc(
          pt.x * rect.width,
          pt.y * rect.height,
          brushWidth / 2,
          0,
          Math.PI * 2,
        );
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(stroke[0].x * rect.width, stroke[0].y * rect.height);
      for (let i = 1; i < stroke.length; i++) {
        ctx.lineTo(stroke[i].x * rect.width, stroke[i].y * rect.height);
      }
      ctx.stroke();
    }
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        redrawCanvas();
      });
      observer.observe(canvas);
    }

    let themeObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      themeObserver = new MutationObserver(() => {
        redrawCanvas();
      });
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class'],
      });
    }

    const handleResize = () => {
      redrawCanvas();
    };

    window.addEventListener('resize', handleResize);
    const visualViewport = window.visualViewport;
    visualViewport?.addEventListener('resize', handleResize);

    return () => {
      observer?.disconnect();
      themeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
      visualViewport?.removeEventListener('resize', handleResize);
    };
  }, [redrawCanvas]);

  useEffect(() => {
    strokesRef.current = [];
    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    hasPointerCaptureRef.current = false;
    setStrokeCount(0);
    setIsAnimating(false);
    setAnimStrokeIndex(-1);
    redrawCanvas();
  }, [character, redrawCanvas]);

  useLayoutEffect(() => {
    if (!strokePaths || strokePaths.length === 0) {
      strokePathRefs.current = [];
      setStrokeMetrics([]);
      return;
    }

    const count = strokePaths.length;
    strokePathRefs.current.length = count;
    const dense = count > 12;
    const backOffset = dense ? 3.8 : 4.4;
    const minDist = dense ? 6.6 : 7.6;

    const computed: StrokeMetric[] = [];
    for (let idx = 0; idx < count; idx++) {
      const pathEl = strokePathRefs.current[idx];
      if (!pathEl) {
        computed.push({
          length: 1,
          startX: 54.5,
          startY: 54.5,
          arrowX: 54.5,
          arrowY: 54.5,
          arrowAngle: 0,
          labelX: 54.5,
          labelY: 54.5,
        });
        continue;
      }

      const length = Math.max(0.1, pathEl.getTotalLength());
      const startPt = pathEl.getPointAtLength(0);
      const endPt = pathEl.getPointAtLength(length);

      const arrowDist = length < 6 ? length * 0.55 : Math.min(length * 0.35, 4.5);
      const arrowPt = pathEl.getPointAtLength(arrowDist);
      const p0 = pathEl.getPointAtLength(Math.max(0, arrowDist - 1.5));
      const p1 = pathEl.getPointAtLength(Math.min(length, arrowDist + 1.5));

      let tanDx = p1.x - p0.x;
      let tanDy = p1.y - p0.y;
      if (Math.hypot(tanDx, tanDy) < 0.01) {
        tanDx = endPt.x - startPt.x;
        tanDy = endPt.y - startPt.y;
      }
      const arrowAngle =
        Math.hypot(tanDx, tanDy) >= 0.01
          ? (Math.atan2(tanDy, tanDx) * 180) / Math.PI
          : 0;

      const initDist = Math.min(length, Math.max(1, Math.min(5, length * 0.4)));
      const initPt = pathEl.getPointAtLength(initDist);
      let initDx = initPt.x - startPt.x;
      let initDy = initPt.y - startPt.y;
      if (Math.hypot(initDx, initDy) < 0.01) {
        initDx = tanDx;
        initDy = tanDy;
      }
      const initRad =
        Math.hypot(initDx, initDy) >= 0.01 ? Math.atan2(initDy, initDx) : 0;

      computed.push({
        length,
        startX: startPt.x,
        startY: startPt.y,
        arrowX: arrowPt.x,
        arrowY: arrowPt.y,
        arrowAngle,
        labelX: clampGuideCoord(startPt.x - Math.cos(initRad) * backOffset),
        labelY: clampGuideCoord(startPt.y - Math.sin(initRad) * backOffset),
      });
    }

    // Light collision avoidance so adjacent stroke numbers remain legible
    for (let iter = 0; iter < 12; iter++) {
      for (let i = 0; i < computed.length; i++) {
        for (let j = i + 1; j < computed.length; j++) {
          const dx = computed[j].labelX - computed[i].labelX;
          const dy = computed[j].labelY - computed[i].labelY;
          const dist = Math.hypot(dx, dy);
          if (dist < minDist) {
            const push = (minDist - dist) / 2;
            const angle = dist < 0.01 ? i * 1.7 : Math.atan2(dy, dx);
            const ux = Math.cos(angle) * push;
            const uy = Math.sin(angle) * push;
            computed[i].labelX = clampGuideCoord(computed[i].labelX - ux);
            computed[i].labelY = clampGuideCoord(computed[i].labelY - uy);
            computed[j].labelX = clampGuideCoord(computed[j].labelX + ux);
            computed[j].labelY = clampGuideCoord(computed[j].labelY + uy);
          }
        }
      }

      for (let i = 0; i < computed.length; i++) {
        const dx = computed[i].labelX - computed[i].arrowX;
        const dy = computed[i].labelY - computed[i].arrowY;
        const dist = Math.hypot(dx, dy);
        if (dist < 4.5) {
          const push = 4.5 - dist;
          const fallbackRad = ((computed[i].arrowAngle + 180) * Math.PI) / 180;
          const angle = dist < 0.01 ? fallbackRad : Math.atan2(dy, dx);
          computed[i].labelX = clampGuideCoord(
            computed[i].labelX + Math.cos(angle) * push,
          );
          computed[i].labelY = clampGuideCoord(
            computed[i].labelY + Math.sin(angle) * push,
          );
        }
      }
    }

    setStrokeMetrics(computed);
  }, [strokePaths]);

  useEffect(() => {
    if (!isAnimating || !strokePaths || strokePaths.length === 0) return;
    if (animStrokeIndex < 0) return;

    if (animStrokeIndex >= strokePaths.length) {
      const endTimer = window.setTimeout(() => {
        setIsAnimating(false);
        setAnimStrokeIndex(-1);
      }, 650);
      return () => {
        window.clearTimeout(endTimer);
      };
    }

    const metric = strokeMetrics[animStrokeIndex];
    const baseEl = strokePathRefs.current[animStrokeIndex];
    if (!metric || !baseEl) return;

    const duration = Math.max(260, Math.min(720, metric.length * 7.5));
    const pauseMs = 150;
    let startTime: number | null = null;
    let rafId: number | null = null;
    let nextTimer: number | null = null;
    let cancelled = false;

    const step = (now: number) => {
      if (cancelled) return;
      if (startTime === null) {
        startTime = now;
      }

      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 2.2);

      if (activeAnimPathRef.current) {
        activeAnimPathRef.current.style.strokeDashoffset = String(
          metric.length * (1 - eased),
        );
      }

      if (activeTipRef.current) {
        const pt = baseEl.getPointAtLength(metric.length * eased);
        activeTipRef.current.setAttribute('cx', String(pt.x));
        activeTipRef.current.setAttribute('cy', String(pt.y));
      }

      if (progress < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        nextTimer = window.setTimeout(() => {
          setAnimStrokeIndex((idx) => idx + 1);
        }, pauseMs);
      }
    };

    rafId = window.requestAnimationFrame(step);

    return () => {
      cancelled = true;
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      if (nextTimer !== null) {
        window.clearTimeout(nextTimer);
      }
    };
  }, [isAnimating, animStrokeIndex, strokeMetrics, strokePaths]);

  const getNormalizedPoint = (
    e: React.PointerEvent<HTMLCanvasElement>,
    rect: DOMRect,
  ): CanvasPoint => ({
    x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
  });

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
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

    const point = getNormalizedPoint(e, rect);
    isDrawingRef.current = true;
    activePointerIdRef.current = e.pointerId;
    hasPointerCaptureRef.current = captured;
    strokesRef.current.push([point]);
    setStrokeCount(strokesRef.current.length);

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetWidth = Math.max(1, Math.round(rect.width * dpr));
    const targetHeight = Math.max(1, Math.round(rect.height * dpr));

    if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
      redrawCanvas();
      return;
    }

    const ctx = canvas.getContext('2d');
    if (ctx) {
      const brushWidth = Math.max(6, Math.round((rect.width / 280) * 8));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = getCanvasInkColor();
      ctx.beginPath();
      ctx.arc(
        point.x * rect.width,
        point.y * rect.height,
        brushWidth / 2,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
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

    const currentStroke = strokesRef.current[strokesRef.current.length - 1];
    if (!currentStroke) return;
    const prevPoint = currentStroke[currentStroke.length - 1];
    const point = getNormalizedPoint(e, rect);

    if (Math.hypot(point.x - prevPoint.x, point.y - prevPoint.y) < 0.002) {
      return;
    }

    currentStroke.push(point);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const brushWidth = Math.max(6, Math.round((rect.width / 280) * 8));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brushWidth;
    ctx.strokeStyle = getCanvasInkColor();
    ctx.beginPath();
    ctx.moveTo(prevPoint.x * rect.width, prevPoint.y * rect.height);
    ctx.lineTo(point.x * rect.width, point.y * rect.height);
    ctx.stroke();
  };

  const stopDrawing = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) {
      return;
    }
    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    if (hasPointerCaptureRef.current) {
      try {
        canvasRef.current?.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if pointer capture already released
      }
    }
    hasPointerCaptureRef.current = false;
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) {
      return;
    }
    if (!hasPointerCaptureRef.current) {
      stopDrawing(e);
    }
  };

  const handleUndo = () => {
    if (strokesRef.current.length === 0) return;
    strokesRef.current = strokesRef.current.slice(0, -1);
    setStrokeCount(strokesRef.current.length);
    redrawCanvas();
  };

  const handleClear = () => {
    strokesRef.current = [];
    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    hasPointerCaptureRef.current = false;
    setStrokeCount(0);
    redrawCanvas();
  };

  const handleToggleAnimation = () => {
    if (!hasStrokeData || strokeMetrics.length === 0) return;
    if (isAnimating) {
      setIsAnimating(false);
      setAnimStrokeIndex(-1);
      return;
    }
    setAnimStrokeIndex(0);
    setIsAnimating(true);
  };

  const metricsReady =
    hasStrokeData &&
    strokePaths !== undefined &&
    strokeMetrics.length === strokePaths.length;

  const badgeRadius = isDense ? 3.2 : 3.7;
  const arrowScale = isDense ? 0.85 : 1;

  const renderBadge = (
    idx: number,
    metric: StrokeMetric,
    variant: 'teal' | 'orange',
    keyPrefix: string,
  ) => {
    const num = idx + 1;
    const fontSize =
      num >= 10 ? (isDense ? 3.5 : 4.0) : isDense ? 4.3 : 4.8;
    const circleClass =
      variant === 'orange'
        ? 'fill-[#F97316] dark:fill-[#FB923C] stroke-white dark:stroke-slate-900'
        : 'fill-[#00897B] dark:fill-[#00BFA6] stroke-white dark:stroke-slate-900';

    return (
      <g
        key={`${keyPrefix}-badge-${idx}`}
        transform={`translate(${metric.labelX}, ${metric.labelY})`}
      >
        <circle r={badgeRadius} className={circleClass} strokeWidth={0.85} />
        <text
          textAnchor="middle"
          dominantBaseline="central"
          fontWeight={800}
          fontSize={fontSize}
          className="fill-white dark:fill-slate-950"
        >
          {num}
        </text>
      </g>
    );
  };

  const renderArrow = (idx: number, metric: StrokeMetric, keyPrefix: string) => (
    <g
      key={`${keyPrefix}-arrow-${idx}`}
      transform={`translate(${metric.arrowX}, ${metric.arrowY}) rotate(${metric.arrowAngle}) scale(${arrowScale})`}
    >
      <path
        d="M -2.2,-1.65 L 2.2,0 L -2.2,1.65 L -1.1,0 Z"
        className="fill-[#F97316] dark:fill-[#FB923C] stroke-white dark:stroke-slate-900"
        strokeWidth={0.55}
        strokeLinejoin="round"
      />
    </g>
  );

  const activeAnimMetric =
    isAnimating &&
    metricsReady &&
    animStrokeIndex >= 0 &&
    strokePaths &&
    animStrokeIndex < strokePaths.length
      ? strokeMetrics[animStrokeIndex]
      : null;

  return (
    <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3 shadow-2xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <PenTool className="w-4 h-4 text-[#00897B] dark:text-[#00BFA6]" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
            Kanvas Latihan Menulis
          </h3>
        </div>
        {isAnimating && strokePaths ? (
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-orange-100 dark:bg-orange-950/60 text-[#EA580C] dark:text-[#FB923C]">
            Goresan {Math.min(animStrokeIndex + 1, strokePaths.length)} /{' '}
            {strokePaths.length}
          </span>
        ) : (
          <span className="text-[11px] font-medium text-slate-400 dark:text-slate-400">
            {strokeCount > 0
              ? `${strokeCount}${hasStrokeData && strokePaths ? ` / ${strokePaths.length}` : ''} goresan`
              : hasStrokeData && strokePaths
                ? `${strokePaths.length} goresan`
                : 'Gunakan jari atau mouse'}
          </span>
        )}
      </div>

      {/* Centered Square Canvas Box */}
      <div className="relative w-full max-w-[280px] sm:max-w-[300px] aspect-square mx-auto rounded-2xl border-2 border-[#E2E8F0] dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden shadow-inner">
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

        {hasStrokeData && strokePaths && (
          <svg
            aria-hidden="true"
            viewBox="0 0 109 109"
            className="pointer-events-none select-none absolute inset-0 w-full h-full"
          >
            {/* Base KanjiVG strokes (always mounted so path lengths can be measured) */}
            <g opacity={isAnimating || showGuide ? 1 : 0}>
              {strokePaths.map((d, idx) => (
                <path
                  key={`base-${idx}`}
                  ref={(el) => {
                    strokePathRefs.current[idx] = el;
                  }}
                  d={d}
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={isAnimating ? 4.2 : 4.5}
                  className={
                    isAnimating
                      ? 'stroke-slate-200/75 dark:stroke-slate-800/85'
                      : 'stroke-slate-300/85 dark:stroke-slate-600/80'
                  }
                />
              ))}
            </g>

            {/* Static directional arrows & order badges */}
            {showGuide && !isAnimating && metricsReady && (
              <g>
                {strokeMetrics.map((m, idx) => renderArrow(idx, m, 'static'))}
                {strokeMetrics.map((m, idx) =>
                  renderBadge(idx, m, 'teal', 'static'),
                )}
              </g>
            )}

            {/* Stroke-by-stroke animation layer */}
            {isAnimating && metricsReady && (
              <g>
                {strokePaths.map((d, idx) =>
                  idx < animStrokeIndex ? (
                    <path
                      key={`anim-done-${idx}`}
                      d={d}
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={4.8}
                      className="stroke-[#00897B]/85 dark:stroke-[#2DD4BF]/85"
                    />
                  ) : null,
                )}

                {strokeMetrics.map((m, idx) =>
                  idx < animStrokeIndex
                    ? renderBadge(idx, m, 'teal', 'anim-done')
                    : null,
                )}

                {activeAnimMetric && (
                  <g key={`anim-active-${animStrokeIndex}`}>
                    <path
                      ref={activeAnimPathRef}
                      d={strokePaths[animStrokeIndex]}
                      fill="none"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={5.4}
                      strokeDasharray={activeAnimMetric.length}
                      strokeDashoffset={activeAnimMetric.length}
                      className="stroke-[#F97316] dark:stroke-[#FB923C]"
                    />
                    {renderArrow(animStrokeIndex, activeAnimMetric, 'anim-active')}
                    {renderBadge(
                      animStrokeIndex,
                      activeAnimMetric,
                      'orange',
                      'anim-active',
                    )}
                    <circle
                      ref={activeTipRef}
                      cx={activeAnimMetric.startX}
                      cy={activeAnimMetric.startY}
                      r={3.1}
                      className="fill-[#EA580C] dark:fill-[#FDBA74] stroke-white dark:stroke-slate-900"
                      strokeWidth={0.9}
                    />
                  </g>
                )}
              </g>
            )}
          </svg>
        )}

        {showGuide && isStrokeDataLoaded && !hasStrokeData && (
          <div
            aria-hidden="true"
            className="pointer-events-none select-none absolute inset-0 flex items-center justify-center"
          >
            <span className="font-jp text-[185px] font-medium leading-none text-slate-300/50 dark:text-slate-600/45">
              {character}
            </span>
          </div>
        )}

        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={stopDrawing}
          onPointerLeave={handlePointerLeave}
          onPointerCancel={stopDrawing}
          className="relative z-10 w-full h-full touch-none cursor-crosshair block"
        />
      </div>

      <div className="space-y-2 pt-1">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleToggleAnimation}
            disabled={!metricsReady}
            aria-pressed={isAnimating}
            className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold text-white shadow-xs active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all ${
              isAnimating
                ? 'bg-linear-to-r from-[#F97316] to-[#EA580C]'
                : 'bg-linear-to-r from-[#00BFA6] to-[#00897B] hover:brightness-105'
            }`}
          >
            {isAnimating ? (
              <Square className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-current" />
            )}
            <span>{isAnimating ? 'Hentikan' : 'Putar Animasi'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowGuide((v) => !v)}
            aria-pressed={showGuide}
            className={`min-h-[44px] inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border transition-all active:scale-95 ${
              showGuide
                ? 'bg-[#E6F9F6] dark:bg-teal-950/60 border-[#00A896] text-[#00897B] dark:text-[#00BFA6]'
                : 'bg-white dark:bg-slate-800 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            {showGuide ? (
              <Eye className="w-3.5 h-3.5" />
            ) : (
              <EyeOff className="w-3.5 h-3.5" />
            )}
            <span>{showGuide ? 'Sembunyikan Panduan' : 'Tampilkan Panduan'}</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleUndo}
            disabled={strokeCount === 0}
            aria-label="Urungkan goresan terakhir"
            className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-100 text-xs font-bold hover:bg-slate-200 dark:hover:bg-slate-600 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
          >
            <Undo2 className="w-3.5 h-3.5" />
            <span>Undo</span>
          </button>

          <button
            type="button"
            onClick={handleClear}
            disabled={strokeCount === 0}
            className="min-h-[44px] flex-1 inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-slate-100 text-xs font-bold hover:bg-slate-200 dark:hover:bg-slate-600 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all"
          >
            <Eraser className="w-3.5 h-3.5" />
            <span>Bersihkan</span>
          </button>
        </div>
      </div>
    </section>
  );
}

export function KanjiView({
  kanjiList,
  srsMap,
  speechRate,
  initialKanjiId,
  initialQuery,
  onBack,
  onEnrollKanjiToSrs,
  onEnrollKanjiListToSrs,
  onAddCustomKanji,
  onDeleteCustomKanji,
}: KanjiViewProps) {
  const [levelFilter, setLevelFilter] = useState<LevelFilter>('ALL');
  const [query, setQuery] = useState(initialQuery ?? '');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [selectedKanji, setSelectedKanji] = useState<KanjiItem | null>(() =>
    initialKanjiId
      ? (kanjiList.find((k) => k.id === initialKanjiId) ?? null)
      : null,
  );
  const [showAddModal, setShowAddModal] = useState(false);
  const [bulkEnrollNotice, setBulkEnrollNotice] = useState<string | null>(null);
  const bulkNoticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (bulkNoticeTimerRef.current !== null) {
        window.clearTimeout(bulkNoticeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (initialKanjiId) {
      const found = kanjiList.find((k) => k.id === initialKanjiId);
      if (found) {
        setSelectedKanji(found);
      }
    }
  }, [initialKanjiId, kanjiList]);

  useEffect(() => {
    if (initialQuery !== undefined) {
      setQuery(initialQuery);
      setVisibleLimit(PAGE_SIZE);
      if (!initialKanjiId) {
        setSelectedKanji(null);
      }
    }
  }, [initialQuery, initialKanjiId]);

  useEffect(() => {
    if (selectedKanji) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [selectedKanji]);

  // Add Kanji form state
  const [formChar, setFormChar] = useState('');
  const [formLevel, setFormLevel] = useState<KanjiLevel>('N5');
  const [formChapter, setFormChapter] = useState('');
  const [formMeaning, setFormMeaning] = useState('');
  const [formOnyomi, setFormOnyomi] = useState('');
  const [formKunyomi, setFormKunyomi] = useState('');
  const [formMnemonic, setFormMnemonic] = useState('');
  const [formExWord, setFormExWord] = useState('');
  const [formExRead, setFormExRead] = useState('');
  const [formExMeaning, setFormExMeaning] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const levelCounts = useMemo(
    () => ({
      ALL: kanjiList.length,
      N5: kanjiList.filter((k) => k.level === 'N5').length,
      N4: kanjiList.filter((k) => k.level === 'N4').length,
      N3: kanjiList.filter((k) => k.level === 'N3').length,
    }),
    [kanjiList],
  );

  const filteredKanji = useMemo(() => {
    const q = query.trim().toLowerCase();
    return kanjiList.filter((k) => {
      if (levelFilter !== 'ALL' && k.level !== levelFilter) return false;
      if (!q) return true;
      return (
        k.character.includes(query.trim()) ||
        k.meaning.toLowerCase().includes(q) ||
        k.onyomi.some((o) => o.toLowerCase().includes(q)) ||
        k.kunyomi.some((kun) => kun.toLowerCase().includes(q)) ||
        (k.mnemonic?.toLowerCase().includes(q) ?? false) ||
        k.examples.some(
          (ex) =>
            ex.word.includes(query.trim()) ||
            ex.reading.includes(q) ||
            ex.meaning.toLowerCase().includes(q),
        )
      );
    });
  }, [kanjiList, levelFilter, query]);

  const displayedKanji = useMemo(
    () => filteredKanji.slice(0, visibleLimit),
    [filteredKanji, visibleLimit],
  );

  const nonChapterKanjiInFilter = useMemo(
    () => filteredKanji.filter((k) => k.chapter === undefined),
    [filteredKanji],
  );

  const unenrolledNonChapterKanji = useMemo(
    () =>
      nonChapterKanjiInFilter.filter(
        (k) => !srsMap[makeSrsKey('kanji', k.id)],
      ),
    [nonChapterKanjiInFilter, srsMap],
  );

  const handleBulkEnrollNonChapter = () => {
    if (unenrolledNonChapterKanji.length === 0) return;
    const count = unenrolledNonChapterKanji.length;
    onEnrollKanjiListToSrs(unenrolledNonChapterKanji.map((k) => k.id));
    if (bulkNoticeTimerRef.current !== null) {
      window.clearTimeout(bulkNoticeTimerRef.current);
    }
    setBulkEnrollNotice(`${count} kanji non-bab berhasil dimasukkan ke SRS!`);
    bulkNoticeTimerRef.current = window.setTimeout(() => {
      bulkNoticeTimerRef.current = null;
      setBulkEnrollNotice(null);
    }, 4000);
  };

  const handleSelectLevel = (lvl: LevelFilter) => {
    setLevelFilter(lvl);
    setVisibleLimit(PAGE_SIZE);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const char = formChar.trim();
    const meaning = formMeaning.trim();
    if (!char || !meaning) {
      setFormError('Karakter Kanji dan arti wajib diisi.');
      return;
    }

    if (kanjiList.some((k) => k.character === char)) {
      setFormError(`Kanji「${char}」sudah ada di daftar.`);
      return;
    }

    const splitYomi = (raw: string) =>
      raw
        .split(/[,、]/)
        .map((s) => s.trim())
        .filter(Boolean);

    const parsedChapter = Number(formChapter);
    const chapter =
      formChapter.trim() &&
      Number.isInteger(parsedChapter) &&
      parsedChapter >= 1 &&
      parsedChapter <= 50
        ? parsedChapter
        : undefined;

    const examples =
      formExWord.trim() && formExMeaning.trim()
        ? [
            {
              word: formExWord.trim(),
              reading: formExRead.trim() || formExWord.trim(),
              meaning: formExMeaning.trim(),
            },
          ]
        : [];

    onAddCustomKanji({
      character: char,
      level: formLevel,
      meaning,
      onyomi: splitYomi(formOnyomi),
      kunyomi: splitYomi(formKunyomi),
      examples,
      ...(chapter !== undefined ? { chapter } : {}),
      ...(formMnemonic.trim() ? { mnemonic: formMnemonic.trim() } : {}),
    });

    setFormChar('');
    setFormChapter('');
    setFormMeaning('');
    setFormOnyomi('');
    setFormKunyomi('');
    setFormMnemonic('');
    setFormExWord('');
    setFormExRead('');
    setFormExMeaning('');
    setFormError(null);
    setShowAddModal(false);
  };

  // =========================================================================
  // DETAIL KANJI + KANVAS MENULIS
  // =========================================================================
  if (selectedKanji) {
    const isEnrolledInSrs = Boolean(
      srsMap[makeSrsKey('kanji', selectedKanji.id)],
    );

    return (
      <div className="space-y-4">
        <header className="-mx-4 md:mx-0 -mt-4 md:mt-0 sticky top-0 md:top-3 z-30 bg-[#F8FAFC]/95 dark:bg-slate-900/95 backdrop-blur-md border-b md:border border-[#E2E8F0] dark:border-slate-800 md:rounded-2xl md:shadow-xs px-4 py-3 flex items-center gap-3">
          <button
            type="button"
            onClick={() => setSelectedKanji(null)}
            aria-label="Kembali ke daftar kanji"
            className="w-11 h-11 rounded-xl bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-bold text-[#00897B] dark:text-[#00BFA6]">
                Kanji
                {selectedKanji.chapter
                  ? ` • Minna Bab ${selectedKanji.chapter}`
                  : ''}
              </span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300">
                {selectedKanji.level}
              </span>
              {selectedKanji.isCustom && (
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                  Pribadi
                </span>
              )}
              {isEnrolledInSrs && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="w-3 h-3" />
                  Di SRS
                </span>
              )}
            </div>
            <h1 className="text-sm font-extrabold text-slate-900 dark:text-slate-100 truncate">
              {selectedKanji.character} — {selectedKanji.meaning}
            </h1>
          </div>

          {selectedKanji.isCustom && (
            <button
              type="button"
              onClick={() => {
                onDeleteCustomKanji(selectedKanji.id);
                setSelectedKanji(null);
              }}
              aria-label="Hapus kanji pribadi"
              className="w-11 h-11 rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}

          <SpeakButton
            text={selectedKanji.examples[0]?.word ?? selectedKanji.character}
            furigana={selectedKanji.examples[0]?.reading}
            rate={speechRate}
            size="md"
            variant="teal"
          />
        </header>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-6 items-start">
          {/* Left column: Kanji Info, Mnemonic & Examples */}
          <div className="lg:col-span-7 space-y-4">
            {/* Kanji Info Card */}
            <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 flex items-center gap-4 shadow-2xs">
              <div className="font-jp w-20 h-20 rounded-2xl bg-[#FCE7F3] dark:bg-rose-950/60 text-[#E11D48] dark:text-rose-300 text-5xl font-bold flex items-center justify-center shrink-0 border border-rose-200/70 dark:border-rose-800/60">
                {selectedKanji.character}
              </div>
              <div className="flex-1 min-w-0 space-y-1.5">
                <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                  {selectedKanji.meaning}
                </h2>
                <div className="space-y-1 text-xs">
                  <p className="text-slate-600 dark:text-slate-300">
                    <span className="font-bold text-slate-500 dark:text-slate-400">
                      Onyomi:
                    </span>{' '}
                    <span className="font-jp font-semibold text-slate-900 dark:text-slate-100">
                      {selectedKanji.onyomi.length > 0
                        ? selectedKanji.onyomi.join('・')
                        : '-'}
                    </span>
                  </p>
                  <p className="text-slate-600 dark:text-slate-300">
                    <span className="font-bold text-slate-500 dark:text-slate-400">
                      Kunyomi:
                    </span>{' '}
                    <span className="font-jp font-semibold text-[#00897B] dark:text-[#00BFA6]">
                      {selectedKanji.kunyomi.length > 0
                        ? selectedKanji.kunyomi.join('・')
                        : '-'}
                    </span>
                  </p>
                </div>
              </div>
            </section>

            {/* SRS Enrollment Action / Status */}
            {isEnrolledInSrs ? (
              <div className="rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 px-4 py-3 flex items-center gap-2.5 text-emerald-800 dark:text-emerald-200">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="text-xs font-bold">
                  Sudah terdaftar di kartu belajar (SRS)
                </span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onEnrollKanjiToSrs(selectedKanji.id)}
                className="min-h-[44px] w-full py-3 px-4 rounded-2xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white text-xs font-extrabold flex items-center justify-center gap-2 shadow-xs hover:brightness-105 active:scale-[0.98] transition-all"
              >
                <Plus className="w-4 h-4" />
                <span>Masukkan ke kartu belajar (SRS)</span>
              </button>
            )}

            {/* Cara Mengingatnya (Mnemonic) */}
            {selectedKanji.mnemonic && (
              <section className="bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200/80 dark:border-amber-800/60 rounded-2xl p-3.5 flex items-start gap-2.5">
                <Lightbulb className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="text-[11px] font-extrabold text-amber-800 dark:text-amber-300">
                    Cara Mengingatnya
                  </p>
                  <p className="text-xs text-amber-950/90 dark:text-amber-100 leading-relaxed">
                    {selectedKanji.mnemonic}
                  </p>
                </div>
              </section>
            )}

            {/* Examples */}
            <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-2.5 shadow-2xs">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Contoh Kosakata
              </h3>
              {selectedKanji.examples.length > 0 ? (
                <div className="space-y-2">
                  {selectedKanji.examples.map((ex, i) => (
                    <div
                      key={i}
                      className="rounded-xl bg-slate-50 dark:bg-slate-900/60 px-3 py-2.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-baseline gap-2 flex-wrap">
                          <span className="font-jp text-sm font-bold text-slate-900 dark:text-slate-100">
                            {ex.word}
                          </span>
                          <span className="font-jp text-xs text-[#00897B] dark:text-[#00BFA6]">
                            ({ex.reading})
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                          {ex.meaning}
                        </p>
                      </div>
                      <SpeakButton
                        text={ex.word}
                        furigana={ex.reading}
                        rate={speechRate}
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Belum ada contoh kosakata untuk kanji ini.
                </p>
              )}
            </section>
          </div>

          {/* Right column: HTML5 Writing Practice Canvas */}
          <div className="lg:col-span-5 lg:sticky lg:top-24">
            <KanjiWritingCanvas character={selectedKanji.character} />
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // GRID LIST KANJI
  // =========================================================================
  return (
    <div className="space-y-4">
      <header className="-mx-4 md:mx-0 -mt-4 md:mt-0 sticky top-0 md:top-3 z-30 bg-[#F8FAFC]/95 dark:bg-slate-900/95 backdrop-blur-md border-b md:border border-[#E2E8F0] dark:border-slate-800 md:rounded-2xl md:shadow-xs px-4 py-3 flex items-center gap-2.5">
        <button
          type="button"
          onClick={onBack}
          aria-label="Kembali"
          className="w-11 h-11 rounded-xl bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 flex items-center justify-center text-slate-700 dark:text-slate-200 shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="flex-1 min-w-0">
          <h1 className="text-sm font-extrabold text-slate-900 dark:text-slate-100">
            Modul Kanji (<span className="font-jp">字</span>)
          </h1>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Ketuk kanji untuk detail &amp; kanvas latihan menulis
          </p>
        </div>
        <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-[#FCE7F3] dark:bg-rose-950/60 text-[#E11D48] dark:text-rose-300 shrink-0">
          {kanjiList.length} Kanji
        </span>
        <button
          type="button"
          onClick={() => {
            setFormError(null);
            setShowAddModal(true);
          }}
          aria-label="Tambah kanji pribadi"
          title="Tambah Kanji Pribadi"
          className="w-11 h-11 rounded-xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white flex items-center justify-center shadow-xs active:scale-95 transition-transform shrink-0"
        >
          <Plus className="w-5 h-5" />
        </button>
      </header>

      <div className="space-y-4">
        {/* Level Filter Pills & Search Input */}
        <div className="flex flex-col md:flex-row gap-3">
          <div className="grid grid-cols-4 gap-1.5 md:w-96 shrink-0">
            {(
              [
                { id: 'ALL', label: `Semua (${levelCounts.ALL})` },
                { id: 'N5', label: `N5 (${levelCounts.N5})` },
                { id: 'N4', label: `N4 (${levelCounts.N4})` },
                { id: 'N3', label: `N3 (${levelCounts.N3})` },
              ] as const
            ).map((lvl) => {
              const active = levelFilter === lvl.id;
              return (
                <button
                  key={lvl.id}
                  type="button"
                  onClick={() => handleSelectLevel(lvl.id)}
                  className={`min-h-[44px] py-2 px-1.5 rounded-xl text-[11px] font-bold border transition-all ${
                    active
                      ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white border-transparent shadow-xs'
                      : 'bg-white dark:bg-slate-800 border-[#E2E8F0] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {lvl.label}
                </button>
              );
            })}
          </div>

          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="kanji-search"
              name="kanjiSearch"
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleLimit(PAGE_SIZE);
              }}
              placeholder="Cari huruf kanji, arti, onyomi/kunyomi..."
              className="w-full pl-10 pr-12 py-2.5 rounded-2xl bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#00BFA6]/50 focus:border-[#00BFA6]"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Hapus pencarian"
                className="absolute right-1 top-1/2 -translate-y-1/2 w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center"
              >
                <span className="w-6 h-6 rounded-full bg-slate-100 dark:bg-slate-700 text-slate-500 flex items-center justify-center">
                  <X className="w-3.5 h-3.5" />
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Bulk SRS Enroll for Non-Chapter Kanji */}
        {(nonChapterKanjiInFilter.length > 0 || bulkEnrollNotice) &&
          (unenrolledNonChapterKanji.length > 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs">
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-extrabold text-slate-900 dark:text-slate-100">
                  {unenrolledNonChapterKanji.length} kanji non-bab belum masuk SRS
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  Kanji N5–N3 tanpa nomor bab tidak otomatis terdaftar saat menyelesaikan bab Minna.
                </p>
              </div>
              <button
                type="button"
                onClick={handleBulkEnrollNonChapter}
                className="min-h-[44px] px-4 py-2.5 rounded-xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-xs hover:brightness-105 active:scale-[0.98] transition-all shrink-0"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>
                  Masukkan Kanji Non-Bab ke SRS ({unenrolledNonChapterKanji.length})
                </span>
              </button>
            </div>
          ) : (
            <div className="rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-800/60 px-3.5 py-2.5 flex items-center gap-2 text-emerald-800 dark:text-emerald-200">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="text-xs font-bold">
                {bulkEnrollNotice ??
                  `Semua ${nonChapterKanjiInFilter.length} kanji non-bab pada filter ini sudah terdaftar di SRS`}
              </span>
            </div>
          ))}

        {/* Kanji Grid */}
        {filteredKanji.length > 0 ? (
          <div className="space-y-4">
            <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
              Menampilkan {displayedKanji.length} dari {filteredKanji.length} kanji
            </p>
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-2.5 md:gap-3">
              {displayedKanji.map((k) => (
                <button
                  key={k.id}
                  type="button"
                  onClick={() => setSelectedKanji(k)}
                  className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-3 flex flex-col items-center text-center gap-1.5 shadow-2xs hover:border-rose-300 dark:hover:border-rose-600 active:scale-[0.97] transition-all"
                >
                  <div className="w-full flex items-center justify-between gap-1">
                    <span className="text-[10px] font-bold text-slate-400 truncate">
                      {k.isCustom
                        ? 'Pribadi'
                        : k.chapter
                          ? `Bab ${k.chapter}`
                          : 'Non-Bab'}
                    </span>
                    <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#FCE7F3] dark:bg-rose-950/70 text-[#E11D48] dark:text-rose-300 shrink-0">
                      {k.level}
                    </span>
                  </div>
                  <span className="font-jp text-3xl font-bold text-slate-900 dark:text-slate-100 my-1">
                    {k.character}
                  </span>
                  <p className="text-[11px] font-bold text-slate-700 dark:text-slate-200 line-clamp-1">
                    {k.meaning}
                  </p>
                </button>
              ))}
            </div>

            {displayedKanji.length < filteredKanji.length && (
              <button
                type="button"
                onClick={() => setVisibleLimit((v) => v + PAGE_SIZE)}
                className="min-h-[44px] w-full md:w-auto md:px-8 md:mx-auto md:block py-3 rounded-2xl bg-white dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-xs font-extrabold text-[#00897B] dark:text-[#00BFA6] shadow-2xs active:scale-[0.99] transition-transform"
              >
                Tampilkan Lebih Banyak (
                {filteredKanji.length - displayedKanji.length} lagi)
              </button>
            )}
          </div>
        ) : (
          <div className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700 rounded-2xl p-6 text-center space-y-3">
            <SenaMascot pose="bingung" size="md" className="mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-bold text-slate-800 dark:text-slate-100">
                Kanji tidak ditemukan
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Coba kata kunci lain atau pilih filter level &ldquo;Semua&rdquo;.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Add Custom Kanji Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white dark:bg-slate-900 rounded-t-3xl sm:rounded-3xl border border-[#E2E8F0] dark:border-slate-700 p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 dark:text-slate-100">
                  Tambah Kanji Pribadi
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Otomatis masuk ke Quiz, SRS Review, dan Backup JSON.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                aria-label="Tutup modal"
                className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-300">
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label
                    htmlFor="kanji-form-char"
                    className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Kanji *
                  </label>
                  <input
                    id="kanji-form-char"
                    name="character"
                    type="text"
                    maxLength={2}
                    value={formChar}
                    onChange={(e) => setFormChar(e.target.value)}
                    placeholder="夢"
                    className="font-jp w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-base font-bold text-center text-slate-900 dark:text-slate-100"
                    required
                  />
                </div>
                <div>
                  <label
                    htmlFor="kanji-form-level"
                    className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Level
                  </label>
                  <select
                    id="kanji-form-level"
                    name="level"
                    value={formLevel}
                    onChange={(e) => setFormLevel(e.target.value as KanjiLevel)}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-slate-100"
                  >
                    <option value="N5">N5</option>
                    <option value="N4">N4</option>
                    <option value="N3">N3</option>
                  </select>
                </div>
                <div>
                  <label
                    htmlFor="kanji-form-chapter"
                    className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Bab (Opsional)
                  </label>
                  <input
                    id="kanji-form-chapter"
                    name="chapter"
                    type="number"
                    min={1}
                    max={50}
                    value={formChapter}
                    onChange={(e) => setFormChapter(e.target.value)}
                    placeholder="1-50"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="kanji-form-meaning"
                  className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1"
                >
                  Arti Bahasa Indonesia *
                </label>
                <input
                  id="kanji-form-meaning"
                  name="meaning"
                  type="text"
                  value={formMeaning}
                  onChange={(e) => setFormMeaning(e.target.value)}
                  placeholder="Contoh: Mimpi, impian"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="kanji-form-onyomi"
                    className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Onyomi (pisahkan koma)
                  </label>
                  <input
                    id="kanji-form-onyomi"
                    name="onyomi"
                    type="text"
                    value={formOnyomi}
                    onChange={(e) => setFormOnyomi(e.target.value)}
                    placeholder="ム"
                    className="font-jp w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div>
                  <label
                    htmlFor="kanji-form-kunyomi"
                    className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1"
                  >
                    Kunyomi (pisahkan koma)
                  </label>
                  <input
                    id="kanji-form-kunyomi"
                    name="kunyomi"
                    type="text"
                    value={formKunyomi}
                    onChange={(e) => setFormKunyomi(e.target.value)}
                    placeholder="ゆめ"
                    className="font-jp w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="kanji-form-mnemonic"
                  className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1"
                >
                  Cara Mengingatnya (Opsional)
                </label>
                <input
                  id="kanji-form-mnemonic"
                  name="mnemonic"
                  type="text"
                  value={formMnemonic}
                  onChange={(e) => setFormMnemonic(e.target.value)}
                  placeholder="Tips atau cerita pengingat kanji..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2">
                <p className="text-[11px] font-bold text-slate-500 dark:text-slate-400">
                  Contoh Kosakata (Opsional)
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    id="kanji-form-ex-word"
                    name="exampleWord"
                    aria-label="Contoh kata kanji"
                    type="text"
                    value={formExWord}
                    onChange={(e) => setFormExWord(e.target.value)}
                    placeholder="Kata: 夢"
                    className="font-jp px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100"
                  />
                  <input
                    id="kanji-form-ex-reading"
                    name="exampleReading"
                    aria-label="Cara baca contoh kata kanji"
                    type="text"
                    value={formExRead}
                    onChange={(e) => setFormExRead(e.target.value)}
                    placeholder="Baca: ゆめ"
                    className="font-jp px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <input
                  id="kanji-form-ex-meaning"
                  name="exampleMeaning"
                  aria-label="Arti contoh kata kanji"
                  type="text"
                  value={formExMeaning}
                  onChange={(e) => setFormExMeaning(e.target.value)}
                  placeholder="Arti contoh: mimpi"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-[#E2E8F0] dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100"
                />
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="min-h-[44px] w-1/3 py-3 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="min-h-[44px] w-2/3 py-3 rounded-xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white text-xs font-extrabold shadow-xs"
                >
                  Simpan Kanji
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
