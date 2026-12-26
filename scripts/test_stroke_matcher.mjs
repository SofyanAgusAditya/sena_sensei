import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createJiti } from 'jiti';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const jiti = createJiti(import.meta.url);

const {
  getPolylineLength,
  getSvgPathGuideGeometry,
  matchKanjiStroke,
  normalizeCanvasPointsToKanjiVG,
  resamplePolyline,
  sampleSvgPath,
} = await jiti.import(path.join(rootDir, 'src/utils/strokeMatcher.ts'));

const strokesData = JSON.parse(
  fs.readFileSync(path.join(rootDir, 'src/data/kanjiStrokes.json'), 'utf8'),
);

let passed = 0;
function runTest(name, fn) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

console.log('Menjalankan unit test strokeMatcher...\n');

const ichiStroke = strokesData['一'][0];
const kurumaStrokes = strokesData['車'];
const kokoroStroke3 = strokesData['心'][2];
const daiStroke1 = strokesData['大'][0];

runTest('1. Goresan tepat pada kanji 一 lulus di normal dan strict', () => {
  const exactPoints = sampleSvgPath(ichiStroke, 20);
  const resNormal = matchKanjiStroke(exactPoints, ichiStroke, 'normal');
  const resStrict = matchKanjiStroke(exactPoints, ichiStroke, 'strict');
  assert.equal(resNormal.matched, true);
  assert.equal(resNormal.reason, 'matched');
  assert.ok(resNormal.score >= 95, `Expected score >= 95, got ${resNormal.score}`);
  assert.equal(resStrict.matched, true);
  assert.ok(resStrict.score >= 95);
});

runTest('2. Goresan agak melenceng wajar (~9 unit) tetap lulus di mode normal', () => {
  const exact = sampleSvgPath(ichiStroke, 16);
  const slightlyOff = exact.map((p, idx) => ({
    x: p.x + (idx === 0 ? 4 : idx === exact.length - 1 ? -4 : 0),
    y: p.y + 8.5 + Math.sin(idx * 0.6) * 1.5,
  }));
  const res = matchKanjiStroke(slightlyOff, ichiStroke, 'normal');
  assert.equal(res.matched, true, `Reason: ${res.reason}`);
  assert.equal(res.reason, 'matched');
});

runTest('3. Goresan melenceng sedang (~14 unit) lulus di normal tapi ditolak di strict', () => {
  const exact = sampleSvgPath(ichiStroke, 16);
  const shifted = exact.map((p) => ({ x: p.x, y: p.y + 13.5 }));
  const resNormal = matchKanjiStroke(shifted, ichiStroke, 'normal');
  const resStrict = matchKanjiStroke(shifted, ichiStroke, 'strict');
  assert.equal(resNormal.matched, true, `Expected normal pass, got ${resNormal.reason}`);
  assert.equal(resStrict.matched, false);
});

runTest('4. Goresan horizontal arah terbalik (kanan ke kiri) pada 一 ditolak', () => {
  const reversed = [...sampleSvgPath(ichiStroke, 16)].reverse();
  const resNormal = matchKanjiStroke(reversed, ichiStroke, 'normal');
  const resStrict = matchKanjiStroke(reversed, ichiStroke, 'strict');
  assert.equal(resNormal.matched, false);
  assert.equal(resNormal.reason, 'wrong_direction');
  assert.equal(resStrict.matched, false);
  assert.equal(resStrict.reason, 'wrong_direction');
});

runTest('5. Goresan vertikal arah terbalik (bawah ke atas) pada 車 goresan ke-7 ditolak', () => {
  const verticalStroke = kurumaStrokes[6];
  const reversed = [...sampleSvgPath(verticalStroke, 16)].reverse();
  const res = matchKanjiStroke(reversed, verticalStroke, 'normal');
  assert.equal(res.matched, false);
  assert.equal(res.reason, 'wrong_direction');
});

runTest('6. Goresan tegak lurus (vertikal ketika diminta horizontal 一) ditolak', () => {
  const verticalPoints = [
    { x: 54, y: 15 },
    { x: 54, y: 54 },
    { x: 54, y: 92 },
  ];
  const res = matchKanjiStroke(verticalPoints, ichiStroke, 'normal');
  assert.equal(res.matched, false);
});

runTest('7. Goresan posisi jauh (+40 unit vertikal) ditolak meski arah benar', () => {
  const exact = sampleSvgPath(ichiStroke, 16);
  const farAway = exact.map((p) => ({ x: p.x, y: p.y + 40 }));
  const res = matchKanjiStroke(farAway, ichiStroke, 'normal');
  assert.equal(res.matched, false);
  assert.ok(
    res.reason === 'wrong_start' || res.reason === 'off_path',
    `Unexpected reason: ${res.reason}`,
  );
});

