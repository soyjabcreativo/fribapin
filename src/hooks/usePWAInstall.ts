import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __fibrapinInstallPrompt?: BeforeInstallPromptEvent | null;
    __fibrapinAppInstalled?: boolean;
  }
}

function detectStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.__fibrapinAppInstalled) return true;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    nav.standalone === true
  );
}

function detectIOS(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  return /iphone|ipad|ipod/i.test(ua) && !/crios|fxios|edgios/i.test(ua);
}

function detectAndroid(): boolean {
  if (typeof window === 'undefined') return false;
  return /android/i.test(window.navigator.userAgent || '');
}

function detectIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

// Module-level shared store so all mounted PWAInstallButton instances stay in sync
let sharedPrompt: BeforeInstallPromptEvent | null = null;
let sharedInstalled = false;
let initialized = false;
const subscribers = new Set<() => void>();

function notifySubscribers() {
  subscribers.forEach((cb) => cb());
}

function ensureGlobalListeners() {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  // Pick up any prompt captured by the inline script in index.html before React booted
  if (window.__fibrapinInstallPrompt) {
    sharedPrompt = window.__fibrapinInstallPrompt;
  }
  sharedInstalled = detectStandalone();

  const syncFromWindow = () => {
    sharedPrompt = window.__fibrapinInstallPrompt ?? sharedPrompt;
    if (window.__fibrapinAppInstalled) {
      sharedInstalled = true;
      sharedPrompt = null;
    }
    notifySubscribers();
  };

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    sharedPrompt = e as BeforeInstallPromptEvent;
    window.__fibrapinInstallPrompt = sharedPrompt;
    notifySubscribers();
  });

  window.addEventListener('appinstalled', () => {
    sharedPrompt = null;
    sharedInstalled = true;
    window.__fibrapinInstallPrompt = null;
    window.__fibrapinAppInstalled = true;
    notifySubscribers();
  });

  window.addEventListener('fibrapin-pwa-prompt-ready', syncFromWindow);
  window.addEventListener('fibrapin-pwa-installed', syncFromWindow);

  const media = window.matchMedia('(display-mode: standalone)');
  media.addEventListener?.('change', (evt) => {
    if (evt.matches) {
      sharedInstalled = true;
      sharedPrompt = null;
      notifySubscribers();
    }
  });
}

export function usePWAInstall() {
  const [, forceUpdate] = useState(0);
  const [isIOS] = useState<boolean>(detectIOS);
  const [isAndroid] = useState<boolean>(detectAndroid);
  const [isInIframe] = useState<boolean>(detectIframe);

  useEffect(() => {
    ensureGlobalListeners();
    const cb = () => forceUpdate((n) => n + 1);
    subscribers.add(cb);
    // Sync immediately in case window captured prompt right before effect ran
    if (window.__fibrapinInstallPrompt && !sharedPrompt) {
      sharedPrompt = window.__fibrapinInstallPrompt;
      cb();
    }
    return () => {
      subscribers.delete(cb);
    };
  }, []);

  const promptInstall = useCallback(async (): Promise<'accepted' | 'dismissed' | 'unavailable'> => {
    ensureGlobalListeners();
    const promptEvent = sharedPrompt || window.__fibrapinInstallPrompt || null;
    if (!promptEvent) return 'unavailable';

    try {
      await promptEvent.prompt();
      const choice = await promptEvent.userChoice;
      sharedPrompt = null;
      window.__fibrapinInstallPrompt = null;
      if (choice.outcome === 'accepted') {
        sharedInstalled = true;
        window.__fibrapinAppInstalled = true;
      }
      notifySubscribers();
      return choice.outcome;
    } catch {
      sharedPrompt = null;
      window.__fibrapinInstallPrompt = null;
      notifySubscribers();
      return 'unavailable';
    }
  }, []);

  const activePrompt =
    typeof window !== 'undefined' ? sharedPrompt || window.__fibrapinInstallPrompt || null : null;
  const isInstalled = sharedInstalled || detectStandalone();

  return {
    canInstall: Boolean(activePrompt) && !isInstalled,
    isInstalled,
    isIOS,
    isAndroid,
    isInIframe,
    promptInstall,
  };
}

export function useOnlineStatus(): boolean {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener('online', goOnline);
    window.addEventListener('offline', goOffline);
    return () => {
      window.removeEventListener('online', goOnline);
      window.removeEventListener('offline', goOffline);
    };
  }, []);

  return online;
}
