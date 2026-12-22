import { useCallback, useEffect, useRef, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { APP_VERSION } from '../constants/appVersion';

export type UpdateCheckStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'update-available'
  | 'offline'
  | 'error';

export interface PwaUpdateController {
  needRefresh: boolean;
  showPrompt: boolean;
  isUpdating: boolean;
  checkStatus: UpdateCheckStatus;
  statusMessage: string | null;
  checkForUpdate: () => Promise<void>;
  applyUpdate: () => Promise<void>;
  dismissPrompt: () => void;
}

const BACKGROUND_CHECK_COOLDOWN_MS = 30_000;
const INSTALL_WAIT_TIMEOUT_MS = 15_000;
const RELOAD_FALLBACK_TIMEOUT_MS = 4_000;
const VERSION_FETCH_TIMEOUT_MS = 10_000;

function waitForInstallingWorker(
  worker: ServiceWorker,
  timeoutMs = INSTALL_WAIT_TIMEOUT_MS,
): Promise<'installed' | 'redundant' | 'timeout'> {
  if (worker.state === 'installed') return Promise.resolve('installed');
  if (worker.state === 'redundant') return Promise.resolve('redundant');

  return new Promise((resolve) => {
    let settled = false;

    const finish = (result: 'installed' | 'redundant' | 'timeout') => {
      if (settled) return;
      settled = true;
      worker.removeEventListener('statechange', handleStateChange);
      window.clearTimeout(timerId);
      resolve(result);
    };

    const handleStateChange = () => {
      if (worker.state === 'installed') {
        finish('installed');
      } else if (worker.state === 'redundant') {
        finish('redundant');
      }
    };

    const timerId = window.setTimeout(() => finish('timeout'), timeoutMs);
    worker.addEventListener('statechange', handleStateChange);
  });
}

async function fetchRemoteVersion(
  timeoutMs = VERSION_FETCH_TIMEOUT_MS,
): Promise<string> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(
      `${import.meta.env.BASE_URL}version.json?t=${Date.now()}`,
      {
        cache: 'no-store',
        headers: {
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        },
        signal: controller.signal,
      },
    );
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const data = (await response.json()) as { version?: unknown };
    if (typeof data?.version !== 'string' || data.version.trim().length === 0) {
      throw new Error('Invalid version payload');
    }
    return data.version.trim();
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function usePwaUpdate(): PwaUpdateController {
  const [isPromptDismissed, setIsPromptDismissed] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [checkStatus, setCheckStatus] = useState<UpdateCheckStatus>('idle');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [remoteUpdateVersion, setRemoteUpdateVersion] = useState<string | null>(
    null,
  );

  const registrationRef = useRef<ServiceWorkerRegistration | undefined>(
    undefined,
  );
  const swNeedRefreshRef = useRef(false);
  const remoteUpdateVersionRef = useRef<string | null>(null);
  const isCheckingRef = useRef(false);
  const isUpdatingRef = useRef(false);
  const lastBackgroundCheckRef = useRef(0);
  const reloadFallbackTimerRef = useRef<number | null>(null);

  const {
    needRefresh: [swNeedRefresh, setSwNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    immediate: true,
    onRegisteredSW(_swScriptUrl, registration) {
      registrationRef.current = registration;
      if (registration?.waiting) {
        swNeedRefreshRef.current = true;
        setSwNeedRefresh(true);
        setIsPromptDismissed(false);
        setCheckStatus('update-available');
        setStatusMessage(
          remoteUpdateVersionRef.current
            ? `Update tersedia (v${remoteUpdateVersionRef.current})!`
            : 'Update tersedia!',
        );
      }
    },
    onNeedRefresh() {
      swNeedRefreshRef.current = true;
      setIsPromptDismissed(false);
      setCheckStatus('update-available');
      setStatusMessage(
        remoteUpdateVersionRef.current
          ? `Update tersedia (v${remoteUpdateVersionRef.current})!`
          : 'Update tersedia!',
      );
    },
    onRegisterError(_error) {
      // Abaikan error registrasi SW di mode pengembangan atau browser yang membatasi SW
    },
  });

  useEffect(() => {
    swNeedRefreshRef.current = swNeedRefresh;
  }, [swNeedRefresh]);

  useEffect(() => {
    remoteUpdateVersionRef.current = remoteUpdateVersion;
  }, [remoteUpdateVersion]);

  useEffect(() => {
    return () => {
      if (reloadFallbackTimerRef.current !== null) {
        window.clearTimeout(reloadFallbackTimerRef.current);
      }
    };
  }, []);

  const resolveRegistration = useCallback(async (forceRefresh = false) => {
    if (!forceRefresh && registrationRef.current) {
      return registrationRef.current;
    }
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return undefined;
    }
    try {
      const reg =
        (await navigator.serviceWorker.getRegistration(
          import.meta.env.BASE_URL,
        )) ?? (await navigator.serviceWorker.getRegistration());
      if (reg) {
        registrationRef.current = reg;
      }
      return reg ?? registrationRef.current;
    } catch {
      return registrationRef.current;
    }
  }, []);

  const clearAppCachesAndUnregisterSw = useCallback(async () => {
    try {
      if (typeof window !== 'undefined' && 'caches' in window) {
        const appScopePrefix = new URL(
          import.meta.env.BASE_URL,
          window.location.origin,
        ).href;
        const cacheKeys = await window.caches.keys();
        const targetKeys = cacheKeys.filter((key) => {
          if (
            key.includes('workbox-precache') &&
            !key.includes(appScopePrefix)
          ) {
            return false;
          }
          return true;
        });
        await Promise.all(targetKeys.map((key) => window.caches.delete(key)));
      }
    } catch {
      // Abaikan error pembersihan cache agar proses reload tetap berjalan
    }

    try {
      const reg = await resolveRegistration(true);
      if (reg) {
        await reg.unregister();
      }
      registrationRef.current = undefined;
    } catch {
      // Abaikan error unregister SW agar proses reload tetap berjalan
    }
  }, [resolveRegistration]);

  useEffect(() => {
    const runBackgroundCheck = async () => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) return;
      const now = Date.now();
      if (now - lastBackgroundCheckRef.current < BACKGROUND_CHECK_COOLDOWN_MS) {
        return;
      }
      lastBackgroundCheckRef.current = now;

      try {
        const reg = await resolveRegistration(true);
        await reg?.update();
      } catch {
        // Pengecekan latar belakang tidak boleh mengganggu pengalaman pengguna
      }

      try {
        const remoteVersion = await fetchRemoteVersion();
        if (remoteVersion !== APP_VERSION) {
          remoteUpdateVersionRef.current = remoteVersion;
          setRemoteUpdateVersion(remoteVersion);
          setIsPromptDismissed(false);
          setCheckStatus('update-available');
          setStatusMessage(`Update tersedia (v${remoteVersion})!`);
        }
      } catch {
        // Abaikan error pengecekan versi di latar belakang
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void runBackgroundCheck();
      }
    };

    const handleOnline = () => {
      void runBackgroundCheck();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('online', handleOnline);

    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('online', handleOnline);
    };
  }, [resolveRegistration]);

  const checkForUpdate = useCallback(async () => {
    if (isCheckingRef.current || isUpdatingRef.current) return;

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setCheckStatus('offline');
      setStatusMessage('Sedang offline — hubungkan internet untuk cek update');
      return;
    }

    isCheckingRef.current = true;
    setCheckStatus('checking');
    setStatusMessage('Mengecek...');

    try {
      const registration = await resolveRegistration(true);

      let remoteVersion: string | null = null;
      let versionFetchFailed = false;
      try {
        remoteVersion = await fetchRemoteVersion();
      } catch {
        versionFetchFailed = true;
      }

      let hasWaitingSw = Boolean(
        registration?.waiting || swNeedRefreshRef.current,
      );
      if (registration) {
        try {
          await registration.update();
          if (registration.waiting || swNeedRefreshRef.current) {
            hasWaitingSw = true;
          } else if (registration.installing) {
            const outcome = await waitForInstallingWorker(
              registration.installing,
            );
            if (
              (outcome === 'installed' &&
                (navigator.serviceWorker.controller || registration.waiting)) ||
              registration.waiting ||
              swNeedRefreshRef.current
            ) {
              hasWaitingSw = true;
            }
          }
        } catch {
          // Abaikan error SW ringan agar tidak dianggap offline bila version.json berhasil diakses
        }
      }
      if (registration?.waiting || swNeedRefreshRef.current) {
        hasWaitingSw = true;
      }

      const hasRemoteNewVersion =
        remoteVersion !== null && remoteVersion !== APP_VERSION;

      if (hasRemoteNewVersion || hasWaitingSw) {
        if (hasWaitingSw) {
          swNeedRefreshRef.current = true;
          setSwNeedRefresh(true);
        }
        if (hasRemoteNewVersion && remoteVersion) {
          remoteUpdateVersionRef.current = remoteVersion;
          setRemoteUpdateVersion(remoteVersion);
        }
        const displayVersion = hasRemoteNewVersion
          ? remoteVersion
          : remoteUpdateVersionRef.current;
        setCheckStatus('update-available');
        setStatusMessage(
          displayVersion
            ? `Update tersedia (v${displayVersion})!`
            : 'Update tersedia!',
        );
        return;
      }

      if (versionFetchFailed) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          setCheckStatus('offline');
          setStatusMessage(
            'Sedang offline — hubungkan internet untuk cek update',
          );
        } else {
          setCheckStatus('error');
          setStatusMessage(
            'Gagal mengecek update. Periksa koneksi internet lalu coba lagi.',
          );
        }
        return;
      }

      remoteUpdateVersionRef.current = null;
      setRemoteUpdateVersion(null);
      setCheckStatus('up-to-date');
      setStatusMessage('Aplikasi sudah versi terbaru');
    } finally {
      isCheckingRef.current = false;
    }
  }, [resolveRegistration, setSwNeedRefresh]);

  const applyUpdate = useCallback(async () => {
    if (isUpdatingRef.current) return;
    isUpdatingRef.current = true;
    setIsUpdating(true);

    try {
      const registration = await resolveRegistration(true);
      const hasWaitingSw = Boolean(
        swNeedRefreshRef.current || registration?.waiting,
      );

      if (hasWaitingSw) {
        try {
          await updateServiceWorker(true);
        } catch {
          await clearAppCachesAndUnregisterSw();
          window.location.reload();
          return;
        }

        if (reloadFallbackTimerRef.current !== null) {
          window.clearTimeout(reloadFallbackTimerRef.current);
        }
        reloadFallbackTimerRef.current = window.setTimeout(() => {
          const waiting = registrationRef.current?.waiting;
          if (waiting) {
            waiting.postMessage({ type: 'SKIP_WAITING' });
            window.setTimeout(() => window.location.reload(), 300);
            return;
          }
          void clearAppCachesAndUnregisterSw().finally(() => {
            window.location.reload();
          });
        }, RELOAD_FALLBACK_TIMEOUT_MS);
        return;
      }

      await clearAppCachesAndUnregisterSw();
      window.location.reload();
    } catch {
      if (reloadFallbackTimerRef.current !== null) {
        window.clearTimeout(reloadFallbackTimerRef.current);
        reloadFallbackTimerRef.current = null;
      }
      isUpdatingRef.current = false;
      setIsUpdating(false);
      setCheckStatus('error');
      setStatusMessage('Gagal memasang update. Silakan muat ulang halaman.');
    }
  }, [
    clearAppCachesAndUnregisterSw,
    resolveRegistration,
    updateServiceWorker,
  ]);

  const dismissPrompt = useCallback(() => {
    if (isUpdatingRef.current) return;
    setIsPromptDismissed(true);
  }, []);

  const hasUpdate = swNeedRefresh || remoteUpdateVersion !== null;

  return {
    needRefresh: hasUpdate,
    showPrompt: hasUpdate && !isPromptDismissed,
    isUpdating,
    checkStatus,
    statusMessage,
    checkForUpdate,
    applyUpdate,
    dismissPrompt,
  };
}
