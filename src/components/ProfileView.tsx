import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import {
  AlertCircle,
  ArrowUpCircle,
  Award,
  BarChart3,
  Camera,
  CheckCircle2,
  ChevronRight,
  Download,
  Edit3,
  Eye,
  Flame,
  Info,
  Loader2,
  Moon,
  RefreshCw,
  Share2,
  Sun,
  Trash2,
  Upload,
  Vibrate,
  Volume2,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { APP_NAME, APP_VERSION } from '../constants/appVersion';
import type { PwaUpdateController } from '../hooks/usePwaUpdate';
import type { UserProgress } from '../types/learning';
import {
  loadAvatarImageFile,
  type LoadedAvatarImage,
} from '../utils/avatarImage';
import { triggerHaptic } from '../utils/haptic';
import {
  MISSING_JA_VOICE_HINT,
  getJapaneseVoiceState,
  speakJapanese,
  subscribeJapaneseVoices,
} from '../utils/speech';
import {
  DAILY_NEW_CARD_LIMIT_OPTIONS,
  MAX_REVIEW_PER_SESSION_OPTIONS,
  formatBackupDateId,
  getLocalDateString,
  getNewCardsIntroducedToday,
} from '../utils/storage';
import { AvatarCropModal } from './AvatarCropModal';

interface ProfileViewProps {
  progress: UserProgress;
  leechCount?: number;
  onOpenStats: () => void;
  onSetDarkMode: (dark: boolean) => void;
  onSetShowFurigana: (show: boolean) => void;
  onSetSpeechRate: (rate: number) => void;
  onSetPreferredVoiceURI: (voiceURI?: string) => void;
  onSetHapticEnabled: (enabled: boolean) => void;
  onSetDailyNewCardLimit: (limit: number | null) => void;
  onSetMaxReviewPerSession: (limit: number | null) => void;
  onSetUserName: (name: string) => void;
  onSetAvatarDataUrl: (avatarDataUrl?: string) => void;
  onExportBackup: () => string;
  onMarkBackupCompleted: () => void;
  onImportBackup: (raw: string) => { ok: true } | { ok: false; error: string };
  onResetProgress: () => void;
  pwaUpdate: PwaUpdateController;
  scrollToBackup?: boolean;
  onDidScrollToBackup?: () => void;
}

function getRankTitle(xp: number): string {
  if (xp >= 500) return 'Senpai Minna';
  if (xp >= 200) return 'Petualang Kanji';
  if (xp >= 60) return 'Pembelajar Aktif';
  return 'Pemula Nihongo (N5)';
}

export function ProfileView({
  progress,
  leechCount = 0,
  onOpenStats,
  onSetDarkMode,
  onSetShowFurigana,
  onSetSpeechRate,
  onSetPreferredVoiceURI,
  onSetHapticEnabled,
  onSetDailyNewCardLimit,
  onSetMaxReviewPerSession,
  onSetUserName,
  onSetAvatarDataUrl,
  onExportBackup,
  onMarkBackupCompleted,
  onImportBackup,
  onResetProgress,
  pwaUpdate,
  scrollToBackup = false,
  onDidScrollToBackup,
}: ProfileViewProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);
  const backupSectionRef = useRef<HTMLElement>(null);
  const voiceState = useSyncExternalStore(
    subscribeJapaneseVoices,
    getJapaneseVoiceState,
    getJapaneseVoiceState,
  );
  const canUseWebShare =
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    typeof File !== 'undefined';
  const avatarPreviewTitleId = useId();
  const [editingName, setEditingName] = useState(false);
  const [nameInput, setNameInput] = useState(progress.userName);
  const [isProcessingAvatar, setIsProcessingAvatar] = useState(false);
  const [showAvatarPreview, setShowAvatarPreview] = useState(false);
  const [pendingAvatar, setPendingAvatar] = useState<LoadedAvatarImage | null>(
    null,
  );
  const pendingAvatarRef = useRef<LoadedAvatarImage | null>(null);
  const [avatarFeedback, setAvatarFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const minna1Done = progress.completedChapters.filter(
    (c) => c >= 1 && c <= 25,
  ).length;
  const minna2Done = progress.completedChapters.filter(
    (c) => c >= 26 && c <= 50,
  ).length;
  const totalSessionsDone =
    progress.completedChoukaiIds.length + progress.completedDokkaiIds.length;
  const newCardsToday = getNewCardsIntroducedToday(progress);
  const isAvatarPreviewOpen =
    showAvatarPreview && Boolean(progress.avatarDataUrl);

  const initials =
    progress.userName
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase() ?? '')
      .join('') || 'PN';

  useEffect(() => {
    return () => {
      if (pendingAvatarRef.current) {
        URL.revokeObjectURL(pendingAvatarRef.current.objectUrl);
        pendingAvatarRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!isAvatarPreviewOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowAvatarPreview(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isAvatarPreviewOpen]);

  useEffect(() => {
    if (!scrollToBackup) return;
    backupSectionRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
    onDidScrollToBackup?.();
  }, [onDidScrollToBackup, scrollToBackup]);

  const resetAvatarInput = () => {
    if (avatarInputRef.current) {
      avatarInputRef.current.value = '';
    }
  };

  const closeCropModal = () => {
    if (pendingAvatarRef.current) {
      URL.revokeObjectURL(pendingAvatarRef.current.objectUrl);
      pendingAvatarRef.current = null;
    }
    setPendingAvatar(null);
    resetAvatarInput();
  };

  const handleSaveName = () => {
    onSetUserName(nameInput);
    setEditingName(false);
  };

  const handleAvatarChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setAvatarFeedback(null);
    setIsProcessingAvatar(true);
    try {
      const loaded = await loadAvatarImageFile(file);
      if (pendingAvatarRef.current) {
        URL.revokeObjectURL(pendingAvatarRef.current.objectUrl);
      }
      pendingAvatarRef.current = loaded;
      setShowAvatarPreview(false);
      setPendingAvatar(loaded);
    } catch (err) {
      resetAvatarInput();
      setAvatarFeedback({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Gagal membaca file gambar. Pastikan file tidak rusak dan coba pilih foto lain.',
      });
    } finally {
      setIsProcessingAvatar(false);
    }
  };

  const handleConfirmAvatarCrop = (dataUrl: string) => {
    onSetAvatarDataUrl(dataUrl);
    closeCropModal();
    setAvatarFeedback({
      type: 'success',
      text: 'Foto profil berhasil diperbarui!',
    });
  };

  const handleExport = async () => {
    const json = onExportBackup();
    const filename = `sena-sensei-backup-${getLocalDateString()}.json`;

    if (canUseWebShare) {
      try {
        const file = new File([json], filename, { type: 'application/json' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: 'Backup Progres セナ先生 (Sena Sensei)',
            text: 'File backup progres belajar セナ先生 (Sena Sensei).',
            files: [file],
          });
          onMarkBackupCompleted();
          setStatusMessage({
            type: 'success',
            text: 'Backup data JSON berhasil dibagikan!',
          });
          return;
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        // Fallback to standard JSON download if share fails
      }
    }

    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onMarkBackupCompleted();
    setStatusMessage({
      type: 'success',
      text: 'Backup data JSON berhasil diunduh.',
    });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    try {
      const content = await file.text();
      const res = onImportBackup(content);
      if (res.ok) {
        setStatusMessage({
          type: 'success',
          text: 'Data progres belajar berhasil dipulihkan!',
        });
      } else {
        setStatusMessage({ type: 'error', text: res.error });
      }
    } catch {
      setStatusMessage({
        type: 'error',
        text: 'Gagal membaca file backup yang dipilih.',
      });
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <header>
        <h1 className="text-lg font-extrabold text-slate-900 dark:text-slate-100">
          Profil &amp; Pengaturan
        </h1>
      </header>

      {/* Profile Card */}
      <section className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 flex items-center gap-4 shadow-2xs">
        <div className="relative shrink-0">
          {progress.avatarDataUrl ? (
            <button
              type="button"
              onClick={() => setShowAvatarPreview(true)}
              aria-label={`Lihat foto profil ${progress.userName}`}
              title="Lihat foto profil"
              className="block rounded-2xl cursor-pointer hover:brightness-95 active:scale-95 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00BFA6] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-800"
            >
              <img
                src={progress.avatarDataUrl}
                alt={`Foto profil ${progress.userName}`}
                className="w-16 h-16 rounded-2xl object-cover shadow-xs ring-2 ring-[#00BFA6]/25 bg-white"
              />
            </button>
          ) : (
            <button
              type="button"
              disabled={isProcessingAvatar}
              onClick={() => avatarInputRef.current?.click()}
              aria-label="Pilih foto profil"
              title="Pilih foto profil"
              className="block rounded-2xl cursor-pointer hover:brightness-95 active:scale-95 transition-all disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00BFA6] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-800"
            >
              <div className="w-16 h-16 rounded-2xl bg-linear-to-br from-[#00BFA6] to-[#00897B] text-white font-extrabold text-lg flex items-center justify-center shadow-xs">
                {initials}
              </div>
            </button>
          )}
          <button
            type="button"
            disabled={isProcessingAvatar}
            onClick={(e) => {
              e.stopPropagation();
              avatarInputRef.current?.click();
            }}
            aria-label="Ubah foto profil"
            title="Ubah foto profil"
            className="absolute -bottom-1.5 -right-1.5 z-10 w-7 h-7 rounded-full bg-white dark:bg-slate-900 border border-[#E2E8F0] dark:border-slate-700 text-[#00897B] dark:text-[#00BFA6] shadow-sm flex items-center justify-center hover:scale-105 active:scale-95 transition-transform disabled:opacity-50"
          >
            <Camera className="w-3.5 h-3.5" />
          </button>
          <input
            id="profile-avatar-upload"
            name="avatarFile"
            aria-label="Unggah foto profil"
            ref={avatarInputRef}
            type="file"
            accept="image/*"
            onChange={handleAvatarChange}
            className="hidden"
          />
        </div>

        <div className="flex-1 min-w-0">
          {editingName ? (
            <div className="flex items-center gap-2">
              <input
                id="profile-name-input"
                name="userName"
                aria-label="Nama pengguna"
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                maxLength={40}
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-900 border border-[#00BFA6] text-sm font-semibold text-slate-900 dark:text-slate-100 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSaveName}
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-[#00897B] text-white text-xs font-bold shrink-0"
              >
                Simpan
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900 dark:text-slate-100 truncate">
                {progress.userName}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setNameInput(progress.userName);
                  setEditingName(true);
                }}
                aria-label="Ubah nama"
                className="text-slate-400 hover:text-[#00897B]"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <div className="flex items-center gap-1.5 mt-1">
            <Award className="w-3.5 h-3.5 text-[#00897B] dark:text-[#00BFA6]" />
            <span className="text-xs font-semibold text-[#00897B] dark:text-[#00BFA6]">
              {getRankTitle(progress.xp)}
            </span>
          </div>

          <div className="flex items-center gap-2 flex-wrap mt-2.5">
            <button
              type="button"
              disabled={isProcessingAvatar}
              onClick={() => avatarInputRef.current?.click()}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-teal-50 dark:bg-teal-950/60 border border-teal-200/80 dark:border-teal-800 text-[#00897B] dark:text-[#00BFA6] text-xs font-bold hover:brightness-95 active:scale-95 transition-all disabled:opacity-50"
            >
              <Camera className="w-3.5 h-3.5" />
              <span>{isProcessingAvatar ? 'Memproses...' : 'Ubah Foto'}</span>
            </button>
            {progress.avatarDataUrl && (
              <button
                type="button"
                disabled={isProcessingAvatar}
                onClick={() => {
                  setShowAvatarPreview(false);
                  onSetAvatarDataUrl(undefined);
                  setAvatarFeedback({
                    type: 'success',
                    text: 'Foto profil dihapus. Kembali ke avatar inisial.',
                  });
                }}
                className="min-h-[44px] inline-flex items-center gap-1 px-3.5 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200/80 dark:border-rose-800 text-rose-600 dark:text-rose-400 text-xs font-bold hover:brightness-95 active:scale-95 transition-all disabled:opacity-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Hapus Foto</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {avatarFeedback && (
        <div
          className={`rounded-2xl px-3.5 py-2.5 text-xs font-semibold border ${
            avatarFeedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          {avatarFeedback.text}
        </div>
      )}

      {/* Learning Stats Grid */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
          Statistik Belajar
        </h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-3.5">
            <div className="flex items-center gap-2 text-amber-500">
              <Zap className="w-4 h-4 fill-amber-500" />
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Total XP
              </span>
            </div>
            <p className="text-xl font-extrabold text-slate-900 dark:text-slate-100 mt-1">
              {progress.xp}
            </p>
          </div>

          <div className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-3.5">
            <div className="flex items-center gap-2 text-orange-500">
              <Flame className="w-4 h-4 fill-orange-500" />
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Streak Harian
              </span>
            </div>
            <p className="text-xl font-extrabold text-slate-900 dark:text-slate-100 mt-1">
              {progress.streak} Hari
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Terpanjang: {Math.max(progress.longestStreak, progress.streak)}{' '}
              hari
            </p>
          </div>

          <div className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-3.5">
            <div className="flex items-center gap-2 text-emerald-500">
              <CheckCircle2 className="w-4 h-4" />
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Bab Selesai
              </span>
            </div>
            <p className="text-xl font-extrabold text-slate-900 dark:text-slate-100 mt-1">
              {progress.completedChapters.length}/50
            </p>
          </div>

          <div className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-3.5">
            <div className="flex items-center gap-2 text-sky-500">
              <Volume2 className="w-4 h-4" />
              <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Sesi Latihan
              </span>
            </div>
            <p className="text-xl font-extrabold text-slate-900 dark:text-slate-100 mt-1">
              {totalSessionsDone} Selesai
            </p>
          </div>
        </div>

        {/* Minna 1 & 2 Bars */}
        <div className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3">
          <div className="space-y-1">
            <div className="flex justify-between text-xs font-semibold">
              <span className="text-slate-700 dark:text-slate-200">
                Minna no Nihongo 1 (Bab 1–25)
              </span>
              <span className="text-[#00897B] dark:text-[#00BFA6]">
                {minna1Done}/25
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-700 overflow-hidden">
              <div
                className="h-full rounded-full bg-linear-to-r from-[#00BFA6] to-[#00897B]"
                style={{ width: `${(minna1Done / 25) * 100}%` }}
              />
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-xs font-semibold">
              <span className="text-slate-700 dark:text-slate-200">
                Minna no Nihongo 2 (Bab 26–50)
              </span>
              <span className="text-sky-600 dark:text-sky-400">
                {minna2Done}/25
              </span>
            </div>
            <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-700 overflow-hidden">
              <div
                className="h-full rounded-full bg-sky-500"
                style={{ width: `${(minna2Done / 25) * 100}%` }}
              />
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenStats}
          className="min-h-[48px] w-full bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 hover:border-teal-300 dark:hover:border-teal-700 rounded-2xl px-4 py-3 flex items-center justify-between gap-3 shadow-2xs active:scale-[0.99] transition-all"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-[#00897B] dark:text-[#00BFA6] flex items-center justify-center shrink-0">
              <BarChart3 className="w-4 h-4" />
            </span>
            <div className="text-left min-w-0">
              <p className="text-xs font-extrabold text-slate-900 dark:text-slate-100 truncate">
                Lihat Statistik Belajar Lengkap
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2 leading-snug">
                Kalender aktivitas, akurasi, tahap SRS &amp; kartu bandel
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {leechCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300 text-[10px] font-extrabold">
                {leechCount} Bandel
              </span>
            )}
            <ChevronRight className="w-4 h-4 text-slate-400" />
          </div>
        </button>
      </section>

      {/* Display & Audio Settings */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
          Preferensi Tampilan &amp; Suara
        </h2>
        <div className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl divide-y divide-slate-100 dark:divide-slate-700/80">
          {/* Dark Mode Toggle */}
          <div className="p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-700 dark:text-amber-300 flex items-center justify-center">
                {progress.darkMode ? (
                  <Moon className="w-4 h-4" />
                ) : (
                  <Sun className="w-4 h-4" />
                )}
              </div>
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Dark Mode
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {progress.darkMode ? 'Tema gelap aktif' : 'Tema terang aktif (default)'}
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={progress.darkMode}
              onClick={() => onSetDarkMode(!progress.darkMode)}
              className={`relative w-12 h-7 rounded-full transition-colors ${
                progress.darkMode
                  ? 'bg-[#00BFA6]'
                  : 'bg-slate-300 dark:bg-slate-600'
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                  progress.darkMode ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Furigana Default Toggle */}
          <div className="p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-[#00897B] dark:text-[#00BFA6] flex items-center justify-center">
                <Eye className="w-4 h-4" />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Tampilkan Furigana
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Tampilkan cara baca hiragana di materi
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={progress.showFurigana}
              onClick={() => onSetShowFurigana(!progress.showFurigana)}
              className={`relative w-12 h-7 rounded-full transition-colors ${
                progress.showFurigana
                  ? 'bg-[#00BFA6]'
                  : 'bg-slate-300 dark:bg-slate-600'
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                  progress.showFurigana ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          {/* Speech Speed & Japanese Voice Selection */}
          <div className="p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Kecepatan Suara (ja-JP)
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Atur tempo pelafalan Web Speech API
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  speakJapanese(
                    'おはようございます。にほんごをべんきょうしましょう。',
                    {
                      rate: progress.speechRate,
                      voiceURI: progress.preferredVoiceURI,
                    },
                  )
                }
                className="min-h-[44px] px-3.5 py-2 rounded-xl bg-teal-50 dark:bg-teal-950/60 text-[#00897B] dark:text-[#00BFA6] text-xs font-bold shrink-0"
              >
                Tes Suara
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {[
                { label: 'Lambat (0.75x)', rate: 0.75 },
                { label: 'Normal (0.95x)', rate: 0.95 },
                { label: 'Cepat (1.1x)', rate: 1.1 },
              ].map((opt) => (
                <button
                  key={opt.rate}
                  type="button"
                  onClick={() => onSetSpeechRate(opt.rate)}
                  className={`min-h-[44px] py-2 px-2 rounded-xl text-[11px] font-bold border transition-all ${
                    Math.abs(progress.speechRate - opt.rate) < 0.05
                      ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white border-transparent'
                      : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {!voiceState.supported ? (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 px-3 py-2.5 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                <Info className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>
                  Browser ini tidak mendukung pemutaran suara Web Speech API.
                </span>
              </div>
            ) : voiceState.voicesReady && !voiceState.hasJapaneseVoice ? (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 px-3 py-2.5 flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                <Info className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <span>{MISSING_JA_VOICE_HINT}</span>
              </div>
            ) : voiceState.voices.length > 1 ? (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-700/70 space-y-1.5">
                <label
                  htmlFor="ja-voice-select"
                  className="block text-xs font-bold text-slate-800 dark:text-slate-100"
                >
                  Pilihan Suara Jepang (ja-JP)
                </label>
                <select
                  id="ja-voice-select"
                  value={
                    voiceState.voices.some(
                      (v) => v.voiceURI === progress.preferredVoiceURI,
                    )
                      ? (progress.preferredVoiceURI ?? '')
                      : ''
                  }
                  onChange={(e) =>
                    onSetPreferredVoiceURI(e.target.value || undefined)
                  }
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-900 border border-[#E2E8F0] dark:border-slate-700 text-xs font-semibold text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-[#00BFA6]/50 focus:border-[#00BFA6]"
                >
                  <option value="">Otomatis (Default Sistem)</option>
                  {voiceState.voices.map((voice) => (
                    <option key={voice.voiceURI} value={voice.voiceURI}>
                      {voice.name} ({voice.lang}
                      {voice.localService ? ' • Offline' : ''})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              voiceState.voices.length === 1 && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Suara aktif: {voiceState.voices[0].name} (
                  {voiceState.voices[0].lang})
                </p>
              )
            )}
          </div>

          {/* Haptic Feedback Toggle */}
          <div className="p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-purple-50 dark:bg-purple-950/60 text-purple-600 dark:text-purple-300 flex items-center justify-center shrink-0">
                <Vibrate className="w-4 h-4" />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Efek Getar (Haptic)
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Getaran singkat saat jawaban benar atau salah
                </p>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={progress.hapticEnabled}
              onClick={() => {
                const next = !progress.hapticEnabled;
                onSetHapticEnabled(next);
                if (next) {
                  triggerHaptic('light', true);
                }
              }}
              className={`relative w-12 h-7 rounded-full transition-colors shrink-0 ${
                progress.hapticEnabled
                  ? 'bg-[#00BFA6]'
                  : 'bg-slate-300 dark:bg-slate-600'
              }`}
            >
              <span
                className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-xs transition-transform ${
                  progress.hapticEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>
        </div>
      </section>

      {/* SRS Review Settings */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
          Pengaturan Review SRS
        </h2>
        <div className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl divide-y divide-slate-100 dark:divide-slate-700/80">
          {/* Daily New Card Limit */}
          <div className="p-4 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Kartu baru per hari
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Batasi kartu baru yang diperkenalkan setiap hari
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full bg-teal-50 dark:bg-teal-950/60 text-[#00897B] dark:text-[#00BFA6] text-[11px] font-bold shrink-0">
                {progress.dailyNewCardLimit === null
                  ? `Hari ini: ${newCardsToday}`
                  : `Hari ini: ${newCardsToday}/${progress.dailyNewCardLimit}`}
              </span>
            </div>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {DAILY_NEW_CARD_LIMIT_OPTIONS.map((limit) => {
                const active = progress.dailyNewCardLimit === limit;
                return (
                  <button
                    key={limit === null ? 'unlimited' : limit}
                    type="button"
                    onClick={() => onSetDailyNewCardLimit(limit)}
                    className={`min-h-[44px] py-2 px-2 rounded-xl text-[11px] font-bold border transition-all ${
                      active
                        ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white border-transparent'
                        : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {limit === null ? 'Tanpa batas' : limit}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Max Review Per Session */}
          <div className="p-4 space-y-2.5">
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Maksimal review per sesi
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Batasi jumlah kartu review dalam satu sesi latihan
              </p>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {MAX_REVIEW_PER_SESSION_OPTIONS.map((limit) => {
                const active = progress.maxReviewPerSession === limit;
                return (
                  <button
                    key={limit === null ? 'unlimited' : limit}
                    type="button"
                    onClick={() => onSetMaxReviewPerSession(limit)}
                    className={`min-h-[44px] py-2 px-2 rounded-xl text-[11px] font-bold border transition-all ${
                      active
                        ? 'bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white border-transparent'
                        : 'bg-slate-50 dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {limit === null ? 'Tanpa batas' : `${limit} kartu`}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Backup / Restore JSON */}
      <section ref={backupSectionRef} className="space-y-2.5 scroll-mt-6">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
            Backup &amp; Restore Data (JSON)
          </h2>
          <span
            className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
              progress.lastBackupDate
                ? 'bg-teal-50 dark:bg-teal-950/60 text-[#00897B] dark:text-[#00BFA6]'
                : 'bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
            }`}
          >
            {progress.lastBackupDate
              ? `Backup terakhir: ${formatBackupDateId(progress.lastBackupDate)}`
              : 'Belum pernah backup'}
          </span>
        </div>

        {statusMessage && (
          <div
            className={`rounded-2xl px-3.5 py-2.5 text-xs font-semibold border ${
              statusMessage.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
            }`}
          >
            {statusMessage.text}
          </div>
        )}

        <div className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3">
          <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
            Simpan progres belajar, XP, streak, suara pilihan, dan bookmark ke file JSON agar aman saat berpindah perangkat atau membersihkan cache browser.
          </p>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => void handleExport()}
              className="min-h-[44px] py-2.5 px-3 rounded-xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs active:scale-[0.98] transition-transform"
            >
              {canUseWebShare ? (
                <Share2 className="w-4 h-4" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>Export Backup</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] py-2.5 px-3 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold text-xs flex items-center justify-center gap-1.5 border border-[#E2E8F0] dark:border-slate-600 active:scale-[0.98] transition-transform"
            >
              <Upload className="w-4 h-4" />
              <span>Import JSON</span>
            </button>

            <input
              id="profile-import-json"
              name="backupFile"
              aria-label="Pilih file JSON backup"
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              className="hidden"
            />
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-slate-700/70">
            {confirmReset ? (
              <div className="flex items-center justify-between gap-2 bg-rose-50 dark:bg-rose-950/40 p-2.5 rounded-xl border border-rose-200 dark:border-rose-800">
                <span className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                  Yakin hapus semua progres?
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="min-h-[44px] px-3 py-2 rounded-lg bg-white dark:bg-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onResetProgress();
                      setConfirmReset(false);
                      setStatusMessage({
                        type: 'success',
                        text: 'Progres belajar telah di-reset ke awal.',
                      });
                    }}
                    className="min-h-[44px] px-3 py-2 rounded-lg bg-rose-600 text-white text-xs font-bold"
                  >
                    Reset
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmReset(true)}
                className="min-h-[44px] w-full py-2.5 rounded-xl text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center gap-1.5 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Reset Progres Belajar</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* About & App Update */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-bold text-slate-800 dark:text-slate-200">
          Tentang &amp; Pembaruan Aplikasi
        </h2>

        <div className="bg-white dark:bg-slate-800/90 border border-[#E2E8F0] dark:border-slate-700/80 rounded-2xl p-4 space-y-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={`${import.meta.env.BASE_URL}sena-logo.jpg`}
                alt="Logo セナ先生"
                className="w-11 h-11 rounded-xl object-cover shadow-2xs ring-2 ring-[#00BFA6]/25 bg-white shrink-0"
              />
              <div className="min-w-0">
                <p className="font-jp text-sm font-extrabold text-slate-900 dark:text-slate-100 truncate">
                  {APP_NAME}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                  Aplikasi Belajar Bahasa Jepang
                </p>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-teal-50 dark:bg-teal-950/60 border border-teal-200/80 dark:border-teal-800 text-[#00897B] dark:text-[#00BFA6] text-[11px] font-extrabold tabular-nums shrink-0">
              v{APP_VERSION}
            </span>
          </div>

          {(pwaUpdate.needRefresh ||
            pwaUpdate.statusMessage ||
            pwaUpdate.isUpdating) && (
            <div
              className={`rounded-xl px-3 py-2.5 text-xs font-semibold border flex items-center gap-2 ${
                pwaUpdate.isUpdating || pwaUpdate.checkStatus === 'checking'
                  ? 'bg-slate-50 dark:bg-slate-900/70 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                  : pwaUpdate.needRefresh ||
                      pwaUpdate.checkStatus === 'update-available'
                    ? 'bg-teal-50 dark:bg-teal-950/50 border-teal-200 dark:border-teal-800 text-[#00897B] dark:text-[#00BFA6]'
                    : pwaUpdate.checkStatus === 'up-to-date'
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                      : pwaUpdate.checkStatus === 'offline'
                        ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                        : 'bg-rose-50 dark:bg-rose-950/50 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
              }`}
            >
              {pwaUpdate.isUpdating || pwaUpdate.checkStatus === 'checking' ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0 text-[#00897B] dark:text-[#00BFA6]" />
              ) : pwaUpdate.needRefresh ||
                pwaUpdate.checkStatus === 'update-available' ? (
                <ArrowUpCircle className="w-4 h-4 shrink-0" />
              ) : pwaUpdate.checkStatus === 'up-to-date' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : pwaUpdate.checkStatus === 'offline' ? (
                <WifiOff className="w-4 h-4 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0" />
              )}
              <span>
                {pwaUpdate.isUpdating
                  ? 'Memperbarui aplikasi ke versi terbaru...'
                  : pwaUpdate.statusMessage ?? 'Update tersedia!'}
              </span>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              disabled={
                pwaUpdate.checkStatus === 'checking' || pwaUpdate.isUpdating
              }
              onClick={() => void pwaUpdate.checkForUpdate()}
              className="min-h-[44px] flex-1 py-2.5 px-3.5 rounded-xl bg-slate-100 dark:bg-slate-700 text-slate-800 dark:text-slate-100 font-bold text-xs flex items-center justify-center gap-1.5 border border-[#E2E8F0] dark:border-slate-600 hover:bg-slate-200/75 dark:hover:bg-slate-600/80 active:scale-[0.98] transition-all disabled:opacity-55 disabled:cursor-not-allowed"
            >
              {pwaUpdate.checkStatus === 'checking' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Mengecek...</span>
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4" />
                  <span>Cek Update</span>
                </>
              )}
            </button>

            {pwaUpdate.needRefresh && (
              <button
                type="button"
                disabled={pwaUpdate.isUpdating}
                onClick={() => void pwaUpdate.applyUpdate()}
                className="min-h-[44px] flex-1 py-2.5 px-3.5 rounded-xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white font-bold text-xs flex items-center justify-center gap-1.5 shadow-xs hover:brightness-105 active:scale-[0.98] transition-all disabled:opacity-80 disabled:cursor-wait"
              >
                {pwaUpdate.isUpdating ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Memperbarui...</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4" />
                    <span>Unduh &amp; Pasang Update</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </section>

      {isAvatarPreviewOpen && progress.avatarDataUrl && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={avatarPreviewTitleId}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setShowAvatarPreview(false);
            }
          }}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-md flex flex-col items-center justify-center gap-4 p-5 sm:p-8"
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setShowAvatarPreview(false);
            }}
            aria-label="Tutup pratinjau foto profil"
            title="Tutup"
            className="absolute top-[max(1rem,env(safe-area-inset-top))] right-[max(1rem,env(safe-area-inset-right))] sm:top-6 sm:right-6 w-11 h-11 rounded-full bg-white/15 hover:bg-white/25 text-white border border-white/20 backdrop-blur-xs flex items-center justify-center active:scale-95 transition-all cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <div
            onClick={(e) => e.stopPropagation()}
            className="w-[min(85vw,65dvh,26rem)] aspect-square rounded-3xl shadow-2xl overflow-hidden bg-white ring-2 ring-white/20"
          >
            <img
              src={progress.avatarDataUrl}
              alt={`Foto profil ${progress.userName}`}
              className="w-full h-full object-cover select-none"
            />
          </div>

          <div
            onClick={(e) => e.stopPropagation()}
            className="text-center space-y-0.5 max-w-[min(85vw,26rem)] px-2"
          >
            <h2
              id={avatarPreviewTitleId}
              className="text-lg font-extrabold text-white tracking-tight truncate"
            >
              {progress.userName}
            </h2>
            <p className="text-xs font-semibold text-teal-300/90">
              {getRankTitle(progress.xp)}
            </p>
          </div>

          <button
            type="button"
            disabled={isProcessingAvatar}
            onClick={(e) => {
              e.stopPropagation();
              setShowAvatarPreview(false);
              avatarInputRef.current?.click();
            }}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-linear-to-r from-[#00BFA6] to-[#00897B] text-white text-xs font-bold shadow-lg hover:brightness-110 active:scale-95 transition-all cursor-pointer disabled:opacity-50"
          >
            <Camera className="w-4 h-4" />
            <span>{isProcessingAvatar ? 'Memproses...' : 'Ubah Foto'}</span>
          </button>
        </div>
      )}

      {pendingAvatar && (
        <AvatarCropModal
          key={pendingAvatar.objectUrl}
          source={pendingAvatar}
          onCancel={closeCropModal}
          onConfirm={handleConfirmAvatarCrop}
        />
      )}
    </div>
  );
}
