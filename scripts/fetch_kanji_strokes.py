#!/usr/bin/env python3
"""
Unduh data path SVG urutan goresan resmi dari repositori KanjiVG
untuk seluruh karakter kanji di src/data/kanji.json, lalu simpan dalam
format JSON ringkas `{ [kanjiChar]: string[] }` di src/data/kanjiStrokes.json.

Atribusi KanjiVG:
Data urutan goresan berasal dari proyek KanjiVG oleh Ulrich Apel
(http://kanjivg.tagaini.net), berlisensi Creative Commons
Attribution-Share Alike 3.0 (CC BY-SA 3.0).
"""

from __future__ import annotations

import concurrent.futures
import json
import re
import sys
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
KANJI_JSON_PATH = ROOT_DIR / "src" / "data" / "kanji.json"
OUTPUT_JSON_PATH = ROOT_DIR / "src" / "data" / "kanjiStrokes.json"

KANJIVG_BASE_URL = "https://raw.githubusercontent.com/KanjiVG/kanjivg/master/kanji"
MAX_WORKERS = 12
REQUEST_TIMEOUT_SEC = 15
MAX_RETRIES = 3
USER_AGENT = "SenaSensei-KanjiVGFetcher/1.0 (+https://github.com/KanjiVG/kanjivg)"

STROKE_ID_SUFFIX_RE = re.compile(r"-s(\d+)$")


def parse_kanjivg_strokes(svg_text: str) -> list[str]:
    """Ekstrak daftar atribut `d` path SVG sesuai urutan goresan KanjiVG."""
    root = ET.fromstring(svg_text)

    # Prioritaskan grup StrokePaths resmi KanjiVG agar elemen lain (jika ada) terabaikan.
    stroke_container: ET.Element | None = None
    for elem in root.iter():
        elem_id = elem.attrib.get("id", "")
        if elem.tag.endswith("g") and elem_id.startswith("kvg:StrokePaths_"):
            stroke_container = elem
            break

    search_root = stroke_container if stroke_container is not None else root

    raw_paths: list[tuple[int, str, str]] = []
    for idx, elem in enumerate(search_root.iter()):
        if not elem.tag.endswith("path"):
            continue
        d_val = (elem.attrib.get("d") or "").strip()
        if not d_val:
            continue
        path_id = elem.attrib.get("id", "")
        raw_paths.append((idx, path_id, d_val))

    if not raw_paths:
        raise ValueError("Tidak ditemukan elemen <path> dengan atribut d yang valid")

    parsed_indices: list[tuple[int, str]] = []
    all_have_suffix = True
    for _, path_id, d_val in raw_paths:
        match = STROKE_ID_SUFFIX_RE.search(path_id)
        if match:
            parsed_indices.append((int(match.group(1)), d_val))
        else:
            all_have_suffix = False
            break

    if all_have_suffix and parsed_indices:
        parsed_indices.sort(key=lambda item: item[0])
        return [d_val for _, d_val in parsed_indices]

    return [d_val for _, _, d_val in raw_paths]


def fetch_kanji_strokes(char: str) -> tuple[str, list[str] | None, str | None]:
    """Unduh dan parse file SVG KanjiVG untuk satu karakter kanji."""
    hex5 = f"{ord(char):05x}"
    url = f"{KANJIVG_BASE_URL}/{hex5}.svg"
    headers = {"User-Agent": USER_AGENT}

    last_error: str | None = None
    for attempt in range(MAX_RETRIES):
        req = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT_SEC) as resp:
                svg_bytes = resp.read()
            svg_text = svg_bytes.decode("utf-8")
            strokes = parse_kanjivg_strokes(svg_text)
            if not strokes:
                raise ValueError("Daftar goresan kosong")
            return char, strokes, None
        except urllib.error.HTTPError as exc:
            last_error = f"HTTP {exc.code} ({url})"
            if exc.code == 404:
                break
        except (urllib.error.URLError, TimeoutError, ET.ParseError, ValueError) as exc:
            last_error = f"{type(exc).__name__}: {exc}"

        if attempt < MAX_RETRIES - 1:
            time.sleep(0.8 * (2**attempt))

    return char, None, last_error


def main() -> int:
    if not KANJI_JSON_PATH.exists():
        print(f"Error: berkas sumber tidak ditemukan: {KANJI_JSON_PATH}", file=sys.stderr)
        return 1

    with KANJI_JSON_PATH.open("r", encoding="utf-8") as fh:
        kanji_entries = json.load(fh)

    ordered_chars: list[str] = []
    seen: set[str] = set()
    for entry in kanji_entries:
        ch = entry.get("character", "")
        if ch and ch not in seen:
            seen.add(ch)
            ordered_chars.append(ch)

    total = len(ordered_chars)
    print(f"Membaca {total} karakter kanji dari {KANJI_JSON_PATH.relative_to(ROOT_DIR)}...")
    print(f"Mengunduh SVG KanjiVG menggunakan {MAX_WORKERS} worker paralel...")

    fetched_map: dict[str, list[str]] = {}
    failures: list[tuple[str, str]] = []

    with concurrent.futures.ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
        for char, strokes, err in executor.map(fetch_kanji_strokes, ordered_chars):
            if strokes is not None:
                fetched_map[char] = strokes
            else:
                failures.append((char, err or "Kesalahan tidak diketahui"))

    ordered_result = {
        char: fetched_map[char] for char in ordered_chars if char in fetched_map
    }

    OUTPUT_JSON_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT_JSON_PATH.open("w", encoding="utf-8") as fh:
        json.dump(ordered_result, fh, ensure_ascii=False, separators=(",", ":"))

    success_count = len(ordered_result)
    success_pct = (success_count / total * 100.0) if total else 0.0
    total_strokes = sum(len(paths) for paths in ordered_result.values())
    file_size_bytes = OUTPUT_JSON_PATH.stat().st_size
    file_size_kb = file_size_bytes / 1024.0

    print("\n=== LAPORAN KANJIVG ===")
    print(f"Total kanji sumber : {total}")
    print(f"Berhasil diunduh   : {success_count}/{total} ({success_pct:.1f}%)")
    print(f"Total goresan SVG  : {total_strokes}")
    print(
        f"File output        : {OUTPUT_JSON_PATH.relative_to(ROOT_DIR)} "
        f"({file_size_bytes:,} bytes / {file_size_kb:.2f} KB)"
    )

    if failures:
        print(f"Gagal/tidak ada    : {len(failures)} kanji")
        for ch, reason in failures:
            print(f"  - {ch} (U+{ord(ch):04X}): {reason}")
    else:
        print("Gagal/tidak ada    : 0 kanji")

    return 0 if success_count > 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
