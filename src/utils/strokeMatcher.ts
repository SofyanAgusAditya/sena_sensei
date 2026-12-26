/**
 * Mesin pencocokan goresan Kanji murni berbasis koordinat KanjiVG (0..109).
 * Tanpa ketergantungan DOM sehingga berjalan identik di browser maupun Node.js.
 */

export interface Point2D {
  x: number;
  y: number;
}

export type StrokeStrictness = 'normal' | 'strict';

export type StrokeMatchReason =
  | 'matched'
  | 'too_short'
  | 'wrong_direction'
  | 'wrong_start'
  | 'wrong_end'
  | 'off_path';

export interface StrokeMatchMetrics {
  startDistance: number;
  endDistance: number;
  meanPointDistance: number;
  maxPointDistance: number;
  directionCosine: number;
  chordCosine: number;
  reverseMeanDistance: number;
  targetLength: number;
  userLength: number;
}

export interface StrokeMatchResult {
  matched: boolean;
  score: number;
  reason: StrokeMatchReason;
  metrics: StrokeMatchMetrics;
}

export interface StrokeGuideGeometry {
  start: Point2D;
  arrow: Point2D;
  angleDeg: number;
  length: number;
  samples: Point2D[];
}

const SVG_TOKEN_RE =
  /[MmLlHhVvCcSsQqTtZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g;

function distance(a: Point2D, b: Point2D): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Hitung panjang total polyline dalam koordinat 2D.
 */
export function getPolylineLength(points: Point2D[]): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += distance(points[i - 1], points[i]);
  }
  return total;
}

/**
 * Ambil titik pada jarak busur tertentu sepanjang polyline.
 */
export function getPointAtPolylineLength(
  points: Point2D[],
  targetDistance: number,
): Point2D {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length === 1 || targetDistance <= 0) {
    return { x: points[0].x, y: points[0].y };
  }

  let accumulated = 0;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const segLen = distance(prev, curr);
    if (accumulated + segLen >= targetDistance && segLen > 1e-9) {
      const t = (targetDistance - accumulated) / segLen;
      return {
        x: prev.x + (curr.x - prev.x) * t,
        y: prev.y + (curr.y - prev.y) * t,
      };
    }
    accumulated += segLen;
  }

  const last = points[points.length - 1];
  return { x: last.x, y: last.y };
}

/**
 * Resample polyline menjadi `numPoints` titik dengan jarak busur seragam.
 */
export function resamplePolyline(
  points: Point2D[],
  numPoints = 16,
): Point2D[] {
  if (points.length === 0 || numPoints <= 0) return [];
  if (numPoints === 1) return [{ x: points[0].x, y: points[0].y }];

  const cumLengths: number[] = [0];
  for (let i = 1; i < points.length; i++) {
    cumLengths.push(cumLengths[i - 1] + distance(points[i - 1], points[i]));
  }

  const totalLength = cumLengths[cumLengths.length - 1];
  if (totalLength < 1e-6) {
    const anchor = points[0];
    return Array.from({ length: numPoints }, () => ({
      x: anchor.x,
      y: anchor.y,
    }));
  }

  const resampled: Point2D[] = [];
  let segIndex = 0;

  for (let i = 0; i < numPoints; i++) {
    const targetDist = (i / (numPoints - 1)) * totalLength;
    while (
      segIndex < cumLengths.length - 2 &&
      cumLengths[segIndex + 1] < targetDist
    ) {
      segIndex++;
    }

    const segStartDist = cumLengths[segIndex];
    const segEndDist = cumLengths[segIndex + 1];
    const segSpan = segEndDist - segStartDist;
    const t =
      segSpan > 1e-9
        ? Math.max(0, Math.min(1, (targetDist - segStartDist) / segSpan))
        : 0;

    const p0 = points[segIndex];
    const p1 = points[segIndex + 1];
    resampled.push({
      x: p0.x + (p1.x - p0.x) * t,
      y: p0.y + (p1.y - p0.y) * t,
    });
  }

  return resampled;
}

