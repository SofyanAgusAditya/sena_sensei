export type KanjiStrokeMap = Record<string, string[]>;

let kanjiStrokesCache: KanjiStrokeMap | null = null;
let kanjiStrokesPromise: Promise<KanjiStrokeMap> | null = null;

/**
 * Mengambil cache data urutan goresan KanjiVG bila sudah dimuat.
 */
export function getCachedKanjiStrokes(): KanjiStrokeMap | null {
  return kanjiStrokesCache;
}

/**
 * Memuat `kanjiStrokes.json` secara on-demand dan mereset promise bila gagal
 * agar pemanggilan ulang dapat mencoba memuat ulang saat koneksi pulih.
 */
export function loadKanjiStrokes(): Promise<KanjiStrokeMap> {
  if (kanjiStrokesCache) {
    return Promise.resolve(kanjiStrokesCache);
  }
  if (!kanjiStrokesPromise) {
    kanjiStrokesPromise = import('../data/kanjiStrokes.json')
      .then((mod) => {
        kanjiStrokesCache = mod.default as KanjiStrokeMap;
        return kanjiStrokesCache;
      })
      .catch((err) => {
        kanjiStrokesPromise = null;
        throw err;
      });
  }
  return kanjiStrokesPromise;
}
