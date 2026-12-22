import { ChevronLeft, ChevronRight, Eye, Lightbulb } from 'lucide-react';

export interface QuizFooterProps {
  currentIndex: number;
  highestIndex: number;
  totalQuestions: number;
  isChecked: boolean;
  isReviewing: boolean;
  canCheck?: boolean;
  instantCheckMode?: boolean;
  showHint?: boolean;
  onToggleHint?: () => void;
  onPrev: () => void;
  onNext: () => void;
  onJumpToActive: () => void;
  onCheckOrNext: () => void;
  finishLabel?: string;
}

/**
 * Badge displayed above a previously checked question card in read-only review mode.
 */
export function QuizReviewBadge({ questionNumber }: { questionNumber: number }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-between gap-2"
    >
      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-extrabold bg-sky-50 dark:bg-sky-950/60 border border-sky-200 dark:border-sky-800/80 text-sky-700 dark:text-sky-300 shadow-2xs">
        <Eye className="w-3.5 h-3.5 shrink-0" />
        <span>Meninjau Soal #{questionNumber}</span>
      </span>
      <span className="text-[11px] font-semibold text-slate-400 dark:text-slate-500">
        Hanya baca
      </span>
    </div>
  );
}

/**
 * Fixed bottom quiz footer with backward/forward navigation, optional hint toggle,
 * and primary check/next/jump action button.
 */
export function QuizFooter({
  currentIndex,
  highestIndex,
  totalQuestions,
  isChecked,
  isReviewing,
  canCheck = false,
  instantCheckMode = false,
  showHint = false,
  onToggleHint,
  onPrev,
  onNext,
  onJumpToActive,
  onCheckOrNext,
  finishLabel,
}: QuizFooterProps) {
  const canGoPrev = currentIndex > 0;
  const canGoNext = currentIndex < highestIndex;

  const navBtnClass =
    'w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl border border-[#E2E8F0] dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:border-[#00BFA6] hover:text-[#00897B] dark:hover:border-teal-600 dark:hover:text-[#00BFA6] flex items-center justify-center transition-all active:scale-95 disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:border-[#E2E8F0] dark:disabled:hover:border-slate-700 disabled:hover:text-slate-700 dark:disabled:hover:text-slate-200 disabled:active:scale-100 shrink-0';

  const primaryLabel = instantCheckMode
    ? currentIndex + 1 < totalQuestions
      ? 'Lanjut →'
      : (finishLabel ?? 'Selesai')
    : !isChecked
      ? 'Periksa'
      : currentIndex + 1 < totalQuestions
        ? 'Lanjut →'
        : (finishLabel ?? 'Selesai');

  return (
    <footer className="fixed bottom-0 inset-x-0 md:left-64 z-40 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-[#E2E8F0] dark:border-slate-800 pb-[env(safe-area-inset-bottom)]">
      <div className="max-w-2xl mx-auto px-3 sm:px-4 md:px-8 py-2.5 sm:py-3 flex items-center justify-between gap-1.5 sm:gap-2">
        <div className="inline-flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            disabled={!canGoPrev}
            onClick={onPrev}
            aria-label="Soal sebelumnya"
            title={canGoPrev ? 'Soal sebelumnya (←)' : 'Sudah di soal pertama'}
            className={navBtnClass}
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          <span className="text-[11px] sm:text-xs font-bold text-slate-600 dark:text-slate-300 tabular-nums whitespace-nowrap px-0.5 sm:px-1 text-center select-none">
            Soal {currentIndex + 1}/{totalQuestions}
          </span>

          <button
            type="button"
            disabled={!canGoNext}
            onClick={onNext}
            aria-label="Soal berikutnya"
            title={
              canGoNext
                ? 'Soal berikutnya (→)'
                : 'Periksa soal aktif untuk membuka soal berikutnya'
            }
            className={navBtnClass}
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        {onToggleHint && !isReviewing && (
          <button
            type="button"
            onClick={onToggleHint}
            aria-label="Petunjuk"
            className={`min-w-[44px] min-h-[44px] inline-flex items-center justify-center gap-1.5 px-2.5 min-[440px]:px-3.5 sm:px-4 py-2 rounded-full text-xs font-bold border transition-colors shrink-0 ${
              showHint
                ? 'bg-amber-100 border-amber-300 text-amber-800 dark:bg-amber-950/60 dark:border-amber-700 dark:text-amber-300'
                : 'bg-slate-50 border-[#E2E8F0] text-slate-600 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'
            }`}
          >
            <Lightbulb className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-amber-500 shrink-0" />
            <span className="hidden min-[440px]:inline">Petunjuk</span>
          </button>
        )}

        {isReviewing ? (
          <button
            type="button"
            onClick={onJumpToActive}
            className="min-h-[44px] px-3.5 sm:px-5 py-2.5 rounded-full bg-[#00796B] hover:bg-[#00695C] text-white font-extrabold text-[11px] sm:text-xs whitespace-nowrap shadow-sm active:scale-95 transition-all shrink-0"
          >
            Kembali ke Soal #{highestIndex + 1}
          </button>
        ) : (
          <button
            type="button"
            disabled={instantCheckMode ? !isChecked : !isChecked && !canCheck}
            onClick={onCheckOrNext}
            className="min-h-[44px] px-4 sm:px-6 py-2.5 rounded-full bg-[#00796B] hover:bg-[#00695C] text-white font-extrabold text-xs whitespace-nowrap shadow-sm active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed transition-all shrink-0"
          >
            {primaryLabel}
          </button>
        )}
      </div>
    </footer>
  );
}