function appendCubicBezier(
  out: Point2D[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  steps = 20,
): void {
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const mt2 = mt * mt;
    const t2 = t * t;
    const a = mt2 * mt;
    const b = 3 * mt2 * t;
    const c = 3 * mt * t2;
    const d = t2 * t;
    out.push({
      x: a * x0 + b * x1 + c * x2 + d * x3,
      y: a * y0 + b * y1 + c * y2 + d * y3,
    });
  }
}

function appendQuadraticBezier(
  out: Point2D[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  steps = 16,
): void {
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const a = mt * mt;
    const b = 2 * mt * t;
    const c = t * t;
    out.push({
      x: a * x0 + b * x1 + c * x2,
      y: a * y0 + b * y1 + c * y2,
    });
  }
}

/**
 * Parse path SVG (`M`, `L`, `H`, `V`, `C`, `S`, `Q`, `T`, `Z` absolut/relatif)
 * lalu sampling merata sepanjang kurva menjadi `numPoints` titik.
 */
export function sampleSvgPath(d: string, numPoints = 16): Point2D[] {
  const tokens = d.match(SVG_TOKEN_RE);
  if (!tokens || tokens.length === 0) return [];

  const dense: Point2D[] = [];
  let idx = 0;
  let cmd = '';
  let lastCmd = '';

  let curX = 0;
  let curY = 0;
  let subpathStartX = 0;
  let subpathStartY = 0;
  let lastCubicCtrlX = 0;
  let lastCubicCtrlY = 0;
  let lastQuadCtrlX = 0;
  let lastQuadCtrlY = 0;

  const isCommand = (tok: string): boolean => /^[A-Za-z]$/.test(tok);
  const hasMoreNumbers = (): boolean =>
    idx < tokens.length && !isCommand(tokens[idx]);
  const nextNum = (): number => Number.parseFloat(tokens[idx++]);

  while (idx < tokens.length) {
    if (isCommand(tokens[idx])) {
      cmd = tokens[idx++];
    } else if (!cmd) {
      break;
    }

    const isRel = cmd >= 'a' && cmd <= 'z';
    const upper = cmd.toUpperCase();

    if (upper === 'Z') {
      curX = subpathStartX;
      curY = subpathStartY;
      dense.push({ x: curX, y: curY });
      lastCmd = cmd;
      continue;
    }

    if (upper === 'M') {
      let firstMove = true;
      while (hasMoreNumbers()) {
        const rawX = nextNum();
        const rawY = nextNum();
        if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) break;
        const nx = isRel ? curX + rawX : rawX;
        const ny = isRel ? curY + rawY : rawY;
        curX = nx;
        curY = ny;
        if (firstMove) {
          subpathStartX = nx;
          subpathStartY = ny;
          dense.push({ x: nx, y: ny });
          firstMove = false;
          // Menurut spesifikasi SVG, pasangan koordinat lanjutan setelah M/m menjadi L/l
          cmd = isRel ? 'l' : 'L';
        } else {
          dense.push({ x: nx, y: ny });
        }
      }
      lastCmd = isRel ? 'm' : 'M';
      continue;
    }

    if (upper === 'L') {
      while (hasMoreNumbers()) {
        const rawX = nextNum();
        const rawY = nextNum();
        if (!Number.isFinite(rawX) || !Number.isFinite(rawY)) break;
        curX = isRel ? curX + rawX : rawX;
        curY = isRel ? curY + rawY : rawY;
        dense.push({ x: curX, y: curY });
      }
      lastCmd = cmd;
      continue;
    }

    if (upper === 'H') {
      while (hasMoreNumbers()) {
        const rawX = nextNum();
        if (!Number.isFinite(rawX)) break;
        curX = isRel ? curX + rawX : rawX;
        dense.push({ x: curX, y: curY });
      }
      lastCmd = cmd;
      continue;
    }

    if (upper === 'V') {
      while (hasMoreNumbers()) {
        const rawY = nextNum();
        if (!Number.isFinite(rawY)) break;
        curY = isRel ? curY + rawY : rawY;
        dense.push({ x: curX, y: curY });
      }
      lastCmd = cmd;
      continue;
    }

    if (upper === 'C') {
      while (hasMoreNumbers()) {
        const rx1 = nextNum();
        const ry1 = nextNum();
        const rx2 = nextNum();
        const ry2 = nextNum();
        const rx = nextNum();
        const ry = nextNum();
        if (
          !Number.isFinite(rx1) ||
          !Number.isFinite(ry1) ||
          !Number.isFinite(rx2) ||
          !Number.isFinite(ry2) ||
          !Number.isFinite(rx) ||
          !Number.isFinite(ry)
        ) {
          break;
        }
        const x1 = isRel ? curX + rx1 : rx1;
        const y1 = isRel ? curY + ry1 : ry1;
        const x2 = isRel ? curX + rx2 : rx2;
        const y2 = isRel ? curY + ry2 : ry2;
        const x = isRel ? curX + rx : rx;
        const y = isRel ? curY + ry : ry;

        appendCubicBezier(dense, curX, curY, x1, y1, x2, y2, x, y);
        curX = x;
        curY = y;
        lastCubicCtrlX = x2;
        lastCubicCtrlY = y2;
        lastCmd = cmd;
      }
      continue;
    }

    if (upper === 'S') {
      while (hasMoreNumbers()) {
        const rx2 = nextNum();
        const ry2 = nextNum();
        const rx = nextNum();
        const ry = nextNum();
        if (
          !Number.isFinite(rx2) ||
          !Number.isFinite(ry2) ||
          !Number.isFinite(rx) ||
          !Number.isFinite(ry)
        ) {
          break;
        }
        const prevUpper = lastCmd.toUpperCase();
        const x1 =
          prevUpper === 'C' || prevUpper === 'S'
            ? 2 * curX - lastCubicCtrlX
            : curX;
        const y1 =
          prevUpper === 'C' || prevUpper === 'S'
            ? 2 * curY - lastCubicCtrlY
            : curY;
        const x2 = isRel ? curX + rx2 : rx2;
        const y2 = isRel ? curY + ry2 : ry2;
        const x = isRel ? curX + rx : rx;
        const y = isRel ? curY + ry : ry;

        appendCubicBezier(dense, curX, curY, x1, y1, x2, y2, x, y);
        curX = x;
        curY = y;
        lastCubicCtrlX = x2;
        lastCubicCtrlY = y2;
        lastCmd = cmd;
      }
      continue;
    }

    if (upper === 'Q') {
      while (hasMoreNumbers()) {
        const rx1 = nextNum();
        const ry1 = nextNum();
        const rx = nextNum();
        const ry = nextNum();
        if (
          !Number.isFinite(rx1) ||
          !Number.isFinite(ry1) ||
          !Number.isFinite(rx) ||
          !Number.isFinite(ry)
        ) {
          break;
        }
        const x1 = isRel ? curX + rx1 : rx1;
        const y1 = isRel ? curY + ry1 : ry1;
        const x = isRel ? curX + rx : rx;
        const y = isRel ? curY + ry : ry;

        appendQuadraticBezier(dense, curX, curY, x1, y1, x, y);
        curX = x;
        curY = y;
        lastQuadCtrlX = x1;
        lastQuadCtrlY = y1;
        lastCmd = cmd;
      }
      continue;
    }

    if (upper === 'T') {
      while (hasMoreNumbers()) {
        const rx = nextNum();
        const ry = nextNum();
        if (!Number.isFinite(rx) || !Number.isFinite(ry)) break;
        const prevUpper = lastCmd.toUpperCase();
        const x1 =
          prevUpper === 'Q' || prevUpper === 'T'
            ? 2 * curX - lastQuadCtrlX
            : curX;
        const y1 =
          prevUpper === 'Q' || prevUpper === 'T'
            ? 2 * curY - lastQuadCtrlY
            : curY;
        const x = isRel ? curX + rx : rx;
        const y = isRel ? curY + ry : ry;

        appendQuadraticBezier(dense, curX, curY, x1, y1, x, y);
        curX = x;
        curY = y;
        lastQuadCtrlX = x1;
        lastQuadCtrlY = y1;
        lastCmd = cmd;
      }
      continue;
    }

    // Perintah tak dikenal: konsumsi angka sisa agar loop tidak macet
    while (hasMoreNumbers()) {
      idx++;
    }
    lastCmd = cmd;
  }

  return resamplePolyline(dense, numPoints);
}