runTest('8. Goresan sudut/belok (車 goresan ke-3 ㇕a): sesuai diterima, terbalik & potong-jalan strict ditolak', () => {
  const cornerStroke = kurumaStrokes[2];
  const faithful = sampleSvgPath(cornerStroke, 20).map((p) => ({
    x: p.x + 2,
    y: p.y - 2,
  }));
  const resOk = matchKanjiStroke(faithful, cornerStroke, 'normal');
  assert.equal(resOk.matched, true, `Expected faithful corner pass, got ${resOk.reason}`);

  const reversed = [...sampleSvgPath(cornerStroke, 20)].reverse();
  const resRev = matchKanjiStroke(reversed, cornerStroke, 'normal');
  assert.equal(resRev.matched, false);
  assert.equal(resRev.reason, 'wrong_direction');

  // Jalan pintas diagonal lurus dari awal ke akhir sudut ditolak di strict
  const pts = sampleSvgPath(cornerStroke, 20);
  const shortcut = [pts[0], pts[pts.length - 1]];
  const resShortcut = matchKanjiStroke(shortcut, cornerStroke, 'strict');
  assert.equal(resShortcut.matched, false);
});

runTest('9. Goresan titik pendek (心 goresan ke-3) dengan sedikit geseran jari lulus di normal', () => {
  const len = getPolylineLength(sampleSvgPath(kokoroStroke3, 16));
  assert.ok(len < 16, `Expected short dot length < 16, got ${len}`);
  const shiftedDot = sampleSvgPath(kokoroStroke3, 12).map((p) => ({
    x: p.x + 6,
    y: p.y + 6,
  }));
  const res = matchKanjiStroke(shiftedDot, kokoroStroke3, 'normal');
  assert.equal(res.matched, true, `Expected short stroke pass, got ${res.reason}`);
});

runTest('10. Goresan titik pendek di posisi jauh (+35 unit) ditolak', () => {
  const farDot = sampleSvgPath(kokoroStroke3, 12).map((p) => ({
    x: p.x + 35,
    y: p.y - 35,
  }));
  const res = matchKanjiStroke(farDot, kokoroStroke3, 'normal');
  assert.equal(res.matched, false);
});

runTest('11. Ketukan mikro tidak sengaja (< 2 unit) pada goresan panjang 大 ditolak sebagai too_short', () => {
  const start = sampleSvgPath(daiStroke1, 16)[0];
  const microTap = [
    { x: start.x, y: start.y },
    { x: start.x + 0.8, y: start.y + 0.4 },
  ];
  const res = matchKanjiStroke(microTap, daiStroke1, 'normal');
  assert.equal(res.matched, false);
  assert.equal(res.reason, 'too_short');
});

runTest('12. Goresan salah urutan (menggambar goresan ke-6 車 saat goresan ke-1 diminta) ditolak', () => {
  const targetStroke1 = kurumaStrokes[0];
  const userDrawsStroke6 = sampleSvgPath(kurumaStrokes[5], 16);
  const resWrongOrder = matchKanjiStroke(userDrawsStroke6, targetStroke1, 'normal');
  assert.equal(resWrongOrder.matched, false);

  const userDrawsStroke1 = sampleSvgPath(targetStroke1, 16);
  const resRightOrder = matchKanjiStroke(userDrawsStroke1, targetStroke1, 'normal');
  assert.equal(resRightOrder.matched, true);
});

runTest('13. Normalisasi koordinat kanvas 300x300 ke koordinat KanjiVG 0..109 akurat', () => {
  const normalized = normalizeCanvasPointsToKanjiVG(
    [
      { x: 0, y: 150 },
      { x: 300, y: 150 },
    ],
    300,
    300,
  );
  assert.equal(normalized.length, 2);
  assert.equal(normalized[0].x, 0);
  assert.ok(Math.abs(normalized[0].y - 54.5) < 0.01);
  assert.equal(normalized[1].x, 109);
  assert.ok(Math.abs(normalized[1].y - 54.5) < 0.01);
  const resampled = resamplePolyline(normalized, 16);
  assert.equal(resampled.length, 16);
});

runTest('14. Semua 616 kanji (5.480 goresan) di kanjiStrokes.json dapat di-sample & dihitung geometrinya tanpa error', () => {
  const chars = Object.keys(strokesData);
  assert.equal(chars.length, 616);
  let totalStrokes = 0;
  for (const ch of chars) {
    const strokes = strokesData[ch];
    assert.ok(Array.isArray(strokes) && strokes.length > 0, `Empty strokes for ${ch}`);
    for (const d of strokes) {
      totalStrokes++;
      const pts = sampleSvgPath(d, 16);
      assert.equal(pts.length, 16, `Expected 16 points for ${ch}`);
      for (const pt of pts) {
        assert.ok(
          Number.isFinite(pt.x) && Number.isFinite(pt.y),
          `Non-finite point in ${ch}`,
        );
        assert.ok(
          pt.x >= -15 && pt.x <= 125 && pt.y >= -15 && pt.y <= 125,
          `Out-of-range point (${pt.x}, ${pt.y}) in ${ch}`,
        );
      }
      const guide = getSvgPathGuideGeometry(d);
      assert.ok(Number.isFinite(guide.angleDeg) && guide.length > 0);
    }
  }
  assert.equal(totalStrokes, 5480);
});

console.log(`\nSemua ${passed} test strokeMatcher lulus (100%).`);
