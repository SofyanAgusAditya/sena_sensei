import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Volume2, X } from 'lucide-react';
import {
  MISSING_JA_VOICE_SHORT_TIP,
  getJapaneseVoiceState,
  isSpeechSupported,
  resolveSpeechText,
  speakJapanese,
  subscribeJapaneseVoices,
} from '../utils/speech';

interface SpeakButtonProps {
  text: string;
  furigana?: string;
  rate?: number;
  voiceURI?: string;
  label?: string;
  size?: 'sm' | 'md';
  variant?: 'subtle' | 'teal';
  className?: string;
}

export function SpeakButton({
  text,
  furigana,
  rate = 0.95,
  voiceURI,
  label,
  size = 'sm',
  variant = 'subtle',
  className = '',
}: SpeakButtonProps) {
  const [speaking, setSpeaking] = useState(false);
  const [showVoiceTip, setShowVoiceTip] = useState(false);
  const tipTimerRef = useRef<number | null>(null);
  const supported = isSpeechSupported();
  const voiceState = useSyncExternalStore(
    subscribeJapaneseVoices,
    getJapaneseVoiceState,
    getJapaneseVoiceState,
  );
  const missingJaVoice =
    supported && voiceState.voicesReady && !voiceState.hasJapaneseVoice;
  const speechText = resolveSpeechText(furigana, text);

  useEffect(() => {
    return () => {
      if (tipTimerRef.current !== null) {
        window.clearTimeout(tipTimerRef.current);
      }
    };
  }, []);

  const dismissTip = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (tipTimerRef.current !== null) {
      window.clearTimeout(tipTimerRef.current);
      tipTimerRef.current = null;
    }
    setShowVoiceTip(false);
  };

  const handlePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!supported) return;

    if (missingJaVoice) {
      setShowVoiceTip(true);
      if (tipTimerRef.current !== null) {
        window.clearTimeout(tipTimerRef.current);
      }
      tipTimerRef.current = window.setTimeout(() => {
        tipTimerRef.current = null;
        setShowVoiceTip(false);
      }, 6000);
    }

    speakJapanese(speechText, {
      rate,
      voiceURI,
      onStart: () => setSpeaking(true),
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  const sizeClass =
    size === 'md'
      ? label
        ? 'min-h-[44px] px-3.5 py-2 text-xs font-semibold gap-1.5'
        : 'w-11 h-11 min-w-[44px] min-h-[44px]'
      : label
        ? 'min-h-[44px] px-3 py-2 text-xs font-medium gap-1.5'
        : 'w-11 h-11 min-w-[44px] min-h-[44px]';

  const variantClass =
    variant === 'teal'
      ? speaking
        ? 'bg-[#00897B] text-white shadow-sm ring-2 ring-[#00BFA6]/40'
        : 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white shadow-xs hover:brightness-105'
      : speaking
        ? 'bg-[#E0F7FA] text-[#00897B] border-[#00BFA6] dark:bg-teal-950/60 dark:text-teal-300 dark:border-teal-600'
        : 'bg-slate-50 text-slate-600 border-[#E2E8F0] hover:bg-teal-50 hover:text-[#00897B] hover:border-teal-200 dark:bg-slate-700/60 dark:text-slate-300 dark:border-slate-600 dark:hover:bg-teal-950/50 dark:hover:text-teal-300';

  const titleText = !supported
    ? 'Web Speech API tidak tersedia di browser ini'
    : missingJaVoice
      ? MISSING_JA_VOICE_SHORT_TIP
      : 'Dengarkan pelafalan bahasa Jepang (ja-JP)';

  return (
    <span className="relative inline-flex shrink-0">
      <button
        type="button"
        onClick={handlePlay}
        disabled={!supported}
        aria-label={label ? `${label}: ${text}` : `Putar suara ${text}`}
        title={titleText}
        className={`relative inline-flex items-center justify-center rounded-xl border border-transparent transition-all active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed shrink-0 ${
          variant === 'subtle' ? 'border' : ''
        } ${sizeClass} ${variantClass} ${className}`}
      >
        <Volume2
          className={`${size === 'md' ? 'w-4 h-4' : 'w-4 h-4'} ${speaking ? 'animate-pulse' : ''}`}
        />
        {label && <span>{label}</span>}
        {missingJaVoice && (
          <span
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-400 ring-2 ring-white dark:ring-slate-800"
          />
        )}
      </button>

      {missingJaVoice && showVoiceTip && (
        <div
          role="status"
          onClick={(e) => e.stopPropagation()}
          className="absolute right-0 top-full mt-1.5 z-40 w-60 max-w-[calc(100vw-2rem)] rounded-xl bg-amber-50 dark:bg-slate-800 border border-amber-300 dark:border-amber-700 p-2.5 shadow-lg text-left"
        >
          <div className="flex items-start gap-2">
            <p className="text-[11px] leading-relaxed font-medium text-amber-900 dark:text-amber-200 flex-1">
              {MISSING_JA_VOICE_SHORT_TIP}
            </p>
            <button
              type="button"
              onClick={dismissTip}
              aria-label="Tutup info suara"
              className="min-w-[44px] min-h-[44px] -m-2.5 rounded-xl text-amber-700 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-slate-700 flex items-center justify-center shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </span>
  );
}
