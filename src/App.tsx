import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { BottomNav } from './components/BottomNav';
import { HomeView } from './components/HomeView';
import { PathView } from './components/PathView';
import { ProfileView } from './components/ProfileView';
import { Sidebar } from './components/Sidebar';
import { SplashScreen } from './components/SplashScreen';
import { UpdatePromptModal } from './components/UpdatePromptModal';
import { useLearningStore } from './hooks/useLearningStore';
import { usePwaUpdate } from './hooks/usePwaUpdate';
import { getLeechSrsItems } from './services/srsService';
import type { QuizSourceMode, SubView, TabId } from './types/learning';
import { stopSpeech } from './utils/speech';
import {
  clearStorageWriteWarning,
  getStorageWriteWarning,
  subscribeStorageWriteWarning,
} from './utils/storage';

const BunpoView = lazy(() =>
  import('./components/BunpoView').then((m) => ({ default: m.BunpoView })),
);
const ChapterDetailView = lazy(() =>
  import('./components/ChapterDetailView').then((m) => ({
    default: m.ChapterDetailView,
  })),
);
const ChoukaiSessionView = lazy(() =>
  import('./components/ChoukaiSessionView').then((m) => ({
    default: m.ChoukaiSessionView,
  })),
);
const DokkaiSessionView = lazy(() =>
  import('./components/DokkaiSessionView').then((m) => ({
    default: m.DokkaiSessionView,
  })),
);
const KanaView = lazy(() =>
  import('./components/KanaView').then((m) => ({ default: m.KanaView })),
);
const KanjiView = lazy(() =>
  import('./components/KanjiView').then((m) => ({ default: m.KanjiView })),
);
const QuizView = lazy(() =>
  import('./components/QuizView').then((m) => ({ default: m.QuizView })),
);
const ReviewView = lazy(() =>
  import('./components/ReviewView').then((m) => ({ default: m.ReviewView })),
);
const StatsView = lazy(() =>
  import('./components/StatsView').then((m) => ({ default: m.StatsView })),
);
const VocabView = lazy(() =>
  import('./components/VocabView').then((m) => ({ default: m.VocabView })),
);

interface AppHistoryState {
  __senaNav: true;
  depth: number;
  activeTab: TabId;
  subView: SubView | null;
  quizInitialMode: QuizSourceMode;
}

function isSenaHistoryState(state: unknown): state is AppHistoryState {
  if (!state || typeof state !== 'object') return false;
  const candidate = state as Partial<AppHistoryState>;
  return (
    candidate.__senaNav === true &&
    typeof candidate.depth === 'number' &&
    typeof candidate.activeTab === 'string' &&
    (candidate.subView === null ||
      (typeof candidate.subView === 'object' && candidate.subView !== null))
  );
}

function ViewLoadingFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="min-h-[45vh] flex flex-col items-center justify-center gap-3 py-12"
    >
      <div className="w-10 h-10 rounded-full border-3 border-teal-200 dark:border-teal-900 border-t-[#00BFA6] animate-spin" />
      <p className="text-xs font-bold text-[#00897B] dark:text-[#00BFA6]">
        Memuat materi...
      </p>
    </div>
  );
}