/**
 * Konversi koordinat kanvas piksel `[0..width] x [0..height]` ke sistem koordinat KanjiVG `0..109`.
 */
export function normalizeCanvasPointsToKanjiVG(
  points: Point2D[],
  width: number,
  height: number,
): Point2D[] {
  if (width <= 0 || height <= 0) return [];
  const scaleX = 109 / width;
  const scaleY = 109 / height;
  return points.map((pt) => ({
    x: Math.max(0, Math.min(109, pt.x * scaleX)),
    y: Math.max(0, Math.min(109, pt.y * scaleY)),
  }));
}

/**
 * Hitung geometri titik awal, posisi panah, sudut arah, dan panjang kurva untuk panduan SVG.
 */
export function getSvgPathGuideGeometry(
  d: string,
  numPoints = 24,
): StrokeGuideGeometry {
  const samples = sampleSvgPath(d, numPoints);
  if (samples.length === 0) {
    return {
      start: { x: 54.5, y: 54.5 },
      arrow: { x: 54.5, y: 54.5 },
      angleDeg: 0,
      length: 0,
      samples: [],
    };
  }

  const length = getPolylineLength(samples);
  const start = samples[0];
  const end = samples[samples.length - 1];
  const arrowDist =
    length < 6 ? length * 0.55 : Math.min(length * 0.35, 4.5);
  const arrow = getPointAtPolylineLength(samples, arrowDist);
  const p0 = getPointAtPolylineLength(samples, Math.max(0, arrowDist - 1.5));
  const p1 = getPointAtPolylineLength(
    samples,
    Math.min(length, arrowDist + 1.5),
  );

  let dx = p1.x - p0.x;
  let dy = p1.y - p0.y;
  if (Math.hypot(dx, dy) < 0.01) {
    dx = end.x - start.x;
    dy = end.y - start.y;
  }

  const angleDeg =
    Math.hypot(dx, dy) >= 0.01 ? (Math.atan2(dy, dx) * 180) / Math.PI : 0;

  return {
    start,
    arrow,
    angleDeg,
    length,
    samples,
  };
}

