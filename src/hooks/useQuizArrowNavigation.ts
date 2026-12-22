import { useEffect, useRef } from 'react';

interface UseQuizArrowNavigationOptions {
  enabled: boolean;
  canGoPrev: boolean;
  canGoNext: boolean;
  onPrev: () => void;
  onNext: () => void;
}

function isEditableElement(target: EventTarget | Element | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable ||
    Boolean(target.closest('input, textarea, select, [contenteditable="true"]'))
  );
}

/**
 * Enables ArrowLeft/ArrowRight keyboard navigation during an active quiz
 * when focus is not inside an editable form element.
 */
export function useQuizArrowNavigation({
  enabled,
  canGoPrev,
  canGoNext,
  onPrev,
  onNext,
}: UseQuizArrowNavigationOptions): void {
  const latestRef = useRef({ canGoPrev, canGoNext, onPrev, onNext });

  useEffect(() => {
    latestRef.current = { canGoPrev, canGoNext, onPrev, onNext };
  }, [canGoPrev, canGoNext, onPrev, onNext]);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey
      ) {
        return;
      }

      if (
        isEditableElement(event.target) ||
        isEditableElement(document.activeElement)
      ) {
        return;
      }

      if (event.key === 'ArrowLeft') {
        if (latestRef.current.canGoPrev) {
          event.preventDefault();
          latestRef.current.onPrev();
        }
      } else if (event.key === 'ArrowRight') {
        if (latestRef.current.canGoNext) {
          event.preventDefault();
          latestRef.current.onNext();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [enabled]);
}