export function App() {
  const {
    progress,
    srsMap,
    dataPool,
    toggleChapterComplete,
    markChoukaiComplete,
    markDokkaiComplete,
    rateSrsCard,
    enrollSrsItem,
    enrollSrsItems,
    suspendSrsCard,
    unsuspendSrsCard,
    removeSrsCard,
    recordQuizOutcome,
    recordPracticeAnswer,
    toggleBookmarkVocab,
    addCustomVocab,
    deleteCustomVocab,
    addCustomKanji,
    deleteCustomKanji,
    addCustomBunpo,
    deleteCustomBunpo,
    setDarkMode,
    setShowFurigana,
    setSpeechRate,
    setPreferredVoiceURI,
    setHapticEnabled,
    markBackupCompleted,
    setDailyNewCardLimit,
    setMaxReviewPerSession,
    setUserName,
    setAvatarDataUrl,
    exportBackupJson,
    importBackupJson,
    resetProgress,
  } = useLearningStore();

  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [subView, setSubView] = useState<SubView | null>(null);
  const [quizInitialMode, setQuizInitialMode] =
    useState<QuizSourceMode>('chapters');
  const [isQuizPlaying, setIsQuizPlaying] = useState(false);
  const [isKanaQuizPlaying, setIsKanaQuizPlaying] = useState(false);
  const [scrollProfileToBackup, setScrollProfileToBackup] = useState(false);
  const [showSplash, setShowSplash] = useState(true);
  const pwaUpdate = usePwaUpdate();
  const storageWarning = useSyncExternalStore(
    subscribeStorageWriteWarning,
    getStorageWriteWarning,
    getStorageWriteWarning,
  );
  const leechCount = getLeechSrsItems(srsMap).length;

  const handleSplashFinish = useCallback(() => {
    setShowSplash(false);
  }, []);

  const currentDepthRef = useRef(0);
  const pendingTabNavRef = useRef<{
    activeTab: TabId;
    quizInitialMode: QuizSourceMode;
    scrollToBackup?: boolean;
  } | null>(null);

  useEffect(() => {
    const initialState: AppHistoryState = {
      __senaNav: true,
      depth: 0,
      activeTab: 'home',
      subView: null,
      quizInitialMode: 'chapters',
    };
    window.history.replaceState(initialState, '');
    currentDepthRef.current = 0;

    const handlePopState = (event: PopStateEvent) => {
      const pending = pendingTabNavRef.current;
      if (pending) {
        pendingTabNavRef.current = null;
        const targetDepth = pending.activeTab === 'home' ? 0 : 1;
        const syncedState: AppHistoryState = {
          __senaNav: true,
          depth: targetDepth,
          activeTab: pending.activeTab,
          subView: null,
          quizInitialMode: pending.quizInitialMode,
        };
        window.history.replaceState(syncedState, '');
        currentDepthRef.current = targetDepth;
        setQuizInitialMode(pending.quizInitialMode);
        setSubView(null);
        setActiveTab(pending.activeTab);
        if (pending.scrollToBackup) {
          setScrollProfileToBackup(true);
        }
        return;
      }

      if (isSenaHistoryState(event.state)) {
        currentDepthRef.current = event.state.depth;
        setQuizInitialMode(event.state.quizInitialMode);
        setActiveTab(event.state.activeTab);
        setSubView(event.state.subView);
        return;
      }

      currentDepthRef.current = 0;
      setSubView(null);
      setActiveTab('home');
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
    stopSpeech();
  }, [activeTab, subView]);

  const navigateToTab = useCallback(
    (
      tab: TabId,
      options?: { quizMode?: QuizSourceMode; scrollToBackup?: boolean },
    ) => {
      const nextQuizMode =
        options?.quizMode ?? (tab === 'quiz' ? 'chapters' : quizInitialMode);

      if (
        subView === null &&
        activeTab === tab &&
        nextQuizMode === quizInitialMode
      ) {
        if (options?.scrollToBackup) {
          setScrollProfileToBackup(true);
        }
        return;
      }

      const depth = currentDepthRef.current;

      if (tab === 'home') {
        if (depth > 0 && isSenaHistoryState(window.history.state)) {
          pendingTabNavRef.current = {
            activeTab: 'home',
            quizInitialMode: nextQuizMode,
          };
          window.history.go(-depth);
          return;
        }
        const homeState: AppHistoryState = {
          __senaNav: true,
          depth: 0,
          activeTab: 'home',
          subView: null,
          quizInitialMode: nextQuizMode,
        };
        window.history.replaceState(homeState, '');
        currentDepthRef.current = 0;
        setQuizInitialMode(nextQuizMode);
        setSubView(null);
        setActiveTab('home');
        return;
      }

      if (depth >= 2 && isSenaHistoryState(window.history.state)) {
        pendingTabNavRef.current = {
          activeTab: tab,
          quizInitialMode: nextQuizMode,
          scrollToBackup: options?.scrollToBackup,
        };
        window.history.go(-(depth - 1));
        return;
      }

      const tabState: AppHistoryState = {
        __senaNav: true,
        depth: 1,
        activeTab: tab,
        subView: null,
        quizInitialMode: nextQuizMode,
      };
      if (depth === 0) {
        window.history.pushState(tabState, '');
      } else {
        window.history.replaceState(tabState, '');
      }
      currentDepthRef.current = 1;
      setQuizInitialMode(nextQuizMode);
      setSubView(null);
      setActiveTab(tab);
      if (options?.scrollToBackup) {
        setScrollProfileToBackup(true);
      }
    },
    [activeTab, quizInitialMode, subView],
  );

  const handleSelectTab = useCallback(
    (tab: TabId) => {
      navigateToTab(tab, tab === 'quiz' ? { quizMode: 'chapters' } : undefined);
    },
    [navigateToTab],
  );

  const handleOpenSubView = useCallback(
    (view: SubView) => {
      const nextTab: TabId = view.type === 'chapter' ? 'path' : activeTab;
      const nextDepth = currentDepthRef.current + 1;
      const nextState: AppHistoryState = {
        __senaNav: true,
        depth: nextDepth,
        activeTab: nextTab,
        subView: view,
        quizInitialMode,
      };
      window.history.pushState(nextState, '');
      currentDepthRef.current = nextDepth;
      if (nextTab !== activeTab) {
        setActiveTab(nextTab);
      }
      setSubView(view);
    },
    [activeTab, quizInitialMode],
  );

  const handleCloseSubView = useCallback(() => {
    if (
      currentDepthRef.current > 0 &&
      isSenaHistoryState(window.history.state) &&
      window.history.state.subView !== null
    ) {
      window.history.back();
      return;
    }
    setSubView(null);
  }, []);

  const handleStartWrongQuiz = useCallback(() => {
    navigateToTab('quiz', { quizMode: 'wrong' });
  }, [navigateToTab]);

  const renderContent = () => {
    if (subView) {
      switch (subView.type) {
        case 'chapter':
          return (
            <ChapterDetailView
              chapter={subView.chapter}
              initialTab={subView.initialTab}
              progress={progress}
              dataPool={dataPool}
              onBack={handleCloseSubView}
              onSetShowFurigana={setShowFurigana}
              onToggleBookmarkVocab={toggleBookmarkVocab}
              onToggleChapterComplete={toggleChapterComplete}
              onMarkChoukaiComplete={markChoukaiComplete}
              onMarkDokkaiComplete={markDokkaiComplete}
            />
          );
        case 'choukai':
          return (
            <ChoukaiSessionView
              progress={progress}
              chapterFilter={subView.chapterFilter}
              onBack={handleCloseSubView}
              onMarkChoukaiComplete={markChoukaiComplete}
            />
          );
        case 'dokkai':
          return (
            <DokkaiSessionView
              progress={progress}
              chapterFilter={subView.chapterFilter}
              onBack={handleCloseSubView}
              onSetShowFurigana={setShowFurigana}
              onMarkDokkaiComplete={markDokkaiComplete}
            />
          );
        case 'review':
          return (
            <ReviewView
              key={`${subView.mode ?? 'standard'}-${subView.maxCards ?? 'all'}`}
              progress={progress}
              srsMap={srsMap}
              dataPool={dataPool}
              sessionLimit={subView.maxCards}
              mode={subView.mode}
              onBack={handleCloseSubView}
              onSetShowFurigana={setShowFurigana}
              onRateSrsCard={rateSrsCard}
              onSuspendSrsCard={suspendSrsCard}
              onRemoveSrsCard={removeSrsCard}
              onOpenPath={() => navigateToTab('path')}
            />
          );
        case 'stats':
          return (
            <StatsView
              progress={progress}
              srsMap={srsMap}
              dataPool={dataPool}
              onBack={handleCloseSubView}
              onStartLeechReview={() =>
                handleOpenSubView({ type: 'review', mode: 'leech' })
              }
              onSuspendSrsCard={suspendSrsCard}
              onUnsuspendSrsCard={unsuspendSrsCard}
            />
          );
        case 'kanji':
          return (
            <KanjiView
              kanjiList={dataPool.kanji}
              srsMap={srsMap}
              speechRate={progress.speechRate}
              initialKanjiId={subView.initialKanjiId}
              initialQuery={subView.initialQuery}
              onBack={handleCloseSubView}
              onEnrollKanjiToSrs={(kanjiId) =>
                enrollSrsItem(kanjiId, 'kanji')
              }
              onEnrollKanjiListToSrs={(kanjiIds) =>
                enrollSrsItems(kanjiIds, 'kanji')
              }
              onAddCustomKanji={addCustomKanji}
              onDeleteCustomKanji={deleteCustomKanji}
            />
          );
        case 'vocab':
          return (
            <VocabView
              vocabList={dataPool.vocab}
              progress={progress}
              initialQuery={subView.initialQuery}
              onBack={handleCloseSubView}
              onSetShowFurigana={setShowFurigana}
              onToggleBookmarkVocab={toggleBookmarkVocab}
              onAddCustomVocab={addCustomVocab}
              onDeleteCustomVocab={deleteCustomVocab}
            />
          );
        case 'bunpo':
          return (
            <BunpoView
              bunpoList={dataPool.bunpo}
              progress={progress}
              initialQuery={subView.initialQuery}
              onBack={handleCloseSubView}
              onSetShowFurigana={setShowFurigana}
              onOpenChapter={(chapter) =>
                handleOpenSubView({
                  type: 'chapter',
                  chapter,
                  initialTab: 'bunpo',
                })
              }
              onAddCustomBunpo={addCustomBunpo}
              onDeleteCustomBunpo={deleteCustomBunpo}
            />
          );
      }
    }

    switch (activeTab) {
      case 'home':
        return (
          <HomeView
            progress={progress}
            srsMap={srsMap}
            dataPool={dataPool}
            onNavigateTab={handleSelectTab}
            onOpenSubView={handleOpenSubView}
            onStartWrongQuiz={handleStartWrongQuiz}
            onOpenBackupSection={() =>
              navigateToTab('profile', { scrollToBackup: true })
            }
          />
        );
      case 'path':
        return (
          <PathView
            progress={progress}
            dataPool={dataPool}
            onOpenSubView={handleOpenSubView}
          />
        );
      case 'quiz':
        return (
          <QuizView
            progress={progress}
            srsMap={srsMap}
            dataPool={dataPool}
            initialSourceMode={quizInitialMode}
            onRecordQuizOutcome={recordQuizOutcome}
            onRecordPracticeAnswer={recordPracticeAnswer}
            onOpenReview={() => handleOpenSubView({ type: 'review' })}
            onQuizPlayingChange={setIsQuizPlaying}
          />
        );
      case 'kana':
        return (
          <KanaView
            dataPool={dataPool}
            speechRate={progress.speechRate}
            hapticEnabled={progress.hapticEnabled}
            onRecordKanaAnswer={(isCorrect) =>
              recordPracticeAnswer('kana', isCorrect, 0)
            }
            onOpenSubView={handleOpenSubView}
            onQuizPlayingChange={setIsKanaQuizPlaying}
          />
        );
      case 'profile':
        return (
          <ProfileView
            progress={progress}
            leechCount={leechCount}
            onOpenStats={() => handleOpenSubView({ type: 'stats' })}
            onSetDarkMode={setDarkMode}
            onSetShowFurigana={setShowFurigana}
            onSetSpeechRate={setSpeechRate}
            onSetPreferredVoiceURI={setPreferredVoiceURI}
            onSetHapticEnabled={setHapticEnabled}
            onSetDailyNewCardLimit={setDailyNewCardLimit}
            onSetMaxReviewPerSession={setMaxReviewPerSession}
            onSetUserName={setUserName}
            onSetAvatarDataUrl={setAvatarDataUrl}
            onExportBackup={exportBackupJson}
            onMarkBackupCompleted={markBackupCompleted}
            onImportBackup={importBackupJson}
            onResetProgress={resetProgress}
            pwaUpdate={pwaUpdate}
            scrollToBackup={scrollProfileToBackup}
            onDidScrollToBackup={() => setScrollProfileToBackup(false)}
          />
        );
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] dark:bg-[#0F172A] text-slate-900 dark:text-slate-100 transition-colors overflow-x-clip">
      {showSplash && <SplashScreen onFinish={handleSplashFinish} />}
      <div className="min-h-screen flex">
        <Sidebar
          activeTab={activeTab}
          streak={progress.streak}
          xp={progress.xp}
          onSelectTab={handleSelectTab}
        />
        <div className="flex-1 min-w-0">
          <main className="w-full max-w-5xl mx-auto px-4 md:px-8 py-4 md:py-6 pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-10">
            {storageWarning && (
              <div
                role="alert"
                className="mb-4 rounded-2xl bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800/80 px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shadow-2xs"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-xs font-extrabold text-rose-900 dark:text-rose-200">
                      Penyimpanan Browser Penuh
                    </p>
                    <p className="text-[11px] text-rose-800/90 dark:text-rose-300/90 leading-relaxed">
                      {storageWarning.message}
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-end gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      navigateToTab('profile', { scrollToBackup: true })
                    }
                    className="min-h-[44px] px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold shadow-2xs active:scale-95 transition-all"
                  >
                    Backup / Profil
                  </button>
                  <button
                    type="button"
                    onClick={() => clearStorageWriteWarning()}
                    aria-label="Tutup peringatan penyimpanan"
                    className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 flex items-center justify-center transition-colors shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
            <Suspense fallback={<ViewLoadingFallback />}>
              {renderContent()}
            </Suspense>
          </main>
        </div>
      </div>
      {!(
        subView === null &&
        ((activeTab === 'quiz' && isQuizPlaying) ||
          (activeTab === 'kana' && isKanaQuizPlaying))
      ) && <BottomNav activeTab={activeTab} onSelectTab={handleSelectTab} />}
      {!showSplash && pwaUpdate.showPrompt && (
        <UpdatePromptModal
          isUpdating={pwaUpdate.isUpdating}
          onDismiss={pwaUpdate.dismissPrompt}
          onUpdate={() => void pwaUpdate.applyUpdate()}
        />
      )}
    </div>
  );
}

export default App;