/**
 * Evaluasi kecocokan goresan pengguna (koordinat `0..109`) terhadap path SVG target KanjiVG.
 */
export function matchKanjiStroke(
  userPoints: Point2D[],
  targetPathD: string,
  strictness: StrokeStrictness = 'normal',
  sampleCount = 16,
): StrokeMatchResult {
  const targetSamples = sampleSvgPath(targetPathD, sampleCount);
  const targetLength = getPolylineLength(targetSamples);
  const userLength = getPolylineLength(userPoints);

  const emptyMetrics: StrokeMatchMetrics = {
    startDistance: Infinity,
    endDistance: Infinity,
    meanPointDistance: Infinity,
    maxPointDistance: Infinity,
    directionCosine: -1,
    chordCosine: -1,
    reverseMeanDistance: Infinity,
    targetLength,
    userLength,
  };

  if (targetSamples.length === 0 || userPoints.length < 2) {
    return {
      matched: false,
      score: 0,
      reason: 'too_short',
      metrics: emptyMetrics,
    };
  }

  const minUserLength =
    targetLength < 14
      ? 1.5
      : Math.max(4, targetLength * (strictness === 'strict' ? 0.52 : 0.35));

  if (userLength < minUserLength) {
    return {
      matched: false,
      score: 0,
      reason: 'too_short',
      metrics: emptyMetrics,
    };
  }

  const userSamples = resamplePolyline(userPoints, sampleCount);
  const n = targetSamples.length;

  const startDistance = distance(userSamples[0], targetSamples[0]);
  const endDistance = distance(userSamples[n - 1], targetSamples[n - 1]);

  let sumDist = 0;
  let maxPointDistance = 0;
  let sumReverseDist = 0;

  for (let i = 0; i < n; i++) {
    const d = distance(userSamples[i], targetSamples[i]);
    sumDist += d;
    if (d > maxPointDistance) maxPointDistance = d;
    sumReverseDist += distance(userSamples[n - 1 - i], targetSamples[i]);
  }

  const meanPointDistance = sumDist / n;
  const reverseMeanDistance = sumReverseDist / n;

  const tChordX = targetSamples[n - 1].x - targetSamples[0].x;
  const tChordY = targetSamples[n - 1].y - targetSamples[0].y;
  const uChordX = userSamples[n - 1].x - userSamples[0].x;
  const uChordY = userSamples[n - 1].y - userSamples[0].y;
  const targetChordLen = Math.hypot(tChordX, tChordY);
  const userChordLen = Math.hypot(uChordX, uChordY);

  let chordCosine = 0;
  if (targetChordLen > 0.2 && userChordLen > 0.2) {
    chordCosine =
      (tChordX * uChordX + tChordY * uChordY) /
      (targetChordLen * userChordLen);
  }

  const qIndices = [
    0,
    Math.floor((n - 1) * 0.25),
    Math.floor((n - 1) * 0.5),
    Math.floor((n - 1) * 0.75),
    n - 1,
  ];
  let cosSum = 0;
  let cosCount = 0;
  for (let k = 0; k < qIndices.length - 1; k++) {
    const a = qIndices[k];
    const b = qIndices[k + 1];
    const tx = targetSamples[b].x - targetSamples[a].x;
    const ty = targetSamples[b].y - targetSamples[a].y;
    const ux = userSamples[b].x - userSamples[a].x;
    const uy = userSamples[b].y - userSamples[a].y;
    const tSeg = Math.hypot(tx, ty);
    const uSeg = Math.hypot(ux, uy);
    if (tSeg > 0.2 && uSeg > 0.2) {
      cosSum += (tx * ux + ty * uy) / (tSeg * uSeg);
      cosCount++;
    }
  }

  const directionCosine = cosCount > 0 ? cosSum / cosCount : chordCosine;

  const metrics: StrokeMatchMetrics = {
    startDistance,
    endDistance,
    meanPointDistance,
    maxPointDistance,
    directionCosine,
    chordCosine,
    reverseMeanDistance,
    targetLength,
    userLength,
  };

  const baseShortBonus = targetLength < 18 ? (18 - targetLength) * 0.25 : 0;
  const shortBonus =
    strictness === 'strict' ? baseShortBonus * 0.4 : baseShortBonus;

  const maxStartDist = (strictness === 'strict' ? 12 : 20) + shortBonus;
  const maxEndDist = (strictness === 'strict' ? 13 : 22) + shortBonus;
  const maxMeanDist = (strictness === 'strict' ? 9.5 : 16) + shortBonus;
  const maxPeakDist = (strictness === 'strict' ? 17 : 28) + shortBonus;

  const minDirCos =
    strictness === 'strict'
      ? targetLength < 14
        ? 0.45
        : 0.65
      : targetLength < 14
        ? 0.2
        : 0.4;
  const minChordCos =
    strictness === 'strict'
      ? targetLength < 14
        ? 0.4
        : 0.6
      : targetLength < 14
        ? 0.15
        : 0.35;

  if (
    directionCosine < minDirCos ||
    (targetChordLen >= 10 && chordCosine < minChordCos) ||
    (targetLength >= 14 && reverseMeanDistance < meanPointDistance * 0.85)
  ) {
    return {
      matched: false,
      score: 0,
      reason: 'wrong_direction',
      metrics,
    };
  }

  if (startDistance > maxStartDist) {
    return {
      matched: false,
      score: 0,
      reason: 'wrong_start',
      metrics,
    };
  }

  if (endDistance > maxEndDist) {
    return {
      matched: false,
      score: 0,
      reason: 'wrong_end',
      metrics,
    };
  }

  if (meanPointDistance > maxMeanDist || maxPointDistance > maxPeakDist) {
    return {
      matched: false,
      score: 0,
      reason: 'off_path',
      metrics,
    };
  }

  const startTerm = Math.max(0, 1 - startDistance / maxStartDist);
  const endTerm = Math.max(0, 1 - endDistance / maxEndDist);
  const meanTerm = Math.max(0, 1 - meanPointDistance / maxMeanDist);
  const dirTerm = Math.max(0, Math.min(1, (directionCosine + 1) / 2));
  const rawScore =
    100 * (0.35 * meanTerm + 0.25 * startTerm + 0.2 * endTerm + 0.2 * dirTerm);
  const score = Math.max(0, Math.min(100, Math.round(rawScore)));

  return {
    matched: true,
    score,
    reason: 'matched',
    metrics,
  };
}
